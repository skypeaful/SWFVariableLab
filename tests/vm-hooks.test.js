import test from 'node:test';
import assert from 'node:assert/strict';
import { installAwayFLHooks } from '../src/vm-hooks.js';

class MockAVM1Object {
  constructor() {
    this.values = new Map();
    this.context = { normalizeName: value => String(value).toLowerCase() };
  }
  alGet(name) { return this.values.get(this.context.normalizeName(name)); }
  alPut(name, value) { this.values.set(this.context.normalizeName(name), value); }
}

class MockAVM1Function {
  constructor(callback) { this.callback = callback; }
  alCall(thisArg, args = []) { return this.callback.apply(thisArg, args); }
}

class MockASObject {
  constructor() {
    this.$Bgmoney = 50;
    const trait = {
      kind: 0,
      slot: 1,
      typeName: 'Number',
      multiname: {
        name: 'money',
        namespaces: [],
        getMangledName: () => '$Bgmoney'
      }
    };
    this.traits = {
      getTrait: (_namespaces, name) => name === 'money' ? trait : null,
      getSlot: slot => slot === 1 ? trait : null,
      getTraitsList: () => [trait]
    };
    this.axClassName = 'MockASObject';
  }
  axResolveMultiname(mn) { return mn.getMangledName(); }
  axGetProperty(mn) { return this[this.axResolveMultiname(mn)]; }
  axSetProperty(mn, value) { this[this.axResolveMultiname(mn)] = value; }
  axGetSlot(slot) { return this[this.traits.getSlot(slot).multiname.getMangledName()]; }
  axSetSlot(slot, value) { this[this.traits.getSlot(slot).multiname.getMangledName()] = Number(value); }
}

const moneyMultiname = {
  name: 'money',
  namespaces: [],
  getMangledName: () => '$Bgmoney'
};

test('AVM1 alGet/alPut storage hooks used by GetVariable/SetVariable enforce locks', () => {
  const hooks = installAwayFLHooks({ AVM1Object: MockAVM1Object });
  const object = new MockAVM1Object();
  object.alPut('score', 5);
  assert.equal(object.alGet('score'), 5);

  let row = hooks.getRows().find(item => item.runtime === 'AVM1' && item.name === 'score');
  assert.ok(row, 'the AVM1 variable access should be tracked');
  assert.match(row.source, /GetVariable/);

  const target = hooks.getTargets().get(row.id);
  target.lock(999);
  object.alPut('score', 10);
  assert.equal(target.get(), 999, 'a later AVM1 SetVariable write should be replaced by the lock value');
  row = hooks.getRows().find(item => item.id === row.id);
  assert.equal(row.rawValue, 999);
  assert.equal(row.operation, 'write');
});


test('AVM1 custom __get__/__set__ accessors are observed and their setter can be locked', () => {
  const hooks = installAwayFLHooks({ AVM1Object: MockAVM1Object });
  const object = new MockAVM1Object();
  object.alPut('score', 5);
  object.alPut('__get__score', new MockAVM1Function(function () { return this.values.get('score'); }));
  object.alPut('__set__score', new MockAVM1Function(function (next) { this.values.set('score', next); }));

  // AVM1 GetVariable resolves __get__score first, then calls the function.
  const getter = object.alGet('__get__score');
  assert.equal(getter.alCall(object, []), 5);
  let row = hooks.getRows().find(item => item.runtime === 'AVM1' && item.name === 'score');
  assert.ok(row, 'the custom getter result should be tracked as the score variable');
  assert.match(row.source, /special __get__/);

  const target = hooks.getTargets().get(row.id);
  target.lock(900);
  // AVM1 SetVariable calls __set__score(value), bypassing alPut('score').
  const setter = object.alGet('__set__score');
  setter.alCall(object, [123]);
  assert.equal(object.values.get('score'), 900, 'custom setter arguments should be replaced by the lock value');
  row = hooks.getRows().find(item => item.id === row.id);
  assert.equal(row.rawValue, 900);
  assert.match(row.source, /special __set__/);
  assert.equal(target.get(), 900);
});

test('AVM2 axGetProperty/axSetProperty hooks capture multiname trait access', () => {
  const hooks = installAwayFLHooks({ ASObject: MockASObject });
  const object = new MockASObject();
  assert.equal(object.axGetProperty(moneyMultiname), 50);

  const row = hooks.getRows().find(item => item.runtime === 'AVM2' && item.name === 'money');
  assert.ok(row, 'the AVM2 multiname lookup should be tracked');
  assert.match(row.source, /axGetProperty/);
  object.axSetProperty(moneyMultiname, 72, 0x61);
  assert.equal(object.axGetProperty(moneyMultiname), 72);
  const updated = hooks.getRows().find(item => item.id === row.id);
  assert.equal(updated.rawValue, 72);
  assert.equal(updated.operation, 'read');
});

test('AVM2 JIT direct field accessors enforce locks even when no axGetProperty call is made', () => {
  const hooks = installAwayFLHooks({ ASObject: MockASObject });
  const object = new MockASObject();
  hooks.instrumentObjects([object]);
  assert.equal(object.$Bgmoney, 50); // A JIT-style direct property read should hit the armed accessor.
  const row = hooks.getRows().find(item => item.runtime === 'AVM2' && item.name === 'money');
  assert.ok(row, 'the trait scanner should expose a primitive slot');

  const target = hooks.getTargets().get(row.id);
  target.lock(321);
  object.$Bgmoney = 123;
  assert.equal(object.$Bgmoney, 321);
  assert.equal(target.get(), 321);
});

test('AVM2 axSetSlot hook coerces and locks a trait slot', () => {
  const hooks = installAwayFLHooks({ ASObject: MockASObject });
  const object = new MockASObject();
  object.axGetSlot(1);
  const row = hooks.getRows().find(item => item.runtime === 'AVM2' && item.name === 'money');
  assert.ok(row);
  const target = hooks.getTargets().get(row.id);
  target.lock(800);
  object.axSetSlot(1, 10);
  assert.equal(object.axGetSlot(1), 800);
});
