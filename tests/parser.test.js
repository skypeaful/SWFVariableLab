import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { webcrypto } from 'node:crypto';
import { inspectSwf, normalizeSwf } from '../src/swf-parser.js';

globalThis.crypto ||= webcrypto;

function makeSwf(signature = 'FWS') {
  // RECT: Nbits=1; all coordinates zero (valid minimal RECT).
  const rectAndHeader = Uint8Array.from([0x08, 0x00, 0x00, 0x18, 0x01, 0x00]);
  // DoAction containing ActionPush(String "score") then ActionEnd.
  const action = Uint8Array.from([0x96, 0x07, 0x00, 0x00, 0x73, 0x63, 0x6f, 0x72, 0x65, 0x00, 0x00]);
  const actionTag = Uint8Array.from([0x0b, 0x03, ...action]); // code 12, short length 11
  const endTag = Uint8Array.from([0x00, 0x00]);
  const body = new Uint8Array(rectAndHeader.length + actionTag.length + endTag.length);
  body.set(rectAndHeader, 0); body.set(actionTag, rectAndHeader.length); body.set(endTag, rectAndHeader.length + actionTag.length);
  const header = new Uint8Array(8);
  header.set([...signature].map(c => c.charCodeAt(0)), 0);
  header[3] = 10;
  new DataView(header.buffer).setUint32(4, 8 + body.length, true);
  if (signature === 'FWS') {
    const out = new Uint8Array(8 + body.length); out.set(header); out.set(body, 8); return out;
  }
  const packed = deflateSync(body);
  header[0] = 0x43; // CWS
  const out = new Uint8Array(8 + packed.length); out.set(header); out.set(packed, 8); return out;
}

test('parses FWS and extracts AVM1 Push string candidates', async () => {
  const file = makeSwf('FWS');
  const info = await inspectSwf(file, 'fixture.swf');
  assert.equal(info.signature, 'FWS');
  assert.equal(info.version, 10);
  assert.ok(info.variables.some(v => v.name === 'score'));
  assert.equal(String.fromCharCode(...info.normalizedBytes.subarray(0, 3)), 'FWS');
});

test('normalizes CWS to FWS before runtime handoff', async () => {
  const file = makeSwf('CWS');
  const normalized = await normalizeSwf(file);
  assert.equal(normalized.originalSignature, 'CWS');
  assert.equal(String.fromCharCode(...normalized.bytes.subarray(0, 3)), 'FWS');
  assert.equal(normalized.bytes.length, new DataView(file.buffer).getUint32(4, true));
});
