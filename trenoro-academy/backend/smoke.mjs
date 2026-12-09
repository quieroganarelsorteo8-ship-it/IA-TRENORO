import { startLab } from './lab.mjs';
import { REFUSAL } from './tutor.mjs';

// Local-only smoke check, random credentials, no external services.
const lab=await startLab();
try {
  const cases=[];
  for(const [i,plan] of ['basic','pro','elite'].entries()){
    for(const [j,topic] of ['ALFA','BETA','GAMMA'].entries()){
      const response=await fetch(lab.url+'/api/academy/ai/chat',{
        method:'POST',
        headers:{Authorization:'Bearer '+lab.tokens[plan],'Content-Type':'application/json'},
        body:JSON.stringify({question:'Explicame '+topic}),
        signal:AbortSignal.timeout(10000)
      });
      const body=await response.json();
      const expected=j<=i;
      const passed=response.status===200 && (expected?body.answer.includes(topic)&&body.sources.length===1:body.answer===REFUSAL&&body.sources.length===0);
      cases.push({plan,topic,expected:expected?'answer':'refusal',passed});
    }
  }
  console.log(JSON.stringify({mode:'simulated-local',cases,passed:cases.filter(c=>c.passed).length,total:cases.length},null,2));
  if(cases.some(c=>!c.passed))process.exitCode=1;
}finally{await lab.close();}
