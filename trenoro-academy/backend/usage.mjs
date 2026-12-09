import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

function integer(value, fallback, min, max) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw Error('Invalid usage configuration');
  return n;
}
export function createUsage(env=process.env, {clock=()=>new Date()}={}) {
  const path=env.USAGE_DB || '/data/usage.sqlite';
  if(path!==':memory:') mkdirSync(dirname(path),{recursive:true,mode:0o700});
  const db=new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS daily (day TEXT NOT NULL, uid TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(day,uid)); CREATE TABLE IF NOT EXISTS monthly (month TEXT PRIMARY KEY, reserved INTEGER NOT NULL DEFAULT 0, calls INTEGER NOT NULL DEFAULT 0, answers INTEGER NOT NULL DEFAULT 0, refusals INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, free INTEGER NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 0);');
  const limit=integer(env.DAILY_QUERY_LIMIT,20,1,1000);
  const budget=integer(env.MONTHLY_BUDGET_MICROUSD,0,0,1000000000);
  const dates=()=>{const d=clock().toISOString();return [d.slice(0,10),d.slice(0,7)];};
  function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
  const ensure=month=>db.prepare('INSERT OR IGNORE INTO monthly(month) VALUES(?)').run(month);
  return {
    admit(userId){
      const [day,month]=dates();
      const uid=createHash('sha256').update(userId).digest('hex');
      return transaction(()=>{
        const row=db.prepare('SELECT n FROM daily WHERE day=? AND uid=?').get(day,uid);
        if((row?.n||0)>=limit)return false;
        db.prepare('INSERT INTO daily VALUES(?,?,1) ON CONFLICT(day,uid) DO UPDATE SET n=n+1').run(day,uid);
        ensure(month);db.prepare('UPDATE monthly SET calls=calls+1 WHERE month=?').run(month);
        // Keep only recent daily counters; monthly totals contain no user identifiers.
        db.prepare('DELETE FROM daily WHERE day<?').run(day);
        return true;
      });
    },
    reserve(amount){
      if(!Number.isSafeInteger(amount)||amount<=0)throw Error('Invalid reservation');
      const [,month]=dates();
      return transaction(()=>{
        ensure(month);
        const row=db.prepare('SELECT reserved FROM monthly WHERE month=?').get(month);
        if(amount>budget-row.reserved)return false;
        db.prepare('UPDATE monthly SET reserved=reserved+? WHERE month=?').run(amount,month);
        return true;
      });
    },
    record(outcome,mode='free'){
      const [,month]=dates();
      if(!['answers','refusals','errors'].includes(outcome)||!['free','paid'].includes(mode))throw Error('Invalid metric');
      transaction(()=>{ensure(month);db.prepare('UPDATE monthly SET '+outcome+'='+outcome+'+1,'+mode+'='+mode+'+1 WHERE month=?').run(month);});
    },
    summary(){const [,month]=dates();return {month,budgetMicroUSD:budget,dailyLimit:limit,...(db.prepare('SELECT * FROM monthly WHERE month=?').get(month)||{reserved:0,calls:0,answers:0,refusals:0,errors:0,free:0,paid:0})};},
    close(){db.close();}
  };
}
