(function(bangle,storage,events,mode){
  var clock=Date.now,SLOT_MS=300000,MAX_GAP_MS=2500;
  var performance=mode==="Performance"||mode==="Full";
  var settings=storage.readJSON("orbit.json",1)||{};
  var version=(storage.readJSON("orbit.info",1)||{}).version||"";
  var flashFree=storage.getFree(),nextFlash=clock()+1800000;
  var buffer="",rows=0,lastHeader,stopped=false;
  function writeRows(header){
    if(!buffer||!loadFile)return;
    if(storage.getFree()<131072){debugStatus="Low storage";return;}
    if(loadFile.write((loadFile.getLength()?"":header+"\n")+buffer)===false)
      throw new Error("write failed");
    buffer="";rows=0;debugStatus="Recording";
  }
  function stageFor(code){return +version>=0.133?(code===0?0:code<60?1:2):Math.max(0,Math.min(5,Math.round(code/20)));}
  var fields="raw used peak_calls wear_calcs sample_n sample_ms temp hr_start hr_ms light_ms save_n save_ms earth_n earth_ms moon_n moon_ms moon_geom graph_n graph_ms hist_bins new_bins sky_patch rest_patch full opening minute wear draw_ms max_draw_ms retries charge_changes backlight_ms unlocked_ms".split(" ");
  var binInfo,loadStats={},since=clock(),session=since,nextFlush=(Math.floor(since/SLOT_MS)+1)*SLOT_MS;
  var loadFile,loadDay,hrSince,lightSince;
  function resetLoad(){binInfo=undefined;loadStats.hr_move=loadStats.hr_resolved=loadStats.hr_charge=loadStats.hr_complete=loadStats.temp_ok=loadStats.save_fail=0;fields.forEach(function(k){loadStats[k]=0;});}
  resetLoad();
  function light(on,ms){
    if(lightSince!==undefined)loadStats.light_ms+=Math.max(0,ms-lightSince);
    lightSince=on?ms:undefined;
  }
  // Device events include changes requested by other apps and firmware.
  var lit,unlocked,stateAt,latestC,latestAt;
  var powerNames=["isGPSOn","isCompassOn","isHRMOn","isBarometerOn"];
  var powerCounts=[],polls=0;
  function state(name){
    try{if(typeof bangle[name]==="function")return !!bangle[name]();}catch(e){}
  }
  function account(now){
    var dt=Math.max(0,now-stateAt);
    if(lit)loadStats.backlight_ms+=dt;
    if(unlocked)loadStats.unlocked_ms+=dt;
    stateAt=now;
  }
  function backlightChanged(on){account(clock());lit=!!on;}
  function lockChanged(locked){account(clock());unlocked=!locked;}
  function initPower(now){
    stateAt=now;
    lit=state("isBacklightOn");
    var locked=state("isLocked");
    unlocked=locked===undefined?undefined:!locked;
  }
  function pollPower(){
    polls++;
    for(var i=0;i<powerNames.length;i++){
      var on=state(powerNames[i]);
      if(on!==undefined)powerCounts[i]=(powerCounts[i]||0)+(+on);
    }
  }
  function batteryMv(){
    // Bangle.js 2 divider, nominal firmware calibration (not cell-specific).
    try{
      if(typeof D3!=="undefined"&&typeof analogRead==="function"){
        var adc=0;
        for(var i=0;i<4;i++)adc+=analogRead(D3);
        if(adc>0&&isFinite(adc))return Math.round(adc*1050/0.3144);
      }
    }catch(e){}
    return "";
  }
  function flushLoad(now,force){
    if(!force&&now>=since&&now<nextFlush)return;
    account(now);
    if(storage.open&&now>since){
      try{
        var day=new Date(since).toISOString().slice(0,10).replace(/-/g,"");
        var name="orbitmon-"+day+".v2.csv";
        if(storage.getFree()>131072&&rows<3){
          if(loadDay!==day||!loadFile){
            if(buffer)writeRows(lastHeader);
            var old=storage.list(/^orbitmon-/, {sf:true}).filter(function(n){return /^orbitmon-\d{8}(?:\.v2)?\.csv$/.test(n)&&n!==name;}).sort();
            while(old.length>6)storage.open(old.shift(),"r").erase();
            loadFile=storage.open(name,"a");loadDay=day;
          }
          if(hrSince!==undefined){loadStats.hr_ms+=Math.max(0,now-hrSince);hrSince=now;}
          light(lightSince!==undefined,now);
          var pct=events&&events.getBattery?events.getBattery():"";
          var row=[since,now,session,version,Math.max(3,Math.min(15,settings.skyMinutes|0||5)),
            +(settings.restEco!==false),+!!bangle.isCharging(),pct];
          if(lit===undefined)loadStats.backlight_ms="";
          if(unlocked===undefined)loadStats.unlocked_ms="";
          fields.forEach(function(k){
            var common=k==="light_ms"||k==="backlight_ms"||k==="unlocked_ms"||
              k==="hr_ms"||k==="hr_start"||k==="charge_changes";
            row.push(performance||common?loadStats[k]:"");
          });
          row.push(batteryMv(),latestC,latestAt,polls);
          for(var i=0;i<powerNames.length;i++)row.push(powerCounts[i]);
          var header="start_ms,end_ms,session_ms,version,sky_min,eco,charging_end,battery_pct,"+fields.join(",")+
            ",battery_mv_est,case_c,temp_ms,polls,gps_on_n,compass_on_n,hrm_on_n,baro_on_n,mode,ram_free_jsvars,flash_free_bytes";
          var age=latestAt===undefined?"":Math.round(now-latestAt);
          row.push(mode,process.memory(false).free,flashFree,age,
            +(age!==""&&age>=0&&age<=300000&&!row[6]),loadStats.temp_ok,
            loadStats.hr_move,loadStats.hr_resolved,loadStats.hr_charge,loadStats.hr_complete,
            loadStats.save_fail,session===since?1:0);
          var d=binInfo||{},w=d.window||{};
          row.push(d.bucket,d.result,d.result<=100?stageFor(d.result):"",d.reason,d.runMs,d.activity300,
            d.coverageSec,d.activityCoverageSec,w.hrSeconds,w.goodSeconds,d.confidence);
          header+=",temp_age_ms,temp_valid,temp_ok,hr_motion_stop,hr_condition_stop,hr_charge_stop,hr_complete,save_fail,session_start,bin_id,result_code,rest_level,result_reason,run_ms,scaled_sum_g,coverage_s,activity_coverage_s,window_hr_s,window_good_s,max_conf_pct";
          buffer+=row.join(",")+"\n";
          rows++;
          lastHeader=header;
          if(force||rows>=3||day!==new Date(now).toISOString().slice(0,10).replace(/-/g,""))
            writeRows(header);
        }else if(rows>=3){
          writeRows(lastHeader);
        }else debugStatus="Low storage";
      }catch(e){debugStatus="Write failed";}
    }
    if(hrSince!==undefined)hrSince=now;
    if(lightSince!==undefined)lightSince=now;
    polls=0;powerCounts=[];
    resetLoad();since=now;nextFlush=(Math.floor(now/SLOT_MS)+1)*SLOT_MS;
  }
  var debugFile,debugDay,debugBytes,debugProfile="",debugStatus="Ready",lastStatus="",lastOptical="";
  var stats=[],rawAt=-1,pendingRow;
  function metrics(bucket){
    var i=bucket%2,m=stats[i];
    if(!m||m.bucket!==bucket)m=stats[i]={bucket:bucket,scheduled:0,wear:0,drawMs:0,maxDraw:0,
      gaps:0,gapMs:0,maxGap:0,overlap:0,sinceRaw:0};
    return m;
  }
  function partition(start,end,visit){
    var last=Math.floor(end/SLOT_MS),first=Math.max(last-1,Math.floor(start/SLOT_MS));
    for(var b=first;b<=last;b++){
      var span=Math.min(end,(b+1)*SLOT_MS)-Math.max(start,b*SLOT_MS);
      if(span>0)visit(metrics(b),span);
    }
  }
  function recordDraw(kind,start,end){
    if(!performance||end<start)return;
    var m=metrics(Math.floor(start/SLOT_MS));
    loadStats.draw_ms+=end-start;loadStats.max_draw_ms=Math.max(loadStats.max_draw_ms,end-start);
    if(kind==="opening"||kind==="wear")loadStats[kind]++;
    if(kind==="scheduled")m.scheduled++;
    if(kind==="wear")m.wear++;
    m.maxDraw=Math.max(m.maxDraw,end-start);
    partition(start,end,function(row,span){row.drawMs+=span;if(rawAt>=0)row.sinceRaw+=span;});
  }
  function receive(now){
    loadStats.raw++;
    if(mode!=="Full")return;
    if(rawAt>=0&&now-rawAt>MAX_GAP_MS){
      partition(rawAt,now,function(m,span){
        m.gaps++;m.gapMs+=span;m.maxGap=Math.max(m.maxGap,now-rawAt);m.overlap+=m.sinceRaw;
      });
    }
    if(stats[0])stats[0].sinceRaw=0;
    if(stats[1])stats[1].sinceRaw=0;
    rawAt=now;
    if(pendingRow){debugRow(pendingRow.event,pendingRow.entry);pendingRow=undefined;}
  }
  function debugRow(event,d) {
    if(mode!=="Full"||!storage.open||stopped)return;
    try{
      var ms=clock(),utc=new Date(ms).toISOString(),day=utc.slice(0,10);
      var name="orbit-debug-"+day.replace(/-/g,"")+".v3.csv";
      if(!debugFile||day!==debugDay){
        var names=storage.list(/^orbit-debug-/, {sf:true}).filter(function(n){
          return /^orbit-debug-(?:\d{8}\.v3\.csv|\d{4}-\d{2}-\d{2}(?:\.v2\.c(?:sv)?|\.csv))$/.test(n)&&n!==name;
        }).sort(function(a,b){return a.replace(/-/g,"")<b.replace(/-/g,"")?-1:1;});
        while(names.length>2)storage.open(names.shift(),"r").erase();
        debugFile=storage.open(name,"a");debugBytes=debugFile.getLength();debugDay=day;
      }
      var w=d&&d.window||{},bin=d||{},code=bin.result;
      var values=[utc,event,version,d?new Date(d.bucket*SLOT_MS).toISOString():"",
        bin.coverageSec,bin.activityCoverageSec,bin.activity,bin.activity300,bin.peaks,
        w.noiseG,w.driftG,w.stationary,w.shortStill,w.temperature,w.tempAt,w.tempRate,w.delta,
        w.hrSeconds,w.goodSeconds,bin.confidence,bin.wearSeconds,w.state,w.reason,
        code,code<=100?stageFor(code):"",bin.reason,lastStatus+(lastOptical?" / "+lastOptical:"")];
      var m=d&&stats[d.bucket%2];if(!m||m.bucket!==d.bucket)m={};
      var line=values.join(",")+","+debugProfile+","+[w.seconds,w.shortSeconds,bin.pausedSec,m.scheduled,m.wear,m.drawMs,m.maxDraw,m.gaps,m.gapMs,m.maxGap,m.overlap].join(",")+"\n";
      if(!debugBytes)line="utc,event,version,bin_start_utc,coverage_s,activity_coverage_s,peak_sum_g,scaled_sum_g,peaks,noise_rms_g,pose_rms_g,still60,still10,case_c,temp_ms,rate_c_min,delta_c,hr_s,good_hr_s,max_conf_pct,off_s,window_state,window_reason,result_code,rest_level,result_reason,last_probe,peak_gate_g,T1,T2,T3,T4,T5,noise_limit_g,pose_limit_g,temp_limit_c,confidence_limit_pct,absent_ratio,probe_s,eco,wear_enabled,hold,valid_s60,valid_s10,paused_s,scheduled_full_count,wear_patch_count,draw_ms,max_draw_ms,raw_gap_count,raw_gap_ms,max_raw_gap_ms,draw_gap_overlap_ms\n"+line;
      if(debugBytes+line.length>131072){debugStatus="Daily limit";return;}
      if(storage.getFree()<131072){debugStatus="Low storage";return;}
      debugFile.write(line);debugBytes+=line.length;debugStatus="Recording";
    }catch(e){debugFile=undefined;debugStatus="Write failed";}
  }
  function staged(restService,g,args){
    storage.erase("orbit.perfrequest");
    // Staged diagnostic; only the last pass writes pixels.
    var blank={setColor:function(){},drawLine:function(){},setPixel:function(){}};
    var times=[],i,t;
    for(i=0;i<=5;i++){
      args.diagnosticStage=i;
      t=Date.now();
      restService.draw(i===5?g:blank,args);
      times.push(Date.now()-t);
    }
    storage.writeJSON("orbit.perfdiag.json",{
      visit:times[0],classify:times[1],geometry:times[2],
      daylight:times[3],noLines:times[4],fullRest:times[5],
      bars:args.perf.bars,at:Date.now()});
  }
  function configure(s,profile){
    settings=s;
    if(mode!=="Full")return;
      debugProfile=[profile.restThreshold,profile.restActivityT1,profile.restActivityT2,profile.restActivityT3,
        profile.restActivityT4,profile.restActivityT5,profile.restWearNoiseG,profile.restWearDriftG,profile.restTempDeltaC,
        profile.restPulseConfidence,profile.restAbsentRatio,profile.restProbeSeconds,profile.restEco,profile.restWearEnabled,profile.restWearHold].join(",");
  }
  var saveFault=false;
  function saved(event,entry,elapsed,status,optical){
    lastStatus=status;lastOptical=optical;
    if(entry)binInfo=entry;
    if(event==="history_write_failed")loadStats.save_fail++;
    if(event==="saved"){
      loadStats.save_n++;loadStats.save_ms+=elapsed;
      if(entry)loadStats.new_bins++;
    }else if(event==="history_write_failed"&&!saveFault){
      saveFault=true;
      try{storage.writeJSON("orbitmon.fault.json",{at:clock(),version:version,
        event:event,free:process.memory(false).free,flash:storage.getFree()});}catch(e){}
    }
    if(mode!=="Full")return;
    if(entry&&rawAt<(entry.bucket+1)*SLOT_MS){
      if(pendingRow)debugRow(pendingRow.event,pendingRow.entry);
      pendingRow={event:event,entry:entry};
    }else if(entry||event!=="saved")debugRow(event,entry);
  }
  function sample(engine,a,now,nextControl){
    if(++loadStats.used%128!==64||now>=nextControl){engine.sample(a,now);return;}
    var before=loadStats.save_n,started=clock();
    engine.sample(a,now);
    if(before===loadStats.save_n){
      loadStats.sample_ms+=clock()-started;
      loadStats.sample_n++;
    }
  }
  function probe(on,now){
    if(on){hrSince=now;loadStats.hr_start++;}
    else if(hrSince!==undefined){
      loadStats.hr_ms+=Math.max(0,now-hrSince);hrSince=undefined;
    }
  }
  function changed(){loadStats.charge_changes++;}
  function tick(){
    var now=clock();
    if(now>=nextFlash){flashFree=storage.getFree();nextFlash=now+1800000;}
    flushLoad(now,false);
    if(mode!=="Eco")pollPower();
  }
  function stop(){
    if(stopped)return;
    clearInterval(timer);
    if(pendingRow)debugRow(pendingRow.event,pendingRow.entry);
    stopped=true;
    flushLoad(clock(),true);
    try{writeRows(lastHeader);}catch(e){debugStatus="Write failed";}
    bangle.removeListener("backlight",backlightChanged);
    bangle.removeListener("lock",lockChanged);
    bangle.removeListener("charging",changed);
    events.removeListener("kill",stop);
    delete bangle.tenkyuMonitor;
  }
  initPower(clock());
  bangle.on("backlight",backlightChanged);
  bangle.on("lock",lockChanged);
  bangle.on("charging",changed);
  events.on("kill",stop);
  if(mode!=="Eco")pollPower();
  var timer=setInterval(tick,mode==="Eco"?300000:30000);
  bangle.tenkyuMonitor={mode:mode,performance:performance,stats:loadStats,
    staged:staged,light:light,recordDraw:recordDraw,configure:configure,saved:saved,debug:debugRow,
    sample:sample,receive:receive,probe:probe,stop:stop,
    temperature:function(c,ms){latestC=c;latestAt=ms;loadStats.temp_ok++;},
    status:function(){return mode+" "+debugStatus;}};
})(Bangle,require("Storage"),E,mode);
