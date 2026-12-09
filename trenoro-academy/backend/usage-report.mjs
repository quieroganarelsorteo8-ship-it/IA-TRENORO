import { createUsage } from './usage.mjs';
const usage=createUsage();
try { console.log(JSON.stringify(usage.summary(),null,2)); } finally { usage.close(); }
