const SKIP_KEYS = new Set([
  'constructor','prototype','__proto__','parent','_parent',
  'view','_view','renderer','_renderer','partition','_partition','graphics','_graphics',
  'geometry','_geometry','material','_material','texture','_texture','bitmap','assets','resources',
  'listeners','_listeners','events','_events','callbacks','_callbacks','canvas','container','element',
  'window','document','ownerDocument','style','classList','buffer','byteLength','byteOffset','length',
  '_projection','projection','_viewFrustum','_frustum','_matrix3D','_concatenatedMatrix3D',
  '_inverseConcatenatedMatrix3D','_colorTransform','_bounds','_natives','builtins','_builtins',
  '_mouseManager','_touchManager','_soundManager','_audioContext','_loader'
]);

const RESERVED = new Set([
  'id','name','type','visible','alpha','x','y','z','rotation','rotationX','rotationY','scaleX','scaleY',
  'width','height','index','parentId','assetType','tabIndex','mouseEnabled','mouseChildren','blendMode',
  'filters','cacheAsBitmap','currentFrame','totalFrames','frameRate','stageWidth','stageHeight',
  'loaderInfo','root','stage','transform','soundTransform','opaqueBackground','scrollRect',
  'valueOf','toString','hasOwnProperty','DOWN','UP','LEFT','RIGHT','END','HOME','SPACE','ENTER','TAB',
  '$version'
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
 * Tìm nhanh AVM1Context của AwayFL (không duyệt vào nhánh đồ họa).
 */
function findAVM1Context(player) {
  const direct =
    player?._avmHandler?._factory?.avm1Context ||
    player?._avmHandler?.avm1Context ||
    player?._avmStage?._avm1Context ||
    player?.avm1Context ||
    null;
  if (direct && (typeof direct.resolveLevel === 'function' || typeof direct.resolveTarget === 'function')) {
    return direct;
  }

  const queue = [player?._avmHandler, player?.root, player].filter(isTraversable);
  const seen = new WeakSet();
  let cursor = 0;
  let steps = 0;

  while (cursor < queue.length && steps < 250) {
    const obj = queue[cursor++];
    if (!isTraversable(obj) || seen.has(obj)) continue;
    seen.add(obj);
    steps++;

    if (typeof obj.resolveLevel === 'function' || typeof obj.resolveTarget === 'function') {
      return obj;
    }

    let keys;
    try { keys = Object.getOwnPropertyNames(obj); } catch { continue; }
    for (const key of keys) {
      if (SKIP_KEYS.has(key)) continue;
      let desc;
      try { desc = Object.getOwnPropertyDescriptor(obj, key); } catch { continue; }
      if (!desc || !Object.prototype.hasOwnProperty.call(desc, 'value')) continue;
      const val = desc.value;
      if (isTraversable(val) && !Array.isArray(val)) queue.push(val);
    }
  }
  return null;
}

/**
 * Cơ chế SWFMoney: dùng danh sách biến trích từ bytecode SWF để hỏi thẳng
 * AVM1 _level0 bằng alGet/alPut (tương đương GetVariable/SetVariable của Flash).
 */
export function scanRuntime(player, options = {}) {
  const maxNodes = options.maxNodes ?? 1500;
  const maxDepth = options.maxDepth ?? 6;
  const maxRows = options.maxRows ?? 300;
  const candidates = [...(options.candidates || [])].map(String);

  const rows = [];
  const targets = new Map();
  const seenNames = new Set();
  let visited = 0;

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

  // --- NHÁNH 1: SWFMoney Mode cho AVM1 (hỏi trực tiếp _level0 bằng alGet/alPut) ---
  const avm1Context = findAVM1Context(player);
  if (avm1Context) {
    const scopes = [];
    const seenScopes = new WeakSet();
    const pushScope = (label, obj) => {
      if (isTraversable(obj) && typeof obj.alGet === 'function' && typeof obj.alPut === 'function' && !seenScopes.has(obj)) {
        seenScopes.add(obj);
        scopes.push([label, obj]);
      }
    };

    try { pushScope('_level0', avm1Context.resolveLevel?.(0)); } catch {}
    try { pushScope('_root', avm1Context.resolveTarget?.('/')); } catch {}
    try { pushScope('_root', avm1Context.resolveTarget?.('_root')); } catch {}
    if (avm1Context.globals) pushScope('_global', avm1Context.globals);

    // 1a. Hỏi thẳng từng biến ứng viên từ bytecode SWF (giống FlashPlayer.GetVariable)
    for (const [label, scope] of scopes) {
      visited++;
      for (const name of candidates) {
        if (rows.length >= maxRows) break;
        if (!KEY_RE.test(name) || RESERVED.has(name) || name.startsWith('_')) continue;
        let val;
        try { val = scope.alGet(name); } catch { continue; }
        if (val !== undefined && isPrimitive(val)) {
          addRow(
            `${label}.${name}`, name, val, 'AVM1',
            () => scope.alGet(name),
            next => scope.alPut(name, next)
          );
        }
      }

      // 1b. Quét thêm các biến tự có trên _level0 (phòng trường hợp biến tạo động)
      let ownKeys = [];
      try {
        if (typeof scope.alGetOwnPropertiesKeys === 'function') {
          ownKeys = scope.alGetOwnPropertiesKeys();
        }
      } catch {}
      for (const rawKey of ownKeys) {
        if (rows.length >= maxRows) break;
        const key = String(rawKey);
        if (!KEY_RE.test(key) || RESERVED.has(key) || key.startsWith('_')) continue;
        let val;
        try { val = scope.alGet(rawKey); } catch { continue; }
        if (val !== undefined && isPrimitive(val)) {
          addRow(
            `${label}.${key}`, key, val, 'AVM1',
            () => scope.alGet(rawKey),
            next => scope.alPut(rawKey, next)
          );
        }
      }
    }

    if (rows.length > 0) {
      return { rows, targets, visited, truncated: rows.length >= maxRows };
    }
  }

  // --- NHÁNH 2: Fallback cho AVM2 / object JS thông thường (và unit test) ---
  const roots = [
    ['root', player?.root],
    ['avm', player?._avmHandler]
  ].filter(([, value]) => isTraversable(value));

  const queue = roots.map(([path, value]) => ({ path, value, depth: 0 }));
  const seen = new WeakSet();
  let cursor = 0;

  while (cursor < queue.length && visited < maxNodes && rows.length < maxRows) {
    const item = queue[cursor++];
    const obj = item.value;
    if (!isTraversable(obj) || seen.has(obj) || item.depth > maxDepth) continue;
    seen.add(obj);
    visited++;

    let ownKeys;
    try { ownKeys = Object.getOwnPropertyNames(obj); } catch { continue; }
    if (ownKeys.length > 400) ownKeys = ownKeys.slice(0, 400);

    for (const key of ownKeys) {
      if (SKIP_KEYS.has(key) || key.startsWith('_')) continue;
      let desc;
      try { desc = Object.getOwnPropertyDescriptor(obj, key); } catch { continue; }
      if (!desc || !Object.prototype.hasOwnProperty.call(desc, 'value')) continue;

      const value = desc.value;
      const displayKey = key.startsWith('$Bg') ? key.slice(3) : key;

      if (isPrimitive(value)) {
        if (!KEY_RE.test(displayKey) || RESERVED.has(displayKey)) continue;
        addRow(`${item.path}.${displayKey}`, displayKey, value, item.path, () => obj[key], next => { obj[key] = next; });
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
