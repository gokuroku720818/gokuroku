import test from 'node:test';import assert from 'node:assert';import {createRequire} from 'node:module';
const {state}=createRequire(import.meta.url)('../trends-sla.js');
test('boundaries',()=>{assert.equal(state(29),'fresh');assert.equal(state(30),'warn');assert.equal(state(45),'stale');assert.equal(state(90),'critical');assert.equal(state(null),'unknown');});
