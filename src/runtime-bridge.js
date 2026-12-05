const SKIP_KEYS = new Set([
  'constructor','prototype','__proto__','parent','_parent','children','_children','stage','_stage',
  'view','renderer','partition','graphics','geometry','material','texture','bitmap','assets','resources',
  'listeners','_listeners','events','_events','callbacks','_callbacks','canvas','container','element',
  'window','document','ownerDocument','style','classList','buffer','byteLength','byteOffset','length'
]);

const RESERVED = new Set([
  'id','name','type','visible','alpha','x','y','z','rotation','rotationX','rotationY','scaleX','scaleY',
  'width','height','index','parentId','assetType','tabIndex','mouseEnabled','mouseChildren','blendMode',
  'filters','cacheAsBitmap','currentFrame','totalFrames','frameRate','stageWidth','stageHeight',
  'loaderInfo','root','stage','transform','soundTransform','opaqueBackground','scrollRect'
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

/**
 * Quét gọn kiểu SWFMoney: chỉ lấy biến game trên root/AVM scope,
 * ưu tiên khớp với tên biến trích xuất từ bytecode SWF để không bị rác.
 */
export function scanRuntime(player, options = {}) {
  const maxNodes = options.maxNodes ?? 800;
  const maxDepth = options.maxDepth ?? 4;
  const maxRows = options.maxRows ?? 200;
  const candidateSet = options.candidates instanceof Set
    ? options.candidates
    : new Set((options.candidates || []).map(String));

  const roots = [
    ['root', player?.root],
    ['avm', player?._avmHandler]
  ].filter(([, value]) => isTraversable(value));

  const queue = roots.map(([path, value]) => ({ path, value, depth: 0 }));
  const seen = new WeakSet();
  const seenNames = new Set();
  const rows = [];
  const targets = new Map();
  let visited = 0;
  let cursor = 0;

  const addRow = (path, key, value, source, getter, setter) => {
    if (rows.length >= maxRows) return;
    if (seenNames.has(key)) return;
    seenNames.add(key);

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

    // AVM1 _ownProperties (nơi AwayFL lưu biến ActionScript 1/2)
    if (obj._ownProperties && typeof obj._ownProperties === 'object') {
      const bag = obj._ownProperties;
      for (const rawKey of Object.keys(bag)) {
        const key = rawKey.startsWith('$Bg') ? rawKey.slice(3) : rawKey;
        if (!KEY_RE.test(key) || RESERVED.has(key)) continue;
        if (candidateSet.size > 0 && !candidateSet.has(key)) continue;

        const propDesc = bag[rawKey];
        const val = propDesc && 'value' in propDesc ? propDesc.value : undefined;
        if (isPrimitive(val)) {
          addRow(
            `${item.path}.${key}`, key, val, 'AVM1',
            () => bag[rawKey]?.value,
            next => { if (bag[rawKey]) bag[rawKey].value = next; }
          );
        }
      }
    }

    let ownKeys;
    try { ownKeys = Object.getOwnPropertyNames(obj); } catch { continue; }
    if (ownKeys.length > 300) ownKeys = ownKeys.slice(0, 300);

    for (const key of ownKeys) {
      if (SKIP_KEYS.has(key) || key.startsWith('_')) continue;
      let desc;
      try { desc = Object.getOwnPropertyDescriptor(obj, key); } catch { continue; }
      if (!desc || !Object.prototype.hasOwnProperty.call(desc, 'value')) continue;

      const value = desc.value;
      const displayKey = key.startsWith('$Bg') ? key.slice(3) : key;

      if (isPrimitive(value)) {
        if (!KEY_RE.test(displayKey) || RESERVED.has(displayKey)) continue;
        if (candidateSet.size > 0 && !candidateSet.has(displayKey)) continue;

        const path = `${item.path}.${displayKey}`;
        addRow(path, displayKey, value, item.path, () => obj[key], next => { obj[key] = next; });
      } else if (isTraversable(value) && item.depth < maxDepth) {
        if (Array.isArray(value) && value.length > 200) continue;
        queue.push({ path: `${item.path}.${key}`, value, depth: item.depth + 1 });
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
