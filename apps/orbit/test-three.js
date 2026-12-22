const assert=require("assert"),r=require("./rest.js");
const t=Date.UTC(2026,11,15),s=300000;
function run(amplitude,burst=300000,period=300000,step=200){
  const e=r.create({nowMs:t,activityScale:1.65});
  for(let i=0;i<=s;i+=step){
    e.sample({x:i%period<burst?amplitude*Math.sin(i*2*Math.PI/1000):0,y:0,z:1},t+i);
  }
  return e.snapshot().diag[0];
}
const quiet=run(0),shock=run(2,1000),daily=run(.16),sport=run(.6),bursts=run(1,5000,10000);
assert.equal(quiet.result,100);assert.equal(shock.result,100);
assert.equal(daily.result,50);assert.equal(sport.result,0);
assert(bursts.activity300>200&&bursts.runMs<10000);assert.equal(bursts.result,50);
assert.equal(run(.6,300000,300000,80).result,0);
assert.deepStrictEqual([0,20,40,50,60,80,100].map(r.stageFor),[0,1,1,1,2,2,2]);
assert.deepStrictEqual([9999,10000,29999,30000].map(ms=>r.activityLevel(5,r.activityDefaults,ms)),[100,50,50,50]);
assert.deepStrictEqual([29999,30000].map(ms=>r.activityLevel(200,r.activityDefaults,ms)),[50,0]);
console.log("PASS: three levels, isolated impact, intermittent and sustained motion, legacy bars");
