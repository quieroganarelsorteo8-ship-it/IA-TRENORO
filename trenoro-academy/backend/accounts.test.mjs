import test from 'node:test';
import assert from 'node:assert/strict';
import {openIdentity} from './identity.mjs';
import {makeAccountServer} from './accounts.mjs';
test('account HTTP flow uses email delivery, never exposes tokens before login, and supports reset',async()=>{
 const store=openIdentity(':memory:');const mail=[];
 const server=makeAccountServer(store,{env:{ACADEMY_ORIGIN:'https://fixture.invalid'},deliver:async m=>mail.push(m)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port+'/api/academy/auth/';
 const email='fixture@example.invalid',password='Fictitious password 123';
 const post=(path,b,token)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(b)});
 try{
  const registration=await post('register',{email,password});
  assert.equal(registration.status,202);assert.ok(!JSON.stringify(await registration.json()).includes(mail[0].token));
  assert.equal((await post('login',{email,password})).status,401);
  assert.equal((await post('resend',{email})).status,202);
  assert.equal((await post('verify',{token:mail[0].token})).status,400);
  assert.equal((await post('verify',{token:mail[1].token})).status,200);
  const login=await post('login',{email,password,academyPlan:'elite'});assert.equal(login.status,200);
  const {accessToken,account}=await login.json();assert.equal(account.active,false);
  assert.equal((await fetch(base+'me',{headers:{Authorization:'Bearer '+accessToken}})).status,200);
  assert.equal((await post('reset-request',{email})).status,202);
  assert.equal((await post('reset',{token:mail[2].token,password:'Another fictitious password 456'})).status,200);
  assert.equal((await fetch(base+'me',{headers:{Authorization:'Bearer '+accessToken}})).status,401);
 }finally{await new Promise(r=>server.close(r));store.close();}
});
test('email not configured fails closed',()=>{const s=openIdentity(':memory:');try{assert.throws(()=>makeAccountServer(s,{env:{}}));}finally{s.close();}});
