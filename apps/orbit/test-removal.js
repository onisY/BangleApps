// Synthetic service tests. Accelerometer events at 5 Hz, HR at 1 Hz.
const assert=require("assert"),vm=require("vm"),fs=require("fs"),EventEmitter=require("events");
const base=Date.UTC(2026,0,1);
function check(mode){
  const b=new EventEmitter(),events=new EventEmitter(),power=[],data=[],files={},timers=new Map();
  let now=base,next=1,hr=false,removed=false,charge=false;
  b.isCharging=()=>charge;
  b.setHRMPower=v=>{hr=!!v;power.push([(now-base)/1000,v]);return hr;};
  b.isHRMOn=()=>hr;
  b.getOptions=()=>({hrmWearDetect:true});
  if(mode==="optical")b.hrmRd=reg=>reg===0?0x21:removed?0x84:0x87;
  b.getPressure=()=>({then:cb=>cb({temperature:mode==="warm"?32:24})});
  const ctx={exports:{},setTimeout:(fn,ms)=>{timers.set(++next,{at:now+ms,fn});return next;},clearTimeout:i=>timers.delete(i)};
  vm.runInNewContext(fs.readFileSync(__dirname+"/rest.js","utf8"),ctx);
  const app=ctx.exports.install(b,{readJSON:k=>files[k],writeJSON:(k,v)=>{if(k==="orbit.rest.json"&&v.diag.length)data.push(v.diag[0]);files[k]=JSON.parse(JSON.stringify(v));}},events,()=>now);
  for(let t=0;t<=2400000;t+=200){
    now=base+t;
    for(const [key,timer] of timers)if(timer.at<=now){timers.delete(key);timer.fn();}
    removed=t>=150000&&t<1800000;
    // A short placement, repeated vibration every 20s, then pickup.
    let x=t>=150000&&t<160000||t>=1800000&&t<1860000?.6*Math.sin(t/500):
      removed&&t%20000<1000?.07*Math.sin(t/200):0;
    if(t%300000>=7000)b.emit("accel",{x,y:0,z:1});
    if(hr&&t%1000===0&&(!removed||mode!=="missing"&&mode!=="optical"))
      b.emit("HRM",{bpm:72,confidence:removed&&mode!=="pulse"?30:98});
  }
  app.sync(now);
  console.log(mode,power.filter(v=>v[1]).map(v=>v[0]),data.map(d=>d.result));
  assert(!hr);
  if(mode==="optical"||mode==="cool"){
    assert.equal(data[4].result,254);assert.equal(data[5].result,254);
    assert(!power.some(([s,v])=>v&&s>=1200&&s<1800));
    assert.notEqual(data[7].result,254);
  }else assert(!data.some(d=>d.result===254));
}
["optical","cool","missing","warm","pulse"].forEach(check);
