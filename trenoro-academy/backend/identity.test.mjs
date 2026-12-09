import test from 'node:test';
import assert from 'node:assert/strict';
import {openIdentity,makeIdentityServer} from './identity.mjs';
const password='Fictitious test password 123';
test('verification, session, membership change and expiry',async()=>{
 let now=1000000;const s=openIdentity(':memory:',()=>now);
 try{
  const u=await s.register('Fixture@example.invalid',password);
  assert.equal(await s.login('fixture@example.invalid',password),null);
  assert.equal(s.verify(u.verificationToken),true);
  assert.equal(s.verify(u.verificationToken),false);
  const t=await s.login('fixture@example.invalid',password);
  assert.equal(s.account(t).active,false);
  s.grant(u.uid,'basic',now+2000);assert.equal(s.account(t).academyPlan,'basic');
  s.grant(u.uid,'elite',now+1000);assert.equal(s.account(t).academyPlan,'elite');
  now+=1001;assert.equal(s.account(t).active,false);
  s.grant(u.uid,'pro',now+2000);s.revoke(u.uid);assert.equal(s.account(t).active,false);
  s.logout(t);assert.equal(s.account(t),null);
 }finally{s.close();}
});
test('password reset consumes token and invalidates sessions',async()=>{
 const s=openIdentity(':memory:');try{
  const u=await s.register('fixture@example.invalid',password);s.verify(u.verificationToken);
  const t=await s.login(u.email,password);
  const r=s.resetRequest(u.email);const next='New fictitious password 456';
  assert.equal(await s.reset(r.resetToken,next),true);
  assert.equal(s.account(t),null);assert.equal(await s.login(u.email,password),null);
  assert.ok(await s.login(u.email,next));assert.equal(await s.reset(r.resetToken,password),false);
 }finally{s.close();}
});
test('private verification requires both service key and valid session',async()=>{
 const s=openIdentity(':memory:');const u=await s.register('fixture@example.invalid',password);s.verify(u.verificationToken);
 const t=await s.login(u.email,password);s.grant(u.uid,'basic',Date.now()+60000);
 const key='fixture-key-not-a-secret-1234567890';const server=makeIdentityServer(s,{MEMBERSHIP_SERVICE_KEY:key});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const url='http://127.0.0.1:'+server.address().port+'/verify';
  assert.equal((await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+t}})).status,403);
  assert.equal((await fetch(url,{method:'POST',headers:{'X-TRENORO-Service-Key':key}})).status,401);
  const response=await fetch(url,{method:'POST',headers:{'X-TRENORO-Service-Key':key,Authorization:'Bearer '+t},body:JSON.stringify({academyPlan:'elite'})});
  assert.equal(response.status,200);assert.equal((await response.json()).academyPlan,'basic');
 }finally{await new Promise(r=>server.close(r));s.close();}
});
