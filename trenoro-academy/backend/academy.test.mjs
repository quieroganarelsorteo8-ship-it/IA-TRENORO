import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openAcademy,makeAcademyServer,parseRange,mediaPath} from './academy.mjs';
const lesson=(id,level)=>({id,module:'Módulo ficticio',title:id,level,duration:100,position:level,video:id+'.mp4'});
test('catalog visibility, unpublished edits and cumulative memberships',()=>{
 const s=openAcademy(':memory:');
 try{
  for(const [i,id] of ['alpha','beta','gamma'].entries()){s.saveLesson(lesson(id,i+1));s.publish(id,true);}
  s.saveLesson(lesson('draft',1));
  for(const level of [1,2,3])assert.equal(s.catalog('a',level).length,level);
  s.saveLesson(lesson('alpha',1));assert.equal(s.catalog('a',1).length,0);
  assert.throws(()=>s.saveLesson({...lesson('bad',1),video:'../outside.mp4'}));
 }finally{s.close();}
});
test('progress is private, bounded and persists after reopening',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'trenoro-progress-'));let s=openAcademy(join(dir,'db.sqlite'));
 try{
  s.saveLesson(lesson('beta',2));s.publish('beta',true);
  assert.equal(s.progress('a',1,'beta',50),null);
  assert.throws(()=>s.progress('a',2,'beta',101));
  assert.deepEqual(s.progress('a',2,'beta',95),{resumeSeconds:95,completed:true});
  s.close();s=openAcademy(join(dir,'db.sqlite'));
  assert.equal(s.catalog('a',2)[0].resumeSeconds,95);
  assert.equal(s.catalog('b',2)[0].resumeSeconds,0);
 }finally{s.close();await rm(dir,{recursive:true,force:true});}
});
test('range parser rejects malformed, multi-range and unsatisfiable requests',()=>{
 assert.deepEqual(parseRange('bytes=2-5',10),{start:2,end:5,partial:true});
 assert.deepEqual(parseRange('bytes=-3',10),{start:7,end:9,partial:true});
 for(const r of ['bytes=10-','bytes=6-2','bytes=0-1,4-5','bytes=-0','invalid'])assert.equal(parseRange(r,10),null);
});
test('HTTP video and progress enforce entitlement on every request',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'trenoro-media-'));const s=openAcademy(':memory:');
 await writeFile(join(dir,'beta.mp4'),Buffer.from('0123456789'));
 s.saveLesson(lesson('beta',2));s.publish('beta',true);
 let level='basic',active=true;
 const server=makeAcademyServer(s,{env:{ACADEMY_MEDIA_ROOT:dir},verify:async()=>({userId:'a',academyPlan:level,active})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port+'/api/academy/';
 const headers={Authorization:'Bearer fixture'};
 try{
  assert.equal((await fetch(base+'catalog')).status,401);
  assert.equal((await fetch(base+'lessons/beta/video',{headers})).status,404);
  level='pro';
  const part=await fetch(base+'lessons/beta/video',{headers:{...headers,Range:'bytes=2-5'}});
  assert.equal(part.status,206);assert.equal(part.headers.get('content-range'),'bytes 2-5/10');assert.equal(await part.text(),'2345');
  assert.equal((await fetch(base+'lessons/beta/video',{headers:{...headers,Range:'bytes=90-'}})).status,416);
  assert.equal((await fetch(base+'lessons/beta/progress',{method:'POST',headers,body:'{"seconds":90}'})).status,200);
  active=false;assert.equal((await fetch(base+'lessons/beta/video',{headers})).status,403);
 }finally{await new Promise(r=>server.close(r));s.close();await rm(dir,{recursive:true,force:true});}
});
