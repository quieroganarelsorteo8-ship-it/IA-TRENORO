import test from 'node:test';
import assert from 'node:assert/strict';
import {createConcurrencyGate} from './tutor.mjs';
test('per-user and global capacity are independent',()=>{
 const gate=createConcurrencyGate(3,2);
 const a=gate.acquire('a'), b=gate.acquire('a'), c=gate.acquire('b');
 assert.ok(a&&b&&c);assert.equal(gate.acquire('a'),null);assert.equal(gate.acquire('c'),null);
 a();const d=gate.acquire('c');assert.ok(d);b();c();d();
});
test('release is idempotent and capacity is recovered',()=>{
 const gate=createConcurrencyGate(1,1);const release=gate.acquire('a');
 release();release();const next=gate.acquire('b');assert.ok(next);assert.equal(gate.acquire('c'),null);next();
});
test('invalid capacity fails closed',()=>{
 for(const args of [[0,1],[2,3],[NaN,1],[2,1.5]])assert.throws(()=>createConcurrencyGate(...args));
});
