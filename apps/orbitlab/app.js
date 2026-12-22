(function () {
  var Storage = require("Storage");
  var PROFILE = "orbit.restcfg.json";
  var LAB_ID = "orbitlab";
  var engine,continuous=false,minutes=30,session;
  var modes=["Off","Eco","Power","Performance","Full"];
  var mode=Math.max(0,modes.indexOf((Storage.readJSON("orbitlab.json",1)||{}).mode));
  function showRenderDiagnostics(s){
    var p=Bangle.orbitPerf||{full:{},staged:{},restParts:{}};
    function row(v){return {value:0,min:0,max:0,
      format:function(){return v===undefined?"--":String(v)+" ms";}};}
    var m={"":{title:"Draw timing"},"< Back":function(){menu();}};
    if(!p)m["Status"]=row("Not measured");
    else{
      var f=p.full||{},q=p.staged||{};
      m["Full total"]=row(f.total);
      m["Full Earth"]=row(f.earth);
      m["Full Moon"]=row(f.moon);
      m["Full Dial"]=row(f.dial);
      m["Full Rest"]=row(f.rest);
      var z=p.restParts||{};
      // High-frequency diagnostic timers are disabled for performance.
      m["Rest detail"]={value:0,min:0,max:0,format:function(){return "Off";}};
      m["Rest bars"]={value:0,min:0,max:0,format:function(){return String(z.bars||0);}};
      m["Saved full"]={value:0,min:0,max:0,format:function(){
        var c=Storage.readJSON("orbit.perfdiag.json",1);
        return c&&typeof c.fullRest==="number"?Math.round(c.fullRest)+" ms":"--";}};
      m["No lines"]={value:0,min:0,max:0,format:function(){
        var c=Storage.readJSON("orbit.perfdiag.json",1);return c&&typeof c.noLines==="number"?Math.round(c.noLines)+" ms":"--";}};
      var names=[["Visit only","visit"],["Classify","classify"],
        ["Geometry","geometry"],["Daylight","daylight"]];
      names.forEach(function(pair){
        m[pair[0]]={value:0,min:0,max:0,format:function(){
          var c=Storage.readJSON("orbit.perfdiag.json",1);
          return c&&typeof c[pair[1]]==="number"?
            Math.round(c[pair[1]])+" ms":"--";}};
      });
      m["Run staged test"]=function(){
        if(!Bangle.tenkyuMonitor||!Bangle.tenkyuMonitor.performance){E.showAlert("Apply Performance or Full first").then(menu);return;}
        Storage.erase("orbit.perfdiag.json");
        Storage.write("orbit.perfrequest","1");
        E.showAlert("Test queued. Return to tenkyu, then reopen Draw timing.", "Draw timing").then(function(){showRenderDiagnostics(s);});
      };
      m["Stage total"]=row(q.total);
      m["Stage Earth"]=row(q.earth);
      m["Stage Moon"]=row(q.moon);
      m["Stage Dial"]=row(q.dial);
      m["Stage Rest"]=row(q.rest);
    }
    E.showMenu(m);
  }
  function menu(){
    var active=Bangle.tenkyuMonitor;
    E.showMenu({
      "":{title:"tenkyu Monitor"},
      "< Back":function(){load();},
      "Background":{value:mode,min:0,max:modes.length-1,format:function(i){return modes[i];},
        onchange:function(i){mode=i;}},
      "Apply & exit":function(){
        if(Storage.writeJSON("orbitlab.json",{mode:modes[mode]})===false){
          E.showAlert("Write failed").then(menu);return;
        }
        load();
      },
      "Rest Lab":labMenu,
      "Draw timing":showRenderDiagnostics,
      "Delete log":function(){logs(0);},
      "Status":function(){
        E.showAlert(Bangle.orbitMonitorError||(active?active.status():"Off"),"Background").then(menu);
      }
    });
  }
  function logs(page){
    var names=Storage.list(/^orbit(mon-|lab-|-(debug|load)-)/,{sf:true}).filter(function(name){
      return /^orbitmon-\d{8}(?:\.v2)?\.csv$/.test(name)||
        /^orbitlab-[a-z0-9]+-(raw|out|cmp)\.csv$/.test(name)||
        /^orbit-(load|debug)-\d{8}(\.v[23])?\.csv$/.test(name);
    }).sort().reverse();
    var m={"":{title:"Delete log"},"< Back":menu};
    if(!names.length){E.showAlert("No logs").then(menu);return;}
    names.slice(page*6,page*6+6).forEach(function(name){
      m[name.replace(/^orbit/,"").replace(/\.csv$/,"")]=function(){
        if(Bangle.tenkyuMonitor){
          E.showAlert("Apply Off first").then(menu);return;
        }
        E.showPrompt("Delete "+name+"?").then(function(yes){
          if(yes)Storage.open(name,"r").erase();
          logs(yes?0:page);
        });
      };
    });
    if(page)m["Previous"]=function(){logs(page-1);};
    if((page+1)*6<names.length)m["Next"]=function(){logs(page+1);};
    E.showMenu(m);
  }
  function labMenu(){
    if(!engine){
      engine={};
      (new Function("exports",Storage.read("orbitlab.rest")))(engine);
    }
    recordingMenu();
  }
  var config = Storage.readJSON("orbit.json",1) || {};

  function recordingMenu() {
    E.showMenu({
      "": {title:"Rest Lab"},
      "< Back": menu,
      "HRM continuous": {value:continuous,onchange:function (v) { continuous=v; }},
      "Minutes": {value:minutes,min:10,max:120,step:5,onchange:function (v) { minutes=v; }},
      "Save test profile": function () {
        if (Storage.readJSON(PROFILE,1)) {
          E.showAlert("Profile already exists", "Rest Lab").then(menu);
          return;
        }
        var p=engine.restProfile(config);
        Storage.writeJSON(PROFILE,p);
        E.showAlert(PROFILE,"Profile saved").then(menu);
      },
      "Start recording": start
    });
  }

  function start() {
    if (Storage.getFree()<131072) { E.showAlert("Low storage","Rest Lab").then(menu); return; }
    var t=Date.now(), prefix="orbitlab-"+t.toString(36);
    var raw=Storage.open(prefix+"-raw.csv","w");
    var decisions=Storage.open(prefix+"-out.csv","w");
    var comparison=Storage.open(prefix+"-cmp.csv","w");
    var compareBuffer="", lastCompare=-1;
    var buffered="", out="", lastBucket=-1, lastRow="", failed=false;
    var settings=engine.restProfile(config,Storage.readJSON(PROFILE,1));
    session={end:t+minutes*60000};
    var active=session, listeners={}, service;
    var shared=Bangle.orbitRest;
    if(!shared||!shared.isEnabled()||!shared.subscribe||
       JSON.stringify(shared.profile())!==JSON.stringify(settings))shared=undefined;
    function guardWrite(file,data) {
      if (!data || failed) return;
      try {
        if (file.write(data)===false) throw new Error("write failed");
      } catch(e) { failed=true; }
    }
    function flush() {
      guardWrite(raw,buffered); buffered="";
      guardWrite(decisions,out); out="";
      guardWrite(comparison,compareBuffer); compareBuffer="";
    }
    function sample(kind,a,b,c,d,e,ms) {
      buffered+=[ms===undefined?Date.now():ms,kind,a,b,c,d,e,"",""].join(",")+"\n";
      if (buffered.length>=900) flush();
    }
    function sensorRecord(kind,value,ms){
      if(session!==active)return;
      // Keep Celsius and control metadata separate from the acceleration columns.
      buffered+=[ms,kind,"","","","","",kind==="temperature"?value:"",kind==="temperature"?"":value].join(",")+"\n";
    }
    function receive(name,data) {
      var handle=listeners[name];
      if (handle) handle(data);
    }
    function onAccel(a) {
      var ms=Date.now();

      if (a && isFinite(a.x)&&isFinite(a.y)&&isFinite(a.z))
        sample("accel",a.x,a.y,a.z,"","",ms);
      receive("accel",a);
    }
    function onHRM(h) {
      var ms=Date.now();

      if (h && isFinite(h.bpm)&&isFinite(h.confidence))
        sample("hrm","","","",h.bpm,h.confidence,ms);
      receive("HRM",h);
    }
    function onCharge(v) { sample("charging",v?1:0); receive("charging",v); }
    function writeResult(snapshot) {
      if(!snapshot||!snapshot.diag)return;
      var list=snapshot.diag;
      var d=list[list.length-1];
      if (!d || d.bucket<lastBucket || (d.bucket+1)*300000<=t) return;
      var row=[d.bucket*300000,(d.bucket+1)*300000,d.result,d.reason,d.coverageSec,
        d.driftG,d.activity,d.activity300,d.peaks,d.pulse,d.confidence,0,"",d.activityCoverageSec,d.pausedSec,d.window.temperature,d.window.tempRate,d.window.reason,d.window.tempAt].join(",")+"\n";
      if (row!==lastRow) {
        out+=row; lastRow=row; lastBucket=d.bucket;
      }
    }
    var device={
      on:function (name,fn) { listeners[name]=fn; },
      removeListener:function (name,fn) { if (listeners[name]===fn) delete listeners[name]; },
      isHRMOn:function () { return Bangle.isHRMOn(); },
      setHRMPower:function (on) { return Bangle.setHRMPower(on,LAB_ID+"probe"); },
      isCharging:function () { return Bangle.isCharging(); }
    };
    var storage={
      readJSON:function (name) { if(name==="orbit.json")return settings; },
      writeJSON:function (name,snapshot) { if(name==="orbit.rest.json")writeResult(snapshot); }
    };
    function writeComparison(ms,partial) {
      if (!partial && Math.floor(ms/10000)===lastCompare) return;
      lastCompare=Math.floor(ms/10000);
      var r=service&&service.getEngine()?service.getEngine().getWear(ms):engine.wearTracker(settings).result(ms);
      compareBuffer+=[r.start,r.time,r.state,r.seconds,r.noiseG,r.driftG,r.hrSeconds,r.goodSeconds,r.ratio,partial?1:0,r.temperature,r.tempRate,r.reason,r.delta,r.tempAt].join(",")+"\n";
    }
    function stop(message, showMenu) {
      if (session!==active) return;
      session=undefined;
      clearInterval(active.timer);
      Bangle.removeListener("accel",onAccel);
      Bangle.removeListener("HRM",onHRM);
      Bangle.removeListener("charging",onCharge);
      E.removeListener("kill",onKill);
      if (service && service.getEngine()) {
        service.sync(Date.now());
        var current=service.getEngine(), live=current.getLive(), diag=current.getDiagnostics();
        out+=[live.bucket*300000,Date.now(),255,"partial_unconfirmed",diag.coverageSec,diag.driftG,live.activity,"",live.peaks,diag.pulse,diag.confidence,1,live.level,diag.activityCoverageSec,diag.pausedSec,diag.window.temperature,diag.window.tempRate,diag.window.reason,diag.window.tempAt].join(",")+"\n";
        writeComparison(Date.now(),true);
        if(shared)shared.subscribe(undefined);
        else service.configure({restEnabled:false});
      }
      if (continuous) {
        try { Bangle.setHRMPower(0,LAB_ID); } catch(e) {}
      }
      if(!service)writeComparison(Date.now(),true);
      flush();
      if (showMenu) E.showAlert(failed?"Write failed":message,"Rest Lab").then(menu);
    }
    function onKill() { stop("",false); }
    function tick() {
      service.sync(Date.now());
      writeComparison(Date.now(),false);
      flush();
      if (failed || Storage.getFree()<131072 || Date.now()>=active.end)
        stop(Date.now()>=active.end?"Recording saved":"Low storage",true);
    }
    guardWrite(raw,"time_ms,type,x_g,y_g,z_g,bpm,confidence,temperature_c,event_value\n");
    guardWrite(decisions,"start_ms,end_ms,result,reason,coverage_s,drift_g,raw_sum_g,peak_sum_g,peaks,pulse,confidence,partial,provisional_result,activity_coverage_s,paused_s,temperature_c,rate_c_min,wear_reason,temp_at_ms\n");
    guardWrite(comparison,"start_ms,end_ms,state,accel_seconds,noise_g,drift_rms_g,hr_seconds,good_seconds,good_ratio,partial,temperature_c,rate_c_min,reason,delta_c,temp_at_ms\n");
    if (failed || Storage.getFree()<131072) { stop("Low storage",true); return; }
    // A custom test profile needs its own reducer. Matching profiles share tenkyu.
    if(shared){
      service=shared;
      shared.subscribe({event:sensorRecord,result:writeResult});
    }else{
      service=engine.install(device,storage,{on:function () {},getBattery:function () { return E.getBattery(); }},Date.now,sensorRecord,Bangle);
    }
    Bangle.on("accel",onAccel);
    Bangle.on("HRM",onHRM);
    Bangle.on("charging",onCharge);
    E.on("kill",onKill);
    if (continuous) {
      try {
        if (!Bangle.setHRMPower(1,LAB_ID)) throw new Error("HRM unavailable");
      } catch(e) { stop("HRM unavailable",true); return; }
    }
    sample("charging",Bangle.isCharging()?1:0);
    // Include the frozen settings and HRM mode in the raw capture.
    buffered+=t+",profile,"+encodeURIComponent(JSON.stringify(settings))+","+(continuous?"continuous":"tenkyu")+",,,,,\n";
    active.timer=setInterval(tick,4000);
    E.showMenu({"":{title:"Recording"},"< Stop":function () { stop("Recording saved",true); }});
  }
  menu();
}());
