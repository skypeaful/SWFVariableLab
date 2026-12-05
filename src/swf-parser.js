import { unzlibSync } from 'fflate';
import { decompressRawLzma1 } from 'lzma1';

export const MAX_SWF_SIZE = 512 * 1024 * 1024;
const MAX_TAGS = 1_000_000;
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/;
const NON_VARIABLES = new Set([
  'true','false','null','undefined','this','arguments','prototype','constructor','toString','valueOf',
  'hasOwnProperty','length','Object','Array','String','Number','Boolean','Math','Date','MovieClip','Sprite',
  'MovieClipLoader','ExternalInterface','trace','gotoAndPlay','gotoAndStop','play','stop','nextFrame','prevFrame',
  'addEventListener','removeEventListener','dispatchEvent','onEnterFrame','onPress','onRelease','onRollOver',
  'onRollOut','scaleX','scaleY'
]);

export class SwfError extends Error {}

function u16le(a, p) { return a[p] | (a[p + 1] << 8); }
function u16be(a, p) { return (a[p] << 8) | a[p + 1]; }
function u32le(a, p) { return (a[p] | (a[p + 1] << 8) | (a[p + 2] << 16) | (a[p + 3] << 24)) >>> 0; }
function concatBytes(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0); out.set(b, a.length); return out;
}
function asBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new SwfError('Dữ liệu đầu vào không phải ArrayBuffer/Uint8Array.');
}
function readCString(data, pos, limit = data.length) {
  const endLimit = Math.min(data.length, limit);
  let end = pos;
  while (end < endLimit && data[end] !== 0) end++;
  const value = new TextDecoder('utf-8', { fatal: false }).decode(data.subarray(pos, end));
  return [value, end < endLimit ? end + 1 : end];
}
function readU30(data, state) {
  let result = 0, shift = 0;
  for (let i = 0; i < 5; i++) {
    if (state.pos >= data.length) throw new SwfError('ABC constant pool bị cắt.');
    const b = data[state.pos++];
    result |= (b & 0x7f) << shift;
    if (!(b & 0x80)) return result >>> 0;
    shift += 7;
  }
  throw new SwfError('ABC U30 không hợp lệ.');
}

/** Normalize FWS/CWS/ZWS to an uncompressed FWS buffer for AwayFL. */
export async function normalizeSwf(input) {
  const raw = asBytes(input);
  if (raw.byteLength < 8) throw new SwfError('Tệp quá ngắn, không phải SWF hợp lệ.');
  const signature = String.fromCharCode(raw[0], raw[1], raw[2]);
  const version = raw[3];
  const declaredLength = u32le(raw, 4);
  if (declaredLength < 8 || declaredLength > MAX_SWF_SIZE) {
    throw new SwfError(`Kích thước SWF khai báo bất thường: ${declaredLength.toLocaleString()} byte.`);
  }

  let body;
  if (signature === 'FWS') {
    body = raw.subarray(8);
  } else if (signature === 'CWS') {
    try {
      body = unzlibSync(raw.subarray(8), { out: new Uint8Array(Math.min(MAX_SWF_SIZE, declaredLength - 8 + 1)) });
    } catch (err) {
      throw new SwfError(`Không giải nén được CWS/Zlib: ${err?.message || err}`);
    }
  } else if (signature === 'ZWS') {
    if (raw.length < 17) throw new SwfError('ZWS không đủ header LZMA.');
    const compressedLength = u32le(raw, 8);
    const props = raw.subarray(12, 17);
    const prop = props[0];
    if (prop >= 9 * 5 * 5) throw new SwfError('LZMA properties trong ZWS không hợp lệ.');
    const lc = prop % 9;
    const rem = Math.floor(prop / 9);
    const lp = rem % 5;
    const pb = Math.floor(rem / 5);
    let dictSize = u32le(props, 1);
    if (dictSize < 4096) dictSize = 4096;
    if (dictSize > MAX_SWF_SIZE) throw new SwfError('LZMA dictionary quá lớn, từ chối giải nén.');

    const candidates = [];
    if (compressedLength) {
      candidates.push(raw.subarray(17, Math.min(raw.length, 12 + compressedLength)));
      candidates.push(raw.subarray(17, Math.min(raw.length, 17 + compressedLength)));
    }
    candidates.push(raw.subarray(17));
    let lastError = null;
    const seen = new Set();
    for (const packed of candidates) {
      if (!packed.length) continue;
      const sig = `${packed.byteLength}:${packed[0]}:${packed[packed.length - 1]}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      try {
        const decoded = decompressRawLzma1(packed, {
          lc, lp, pb, dictSize,
          uncompressedSize: declaredLength - 8,
          memoryLimitKb: Math.ceil(MAX_SWF_SIZE / 1024),
          maxOutputLength: declaredLength - 8
        });
        if (decoded.length === declaredLength - 8) {
          body = decoded;
          break;
        }
      } catch (err) { lastError = err; }
    }
    if (!body) throw new SwfError(`Không giải nén được ZWS/LZMA: ${lastError?.message || 'payload không hợp lệ'}`);
  } else {
    throw new SwfError(`Không nhận diện được chữ ký SWF: ${signature}. Cần FWS, CWS hoặc ZWS.`);
  }

  if (body.length > MAX_SWF_SIZE - 8) throw new SwfError('SWF sau giải nén vượt giới hạn an toàn 512 MB.');
  const warnings = [];
  if (body.length + 8 !== declaredLength) {
    warnings.push(`Độ dài sau giải nén (${(body.length + 8).toLocaleString()}) khác FileLength (${declaredLength.toLocaleString()}).`);
  }
  const normalized = new Uint8Array(8 + body.length);
  normalized.set(raw.subarray(0, 8), 0);
  normalized[0] = 0x46; // FWS
  normalized.set(body, 8);
  new DataView(normalized.buffer).setUint32(4, normalized.length, true);
  return { bytes: normalized, originalSignature: signature, version, declaredLength, warnings };
}

class BitReader {
  constructor(data, byteOffset = 0) { this.data = data; this.bitPos = byteOffset * 8; }
  read(count) {
    let value = 0;
    for (let i = 0; i < count; i++) {
      const bi = this.bitPos >> 3;
      if (bi >= this.data.length) throw new SwfError('Dữ liệu SWF bị cắt khi đọc bit-field.');
      const bit = 7 - (this.bitPos & 7);
      value = (value << 1) | ((this.data[bi] >> bit) & 1);
      this.bitPos++;
    }
    return value;
  }
  bytePos() { return Math.ceil(this.bitPos / 8); }
}
function rectInfo(data, pos = 0) {
  if (pos >= data.length) throw new SwfError('SWF thiếu RECT đầu phim.');
  const bits = new BitReader(data, pos);
  const n = bits.read(5);
  const signed = (v, width) => (v & (1 << (width - 1))) ? v - (1 << width) : v;
  const left = signed(bits.read(n), n), right = signed(bits.read(n), n);
  const top = signed(bits.read(n), n), bottom = signed(bits.read(n), n);
  return { end: bits.bytePos(), left, right, top, bottom, width: (right - left) / 20, height: (bottom - top) / 20 };
}
function isCandidate(value) {
  value = String(value ?? '').trim();
  if (!value || value.length > 128 || NON_VARIABLES.has(value) || !IDENT_RE.test(value)) return false;
  return !(value.startsWith('__') && value !== '__proto__');
}

class Scanner {
  constructor() { this.found = new Map(); this.tagCount = 0; this.avm1Blocks = 0; this.avm2Blocks = 0; this.warnings = []; }
  add(value, source) {
    const v = String(value ?? '').trim();
    if (!isCandidate(v)) return;
    if (!this.found.has(v)) this.found.set(v, new Set());
    this.found.get(v).add(source);
  }
  scanEditText(tag) {
    try {
      let p = 2;
      p = rectInfo(tag, p).end;
      if (p + 2 > tag.length) return;
      const flags = u16be(tag, p); p += 2;
      const hasFont = !!(flags & 0x0100), hasFontClass = !!(flags & 0x0080);
      const hasColor = !!(flags & 0x0400), hasMaxLength = !!(flags & 0x0200), hasLayout = !!(flags & 0x0020);
      if (hasFont) p += 2;
      if (hasFontClass) [, p] = readCString(tag, p);
      if (hasFont) p += 2;
      if (hasColor) p += 4;
      if (hasMaxLength) p += 2;
      if (hasLayout) p += 9;
      if (p < tag.length) { const [name] = readCString(tag, p); this.add(name, 'DefineEditText'); }
    } catch { this.warnings.push('Có một DefineEditText không phân tích được hoàn chỉnh.'); }
  }
  scanPush(payload, pool) {
    let p = 0;
    while (p < payload.length) {
      const kind = payload[p++];
      if (kind === 0) { const [v, next] = readCString(payload, p); this.add(v, 'AVM1 Push'); p = next; }
      else if (kind === 1) p += 4;
      else if (kind === 2 || kind === 3) {}
      else if (kind === 4 || kind === 5) p += 1;
      else if (kind === 6 || kind === 7) p += 8 - (kind === 7 ? 4 : 0);
      else if (kind === 8) { if (p >= payload.length) break; const i = payload[p++]; if (i < pool.length) this.add(pool[i], 'AVM1 ConstantPool/Push'); }
      else if (kind === 9) { if (p + 2 > payload.length) break; const i = u16le(payload, p); p += 2; if (i < pool.length) this.add(pool[i], 'AVM1 ConstantPool/Push'); }
      else break;
      if (p > payload.length) break;
    }
  }
  scanActions(data) {
    this.avm1Blocks++;
    let p = 0, pool = [], records = 0;
    while (p < data.length && records++ < 100000) {
      const code = data[p++];
      if (code === 0) break;
      let len = 0;
      if (code >= 0x80) { if (p + 2 > data.length) break; len = u16le(data, p); p += 2; }
      if (p + len > data.length) { this.warnings.push('ActionRecord bị cắt hoặc khai báo độ dài sai.'); break; }
      const payload = data.subarray(p, p + len); p += len;
      if (code === 0x88) {
        try {
          if (payload.length < 2) throw new Error('pool truncated');
          const count = u16le(payload, 0); let q = 2; pool = [];
          for (let i = 0; i < Math.min(count, 65535); i++) {
            const [value, next] = readCString(payload, q); q = next; pool.push(value); this.add(value, 'AVM1 ConstantPool');
          }
        } catch { this.warnings.push('ActionConstantPool không hoàn chỉnh.'); }
      } else if (code === 0x96) this.scanPush(payload, pool);
    }
  }
  scanAbc(abc) {
    this.avm2Blocks++;
    try {
      if (abc.length < 4) throw new SwfError('ABC header quá ngắn');
      const state = { pos: 4 };
      let count = readU30(abc, state);
      for (let i = 0; i < Math.max(0, count - 1); i++) readU30(abc, state);
      count = readU30(abc, state);
      for (let i = 0; i < Math.max(0, count - 1); i++) readU30(abc, state);
      count = readU30(abc, state);
      state.pos += Math.max(0, count - 1) * 8;
      if (state.pos > abc.length) throw new SwfError('ABC double pool bị cắt');
      const stringCount = readU30(abc, state), strings = [''];
      for (let i = 0; i < Math.max(0, stringCount - 1); i++) {
        const length = readU30(abc, state);
        if (state.pos + length > abc.length) throw new SwfError('ABC string pool bị cắt');
        const value = new TextDecoder('utf-8', { fatal: false }).decode(abc.subarray(state.pos, state.pos + length));
        state.pos += length; strings.push(value); this.add(value, 'AVM2 ABC StringPool');
      }
      const nsCount = readU30(abc, state);
      for (let i = 0; i < Math.max(0, nsCount - 1); i++) { if (state.pos >= abc.length) throw new SwfError('ABC namespace pool bị cắt'); state.pos++; readU30(abc, state); }
      const nsSetCount = readU30(abc, state);
      for (let i = 0; i < Math.max(0, nsSetCount - 1); i++) { const n = readU30(abc, state); for (let j = 0; j < n; j++) readU30(abc, state); }
      const mnCount = readU30(abc, state);
      for (let i = 0; i < Math.max(0, mnCount - 1); i++) {
        if (state.pos >= abc.length) throw new SwfError('ABC multiname bị cắt');
        const kind = abc[state.pos++]; let nameIndex;
        if (kind === 0x07 || kind === 0x0d) { readU30(abc, state); nameIndex = readU30(abc, state); }
        else if (kind === 0x0f || kind === 0x10) nameIndex = readU30(abc, state);
        else if (kind === 0x11 || kind === 0x12) {}
        else if (kind === 0x09 || kind === 0x0e) { nameIndex = readU30(abc, state); readU30(abc, state); }
        else if (kind === 0x1b || kind === 0x1c) readU30(abc, state);
        else if (kind === 0x1d) { readU30(abc, state); const n = readU30(abc, state); for (let j = 0; j < n; j++) readU30(abc, state); }
        else throw new SwfError(`ABC multiname kind không hỗ trợ: 0x${kind.toString(16)}`);
        if (nameIndex != null && nameIndex < strings.length) this.add(strings[nameIndex], 'AVM2 Multiname');
      }
    } catch (err) { this.warnings.push(`Không đọc trọn ABC block (${err?.message || err}); đã giữ các chuỗi đã tìm thấy.`); }
  }
  skipMatrix(tag, pos) {
    const bits = new BitReader(tag, pos);
    if (bits.read(1)) { const n = bits.read(5); bits.read(2 * n); }
    if (bits.read(1)) { const n = bits.read(5); bits.read(2 * n); }
    const n = bits.read(5); bits.read(2 * n);
    return bits.bytePos();
  }
  skipCxform(tag, pos) {
    const bits = new BitReader(tag, pos);
    const hasAdd = bits.read(1), hasMult = bits.read(1), n = bits.read(4);
    if (hasMult) bits.read(3 * n);
    if (hasAdd) bits.read(3 * n);
    return bits.bytePos();
  }
  scanButton(tag) {
    try {
      let p = 2;
      while (p < tag.length) {
        const flags = tag[p++];
        if (flags === 0) { if (p < tag.length) this.scanActions(tag.subarray(p)); return; }
        if (p + 4 > tag.length) return;
        p += 4; p = this.skipMatrix(tag, p); p = this.skipCxform(tag, p);
      }
    } catch { this.warnings.push('Không phân tích trọn BUTTONRECORD của DefineButton.'); }
  }
  scanButton2(tag) {
    try {
      if (tag.length < 5) return;
      const actionOffset = u16le(tag, 3);
      if (!actionOffset) return;
      let p = 3 + actionOffset;
      while (p + 4 <= tag.length) {
        const start = p, size = u16le(tag, p); p += 4;
        const end = size === 0 ? tag.length : Math.min(tag.length, start + size);
        if (end < p) return;
        this.scanActions(tag.subarray(p, end));
        if (size === 0 || end <= start) break;
        p = end;
      }
    } catch { this.warnings.push('Không phân tích trọn conditional actions của DefineButton2.'); }
  }
  scanTags(data, depth = 0) {
    if (depth > 32) { this.warnings.push('Bỏ qua Sprite lồng nhau quá sâu.'); return; }
    let p = 0;
    while (p + 2 <= data.length && this.tagCount < MAX_TAGS) {
      const head = u16le(data, p); p += 2;
      const code = head >> 6; let len = head & 0x3f;
      if (len === 0x3f) { if (p + 4 > data.length) break; len = u32le(data, p); p += 4; }
      if (len > data.length - p) { this.warnings.push(`Tag ${code} khai báo vượt quá dữ liệu còn lại.`); break; }
      const tag = data.subarray(p, p + len); p += len; this.tagCount++;
      if (code === 0) break;
      if (code === 37) this.scanEditText(tag);
      else if (code === 7) this.scanButton(tag);
      else if (code === 34) this.scanButton2(tag);
      else if (code === 12) this.scanActions(tag);
      else if (code === 59) this.scanActions(tag.length >= 2 ? tag.subarray(2) : new Uint8Array());
      else if (code === 72 || code === 82) {
        if (tag.length >= 4) { const [, abcPos] = readCString(tag, 4); this.scanAbc(tag.subarray(abcPos)); }
      } else if (code === 39 && tag.length >= 4) this.scanTags(tag.subarray(4), depth + 1);
    }
    if (this.tagCount >= MAX_TAGS) this.warnings.push('Đã chạm giới hạn số tag để tránh tệp gây treo ứng dụng.');
  }
}

export async function inspectSwf(input, fileName = 'unknown.swf') {
  const raw = asBytes(input);
  if (raw.length > MAX_SWF_SIZE) throw new SwfError('Tệp SWF nén vượt quá giới hạn an toàn 512 MB.');
  const normalized = await normalizeSwf(raw);
  const body = normalized.bytes.subarray(8);
  const rect = rectInfo(body, 0);
  if (rect.end + 4 > body.length) throw new SwfError('SWF thiếu FrameRate/FrameCount.');
  const frameRate = u16le(body, rect.end) / 256;
  const frameCount = u16le(body, rect.end + 2);
  const scanner = new Scanner();
  scanner.scanTags(body.subarray(rect.end + 4));
  const variables = [...scanner.found.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base' }))
    .map(([name, sources]) => ({ name, source: [...sources].sort().join(', ') }));
  const digest = await crypto.subtle.digest('SHA-256', normalized.bytes);
  const sha256 = [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, '0')).join('');
  return {
    fileName,
    signature: normalized.originalSignature,
    version: normalized.version,
    declaredLength: normalized.declaredLength,
    actualLength: raw.length,
    normalizedLength: normalized.bytes.length,
    width: rect.width,
    height: rect.height,
    frameCount,
    frameRate,
    tagCount: scanner.tagCount,
    avm1Blocks: scanner.avm1Blocks,
    avm2Blocks: scanner.avm2Blocks,
    variables,
    warnings: [...normalized.warnings, ...scanner.warnings],
    sha256,
    normalizedBytes: normalized.bytes
  };
}
