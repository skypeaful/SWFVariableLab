const SKIP_KEYS = new Set([
  'constructor','prototype','__proto__','parent','_parent','children','_children','stage','_stage',
  'view','renderer','partition','graphics','geometry','material','texture','bitmap','assets','resources',
  'listeners','_listeners','events','_events','callbacks','_callbacks','canvas','container','element',
  'window','document','ownerDocument','style','classList','buffer','byteLength','byteOffset','length'
]);
const RESERVED = new Set([
  '_ownProperties','_avm1Context','_prototype','_eventObserver','adaptee','scriptRefsToChilds',
  'id','name','type','visible','alpha','x','y','z','rotation','rotationX','rotationY','scaleX','scaleY',
  'width','height','index','parentId','assetType','tabIndex','mouseEnabled','mouseChildren','blendMode',
  'filters','cacheAsBitmap','currentFrame','totalFrames','frameRate','stageWidth','stageHeight'
]);
const KEY_RE = /^[A-Za-z_$][A-Za-z0-9_$]{0,95}$/;
const isPrimitive = v => v === null || ['string','number','boolean','bigint'].includes(typeof v);
const isTraversable = v => v && typeof v === 'object' && !(v instanceof Date) && !(v instanceof RegExp) &&
  !(v instanceof ArrayBuffer) && !ArrayBuffer.isView(v) && !(v instanceof Promise);

function displayValue(value) {
  if (typeof value === 'string') return value.length > 180 ? `${value.slice(0, 177)}…` : value;
  if (typeof value === 'bigint') return `${value}n`;
  if (value === null) return 'null';
  return String(value);
}

/**
 * Bounded reflection of AwayFL's in-page runtime. This is intentionally a
 * debugger-style object graph scan, not a claim that every AVM local/private
 * trait can be enumerated or mutated.
 */
export function scanRuntime(player, options = {}) {
<<<<<<< HEAD
  const maxNodes = options.maxNodes ?? 12000;
  const maxDepth = options.maxDepth ?? 8;
  const maxRows = options.maxRows ?? 12000;
  const roots = [
    ['player', player],
    ['player.root', player?.root],
    ['player._avmHandler', player?._avmHandler],
    ['window._AWAY_DEBUG_PLAYER_', window._AWAY_DEBUG_PLAYER_],
    ['window._AWAY_DEBUG_STORAGE', window._AWAY_DEBUG_STORAGE]
=======
  const maxNodes = options.maxNodes ?? 2500;
  const maxDepth = options.maxDepth ?? 5;
  const maxRows = options.maxRows ?? 1800;
  const roots = [
    ['player', player],
    ['player.root', player?.root],
    ['player._avmHandler', player?._avmHandler]
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
  ].filter(([, value]) => isTraversable(value));
  const queue = roots.map(([path, value]) => ({ path, value, depth: 0 }));
  const seen = new WeakSet();
  const rows = [];
  const targets = new Map();
<<<<<<< HEAD
  const objects = [];
  let visited = 0;
=======
  let visited = 0;
  let cursor = 0;
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)

  const addRow = (path, key, value, source, getter, setter) => {
    if (rows.length >= maxRows) return;
    const id = path;
    rows.push({
      id, path, name: String(key), type: value === null ? 'null' : typeof value,
      value: displayValue(value), rawValue: value, source
    });
    targets.set(id, { get: getter, set: setter, path, name: String(key) });
  };

<<<<<<< HEAD
  while (queue.length && visited < maxNodes && rows.length < maxRows) {
    const item = queue.shift();
    const obj = item.value;
    if (!isTraversable(obj) || seen.has(obj) || item.depth > maxDepth) continue;
    seen.add(obj); visited++;
    objects.push(obj);
=======
  while (cursor < queue.length && visited < maxNodes && rows.length < maxRows) {
    const item = queue[cursor++];
    const obj = item.value;
    if (!isTraversable(obj) || seen.has(obj) || item.depth > maxDepth) continue;
    seen.add(obj); visited++;
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)

    if (obj instanceof Map) {
      let count = 0;
      for (const [key, value] of obj.entries()) {
<<<<<<< HEAD
        if (count++ >= 250) break;
=======
        if (count++ >= 100) break;
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
        const path = `${item.path}.<Map>[${JSON.stringify(String(key))}]`;
        if (isPrimitive(value) && KEY_RE.test(String(key)) && !RESERVED.has(String(key))) {
          addRow(path, key, value, 'Map', () => obj.get(key), next => obj.set(key, next));
        } else if (isTraversable(value)) {
          queue.push({ path, value, depth: item.depth + 1 });
        }
      }
      continue;
    }

    if (obj instanceof Set) {
      let count = 0;
      for (const value of obj.values()) {
<<<<<<< HEAD
        if (count++ >= 120) break;
=======
        if (count++ >= 60) break;
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
        if (isTraversable(value)) queue.push({ path: `${item.path}.<Set>[${count - 1}]`, value, depth: item.depth + 1 });
      }
      continue;
    }

    let ownKeys;
    try { ownKeys = Object.getOwnPropertyNames(obj); } catch { continue; }
<<<<<<< HEAD
    if (ownKeys.length > 1500) ownKeys = ownKeys.slice(0, 1500);
=======
    if (ownKeys.length > 600) ownKeys = ownKeys.slice(0, 600);
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
    for (const key of ownKeys) {
      if (SKIP_KEYS.has(key) || key.startsWith('__') || key === '_children') continue;
      let desc;
      try { desc = Object.getOwnPropertyDescriptor(obj, key); } catch { continue; }
      if (!desc || !Object.prototype.hasOwnProperty.call(desc, 'value')) continue; // Never invoke getters.
      const value = desc.value;
      const path = Array.isArray(obj)
        ? `${item.path}[${key}]`
        : `${item.path}.${key}`;
      if (isPrimitive(value)) {
        const displayKey = key.startsWith('$Bg') ? key.slice(3) : key;
        if (KEY_RE.test(displayKey) && !RESERVED.has(displayKey) && !displayKey.startsWith('_') && displayKey.length <= 96) {
          addRow(path, displayKey, value, item.path, () => obj[key], next => { obj[key] = next; });
        }
      } else if (isTraversable(value) && item.depth < maxDepth) {
        // Avoid traversing large media/rendering collections; keep runtime scopes and objects.
        if ((Array.isArray(value) && value.length > 1000) || value instanceof Set) continue;
        queue.push({ path, value, depth: item.depth + 1 });
      }
    }

    // Display-list children are stored outside ordinary enumerable fields in AwayJS.
    // Walk them explicitly with strict bounds so timeline MovieClips can be inspected.
    try {
      const childDesc = Object.getOwnPropertyDescriptor(obj, '_children');
      const children = childDesc && Object.prototype.hasOwnProperty.call(childDesc, 'value') ? childDesc.value : null;
      if (Array.isArray(children)) {
<<<<<<< HEAD
        for (let i = 0; i < Math.min(children.length, 120); i++) {
=======
        for (let i = 0; i < Math.min(children.length, 40); i++) {
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
          if (isTraversable(children[i])) {
            queue.push({ path: `${item.path}._children[${i}]`, value: children[i], depth: item.depth + 1 });
          }
        }
      }
    } catch { /* private or guarded child list */ }

    // Inspect a few custom prototype data fields as well (AS3 traits can live off the instance).
    let proto = null;
    try { proto = Object.getPrototypeOf(obj); } catch {}
    if (proto && proto !== Object.prototype && proto !== Array.prototype) {
      let protoKeys = [];
      try { protoKeys = Object.getOwnPropertyNames(proto); } catch {}
<<<<<<< HEAD
      for (const key of protoKeys.slice(0, 80)) {
=======
      for (const key of protoKeys.slice(0, 40)) {
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
        if (SKIP_KEYS.has(key) || key.startsWith('_') || RESERVED.has(key)) continue;
        let desc;
        try { desc = Object.getOwnPropertyDescriptor(proto, key); } catch { continue; }
        if (!desc || !Object.prototype.hasOwnProperty.call(desc, 'value') || typeof desc.value === 'function') continue;
<<<<<<< HEAD
        let value;
        try { value = obj[key]; } catch { continue; }
=======
        // Use the descriptor value for the snapshot; never invoke a possible
        // instance getter while reflecting over prototype data properties.
        const value = desc.value;
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
        if (isPrimitive(value) && KEY_RE.test(key)) {
          addRow(`${item.path}.[[prototype]].${key}`, key, value, `${item.path} prototype`, () => obj[key], next => { obj[key] = next; });
        }
      }
    }
  }

<<<<<<< HEAD
  return { rows, targets, objects, visited, truncated: queue.length > 0 || visited >= maxNodes || rows.length >= maxRows };
=======
  return { rows, targets, visited, truncated: cursor < queue.length || visited >= maxNodes || rows.length >= maxRows };
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
}

export function coerceEditedValue(text, oldValue) {
  if (typeof oldValue === 'number') {
    const n = Number(text);
    if (!Number.isFinite(n)) throw new Error('Giá trị số không hợp lệ.');
    return n;
  }
  if (typeof oldValue === 'boolean') {
    const v = String(text).trim().toLowerCase();
    if (['true','1','yes','on'].includes(v)) return true;
    if (['false','0','no','off'].includes(v)) return false;
    throw new Error('Boolean chỉ nhận true/false.');
  }
  if (typeof oldValue === 'bigint') {
    try { return BigInt(text); } catch { throw new Error('BigInt không hợp lệ.'); }
  }
  if (oldValue === null) {
    const v = String(text).trim();
    if (v === 'null') return null;
    const n = Number(v);
    return Number.isFinite(n) && v !== '' ? n : v;
  }
  return String(text);
}

export function getAwayDebug() {
  const debug = window._AWAY_DEBUG_PLAYER_;
  return debug && typeof debug._setRAFState === 'function' ? debug : null;
}
