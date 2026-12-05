const PRIMITIVE = value => value === null || ['string', 'number', 'boolean', 'bigint', 'undefined'].includes(typeof value);
const NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]{0,95}$/;
const SKIP_NAMES = new Set([
  'constructor', 'prototype', '__proto__', 'toString', 'valueOf', 'hasOwnProperty',
  'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'length'
]);
const AVM2_SETPROPERTY = 0x61;
const MAX_TRACKED_ROWS = 8000;

function display(value) {
  if (typeof value === 'string') return value.length > 180 ? `${value.slice(0, 177)}…` : value;
  if (typeof value === 'bigint') return `${value}n`;
  if (value === null) return 'null';
  return String(value);
}

function readableName(name) {
  if (typeof name === 'number') return String(name);
  const value = String(name ?? '');
  if (value.startsWith('$Bg')) return value.slice(3);
  const mangled = value.match(/^\$Bg(?:[^$]+\$\$)?(.+)$/);
  return mangled ? mangled[1] : value;
}

function isNameAllowed(name) {
  const value = readableName(name);
  return NAME_RE.test(value) && !SKIP_NAMES.has(value) && !value.startsWith('__');
}

/**
 * Installs hooks at AwayFL's AVM1 object access layer and AVM2 metaobject
 * protocol. AVM2 own/inherited data fields are wrapped with JS accessors too,
 * because AwayFL JIT can emit direct `$Bg...` reads/writes without calling
 * axGetProperty/axSetProperty on every access.
 */
export function installAwayFLHooks({ AVM1Object, ASObject, avm2Settings } = {}) {
  const records = new Map();
  const targets = new Map();
  const objectIds = new WeakMap();
  let nextObjectId = 1;
  let candidateNames = new Set();
  let locks = new WeakMap();
  const suppressed = new WeakMap();
  const armed = new WeakMap();
  const specialAliases = new WeakMap();
  const specialIndex = new WeakMap();
  const patchedAVM1CallablePrototypes = new WeakSet();
  let specialAccessSequence = 0;
  let avm1OriginalGet = null;
  let avm1OriginalPut = null;
  const installed = { avm1: false, avm2: false, errors: [] };

  const objectId = object => {
    if (!objectIds.has(object)) objectIds.set(object, nextObjectId++);
    return objectIds.get(object);
  };
  const depth = object => suppressed.get(object) || 0;
  const suppress = (object, fn) => {
    suppressed.set(object, depth(object) + 1);
    try { return fn(); }
    finally {
      const current = depth(object) - 1;
      if (current > 0) suppressed.set(object, current);
      else suppressed.delete(object);
    }
  };
  const lockMap = object => {
    let map = locks.get(object);
    if (!map) { map = new Map(); locks.set(object, map); }
    return map;
  };
  const lockedValue = (object, key, next) => {
    const map = locks.get(object);
    return map?.has(key) ? map.get(key) : next;
  };
  const normalizeAVM1Name = (object, name) => {
    try { return object?.context?.normalizeName?.(name) ?? object?._avm1Context?.normalizeName?.(name) ?? name; }
    catch { return name; }
  };

  function specialPair(owner, name, create = false) {
    let map = specialIndex.get(owner);
    if (!map && create) { map = new Map(); specialIndex.set(owner, map); }
    if (!map) return null;
    const key = String(normalizeAVM1Name(owner, name));
    let pair = map.get(key);
    if (!pair && create) { pair = {}; map.set(key, pair); }
    return pair || null;
  }

  function specialTarget(owner, name, originalGet, originalPut) {
    const key = String(normalizeAVM1Name(owner, name));
    const get = () => {
      const getter = specialPair(owner, name)?.get;
      if (!getter) return originalGet.call(owner, name);
      getter.binding.pending = true;
      return getter.fn.alCall(owner, []);
    };
    const set = next => {
      const finalValue = lockedValue(owner, key, next);
      const setter = specialPair(owner, name)?.set;
      if (!setter) return originalPut.call(owner, name, finalValue);
      setter.binding.pending = true;
      return setter.fn.alCall(owner, [finalValue]);
    };
    return { get, set, getter: get, setter: set };
  }

  function registerAVM1SpecialAccessor(owner, aliasName, callable) {
    if (!callable || (typeof callable !== 'object' && typeof callable !== 'function') || typeof callable.alCall !== 'function') return;
    const alias = String(aliasName);
    const match = alias.match(/^__(get|set)__(.+)$/i);
    if (!match) return;

    const kind = match[1].toLowerCase();
    const variableName = String(normalizeAVM1Name(owner, match[2]));
    const pair = specialPair(owner, variableName, true);

    let aliases = specialAliases.get(callable);
    if (!aliases) { aliases = []; specialAliases.set(callable, aliases); }
    let binding = aliases.find(item => item.owner === owner && item.variableName === variableName && item.kind === kind);
    if (!binding) {
      binding = { owner, variableName, kind, lastAccess: 0, pending: false };
      aliases.push(binding);
    }
    binding.lastAccess = ++specialAccessSequence;
    binding.pending = true;
    pair[kind] = { fn: callable, variableName, binding };
    const accessSequence = binding.lastAccess;
    const clearPending = () => {
      if (binding.lastAccess === accessSequence) binding.pending = false;
    };
    if (typeof queueMicrotask === 'function') queueMicrotask(clearPending);
    else Promise.resolve().then(clearPending);

    const proto = Object.getPrototypeOf(callable);
    if (!proto || patchedAVM1CallablePrototypes.has(proto) || typeof proto.alCall !== 'function') return;
    const originalCall = proto.alCall;
    try {
      proto.alCall = function (thisArg, args = []) {
        const candidates = specialAliases.get(this) || [];
        let active = null;
        for (const item of candidates) {
          if (item.pending && (!active || item.lastAccess > active.lastAccess)) active = item;
        }
        if (!active) return originalCall.call(this, thisArg, args);
        active.pending = false;
        const callArgs = Array.isArray(args) ? args.slice() : [];
        if (active.kind === 'set' && callArgs.length) {
          callArgs[0] = lockedValue(active.owner, active.variableName, callArgs[0]);
        }

        const result = originalCall.call(this, thisArg, callArgs);
        const owner = active.owner;
        const variableName = active.variableName;
        const pair = specialPair(owner, variableName);
        const target = specialTarget(owner, variableName, avm1OriginalGet, avm1OriginalPut);
        const observed = active.kind === 'get'
          ? result
          : (pair?.get ? target.get() : (callArgs.length ? callArgs[0] : undefined));
        record({
          runtime: 'AVM1', object: owner, storageKey: variableName, name: variableName,
          value: observed, operation: active.kind === 'get' ? 'read' : 'write',
          source: active.kind === 'get' ? 'AVM1 special __get__ accessor' : 'AVM1 special __set__ accessor',
          getter: target.get, setter: target.set
        });
        return result;
      };
      patchedAVM1CallablePrototypes.add(proto);
    } catch { /* A non-writable callable prototype falls back to normal alGet/alPut hooks. */ }
  }

  function record({ runtime, object, storageKey, name, value, operation, source, trait = null, candidate = false, getter, setter }) {
    if (!PRIMITIVE(value) || !isNameAllowed(name)) return null;
    const id = `${runtime.toLowerCase()}:${objectId(object)}:${String(storageKey)}`;
    let item = records.get(id);
    const created = !item;
    const normalizedName = readableName(name);
    const isCandidateName = candidate || candidateNames.has(normalizedName.toLowerCase());
    if (value === undefined && !isCandidateName) return null;
    if (!item && records.size >= MAX_TRACKED_ROWS && !isCandidateName) return null;
    if (!item) {
      item = {
        row: {
          id,
          path: `${runtime}#${objectId(object)}.${normalizedName}`,
          name: normalizedName,
          type: value === null ? 'null' : typeof value,
          value: display(value),
          rawValue: value,
          source,
          runtime,
          operation,
          accessCount: 0,
          candidate: isCandidateName,
          trait: trait ? { kind: trait.kind, slot: trait.slot, typeName: trait.typeName || null } : null
        },
        getter,
        setter,
        target: null,
        lastSeen: 0
      };
      records.set(id, item);
    }
    item.getter = getter;
    item.setter = setter;
    item.row.value = display(value);
    item.row.rawValue = value;
    item.row.type = value === null ? 'null' : typeof value;
    item.row.operation = operation;
    item.row.source = source;
    item.row.accessCount++;
    item.row.candidate = item.row.candidate || isCandidateName;
    item.row.trait = trait ? { kind: trait.kind, slot: trait.slot, typeName: trait.typeName || null } : item.row.trait;
    item.lastSeen = Date.now();
    if (!item.target) {
      item.target = {
        path: item.row.path,
        name: normalizedName,
        get: () => item.getter(),
        set: next => {
          if (typeof item.setter !== 'function') throw new Error('Thuộc tính không có setter.');
          const applied = lockedValue(object, storageKey, next);
          const result = item.setter(applied);
          let actual = applied;
          try { actual = item.getter(); } catch {}
          record({ runtime, object, storageKey, name: normalizedName, value: actual,
            operation: 'write', source: 'SWF Variable Lab edit', trait,
            getter: item.getter, setter: item.setter });
          return result;
        },
        lock(next) { lockMap(object).set(storageKey, next); },
        unlock() { locks.get(object)?.delete(storageKey); },
        isLocked() { return !!locks.get(object)?.has(storageKey); }
      };
      targets.set(id, item.target);
    }
    if (created && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('swflab:vm-access', { detail: { id, runtime, operation, name: normalizedName, source } }));
    }
    return item;
  }

  function getTrait(owner, mn) {
    try { return owner?.traits?.getTrait?.(mn?.namespaces, mn?.name) || null; }
    catch { return null; }
  }

  function avm2StorageKey(owner, mn) {
    try { return owner.axResolveMultiname(mn); }
    catch {
      try { return mn?.getMangledName?.() || `$Bg${String(mn?.name ?? '')}`; }
      catch { return `$Bg${String(mn?.name ?? '')}`; }
    }
  }

  function traitTarget(owner, mn, trait, key) {
    const slot = Number.isInteger(trait?.slot) ? trait.slot : null;
    const get = () => slot !== null && typeof owner.axGetSlot === 'function'
      ? owner.axGetSlot(slot)
      : owner.axGetProperty(mn);
    const set = next => {
      const finalValue = lockedValue(owner, key, next);
      if (slot !== null && typeof owner.axSetSlot === 'function') return owner.axSetSlot(slot, finalValue);
      return owner.axSetProperty(mn, finalValue, AVM2_SETPROPERTY);
    };
    return { get, set };
  }

  function findDescriptor(owner, key) {
    let current = owner;
    while (current && current !== Object.prototype) {
      let descriptor;
      try { descriptor = Object.getOwnPropertyDescriptor(current, key); } catch { return null; }
      if (descriptor) return { holder: current, descriptor, own: current === owner };
      try { current = Object.getPrototypeOf(current); } catch { return null; }
    }
    return null;
  }

  function armAVM2Field(owner, key, name, trait = null) {
    if (!owner || (typeof owner !== 'object' && typeof owner !== 'function') || !isNameAllowed(name)) return false;
    let keys = armed.get(owner);
    if (!keys) { keys = new Set(); armed.set(owner, keys); }
    if (keys.has(key)) return false;

    const found = findDescriptor(owner, key);
    if (!found) return false;
    const { descriptor, own } = found;
    if (!descriptor.configurable && !own) return false;

    let backingValue;
    let getter = null;
    let setter = null;
    if (Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      backingValue = own ? descriptor.value : owner[key];
      if (!PRIMITIVE(backingValue) || descriptor.writable === false) return false;
      getter = function () { return backingValue; };
      setter = function (next) { backingValue = next; };
    } else {
      if (!descriptor.get && !descriptor.set) return false;
      getter = descriptor.get ? function () { return descriptor.get.call(this); } : null;
      setter = descriptor.set ? function (next) { return descriptor.set.call(this, next); } : null;
    }

    const originalGetter = getter;
    const originalSetter = setter;
    const descriptorConfigurable = own ? descriptor.configurable : true;
    const descriptorEnumerable = descriptor.enumerable;
    try {
      Object.defineProperty(owner, key, {
        configurable: descriptorConfigurable,
        enumerable: descriptorEnumerable,
        get() {
          let value;
          try { value = originalGetter ? originalGetter.call(this) : undefined; } catch { return undefined; }
          if (!depth(owner)) {
            const mnName = readableName(name);
            const traitTargetFunctions = directFieldTarget(owner, key, originalGetter, originalSetter);
            record({ runtime: 'AVM2', object: owner, storageKey: key, name: mnName, value,
              operation: 'read', source: 'AVM2 JIT field accessor', trait,
              getter: traitTargetFunctions.get, setter: traitTargetFunctions.set });
          }
          return value;
        },
        set(next) {
          const finalValue = lockedValue(owner, key, next);
          const before = originalGetter ? (() => { try { return originalGetter.call(this); } catch { return undefined; } })() : undefined;
          if (!originalSetter) return;
          originalSetter.call(this, finalValue);
          if (!depth(owner)) {
            const after = originalGetter ? (() => { try { return originalGetter.call(this); } catch { return finalValue; } })() : finalValue;
            const mnName = readableName(name);
            const traitTargetFunctions = directFieldTarget(owner, key, originalGetter, originalSetter);
            record({ runtime: 'AVM2', object: owner, storageKey: key, name: mnName, value: after,
              operation: 'write', source: 'AVM2 JIT field accessor', trait,
              getter: traitTargetFunctions.get, setter: traitTargetFunctions.set });
          }
          void before;
        }
      });
      keys.add(key);
      return true;
    } catch {
      return false;
    }
  }

  function directFieldTarget(owner, key, originalGetter, originalSetter) {
    return {
      get: () => originalGetter ? originalGetter.call(owner) : owner[key],
      set: next => {
        const finalValue = lockedValue(owner, key, next);
        if (!originalSetter) throw new Error('Trait chỉ đọc hoặc không có setter.');
        return originalSetter.call(owner, finalValue);
      }
    };
  }

  function installAVM1() {
    const proto = AVM1Object?.prototype;
    if (!proto || installed.avm1 || typeof proto.alGet !== 'function' || typeof proto.alPut !== 'function') return;
    const originalGet = proto.alGet;
    const originalPut = proto.alPut;
    avm1OriginalGet = originalGet;
    avm1OriginalPut = originalPut;

    proto.alGet = function (name, ...rest) {
      const value = originalGet.call(this, name, ...rest);
      const key = normalizeAVM1Name(this, name);
      const normalizedName = String(key);
      registerAVM1SpecialAccessor(this, normalizedName, value);
      record({
        runtime: 'AVM1', object: this, storageKey: normalizedName, name: name,
        value, operation: 'read', source: 'AVM1 alGet (GetVariable/GetMember)',
        ...specialTarget(this, normalizedName, originalGet, originalPut)
      });
      return value;
    };

    proto.alPut = function (name, value, ...rest) {
      const key = normalizeAVM1Name(this, name);
      const normalizedName = String(key);
      const finalValue = lockedValue(this, normalizedName, value);
      const result = originalPut.call(this, name, finalValue, ...rest);
      let actual;
      try { actual = originalGet.call(this, name); } catch { actual = finalValue; }
      record({
        runtime: 'AVM1', object: this, storageKey: normalizedName, name,
        value: actual, operation: 'write', source: 'AVM1 alPut (SetVariable/SetMember)',
        ...specialTarget(this, normalizedName, originalGet, originalPut)
      });
      return result;
    };
    installed.avm1 = true;
  }

  function installAVM2() {
    const proto = ASObject?.prototype;
    if (!proto || installed.avm2) return;

    const originalGet = proto.axGetProperty;
    const originalSet = proto.axSetProperty;
    const originalGetSlot = proto.axGetSlot;
    const originalSetSlot = proto.axSetSlot;
    const originalResolve = proto.axResolveMultiname;
    const originalGetPublic = proto.axGetPublicProperty;
    const originalSetPublic = proto.axSetPublicProperty;

    if (typeof originalResolve === 'function') {
      proto.axResolveMultiname = function (mn, ...rest) {
        const key = originalResolve.call(this, mn, ...rest);
        const trait = getTrait(this, mn);
        armAVM2Field(this, key, mn?.name ?? key, trait);
        return key;
      };
    }

    if (typeof originalGet === 'function') {
      proto.axGetProperty = function (mn, ...rest) {
        const key = avm2StorageKey(this, mn);
        const name = mn?.name ?? key;
        const trait = getTrait(this, mn);
        const value = suppress(this, () => originalGet.call(this, mn, ...rest));
        const target = traitTarget(this, mn, trait, key);
        record({ runtime: 'AVM2', object: this, storageKey: key, name, value,
          operation: 'read', source: 'AVM2 axGetProperty / multiname', trait,
          getter: target.get, setter: target.set });
        armAVM2Field(this, key, name, trait);
        return value;
      };
    }

    if (typeof originalSet === 'function') {
      proto.axSetProperty = function (mn, value, bc, ...rest) {
        const key = avm2StorageKey(this, mn);
        const name = mn?.name ?? key;
        const trait = getTrait(this, mn);
        const finalValue = lockedValue(this, key, value);
        const result = suppress(this, () => originalSet.call(this, mn, finalValue, bc, ...rest));
        armAVM2Field(this, key, name, trait);
        let actual = finalValue;
        try { actual = suppress(this, () => originalGet.call(this, mn)); } catch {}
        const target = traitTarget(this, mn, trait, key);
        record({ runtime: 'AVM2', object: this, storageKey: key, name, value: actual,
          operation: 'write', source: 'AVM2 axSetProperty / trait write', trait,
          getter: target.get, setter: target.set });
        return result;
      };
    }

    if (typeof originalGetSlot === 'function') {
      proto.axGetSlot = function (slot, ...rest) {
        const trait = this?.traits?.getSlot?.(slot) || null;
        const key = trait?.multiname?.getMangledName?.() ?? `slot${slot}`;
        const name = trait?.multiname?.name ?? key;
        const value = suppress(this, () => originalGetSlot.call(this, slot, ...rest));
        const mn = trait?.multiname ? {
          name: trait.multiname.name,
          namespaces: trait.multiname.namespaces,
          getMangledName: () => key
        } : null;
        const target = mn ? traitTarget(this, mn, trait, key) : {
          get: () => originalGetSlot.call(this, slot),
          set: next => originalSetSlot.call(this, slot, lockedValue(this, key, next))
        };
        record({ runtime: 'AVM2', object: this, storageKey: key, name, value,
          operation: 'read', source: 'AVM2 axGetSlot / trait slot', trait,
          getter: target.get, setter: target.set });
        armAVM2Field(this, key, name, trait);
        return value;
      };
    }

    if (typeof originalSetSlot === 'function') {
      proto.axSetSlot = function (slot, value, ...rest) {
        const trait = this?.traits?.getSlot?.(slot) || null;
        const key = trait?.multiname?.getMangledName?.() ?? `slot${slot}`;
        const name = trait?.multiname?.name ?? key;
        const finalValue = lockedValue(this, key, value);
        const result = suppress(this, () => originalSetSlot.call(this, slot, finalValue, ...rest));
        armAVM2Field(this, key, name, trait);
        let actual = finalValue;
        try { actual = suppress(this, () => originalGetSlot.call(this, slot)); } catch {}
        const target = {
          get: () => originalGetSlot.call(this, slot),
          set: next => originalSetSlot.call(this, slot, lockedValue(this, key, next))
        };
        record({ runtime: 'AVM2', object: this, storageKey: key, name, value: actual,
          operation: 'write', source: 'AVM2 axSetSlot / trait slot', trait,
          getter: target.get, setter: target.set });
        return result;
      };
    }

    if (typeof originalGetPublic === 'function') {
      proto.axGetPublicProperty = function (name, ...rest) {
        const key = `$Bg${String(name)}`;
        const value = suppress(this, () => originalGetPublic.call(this, name, ...rest));
        const trait = this?.traits?.getTrait?.([], String(name)) || null;
        const target = {
          get: () => originalGetPublic.call(this, name),
          set: next => originalSetPublic.call(this, name, lockedValue(this, key, next))
        };
        record({ runtime: 'AVM2', object: this, storageKey: key, name, value,
          operation: 'read', source: 'AVM2 axGetPublicProperty', trait,
          getter: target.get, setter: target.set });
        armAVM2Field(this, key, name, trait);
        return value;
      };
    }

    if (typeof originalSetPublic === 'function') {
      proto.axSetPublicProperty = function (name, value, ...rest) {
        const key = `$Bg${String(name)}`;
        const finalValue = lockedValue(this, key, value);
        const result = suppress(this, () => originalSetPublic.call(this, name, finalValue, ...rest));
        const trait = this?.traits?.getTrait?.([], String(name)) || null;
        armAVM2Field(this, key, name, trait);
        let actual = finalValue;
        try { actual = suppress(this, () => originalGetPublic.call(this, name)); } catch {}
        const target = {
          get: () => originalGetPublic.call(this, name),
          set: next => originalSetPublic.call(this, name, lockedValue(this, key, next))
        };
        record({ runtime: 'AVM2', object: this, storageKey: key, name, value: actual,
          operation: 'write', source: 'AVM2 axSetPublicProperty', trait,
          getter: target.get, setter: target.set });
        return result;
      };
    }

    installed.avm2 = true;
  }

  function instrumentObjects(objects = []) {
    let armedCount = 0;
    for (const object of objects) {
      if (!object || (typeof object !== 'object' && typeof object !== 'function')) continue;
      if (typeof object.axResolveMultiname !== 'function' || !object.traits) continue;

      let traits = [];
      try { traits = object.traits.getTraitsList?.() || []; } catch {}
      for (const trait of traits) {
        const mn = trait?.multiname;
        if (!mn) continue;
        let key;
        try { key = mn.getMangledName(); } catch { continue; }
        const name = mn.name ?? readableName(key);
        const prior = findDescriptor(object, key);
        const priorIsPrimitiveData = !!prior && Object.prototype.hasOwnProperty.call(prior.descriptor, 'value') && PRIMITIVE(prior.descriptor.value);
        if (armAVM2Field(object, key, name, trait)) armedCount++;
        if (priorIsPrimitiveData) {
          let value;
          try { value = object[key]; } catch { continue; }
          const target = traitTarget(object, mn, trait, key);
          record({ runtime: 'AVM2', object, storageKey: key, name, value,
            operation: 'snapshot', source: 'AVM2 trait slot snapshot', trait,
            getter: target.get, setter: target.set });
        }
      }

      let ownKeys = [];
      try { ownKeys = Object.keys(object); } catch {}
      for (const key of ownKeys) {
        if (!key.startsWith('$Bg')) continue;
        const name = readableName(key);
        if (!isNameAllowed(name)) continue;
        const prior = findDescriptor(object, key);
        const priorIsPrimitiveData = !!prior && Object.prototype.hasOwnProperty.call(prior.descriptor, 'value') && PRIMITIVE(prior.descriptor.value);
        if (armAVM2Field(object, key, name, null)) armedCount++;
        if (priorIsPrimitiveData) {
          let value;
          try { value = object[key]; } catch { continue; }
          const target = directFieldTarget(object, key, () => object[key], next => { object[key] = next; });
          record({ runtime: 'AVM2', object, storageKey: key, name, value,
            operation: 'snapshot', source: 'AVM2 dynamic field snapshot',
            getter: target.get, setter: target.set });
        }
      }
    }
    return armedCount;
  }

  function setCandidates(names = []) {
    candidateNames = new Set(names.map(name => String(name).toLowerCase()));
  }

  function getRows() {
    return [...records.values()]
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .map(item => ({ ...item.row, target: item.target }));
  }

  function getTargets() { return new Map(targets); }

  function reset() {
    records.clear();
    targets.clear();
    locks = new WeakMap();
    candidateNames.clear();
  }

  function status() {
    return {
      avm1: installed.avm1,
      avm2: installed.avm2,
      tracked: records.size,
      avm2FastTraitChecksDisabled: avm2Settings ? {
        getCall: avm2Settings.CHEK_TRAIT_GET_CALL === false,
        findProp: avm2Settings.CHEK_TRAIT_FIND_PROP === false,
        set: avm2Settings.CHEK_TRAIT_SET === false
      } : null,
      errors: [...installed.errors]
    };
  }

  try { installAVM1(); } catch (error) { installed.errors.push(`AVM1: ${error?.message || error}`); }
  try { installAVM2(); } catch (error) { installed.errors.push(`AVM2: ${error?.message || error}`); }

  return { setCandidates, getRows, getTargets, instrumentObjects, reset, status };
}
