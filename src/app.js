import './style.css';
import './main.ts';
import { inspectSwf } from './swf-parser.js';
import { scanRuntime, findAVM1Context, coerceEditedValue, getAwayDebug } from './runtime-bridge.js';

const APP_VERSION = 'v2.2';
const $ = id => document.getElementById(id);
const state = {
  file: null,
  analysis: null,
  player: null,
  runtimeRows: [],
  targets: new Map(),
  locks: new Map(),
  runtimeTimer: null,
  lockTimer: null,
  paused: false,
  profilePending: [],
  manualPaths: new Set()
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function nowTime() {
  return new Date().toLocaleTimeString('vi-VN', { hour12: false });
}
function log(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `log-entry ${type === 'warn' ? 'warn' : type === 'error' ? 'error' : ''}`;
  el.innerHTML = `<span class="time">${nowTime()}</span><span>${escapeHtml(message)}</span>`;
  $('logList').prepend(el);
  $('logCount').textContent = `${$('logList').children.length} sự kiện`;
  while ($('logList').children.length > 100) $('logList').lastElementChild.remove();
}
function setStatus(message, runtime = null) {
  $('bottomStatus').textContent = message;
  if (runtime) $('runtimeStatus').textContent = runtime;
}
function setPlayerMessage(message) { $('playerMessage').textContent = message; }

function setMetadata(info) {
  $('metaFormat').textContent = info.signature;
  $('metaVersion').textContent = `SWF ${info.version}`;
  $('metaStage').textContent = `${Math.round(info.width)} × ${Math.round(info.height)}`;
  $('metaRate').textContent = `${info.frameRate.toFixed(2)} fps`;
  $('fileSummary').textContent = `${info.fileName} · ${(info.actualLength / 1024).toFixed(1)} KB · ${info.frameCount} frames`;
}

function renderCandidates() {
  const info = state.analysis;
  const list = $('candidateList');
  $('candidateCount').textContent = info ? info.variables.length : 0;
  if (!info || !info.variables.length) {
    list.innerHTML = '<div class="empty-cell">Không tìm thấy tên biến ứng viên.</div>';
    return;
  }
  list.innerHTML = info.variables.map(item => `
    <button class="candidate-chip" data-candidate="${escapeHtml(item.name)}" title="${escapeHtml(item.source)}">
      <span>${escapeHtml(item.name)}</span><small>${escapeHtml(item.source.split(',')[0])}</small>
    </button>`).join('');
  list.querySelectorAll('[data-candidate]').forEach(button => button.addEventListener('click', () => locateCandidate(button.dataset.candidate)));
}

function currentFilterRows() {
  const q = $('searchInput').value.trim().toLowerCase();
  const sourceFilter = $('sourceFilter').value;
  const locks = state.locks;
  return state.runtimeRows.filter(row => {
    const isLocked = locks.has(row.id);
    if (sourceFilter === 'locked' && !isLocked) return false;
    if (sourceFilter === 'candidate' && !row.candidate && !state.analysis?.variables.some(v => v.name.toLowerCase() === row.name.toLowerCase())) return false;
    if (sourceFilter === 'runtime' && !row.source) return false;
    if (q && !`${row.name} ${row.path} ${row.value}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function renderRuntimeRows() {
  const tbody = $('variableRows');
  const rows = currentFilterRows();
  $('liveCount').textContent = state.runtimeRows.length.toLocaleString('vi-VN');
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">${state.player ? 'Chưa thấy biến live (hãy vào màn chơi rồi bấm “Dò biến”).' : 'Chạy SWF bằng AwayFL để dò các thuộc tính runtime.'}</td></tr>`;
    return;
  }
  const active = document.activeElement;
  if (active?.classList?.contains('value-input')) return;
  tbody.innerHTML = rows.slice(0, 600).map(row => {
    const locked = state.locks.has(row.id);
    const lock = state.locks.get(row.id);
    const displayed = locked ? lock.value : row.value;
    return `<tr data-row="${escapeHtml(row.id)}">
      <td><span class="var-name" title="${escapeHtml(row.name)}">${escapeHtml(row.name)}</span><span class="var-path" title="${escapeHtml(`${row.path} · ${row.source || ''}`)}">${escapeHtml(row.path)}${row.source ? ` · ${escapeHtml(row.source)}` : ''}</span></td>
      <td><input class="value-input" data-value="${escapeHtml(row.id)}" value="${escapeHtml(displayed)}" aria-label="Giá trị ${escapeHtml(row.name)}"></td>
      <td><input class="lock-check" type="checkbox" data-lock="${escapeHtml(row.id)}" ${locked ? 'checked' : ''} aria-label="Khóa ${escapeHtml(row.name)}"></td>
      <td><button class="apply-button" data-apply="${escapeHtml(row.id)}" title="Áp dụng">↵</button></td>
    </tr>`;
  }).join('');
  tbody.querySelectorAll('[data-apply]').forEach(button => button.addEventListener('click', () => applyValue(button.dataset.apply)));
  tbody.querySelectorAll('[data-lock]').forEach(check => check.addEventListener('change', () => toggleLock(check.dataset.lock, check.checked)));
}

function locateCandidate(name) {
  $('searchInput').value = name;
  $('sourceFilter').value = 'all';
  const matches = state.runtimeRows.filter(row => row.name.toLowerCase() === name.toLowerCase() || row.path.endsWith(`.${name}`) || row.path.includes(`[${JSON.stringify(name)}]`));
  if (matches.length) {
    renderRuntimeRows();
    const tr = [...$('variableRows').querySelectorAll('tr')].find(el => el.dataset.row === matches[0].id);
    tr?.scrollIntoView({ block: 'center' });
    log(`Đã tìm thấy ${matches.length} thuộc tính runtime khớp “${name}”.`);
  } else {
    renderRuntimeRows();
    log(`“${name}” chỉ được tìm thấy trong bytecode; chưa thấy thuộc tính live để sửa.`, 'warn');
  }
}

function getRow(id) { return state.runtimeRows.find(row => row.id === id); }
function readInputValue(id) {
  const input = $('variableRows').querySelector(`[data-value="${CSS.escape(id)}"]`);
  if (!input) throw new Error('Không tìm thấy ô giá trị.');
  return input.value;
}
function applyValue(id, keepLock = true) {
  const row = getRow(id), target = state.targets.get(id);
  if (!row || !target) { log('Thuộc tính không còn tồn tại trong runtime; hãy dò lại biến.', 'warn'); return; }
  try {
    const text = readInputValue(id);
    const next = coerceEditedValue(text, target.get());
    if (keepLock && state.locks.has(id)) target.lock?.(next);
    target.set(next);
    const check = target.get();
    if (keepLock && state.locks.has(id)) {
      state.locks.set(id, { value: displayProfileValue(check), typedValue: check });
      target.lock?.(check);
    }
    log(`Đã ghi ${row.name} = ${displayProfileValue(check)}.`);
    updateValueCells();
  } catch (err) { log(`Không thể sửa ${row.name}: ${err.message || err}`, 'error'); }
}
function displayProfileValue(v) { return v === null ? 'null' : typeof v === 'string' ? v : String(v); }
function toggleLock(id, enabled) {
  const row = getRow(id), target = state.targets.get(id);
  if (!row || !target) return;
  if (enabled) {
    try {
      const inputValue = readInputValue(id);
      const typedValue = coerceEditedValue(inputValue, target.get());
      target.set(typedValue);
      target.lock?.(typedValue);
      state.locks.set(id, { value: displayProfileValue(typedValue), typedValue });
      log(`Đã khóa ${row.name} = ${displayProfileValue(typedValue)}.`);
    } catch (err) { log(`Không thể khóa ${row.name}: ${err.message || err}`, 'error'); }
  } else {
    target.unlock?.();
    state.locks.delete(id);
    log(`Đã bỏ khóa ${row.name}.`);
  }
  syncLockTimer();
  renderRuntimeRows();
  $('sourceFilter').value = $('sourceFilter').value;
}

function resolveManualPath(path) {
  const aliases = {
    player: state.player,
    root: state.player?.root,
    adapter: state.player?.root?._adapter || state.player?.root?.adapter,
    handler: state.player?._avmHandler,
    debug: window._AWAY_DEBUG_PLAYER_,
    storage: window._AWAY_DEBUG_STORAGE
  };
  const parts = String(path).split('.').filter(Boolean);
  if (!parts.length) return null;
  let owner = null, key = '';
  if (Object.prototype.hasOwnProperty.call(aliases, parts[0])) {
    owner = aliases[parts.shift()];
  } else {
    const name = parts.length ? parts[0] : String(path);
    for (const candidate of [state.player?.root?._adapter, state.player?.root, state.player?._avmHandler, state.player]) {
      if (candidate && name in candidate) { owner = candidate; break; }
    }
    if (!owner) return null;
  }
  if (!owner || !parts.length) return null;
  for (let i = 0; i < parts.length - 1; i++) {
    try { owner = owner?.[parts[i]]; } catch { return null; }
    if (!owner || (typeof owner !== 'object' && typeof owner !== 'function')) return null;
  }
  key = parts[parts.length - 1];
  if (!owner || !(key in owner)) return null;
  let value;
  try { value = owner[key]; } catch { return null; }
  if (value !== null && !['string','number','boolean','bigint','undefined'].includes(typeof value)) return null;
  const id = `manual:${path}`;
  return {
    row: { id, path: String(path), name: key, type: value === null ? 'null' : typeof value, value: displayProfileValue(value), rawValue: value, source: 'Đường dẫn thêm thủ công' },
    target: { path: String(path), name: key, get: () => owner[key], set: next => { if (!Reflect.set(owner, key, next)) throw new Error('Thuộc tính không cho phép ghi.'); } }
  };
}

function refreshRuntime(render = true) {
  if (!state.player) return;
  try {
    const result = scanRuntime(state.player, {
      maxNodes: 1500,
      maxDepth: 6,
      maxRows: 300,
      candidates: new Set((state.analysis?.variables || []).map(v => v.name))
    });
    state.runtimeRows = result.rows;
    state.targets = new Map(result.targets);

    for (const path of state.manualPaths) {
      const manual = resolveManualPath(path);
      if (manual) {
        const existing = state.runtimeRows.findIndex(row => row.id === manual.row.id);
        if (existing >= 0) state.runtimeRows[existing] = manual.row;
        else state.runtimeRows.push(manual.row);
        state.targets.set(manual.row.id, manual.target);
      }
    }

    const remainingProfileItems = [];
    for (const pending of state.profilePending) {
      const row = state.runtimeRows.find(r => r.path === pending.path || (r.name.toLowerCase() === pending.name.toLowerCase() && r.path.endsWith(`.${pending.name}`)));
      if (row && state.targets.has(row.id)) {
        const target = state.targets.get(row.id);
        try {
          const next = coerceEditedValue(pending.value, target.get());
          target.set(next);
          state.locks.set(row.id, { value: displayProfileValue(next), typedValue: next });
          row.value = displayProfileValue(next);
          row.rawValue = next;
        } catch { remainingProfileItems.push(pending); }
      } else remainingProfileItems.push(pending);
    }
    state.profilePending = remainingProfileItems;
    syncLockTimer();

    $('scanInfo').textContent = `${result.visited.toLocaleString('vi-VN')} đối tượng · ${result.rows.length.toLocaleString('vi-VN')} biến game · ${APP_VERSION}`;
    $('scanBadge').textContent = 'SWFMONEY';
    $('scanBadge').classList.add('live');
    if (render) renderRuntimeRows();
  } catch (err) {
    log(`Lỗi dò runtime: ${err.message || err}`, 'error');
  }
}

function enforceLocks() {
  if (!state.locks.size) return;
  for (const [id, lock] of state.locks) {
    const target = state.targets.get(id);
    if (!target) continue;
    try { target.set(lock.typedValue); } catch { /* stale or read-only runtime field */ }
  }
}

function syncLockTimer() {
  if (state.locks.size && !state.lockTimer) {
    state.lockTimer = setInterval(enforceLocks, 300);
  } else if (!state.locks.size && state.lockTimer) {
    clearInterval(state.lockTimer);
    state.lockTimer = null;
  }
}

function stageRect() {
  const rect = $('playerViewport').getBoundingClientRect();
  return { x: 0, y: 0, w: Math.max(1, Math.floor(rect.width)), h: Math.max(1, Math.floor(rect.height)) };
}
function attachStage(player) {
  const viewport = $('playerViewport');
  const stageContainer = player?.view?.stage?.container;
  if (stageContainer instanceof HTMLElement) {
    stageContainer.style.position = 'absolute';
    stageContainer.style.left = '0';
    stageContainer.style.top = '0';
    stageContainer.style.maxWidth = '100%';
    stageContainer.style.maxHeight = '100%';
    viewport.appendChild(stageContainer);
  } else {
    const canvas = viewport.querySelector('canvas') || document.querySelector('canvas');
    if (canvas && canvas.parentElement !== viewport) viewport.appendChild(canvas);
  }
  const dims = stageRect();
  try { player.setStageDimensions(dims.x, dims.y, dims.w, dims.h); } catch {}
}

async function startPlayer() {
  if (!state.analysis) return;
  state.paused = false;
  $('pauseButton').textContent = 'Ⅱ Tạm dừng';
  if (state.runtimeTimer) clearInterval(state.runtimeTimer);
  if (state.lockTimer) clearInterval(state.lockTimer);
  state.runtimeTimer = null;
  state.lockTimer = null;
  if (state.player) {
    try { getAwayDebug()?._setRAFState('stop'); } catch {}
    const oldContainer = state.player?.view?.stage?.container;
    oldContainer?.remove?.();
    state.player = null;
    window.AVMPlayer = null;
  }
  state.locks.clear();
  state.targets.clear();
  state.runtimeRows = [];
  const PlayerClass = window.AVMPlayerClass;
  if (typeof PlayerClass !== 'function') {
    log('Không tìm thấy lớp AVMPlayerClass. Kiểm tra build AwayFL.', 'error');
    return;
  }
  $('playerPlaceholder').style.display = 'none';
  setStatus('Đang khởi tạo AwayFL…', 'AwayFL đang tải SWF');
  setPlayerMessage('Đang nạp SWF vào runtime…');
  $('runButton').disabled = true;
  const dims = stageRect();
  const bytes = state.analysis.normalizedBytes;
  const fileBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const binaryRecord = {
    path: state.file.name,
    name: state.file.name,
    resourceType: 'GAME',
    size: bytes.byteLength,
    meta: {}
  };
  const config = {
    title: state.file.name,
    width: Math.max(1, Math.round(state.analysis.width)),
    height: Math.max(1, Math.round(state.analysis.height)),
    x: dims.x, y: dims.y, w: dims.w, h: dims.h,
    stageScaleMode: 'showAll',
    stageAlign: 'C',
    skipFramesOfScene: 0,
    progressParserWeigth: 1,
    debug: false,
    baseUrl: location.href,
    resources: [],
    binary: [binaryRecord],
    files: [{
      meta: {}, name: binaryRecord.name, path: binaryRecord.path,
      resourceType: 'GAME', data: fileBuffer, type: 'swf'
    }]
  };
  try {
    const player = new PlayerClass(config);
    state.player = player;
    window.AVMPlayer = player;
    player.addEventListener('loaderComplete', () => {
      attachStage(player);
      try { player.play(); } catch (err) { log(`Không thể bắt đầu phát: ${err.message || err}`, 'error'); }
      $('runButton').disabled = false;
      $('pauseButton').disabled = false;
      $('stepButton').disabled = false;
      $('rescanButton').disabled = false;
      $('profileExport').disabled = false;
      setStatus('Đã nạp SWF bằng AwayFL.', 'Đang chạy');
      setPlayerMessage('Runtime đang chạy. Vào màn chơi rồi nhấn “Dò biến”.');
      log(`AwayFL đã nạp ${state.file.name} (${state.analysis.signature} → FWS).`);
      setTimeout(() => refreshRuntime(true), 600);
      if (state.runtimeTimer) clearInterval(state.runtimeTimer);
      state.runtimeTimer = setInterval(updateValueCells, 1500);
      syncLockTimer();
      renderRuntimeRows();
    });
    player.load();
    log('Đã khởi tạo AVMPlayer. Đang tải scene…');
  } catch (err) {
    $('playerPlaceholder').style.display = 'grid';
    $('runButton').disabled = false;
    setStatus('Lỗi khởi tạo AwayFL', 'Lỗi runtime');
    setPlayerMessage(err.message || String(err));
    log(`Không tạo được AVMPlayer: ${err.stack || err}`, 'error');
  }
}

function updateValueCells() {
  for (const input of $('variableRows').querySelectorAll('[data-value]')) {
    if (document.activeElement === input) continue;
    const id = input.dataset.value;
    const row = getRow(id);
    const target = state.targets.get(id);
    if (!row || !target) continue;
    const lock = state.locks.get(id);
    try {
      const value = lock ? lock.typedValue : target.get();
      row.value = displayProfileValue(value);
      row.rawValue = value;
      input.value = lock ? lock.value : row.value;
    } catch {}
  }
}

async function openSwf(file) {
  if (!file) return;
  if (state.runtimeTimer) clearInterval(state.runtimeTimer);
  if (state.lockTimer) clearInterval(state.lockTimer);
  state.runtimeTimer = null;
  state.lockTimer = null;
  if (state.player) {
    try { getAwayDebug()?._setRAFState('stop'); } catch {}
    state.player?.view?.stage?.container?.remove?.();
    state.player = null;
    window.AVMPlayer = null;
  }
  state.file = file;
  state.analysis = null;
  state.runtimeRows = [];
  state.targets.clear();
  state.locks.clear();
  state.manualPaths.clear();
  state.paused = false;
  $('pauseButton').textContent = 'Ⅱ Tạm dừng';
  $('runButton').disabled = true;
  $('pauseButton').disabled = true;
  $('stepButton').disabled = true;
  $('rescanButton').disabled = true;
  $('profileExport').disabled = true;
  $('playerPlaceholder').style.display = 'grid';
  $('playerPlaceholder').querySelector('strong').textContent = 'Đang phân tích SWF…';
  $('playerPlaceholder').querySelector('span').textContent = file.name;
  $('variableRows').innerHTML = '<tr><td colspan="4" class="empty-cell">Đang phân tích file…</td></tr>';
  $('candidateList').innerHTML = '<div class="empty-cell">Đang phân tích…</div>';
  setStatus(`Đang đọc ${file.name}…`, 'Đang phân tích');
  try {
    const raw = await file.arrayBuffer();
    const info = await inspectSwf(raw, file.name);
    state.analysis = info;
    setMetadata(info);
    renderCandidates();
    $('runButton').disabled = false;
    $('addVariableButton').disabled = false;
    $('variableRows').innerHTML = '<tr><td colspan="4" class="empty-cell">Đã phân tích offline. Nhấn “Chạy game” để dò thuộc tính runtime.</td></tr>';
    $('scanInfo').textContent = `${info.tagCount.toLocaleString('vi-VN')} tag · AVM1 ${info.avm1Blocks} · ABC ${info.avm2Blocks}`;
    $('scanBadge').textContent = 'OFFLINE';
    $('scanBadge').classList.remove('live');
    setPlayerMessage(`Phân tích xong · ${info.variables.length} tên ứng viên`);
    setStatus('Phân tích SWF hoàn tất.', 'Sẵn sàng chạy');
    log(`Đã đọc ${info.signature} SWF v${info.version}, ${info.tagCount} tag, tìm thấy ${info.variables.length} tên ứng viên.`);
    for (const warning of info.warnings) log(warning, 'warn');
    log(`SHA-256: ${info.sha256}`);
  } catch (err) {
    state.analysis = null;
    setStatus('Không thể đọc SWF', 'Lỗi phân tích');
    setPlayerMessage(err.message || String(err));
    $('playerPlaceholder').querySelector('strong').textContent = 'Không thể phân tích tệp';
    $('playerPlaceholder').querySelector('span').textContent = err.message || String(err);
    $('runButton').disabled = true;
    $('variableRows').innerHTML = `<tr><td colspan="4" class="empty-cell">${escapeHtml(err.message || err)}</td></tr>`;
    log(`Phân tích thất bại: ${err.message || err}`, 'error');
  }
}

function togglePause() {
  if (!state.player) return;
  const debug = getAwayDebug();
  try {
    if (!state.paused) {
      if (debug) debug._setRAFState('stop');
      else if (typeof state.player.pause === 'function') state.player.pause();
      state.paused = true;
      $('pauseButton').textContent = '▶ Tiếp tục';
      setPlayerMessage('Đã tạm dừng runtime.');
      log('Đã tạm dừng AwayFL.');
    } else {
      if (debug) debug._setRAFState('play');
      else if (typeof state.player.play === 'function') state.player.play();
      state.paused = false;
      $('pauseButton').textContent = 'Ⅱ Tạm dừng';
      setPlayerMessage('Runtime đang chạy.');
      log('Đã tiếp tục AwayFL.');
    }
  } catch (err) { log(`Lệnh pause/resume lỗi: ${err.message || err}`, 'error'); }
}
function stepFrame() {
  const debug = getAwayDebug();
  if (!state.player || !debug) { log('AwayFL debug frame-step chưa khả dụng.', 'warn'); return; }
  try {
    debug._setRAFState('stop');
    debug._setRAFState('next');
    state.paused = true;
    $('pauseButton').textContent = '▶ Tiếp tục';
    setPlayerMessage('Đã chạy một nhịp requestAnimationFrame.');
    log('Đã yêu cầu AwayFL tiến một nhịp frame.');
    updateValueCells();
  } catch (err) { log(`Step frame lỗi: ${err.message || err}`, 'error'); }
}

function exportProfile() {
  if (!state.analysis) return;
  const profile = {
    app: 'SWF Variable Lab / AwayFL', version: 1,
    file: state.file?.name, sha256: state.analysis.sha256,
    locks: [...state.locks.entries()].map(([id, lock]) => ({ path: state.targets.get(id)?.path || id, name: state.targets.get(id)?.name || id, value: lock.value }))
  };
  const blob = new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'swf-variable-profile.json'; a.click();
  URL.revokeObjectURL(a.href);
  log(`Đã xuất profile với ${profile.locks.length} biến khóa.`);
}
async function importProfile(file) {
  try {
    const profile = JSON.parse(await file.text());
    if (!profile || !Array.isArray(profile.locks)) throw new Error('Profile không có mảng locks.');
    if (state.analysis && profile.sha256 && profile.sha256 !== state.analysis.sha256) {
      log('Profile thuộc SWF có SHA-256 khác với tệp đang mở; vẫn thử ghép theo đường dẫn.', 'warn');
    }
    state.profilePending = profile.locks.map(x => ({ path: String(x.path || ''), name: String(x.name || ''), value: String(x.value ?? '') }));
    const importedCount = state.profilePending.length;
    refreshRuntime(true);
    log(`Đã nhập profile: ${importedCount} mục; ${state.profilePending.length} mục chưa ghép được sẽ tiếp tục chờ.`);
  } catch (err) { log(`Nạp profile thất bại: ${err.message || err}`, 'error'); }
}

// Bàn phím ảo dưới khung Flash: gửi KeyboardEvent chuẩn keyCode + đồng bộ AVM1Key._keyStates
function initVirtualPad() {
  const viewport = $('playerViewport');
  if (!viewport || $('virtualPad')) return;
  const pad = document.createElement('div');
  pad.id = 'virtualPad';
  pad.className = 'virtual-pad';
  pad.setAttribute('aria-label', 'Phím điều khiển ảo');
  pad.innerHTML = `
    <button type="button" class="vpad-btn vpad-primary" data-key="ArrowDown" data-code="ArrowDown" data-keycode="40">↓ Thả móc</button>
    <button type="button" class="vpad-btn" data-key="ArrowUp" data-code="ArrowUp" data-keycode="38">↑ Ném mìn</button>
    <button type="button" class="vpad-btn" data-key=" " data-code="Space" data-keycode="32">Space</button>
  `;
  viewport.insertAdjacentElement('afterend', pad);

  const syncAVM1KeyState = (keyCode, isDown) => {
    try {
      const ctx = findAVM1Context(state.player);
      const keyObj = ctx?.globals?.Key || ctx?.globals?.alGet?.('Key');
      if (keyObj && keyObj._keyStates) {
        if (isDown) {
          keyObj._keyStates[keyCode] = 1;
          if ('_lastKeyCode' in keyObj) keyObj._lastKeyCode = keyCode;
        } else {
          delete keyObj._keyStates[keyCode];
        }
      }
    } catch {}
  };

  const sendKeyEvent = (type, key, code, keyCode) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') {
      document.activeElement.blur();
    }
    syncAVM1KeyState(keyCode, type === 'keydown');
    const ev = new KeyboardEvent(type, { key, code, keyCode, which: keyCode, bubbles: true, cancelable: true });
    try { Object.defineProperty(ev, 'keyCode', { get: () => keyCode }); } catch {}
    try { Object.defineProperty(ev, 'which', { get: () => keyCode }); } catch {}
    try { Object.defineProperty(ev, 'charCode', { get: () => 0 }); } catch {}
    window.dispatchEvent(ev);
  };

  pad.querySelectorAll('.vpad-btn').forEach(btn => {
    const { key, code, keycode } = btn.dataset;
    const kc = Number(keycode);
    let pressed = false;
    let downTime = 0;
    let releaseTimer = null;

    const down = e => {
      e.preventDefault();
      if (!state.player || pressed) return;
      if (releaseTimer) { clearTimeout(releaseTimer); releaseTimer = null; }
      pressed = true;
      downTime = Date.now();
      sendKeyEvent('keydown', key, code, kc);
    };

    const up = e => {
      e.preventDefault();
      if (!pressed) return;
      const elapsed = Date.now() - downTime;
      const delay = Math.max(0, 150 - elapsed);
      releaseTimer = setTimeout(() => {
        pressed = false;
        releaseTimer = null;
        sendKeyEvent('keyup', key, code, kc);
      }, delay);
    };

    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('pointerleave', up);
  });
}
initVirtualPad();

$('swfFile').addEventListener('change', e => openSwf(e.target.files?.[0]));
$('runButton').addEventListener('click', startPlayer);
$('pauseButton').addEventListener('click', togglePause);
$('stepButton').addEventListener('click', stepFrame);
$('rescanButton').addEventListener('click', () => { refreshRuntime(true); log('Đã quét lại đối tượng runtime.'); });
$('profileExport').addEventListener('click', exportProfile);
$('profileImport').addEventListener('change', e => importProfile(e.target.files?.[0]));
$('searchInput').addEventListener('input', renderRuntimeRows);
$('sourceFilter').addEventListener('change', renderRuntimeRows);
$('clearLog').addEventListener('click', () => { $('logList').innerHTML = ''; $('logCount').textContent = '0 sự kiện'; });
$('addVariableButton').addEventListener('click', () => {
  const path = prompt('Nhập đường dẫn thuộc tính runtime (ví dụ: root.score, adapter.score hoặc handler.context.global.score):');
  if (!path) return;
  const clean = path.trim();
  if (!clean) return;
  if (!state.player) { locateCandidate(clean.split('.').pop()); return; }
  const manual = resolveManualPath(clean);
  if (!manual) {
    locateCandidate(clean.split('.').pop());
    log(`Không phân giải được đường dẫn “${clean}”. Dùng đường dẫn JavaScript của object runtime, không phải tên ActionScript giả định.`, 'warn');
    return;
  }
  state.manualPaths.add(clean);
  const existing = state.runtimeRows.findIndex(row => row.id === manual.row.id);
  if (existing >= 0) state.runtimeRows[existing] = manual.row;
  else state.runtimeRows.push(manual.row);
  state.targets.set(manual.row.id, manual.target);
  $('searchInput').value = manual.row.name;
  renderRuntimeRows();
  log(`Đã thêm theo dõi ${clean}.`);
});
$('fullscreenButton').addEventListener('click', async () => {
  try { if (!document.fullscreenElement) await $('playerViewport').requestFullscreen(); else await document.exitFullscreen(); }
  catch (err) { log(`Không thể bật toàn màn hình: ${err.message || err}`, 'warn'); }
});
$('fitButton').addEventListener('click', () => { if (state.player) attachStage(state.player); });
window.addEventListener('resize', () => { if (state.player) attachStage(state.player); });

log(`SWF Variable Lab ${APP_VERSION} khởi động (AwayFL Player 0.2.56).`);
log('Chỉ chạy SWF mà bạn tin cậy: ActionScript trong SWF có thể thực hiện hành vi không an toàn.', 'warn');
