import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshot,recoveryCandidates} from './registry-backup.mjs';
const row={marker:'fixture',lesson:'Prueba',level:3,startSeconds:12,text:'Material ficticio aprobado para una prueba.',published:true,locations:['fixture.json']};
test('recovery preserves level and reference but requires fresh approval',()=>{
 const rows=[row,{...row,marker:'retired',published:false}];
 const result=recoveryCandidates(snapshot(rows));
 assert.equal(result.length,2);
 assert.ok(result.every(r=>r.approved===false&&r.level===3&&r.startSeconds===12));
 assert.equal(result[1].previouslyPublished,false);
 assert.ok(result.every(r=>!Object.hasOwn(r,'locations')&&!Object.hasOwn(r,'published')));
});
test('corrupt backup rejected',()=>{const b=snapshot([row]);b.data+=' ';assert.throws(()=>recoveryCandidates(b));});
test('invalid levels and duplicate markers rejected',()=>{
 assert.throws(()=>snapshot([{...row,level:0}]));
 assert.throws(()=>snapshot([row,row]));
});
