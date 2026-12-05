const SKIP_KEYS = new Set([
  'constructor','prototype','__proto__','parent','_parent',
  'view','_view','renderer','_renderer','partition','_partition','graphics','_graphics',
  'geometry','_geometry','material','_material','texture','_texture','bitmap','assets','resources',
  'listeners','_listeners','events','_events','callbacks','_callbacks','canvas','container','element',
  'window','document','ownerDocument','style','classList','buffer','byteLength','byteOffset','length',
  '_projection','projection','_viewFrustum','_frustum','_matrix3D','_concatenatedMatrix3D',
  '_inverseConcatenatedMatrix3D','_colorTransform','_bounds','_natives','builtins','_builtins',
  '_factory','_mouseManager','_touchManager','_soundManager','_audioContext','_loader','_avmStage'
]);

const RESERVED = new Set([
  'id','name','type','visible','alpha','x','y','z','rotation','rotationX','rotationY','scaleX','scaleY',
  'width','height','index','parentId','assetType','tabIndex','mouseEnabled','mouseChildren','blendMode',
  'filters','cacheAsBitmap','currentFrame','totalFrames','frameRate','stageWidth','stageHeight',
  'loaderInfo','root','stage','transform','soundTransform','opaqueBackground','scrollRect',
  'valueOf','toString','hasOwnProperty','DOWN','UP','LEFT','RIGHT','END','HOME','SPACE','ENTER','TAB'
]);

const KEY_RE = /^[A-Za-z][A-Za-z0-9_$]{0,63}$/;
const isPrimitive = v => v === null || ['string','number','boolean','bigint'].includes(typeof v);
const isTraversable = v => v && typeof v === 'object' && !(v instanceof Date) && !(v instanceof RegExp) &&
  !(v instanceof ArrayBuffer) && !ArrayBuffer.isView(v) && !(v instanceof Promise);

function displayValue(value) {
  if (typeof value === 'string') return value.length > 120 ? `${value.slice(0, 117)}…` : value;
  if (typeof value === 'bigint') return `${value}n`;
  if (value === null) return 'null';
  return String(value);
}

export function scanRuntime(player, options = {}) {
  const maxNodes = options.maxNodes ?? 2000;
  const maxDepth = options.maxDepth ?? 8;
  const maxRows = options.maxRows ?? 300;

  const candidateLower = new Set(
    [...(options.candidates || [])].map(s => String(s).toLowerCase())
  );

  // Lấy trực tiếp AVM1Context và _level0 (nơi chứa toàn bộ biến game AVM1)
  const avm1Context =
    player?._avmHandler?._factory?.avm1Context ||
    player?._avmHandler?.avm1Context ||
    player?.avm1Context ||
    null;

  const roots = [];
  if (avm1Context?.levels && typeof avm1Context.levels === 'object') {
    for (const lvl of Object.keys(avm1Context.levels)) {
      roots.push([`_level${lvl}`, avm1Context.levels[lvl]]);
    }
  }
  if (avm1Context?.root) roots.push(['avm1.root', avm1Context.root]);
  if (avm1Context?.globals) roots.push(['avm1.globals', avm1Context.globals]);
  if (player?.root?._adapter || player?.root?.adapter) {
    roots.push(['root.adapter', player.root._adapter || player.root.adapter]);
  }
  if (player?.root) roots.push(['root', player.root]);
  if (player?._avmHandler) roots.push(['avm', player._avmHandler]);

  const queue = roots
    .filter(([, value]) => isTraversable(value))
    .map(([path, value]) => ({ path, value, depth: 0 }));

  const seen = new WeakSet();
  const seenNames = new Set();
  const rows = [];
  const targets = new Map();
  let visited = 0;
  let cursor = 0;

  const addRow = (path, key, value, source, getter, setter) => {
    if (rows.length >= maxRows) return;
    const lower = String(key).toLowerCase();
    if (seenNames.has(lower)) return;
    seenNames.add(lower);

    const id = path;
    rows.push({
      id, path, name: String(key),
      type: value === null ? 'null' : typeof value,
      value: displayValue(value),
      rawValue: value,
      source
    });
    targets.set(id, { get: getter, set: setter, path, name: String(key) });
  };

  while (cursor < queue.length && visited < maxNodes && rows.length < maxRows) {
    const item = queue[cursor++];
    const obj = item.value;
    if (!isTraversable(obj) || seen.has(obj) || item.depth > maxDepth) continue;
    seen.add(obj);
    visited++;

    // 1. Đọc biến AVM1 trong _ownProperties (hỗ trợ cả Object và Map)
    let ownPropsDesc;
    try { ownPropsDesc = Object.getOwnPropertyDescriptor(obj, '_ownProperties'); } catch {}
    const bag = ownPropsDesc && Object.prototype.hasOwnProperty.call(ownPropsDesc, 'value') ? ownPropsDesc.value : null;
    if (bag && typeof bag === 'object') {
      const entries = bag instanceof Map ? [...bag.entries()] : Object.entries(bag);
      for (const [rawKey, propDesc] of entries) {
        const key = String(rawKey).startsWith('$Bg') ? String(rawKey).slice(3) : String(rawKey);
        if (!KEY_RE.test(key) || RESERVED.has(key)) continue;
        if (candidateLower.size > 0 && !candidateLower.has(key.toLowerCase())) continue;

        const hasValueField = propDesc && typeof propDesc === 'object' && Object.prototype.hasOwnProperty.call(propDesc, 'value');
        const val = hasValueField ? propDesc.value : propDesc;

        if (isPrimitive(val)) {
          addRow(
            `${item.path}.${key}`, key, val, 'AVM1',
            () => {
              const cur = bag instanceof Map ? bag.get(rawKey) : bag[rawKey];
              return (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, 'value')) ? cur.value : cur;
            },
            next => {
              const cur = bag instanceof Map ? bag.get(rawKey) : bag[rawKey];
              if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, 'value')) {
                cur.value = next;
              } else if (bag instanceof Map) {
                bag.set(rawKey, next);
              } else {
                bag[rawKey] = next;
              }
            }
          );
        } else if (isTraversable(val) && item.depth < maxDepth) {
          queue.push({ path: `${item.path}.${key}`, value: val, depth: item.depth + 1 });
        }
      }
    }

    // 2. Duyệt Map thông thường nếu có
    if (obj instanceof Map) {
      let count = 0;
      for (const [k, v] of obj.entries()) {
        if (count++ >= 80) break;
        const key = String(k);
        if (isPrimitive(v)) {
          if (!KEY_RE.test(key) || RESERVED.has(key)) continue;
          if (candidateLower.size > 0 && !candidateLower.has(key.toLowerCase())) continue;
          addRow(`${item.path}[${key}]`, key, v, 'Map', () => obj.get(k), next => obj.set(k, next));
        } else if (isTraversable(v) && item.depth < maxDepth) {
          queue.push({ path: `${item.path}[${key}]`, value: v, depth: item.depth + 1 });
        }
      }
      continue;
    }

    // 3. Duyệt thuộc tính own data (không gọi getter)
    let ownKeys;
    try { ownKeys = Object.getOwnPropertyNames(obj); } catch { continue; }
    if (ownKeys.length > 400) ownKeys = ownKeys.slice(0, 400);

    for (const key of ownKeys) {
      if (SKIP_KEYS.has(key) || key === '_ownProperties') continue;

      let desc;
      try { desc = Object.getOwnPropertyDescriptor(obj, key); } catch { continue; }
      if (!desc || !Object.prototype.hasOwnProperty.call(desc, 'value')) continue;

      const value = desc.value;
      const isInternal = key.startsWith('_');
      const displayKey = key.startsWith('$Bg') ? key.slice(3) : key;

      if (isPrimitive(value)) {
        if (isInternal) continue;
        if (!KEY_RE.test(displayKey) || RESERVED.has(displayKey)) continue;
        if (candidateLower.size > 0 && !candidateLower.has(displayKey.toLowerCase())) continue;

        const path = `${item.path}.${displayKey}`;
        addRow(path, displayKey, value, item.path, () => obj[key], next => { obj[key] = next; });
      } else if (isTraversable(value) && item.depth < maxDepth) {
        if (Array.isArray(value)) {
          for (let i = 0; i < Math.min(value.length, 40); i++) {
            if (isTraversable(value[i])) {
              queue.push({ path: `${item.path}.${key}[${i}]`, value: value[i], depth: item.depth + 1 });
            }
          }
        } else {
          queue.push({ path: `${item.path}.${key}`, value, depth: item.depth + 1 });
        }
      }
    }
  }

  return { rows, targets, visited, truncated: cursor < queue.length || visited >= maxNodes || rows.length >= maxRows };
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
