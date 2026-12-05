import test from 'node:test';
import assert from 'node:assert/strict';
import { scanRuntime } from '../src/runtime-bridge.js';

globalThis.window = {};

test('runtime snapshot reads primitive data without invoking ordinary getters', () => {
  let getterCalls = 0;
  const root = { score: 123, nested: { lives: 4 } };
  Object.defineProperty(root, 'computed', {
    configurable: true,
    enumerable: true,
    get() { getterCalls++; return 999; }
  });
  const before = Object.getOwnPropertyDescriptor(root, 'score');
  const result = scanRuntime({ root }, { maxNodes: 100, maxDepth: 4, maxRows: 100 });
  assert.equal(getterCalls, 0);
  assert.equal(Object.getOwnPropertyDescriptor(root, 'score').value, before.value);
  assert.ok(result.rows.some(row => row.name === 'score' && row.rawValue === 123));
  assert.ok(result.rows.some(row => row.name === 'lives' && row.rawValue === 4));
});

test('runtime snapshot obeys object and row limits', () => {
  const root = {};
  for (let i = 0; i < 100; i++) root[`item${i}`] = { value: i };
  const result = scanRuntime({ root }, { maxNodes: 5, maxDepth: 8, maxRows: 3 });
  assert.ok(result.visited <= 5);
  assert.ok(result.rows.length <= 3);
  assert.equal(result.truncated, true);
});
