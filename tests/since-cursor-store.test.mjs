import s from '../since-cursor-store.js';import assert from 'assert';
assert.equal(s.parseCursorState('{bad').ok,false);
assert.equal(s.reconcileWithServer({latestSeq:99,readCursors:{}},10).resetDetected,true);
const ls={d:{},getItem(k){return this.d[k]||null},setItem(k,v){this.d[k]=v}};
assert.equal(s.saveCursorState({schemaVer:1,latestSeq:5,readCursors:{}},ls).ok,true);
assert.equal(s.loadCursorState(ls).latestSeq,5);console.log('pass');
