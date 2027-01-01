/* tenkyu 0.138 (orbit storage) */
(function(){
  var W=g.getWidth(),H=g.getHeight();
  var Storage=require("Storage"),CFGFILE="orbit.json";
  var cfg=Storage.readJSON(CFGFILE,1)||{};
  var sysCfg=Storage.readJSON("setting.json",1)||{};
  var VIEWLIGHT_MS=isFinite(sysCfg.timeout)&&sysCfg.timeout>0?
    Math.max(1000,+sysCfg.timeout*1000):10000; // Never leave touch/backlight on indefinitely.
  sysCfg=undefined;
  /* Normalize persisted settings and migrate legacy coordinates once. */
  (function(){
    var changed=false;
    function set(k,v){if(cfg[k]!==v){cfg[k]=v;changed=true;}}

    /* Default to the Chiyoda ward office without loading place tables.
       Preserve any previously selected place, manual coordinates or GPS fix. */
    if(cfg.locationSource===undefined&&cfg.locationMode===undefined&&
       !cfg.locName&&!cfg.locPref&&cfg.manualLat===undefined&&cfg.manualLon===undefined&&
       cfg.lat===undefined&&cfg.lon===undefined&&cfg.countryName===undefined&&
       cfg.pref===undefined&&cfg.municipality===undefined&&cfg.place===undefined){
      set("locationSource","place");set("locationMode",0);
      set("countryName","Japan");set("locPref","Tokyo");set("locName","Chiyoda-ku");
      set("pref",12);set("municipality",0);set("place",0);set("placeStateVersion",1);
      set("manualLat",35.694);set("manualLon",139.7536);
      set("tzBase",540);set("tzRule",0);
    }

    var sun=isFinite(cfg.sunSize)?(cfg.sunSize|0):8;
    var earth=isFinite(cfg.earthSize)?(cfg.earthSize|0):42;
    var moon=isFinite(cfg.moonSize)?(cfg.moonSize|0):15;
    sun=Math.max(6,Math.min(15,sun));
    earth=Math.max(25,Math.min(50,earth));
    moon=Math.max(14,Math.min(16,moon));
    var mn=earth+moon+4;
    var orb=isFinite(cfg.moonOrbit)?(cfg.moonOrbit|0):62;
    orb=Math.max(mn,Math.min(70,orb));
    set("sunSize",sun);set("earthSize",earth);set("moonSize",moon);set("moonOrbit",orb);
    set("layoutVersion",2);
    var dp=isFinite(cfg.datePos)?(cfg.datePos|0):2,tp=isFinite(cfg.timePos)?(cfg.timePos|0):0;
    var ds=isFinite(cfg.dateSize)?(cfg.dateSize|0):22,ts=isFinite(cfg.timeSize)?(cfg.timeSize|0):22;
    set("datePos",Math.max(0,Math.min(2,dp)));set("timePos",Math.max(0,Math.min(2,tp)));
    set("dateSize",Math.max(12,Math.min(30,ds)));set("timeSize",Math.max(12,Math.min(30,ts)));
    /* Bangle time remains the default. Place time is opt-in. */
    set("timeSource",(cfg.timeSource===1||cfg.timeSource==="1")?1:0);
    set("orbitHourSize",Math.max(6,Math.min(12,isFinite(cfg.orbitHourSize)?cfg.orbitHourSize|0:8)));
    set("orbitHourStep",[1,2,3,6].indexOf(cfg.orbitHourStep)>=0?cfg.orbitHourStep:1);
    set("orbitHourEnabled",cfg.orbitHourEnabled===undefined?false:cfg.orbitHourEnabled!==false);
    if(!isFinite(cfg.orbitHourColor))set("orbitHourColor",0xFFFF);

    var lat,lon;
    if(cfg.coordVersion!==2){
      lat=isFinite(cfg.lat)?+cfg.lat:(isFinite(cfg.manualLat)?+cfg.manualLat:35.694);
      lon=isFinite(cfg.lon)?+cfg.lon:(isFinite(cfg.manualLon)?+cfg.manualLon:139.754);
      set("coordVersion",2);
    }else{
      lat=isFinite(cfg.manualLat)?+cfg.manualLat:35.694;
      lon=isFinite(cfg.manualLon)?+cfg.manualLon:139.754;
    }
    lat=Math.max(-90,Math.min(90,lat));
    lon=Math.max(-180,Math.min(180,lon));
    set("manualLat",lat);set("manualLon",lon);
    if(cfg.lat!==undefined){delete cfg.lat;changed=true;}
    if(cfg.lon!==undefined){delete cfg.lon;changed=true;}

    /* Keep a string location source as the canonical display selector.
       Migrate older numeric locationMode values without changing coordinates. */
    var src=cfg.locationSource;
    if(src!=="place"&&src!=="manual"&&src!=="gps"){
      src=(cfg.locationMode===0||cfg.locationMode==="0")?"place":
          ((cfg.locationMode===2||cfg.locationMode==="2")?"gps":"manual");
      set("locationSource",src);
    }
    set("locationMode",src==="place"?0:(src==="gps"?2:1));

    if(changed)try{Storage.writeJSON(CFGFILE,cfg);}catch(e){}
  })();
  /* GPS is settings-only; release any stale settings-owned request. */
  try{Bangle.setGPSPower(0,"orbitsettings");}catch(e){}
  var calendar;
  var BLACK=0x0000,WHITE=0xFFFF,NAVY=0x000F,DARKBLUE=0x0008,BLUE=0x001F,CYAN=0x07FF,YELLOW=0xFFE0,ORANGE=0xFD20,RED=0xF800,GREEN=0x04C0;
  var ECLIPSE_ENABLED=cfg.eclipseEnabled===undefined?true:cfg.eclipseEnabled!==false;
  var ECLIPSE_UPDATE_MS=30000,eclipseDisplay,eclipseActive=false,lastClockMinute=-1;
  var nextEclipseCheck=0;
  // Once per 5-minute slot, cache day/night for the 288 recorded bars.
  // One local-day sunrise/sunset estimate; reused for all 288 rest bins.
  var restSunDay=-1,restSunPolar=0;
  var midnightTimer, capturedDay, tipPixels=new Uint16Array(578),tipCount=0;
  var REST_MEASURE=cfg.restEnabled!==false;
  var REST_SWIPE=cfg.restOrbit!==false,restTimer,restVisible=false;
  var REST_PAGE=cfg.restPage!==false;
  var REST_MAX_HEIGHT=Math.max(1,Math.min(14,isFinite(cfg.restBarHeight)?cfg.restBarHeight|0:10));
  var restService,restRetry=false;
  var busy=false,killed=false,minuteTimer,idleTimer,tapTimer,transitionTimer;
  var renderTimer,renderGeneration=0,earthCacheReady=false,moonCacheReady=false;
  // Volatile, low-overhead profiler: no flash writes and no extra redraws.
  // Date.now() has 1 ms resolution; values below 1 ms round to zero.
  var faultSaved=false;
  var perf={full:{},staged:{},restParts:{},count:0};
  Bangle.orbitPerf=perf;
  function timed(target,key,fn){
    if(!loadMetrics())return fn();
    var start=Date.now(),out=fn(),dt=Date.now()-start;
    target[key]=dt;
    return out;
  }
  function endPerf(target,start){
    if(!loadMetrics())return;
    target.total=Date.now()-start;
    target.updated=Date.now();
  }
  var mode="tenkyu",interactive=true,tapCount=0,resetOnWake=false;
  var selectedDayOffset=0,hasSelectedDate=false;
  var nativeDrawWidgets,widgetDrawWrapper;
  var SUNR=Math.max(6,Math.min(15,cfg.sunSize|0));
  var EARTHR=Math.max(25,Math.min(50,cfg.earthSize|0));
  var MOONR=Math.max(14,Math.min(16,cfg.moonSize|0));
  /* Keep a visible gap between Earth and Moon at every supported size. */
  var minOrbit=EARTHR+MOONR+4;
  var MOONORBIT=Math.max(minOrbit,Math.min(70,cfg.moonOrbit|0));
  var SUNRAY=4,SUNX=0,SUNY=0,EARTHX=0,EARTHY=0;
  var SUN_RAYS=[],SUN_TEX_ORANGE=[],SUN_SPOT_X=0,SUN_SPOT_Y=0;
  var SYNODIC=29.530588853,NEWMOON=947182440000;
  var MOONLIT=[],MOONFAR=[],MOONFAROUT=[];
  var MOON_LIT_MAT=[1,0,0,1,0,0],MOON_FAR_MAT=[1,0,0,1,0,0],MOON_NEAR_MAT=[1,0,0,1,0,0];
  var MOON_NATIVE=(typeof g.transformVertices==="function"),SUNANG=0;
  var MOON_CACHE_MS=1800000,MOON_CACHE_BUCKET=-1,MOON_CACHE_DATA;
  var MOON_CACHE_LIT,MOON_CACHE_FAR,MOON_CACHE_NEAR;
  var TESTLAT=Math.max(-90,Math.min(90,+cfg.manualLat));
  var TESTLON=Math.max(-180,Math.min(180,+cfg.manualLon));
  var VIEW_SOUTH=!!cfg.viewSide;
  var EARTH_TEXTURE=Math.max(0,Math.min(2,cfg.earthTexture|0));
  var EARTH_MAP,EARTH_MASKS,EARTH_NORTH,EARTH_NORTH_MASKS;
  var EARTH_IMG_OPT={rotate:0,scale:1};
  var DATEPOS=cfg.datePos|0,TIMEPOS=cfg.timePos|0,DATESIZE=cfg.dateSize|0,TIMESIZE=cfg.timeSize|0;
  var TIMEBOX,lastBaseBucket=-1,lastSkyBucket=-1,frameSolar,frameTime,patchRect;
  var skyInterval=Math.max(3,Math.min(15,(cfg.skyMinutes|0)||5))*60000;
  var TIMESOURCE=cfg.timeSource===1?1:0;
  var HOURSIZE=cfg.orbitHourSize|0,HOURSTEP=cfg.orbitHourStep|0;
  var HOURENABLED=cfg.orbitHourEnabled;
  var HOURCOLOR=isFinite(cfg.orbitHourColor)?cfg.orbitHourColor:WHITE;
  var ROMAN=["XII","I","II","III","IV","V","VI","VII","VIII","IX","X","XI"];
  var PLACETZ=isFinite(cfg.tzBase)?+cfg.tzBase:NaN;
  var PLACEDST=isFinite(cfg.tzRule)?(cfg.tzRule|0):0;
  /* Copy only location fields needed by the clock; place tables stay unloaded.
     The saved label is also used as a recovery cue for older/stale source flags. */
  var savedLocName=cfg.locName||"",savedLocPref=cfg.locPref||"";
  var LOCSOURCE=(savedLocName==="GPS"||savedLocPref==="GPS")?"gps":
    ((savedLocName==="Custom"||savedLocPref==="Manual")?"manual":
    ((savedLocName||savedLocPref)?"place":
    (cfg.locationSource||((cfg.locationMode===0)?"place":((cfg.locationMode===2)?"gps":"manual")))));
  var LOCMODE=LOCSOURCE==="place"?0:(LOCSOURCE==="gps"?2:1);
  var LOCNAME=(LOCMODE===0?(savedLocName||savedLocPref||"Place"):"");
  var LOCCOUNTRY=(LOCMODE===0?(cfg.countryName||"Japan"):"");
  var LOCLAT=Math.abs(TESTLAT).toFixed(3)+(TESTLAT<0?"S":"N");
  var LOCLON=Math.abs(TESTLON).toFixed(3)+(TESTLON<0?"W":"E");
  /* Drop the configuration object after extracting runtime values. */
  cfg=undefined;
  var LIGHTSPAN=[],LIGHTBX=[],LIGHTBY=[],LIGHTLIMB=[],LIGHTSTEPS=24,LUX=0,LUY=0,LVX=0,LVY=0;
  var LIGHTTERM=[],LIGHTNIGHT=[];

  function clear(t){if(t)clearTimeout(t);}
  function pad(n){return n<10?"0"+n:""+n;}
  function formatClockTime(d){return d.h+":"+d.mi;}
  function rad(d){return d*Math.PI/180;}
  function deg(r){return r*180/Math.PI;}
  function virtualNowMs(){return Date.now()+selectedDayOffset*86400000;}
  function virtualDate(){return new Date(virtualNowMs());}

  /* Espruino's Date local getters obey the Bangle timezone/DST setting.
     Astronomical calculations must not, so UTC parts are parsed from ISO,
     whose Espruino representation is always GMT. */
  function utcParts(ms){
    var z=new Date(ms).toISOString();
    return {y:+z.substr(0,4),m:+z.substr(5,2),d:+z.substr(8,2),
      h:+z.substr(11,2),mi:+z.substr(14,2),s:+z.substr(17,2)};
  }
  function localParts(ms){
    var d=new Date(ms);
    return {y:d.getFullYear(),m:d.getMonth()+1,d:d.getDate(),
      h:d.getHours(),mi:d.getMinutes(),s:d.getSeconds()};
  }
  function daysInMonth(y,m){
    if(m===2)return ((y%4===0&&y%100!==0)||y%400===0)?29:28;
    return [31,0,31,30,31,30,31,31,30,31,30,31][m-1];
  }
  function utcMs(y,m,d,h,mi){
    return Date.parse(y+"-"+pad(m)+"-"+pad(d)+"T"+pad(h||0)+":"+pad(mi||0)+":00Z");
  }
  function weekdayUTC(y,m,d){
    var w=(Math.floor(utcMs(y,m,d,0,0)/86400000)+4)%7;
    return w<0?w+7:w;
  }
  function nthDow(y,m,dow,n){
    return 1+((dow-weekdayUTC(y,m,1)+7)%7)+7*(n-1);
  }
  function lastDow(y,m,dow){
    var d=daysInMonth(y,m);
    return d-((weekdayUTC(y,m,d)-dow+7)%7);
  }
  function localTransition(y,m,d,h,mi,offsetMin){
    return utcMs(y,m,d,h,mi)-offsetMin*60000;
  }

  /* Compact civil-time rules used only by Place time.
     Rule ids are stored in orbittz; astronomy never calls this function. */
  function placeOffset(ms){
    var base=PLACETZ,rule=PLACEDST;
    if(!isFinite(base))return 0;
    if(!rule)return base;
    var y=utcParts(ms).y,start=0,end=0,day;

    if(rule===1){ /* Europe: last Sun Mar/Oct, 01:00 UTC */
      start=utcMs(y,3,lastDow(y,3,0),1,0);
      end=utcMs(y,10,lastDow(y,10,0),1,0);
    }else if(rule===2){ /* US/Canada: local 02:00 */
      start=localTransition(y,3,nthDow(y,3,0,2),2,0,base);
      end=localTransition(y,11,nthDow(y,11,0,1),2,0,base+60);
    }else if(rule===3){ /* SE Australia */
      start=localTransition(y,10,nthDow(y,10,0,1),2,0,base);
      end=localTransition(y,4,nthDow(y,4,0,1),3,0,base+60);
    }else if(rule===4){ /* New Zealand */
      start=localTransition(y,9,lastDow(y,9,0),2,0,base);
      end=localTransition(y,4,nthDow(y,4,0,1),3,0,base+60);
    }else if(rule===5){ /* Cuba */
      start=localTransition(y,3,nthDow(y,3,0,2),0,0,base);
      end=localTransition(y,11,nthDow(y,11,0,1),1,0,base+60);
    }else if(rule===6){ /* Chile: midnight after first Sat */
      day=nthDow(y,9,6,1);
      start=localTransition(y,9,day,0,0,base)+86400000;
      day=nthDow(y,4,6,1);
      end=localTransition(y,4,day,0,0,base+60)+86400000;
    }else if(rule===7){ /* Egypt: last Fri Apr to midnight after last Thu Oct */
      start=localTransition(y,4,lastDow(y,4,5),0,0,base);
      day=lastDow(y,10,4);
      end=localTransition(y,10,day,0,0,base+60)+86400000;
    }else if(rule===8){ /* Israel */
      day=lastDow(y,3,0)-2;
      start=localTransition(y,3,day,2,0,base);
      end=localTransition(y,10,lastDow(y,10,0),2,0,base+60);
    }else if(rule===9){ /* Palestine */
      start=localTransition(y,3,lastDow(y,3,6),2,0,base);
      end=localTransition(y,10,lastDow(y,10,6),2,0,base+60);
    }else if(rule===10){ /* Lebanon */
      start=localTransition(y,3,lastDow(y,3,0),0,0,base);
      end=localTransition(y,10,lastDow(y,10,0),0,0,base+60);
    }else if(rule===11){ /* Morocco: UTC+1 except Ramadan suspension.
                            tzdb-projected transition windows, 2025-2036. */
      var mr=[
        [2025,2,23,2025,4,6],[2026,2,15,2026,3,22],[2027,2,7,2027,3,14],
        [2028,1,23,2028,3,5],[2029,1,14,2029,2,18],[2029,12,30,2030,2,10],
        [2030,12,22,2031,1,26],[2031,12,14,2032,1,18],[2032,11,28,2033,1,9],
        [2033,11,20,2033,12,25],[2034,11,5,2034,12,17],
        [2035,10,28,2035,12,9],[2036,10,19,2036,11,23]
      ];
      for(var k=0;k<mr.length;k++){
        var q=mr[k],a=utcMs(q[0],q[1],q[2],2,0),b=utcMs(q[3],q[4],q[5],2,0);
        if(ms>=a&&ms<b)return 0;
      }
      return base;
    }else return base;

    /* Southern-hemisphere rules cross New Year. */
    var active=start<end?(ms>=start&&ms<end):(ms>=start||ms<end);
    return base+(active?60:0);
  }

  function displayParts(ms){
    if(TIMESOURCE===1&&LOCMODE===0&&isFinite(PLACETZ))
      return utcParts(ms+placeOffset(ms)*60000);
    return localParts(ms);
  }

  function layoutBodies(){
    /* Place the Moon envelope tangent to the left and bottom screen edges. */
    var env=MOONORBIT+MOONR;
    EARTHX=env;
    EARTHY=H-1-env;

    /* Keep the complete solar corona inside the drawable area. */
    var sunOuter=SUNR+SUNRAY;
    SUNX=W-1-sunOuter;
    SUNY=24+sunOuter;
  }

  function dayOfYearUTC(p){
    var md=[0,31,59,90,120,151,181,212,243,273,304,334];
    var n=md[p.m-1]+p.d;
    if(p.m>2&&((p.y%4===0&&p.y%100!==0)||p.y%400===0))n++;
    return n;
  }

  function solarPosition(ms,lat,lon){
    var p=utcParts(ms);
    var n=dayOfYearUTC(p);
    var hour=p.h+p.mi/60+p.s/3600;
    var g0=2*Math.PI/365*(n-1+(hour-12)/24);
    var eq=229.18*(0.000075+0.001868*Math.cos(g0)-0.032077*Math.sin(g0)
      -0.014615*Math.cos(2*g0)-0.040849*Math.sin(2*g0));
    var dec=0.006918-0.399912*Math.cos(g0)+0.070257*Math.sin(g0)
      -0.006758*Math.cos(2*g0)+0.000907*Math.sin(2*g0)
      -0.002697*Math.cos(3*g0)+0.00148*Math.sin(3*g0);
    /* UTC solar time: no Bangle timezone or DST enters this path. */
    var tst=hour*60+eq+4*lon;
    while(tst<0)tst+=1440;
    while(tst>=1440)tst-=1440;
    var ha=rad(tst/4-180),la=rad(lat);
    var sinEl=Math.sin(la)*Math.sin(dec)+Math.cos(la)*Math.cos(dec)*Math.cos(ha);
    if(sinEl>1)sinEl=1;
    if(sinEl<-1)sinEl=-1;
    var el=deg(Math.asin(sinEl));
    var az=deg(Math.atan2(Math.sin(ha),Math.cos(ha)*Math.sin(la)-Math.tan(dec)*Math.cos(la)))+180;
    if(az<0)az+=360;
    if(az>=360)az-=360;
    return {az:az,el:el,ha:ha,dec:dec};
  }

  function safeSolar(){
    try{return solarPosition(virtualNowMs(),TESTLAT,TESTLON);}
    catch(e){return {az:0,el:-99,ha:0,dec:0};}
  }

  function riseSetHourAngle(lat,dec){
    /* Geometric sunrise/sunset: solar-center altitude h=0. */
    var la=rad(lat);
    var den=Math.cos(la)*Math.cos(dec);
    if(Math.abs(den)<1e-6){
      var above=Math.sin(la)*Math.sin(dec)>0;
      return {polar:true,day:above,h0:above?Math.PI:0};
    }
    var c=-(Math.sin(la)*Math.sin(dec))/den;
    if(c<=-1)return {polar:true,day:true,h0:Math.PI};
    if(c>=1)return {polar:true,day:false,h0:0};
    return {polar:false,day:false,h0:Math.acos(c)};
  }

  function buildSunCache(){
    /* Cache static Sun geometry to avoid repeated trigonometry on redraw. */
    SUN_RAYS=[];SUN_TEX_ORANGE=[];
    var i,a,ri=SUNR+1,ro=SUNR+SUNRAY;
    for(i=0;i<8;i++){
      a=i*Math.PI/4;
      SUN_RAYS.push(
        Math.round(SUNX+Math.cos(a)*ri),
        Math.round(SUNY+Math.sin(a)*ri),
        Math.round(SUNX+Math.cos(a)*ro),
        Math.round(SUNY+Math.sin(a)*ro)
      );
    }

    /* Sparse granulation remains visible without cluttering the small Sun. */
    var p=[
      -0.50,-0.17, -0.17,-0.50, 0.33,-0.33, 0.50,0.00,
       0.17,0.50, -0.33,0.33, -0.17,0.00, 0.33,0.17
    ];
    for(i=0;i<p.length;i+=2)
      SUN_TEX_ORANGE.push(Math.round(p[i]*SUNR),Math.round(p[i+1]*SUNR));

    /* Compact active region: red surround with a single dark core pixel. */
    SUN_SPOT_X=Math.round(-0.25*SUNR);
    SUN_SPOT_Y=Math.round(0.17*SUNR);
  }

  function buildLightingCache(){
    LIGHTSPAN=[];LIGHTBX=[];LIGHTBY=[];LIGHTLIMB=[];
    var a=Math.atan2(SUNY-EARTHY,SUNX-EARTHX);
    SUNANG=a;
    LUX=Math.cos(a);LUY=Math.sin(a);
    LVX=-LUY;LVY=LUX;

    for(var i=0;i<=LIGHTSTEPS;i++){
      var v=-EARTHR+2*EARTHR*i/LIGHTSTEPS;
      var span=Math.sqrt(Math.max(0,EARTHR*EARTHR-v*v));
      LIGHTSPAN.push(span);

      /* Base point on the v axis; only the declination-dependent u offset changes later. */
      LIGHTBX.push(EARTHX+LVX*v);
      LIGHTBY.push(EARTHY+LVY*v);

      /* Static anti-solar limb point used to close the night polygon. */
      LIGHTLIMB.push(
        Math.round(EARTHX-LUX*span+LVX*v),
        Math.round(EARTHY-LUY*span+LVY*v)
      );
    }

    LIGHTTERM=new Array((LIGHTSTEPS+1)*2);
    LIGHTNIGHT=new Array((LIGHTSTEPS+1)*4);
  }

  function buildLightingInto(dec,cx,cy){
    /* Reuse fixed arrays instead of allocating term/night polygons each redraw. */
    var sd=Math.sin(dec)*(VIEW_SOUTH?-1:1),i,u,x,y,j=0;
    for(i=0;i<=LIGHTSTEPS;i++){
      u=-sd*LIGHTSPAN[i];
      x=Math.round(cx+(LIGHTBX[i]-EARTHX)+LUX*u);
      y=Math.round(cy+(LIGHTBY[i]-EARTHY)+LUY*u);
      LIGHTTERM[i*2]=x;LIGHTTERM[i*2+1]=y;
      LIGHTNIGHT[i*2]=x;LIGHTNIGHT[i*2+1]=y;
    }
    j=(LIGHTSTEPS+1)*2;
    for(i=LIGHTSTEPS;i>=0;i--){
      LIGHTNIGHT[j++]=cx+(LIGHTLIMB[i*2]-EARTHX);
      LIGHTNIGHT[j++]=cy+(LIGHTLIMB[i*2+1]-EARTHY);
    }
  }

  function buildMoonCache(){
    /* Sunlight is parallel to the Earth-Sun line. */
    MOONLIT=[];MOONFAR=[];MOONFAROUT=[];
    var a=SUNANG;
    var ro=MOONR+1;
    for(var i=0;i<=8;i++){
      var q=a-Math.PI/2+i*Math.PI/8;
      MOONLIT.push(
        Math.round(Math.cos(q)*MOONR),
        Math.round(Math.sin(q)*MOONR)
      );

      /* Cache visible and erase arcs so redraws avoid per-frame scaling. */
      var t=-Math.PI/2+i*Math.PI/8;
      var ct=Math.cos(t),st=Math.sin(t);
      MOONFAR.push(ct*MOONR,st*MOONR);
      MOONFAROUT.push(ct*ro,st*ro);
    }
  }

  function moonHitsRect(m,x,y,w,h){
    if(!m)return false;
    var nx=Math.max(x,Math.min(m.x,x+w)),ny=Math.max(y,Math.min(m.y,y+h));
    var dx=m.x-nx,dy=m.y-ny,r=MOONR+2;
    return dx*dx+dy*dy<=r*r;
  }

  function topFreeGap(){
    var spans=[];
    if(typeof WIDGETS!=="undefined")Object.keys(WIDGETS).forEach(function(k){
      var wd=WIDGETS[k];
      if(!wd||!wd.width||!wd.area||wd.area.charAt(0)!=="t")return;
      if(typeof wd.x==="number")spans.push([wd.x,wd.x+wd.width-1]);
    });
    spans.sort(function(a,b){return a[0]-b[0];});
    var p=0,gaps=[];
    spans.forEach(function(s){if(s[0]>p)gaps.push([p,s[0]-1]);p=Math.max(p,s[1]+1);});
    if(p<W)gaps.push([p,W-1]);
    if(!gaps.length)return;
    gaps.sort(function(a,b){return (b[1]-b[0])-(a[1]-a[0]);});
    return gaps[0];
  }

  function drawHeaderClock(){
    if(killed||mode!=="tenkyu"||(DATEPOS!==0&&TIMEPOS!==0))return;
    if(TIMEPOS===0)TIMEBOX=undefined;
    var gap=topFreeGap();if(!gap)return;
    var d=displayParts(virtualNowMs()),date=pad(d.m)+pad(d.d),time=formatClockTime(d);
    var size=20,showDate=DATEPOS===0,showTime=TIMEPOS===0,space=(showDate&&showTime)?" ":"";
    var txt=(showDate?date:"")+space+(showTime?time:"");
    var maxW=Math.max(1,gap[1]-gap[0]-2);
    g.setFont("Vector",size);
    while(size>8&&g.stringWidth(txt)>maxW){size--;g.setFont("Vector",size);}
    var x=gap[0]+1,y=Math.max(0,Math.floor((24-size)/2));
    var bg=g.theme.bg,fg=g.theme.fg;
    g.setColor(bg).fillRect(gap[0],0,gap[1],23);
    g.setBgColor(bg).setFont("Vector",size).setFontAlign(-1,-1);
    var dateX=x;
    if(showDate)x+=g.stringWidth(date+space);
    if(showTime){
      TIMEBOX={x:x,y:0,w:gap[1]-x+1,h:24,size:size,tx:x,ty:y,align:-1};
      drawTimeOnly();
    }
    if(showDate)g.setBgColor(bg).setColor(fg).drawString(date,dateX,y);
  }

  function screenGroup(pos,m){
    var hasDate=DATEPOS===pos,hasTime=TIMEPOS===pos;
    if(!hasDate&&!hasTime)return;
    var d=displayParts(virtualNowMs()),date=pad(d.m)+pad(d.d);
    g.setFont("Vector",DATESIZE);var dw=hasDate?g.stringWidth(date):0;
    g.setFont("Vector",TIMESIZE);var tw=0;
    if(hasTime)tw=g.stringWidth("88:88"); // Allow h:m including a colon.
    var w=Math.max(dw,tw),h=(hasDate?DATESIZE+1:0)+(hasDate&&hasTime?2:0)+(hasTime?TIMESIZE+1:0);
    var right=pos===2,x=right?W-2-w:2,y=pos===2?SUNY+SUNR+SUNRAY+3:25;
    if(moonHitsRect(m,x,y,w,h)){
      if(pos===1){
        var nx=m.x+MOONR+4;
        if(nx+w<=W-2)x=nx;else y=Math.min(H-h-2,m.y+MOONR+4);
      }else y=Math.min(H-h-2,m.y+MOONR+4);
    }
    g.setColor(BLACK).fillRect(x-1,y-1,x+w+1,y+h+1);
    var yy=y;
    if(hasDate){
      g.setBgColor(BLACK).setColor(WHITE).setFont("Vector",DATESIZE).setFontAlign(right?1:-1,-1);
      g.drawString(date,right?x+w:x,yy);yy+=DATESIZE+3;
    }
    if(hasTime){
      TIMEBOX={x:x-1,y:yy-1,w:w+3,h:TIMESIZE+3,size:TIMESIZE,
        tx:right?x+w:x,ty:yy,align:right?1:-1};
      drawTimeOnly();
    }
  }

  function drawDateTime(m){
    screenGroup(1,m);
    screenGroup(2,m);
  }

  function drawTimeOnly(){
    if(killed||mode!=="tenkyu"||!TIMEBOX)return;
    var b=TIMEBOX,d=displayParts(virtualNowMs());
    g.setColor(WHITE).fillRect(b.x,b.y,b.x+b.w-1,b.y+b.h-1);
    g.setBgColor(WHITE).setColor(BLACK).setFont("Vector",b.size).setFontAlign(b.align,-1);
    g.drawString(formatClockTime(d),b.tx,b.ty);
  }

  function installWidgetRedrawHook(){
    if(widgetDrawWrapper||typeof Bangle.drawWidgets!=="function")return;
    nativeDrawWidgets=Bangle.drawWidgets;
    widgetDrawWrapper=function(){
      var r=nativeDrawWidgets.apply(Bangle,arguments);
      drawHeaderClock();
      return r;
    };
    Bangle.drawWidgets=widgetDrawWrapper;
  }

  function removeWidgetRedrawHook(){
    if(widgetDrawWrapper&&Bangle.drawWidgets===widgetDrawWrapper)Bangle.drawWidgets=nativeDrawWidgets;
    widgetDrawWrapper=undefined;nativeDrawWidgets=undefined;
  }

  function hitsPatch(x,y,r){
    if(!patchRect)return true;
    var dx=Math.max(patchRect[0]-x,0,x-patchRect[2]);
    var dy=Math.max(patchRect[1]-y,0,y-patchRect[3]);
    return dx*dx+dy*dy<=r*r;
  }
  function drawSun(recolorOnly){
    var i,solarColor=eclipseActive?RED:YELLOW;
    var detailColor=eclipseActive?RED:ORANGE;
    // The reference axis belongs behind Earth; do not repaint it when
    // recoloring the Sun after the progressive Earth layer was drawn.
    if(!recolorOnly)g.setColor(0x8410).drawLine(EARTHX,EARTHY,SUNX,SUNY);

    if(!hitsPatch(SUNX,SUNY,SUNR+SUNRAY+2))return;
    /* Cached corona rays: no redraw-time trigonometry. */
    g.setColor(detailColor);
    for(i=0;i<SUN_RAYS.length;i+=4)
      g.drawLine(SUN_RAYS[i],SUN_RAYS[i+1],SUN_RAYS[i+2],SUN_RAYS[i+3]);

    /* Photosphere: yellow disk, orange limb/granulation, small dark sunspot. */
    g.setColor(solarColor).fillCircle(SUNX,SUNY,SUNR);
    g.setColor(detailColor).drawCircle(SUNX,SUNY,SUNR);
    for(i=0;i<SUN_TEX_ORANGE.length;i+=2)
      g.setPixel(SUNX+SUN_TEX_ORANGE[i],SUNY+SUN_TEX_ORANGE[i+1]);

    /* Preserve the dark sunspot in either solar color mode. */
    var sx=SUNX+SUN_SPOT_X,sy=SUNY+SUN_SPOT_Y;
    g.setColor(RED).fillCircle(sx,sy,1);
    g.setColor(BLACK).setPixel(sx,sy);
  }

  function drawEarthMesh(ca,sa){
    /* 30-degree polar mesh; blue 3-pixel strokes on black. */
    var i,r,angle,x,y,dx,dy,rotation=Math.atan2(sa,ca);
    g.setColor(BLUE);
    for(i=0;i<12;i++){
      angle=rotation+i*Math.PI/6;
      x=EARTHX+Math.round(EARTHR*Math.cos(angle));
      y=EARTHY+Math.round(EARTHR*Math.sin(angle));
      dx=Math.round(Math.sin(angle));
      dy=-Math.round(Math.cos(angle));
      g.drawLine(EARTHX,EARTHY,x,y);
      g.drawLine(EARTHX+dx,EARTHY+dy,x+dx,y+dy);
      g.drawLine(EARTHX-dx,EARTHY-dy,x-dx,y-dy);
    }
    for(i=30;i<=60;i+=30){
      r=Math.max(2,Math.round(EARTHR*Math.cos(rad(i))));
      g.drawCircle(EARTHX,EARTHY,r-1);
      g.drawCircle(EARTHX,EARTHY,r);
      g.drawCircle(EARTHX,EARTHY,r+1);
    }
  }

  function earthMapOptions(angle,scale){
    /* One reusable options object; image coordinates are centred by rotation. */
    EARTH_IMG_OPT.rotate=angle;
    EARTH_IMG_OPT.scale=scale;
    return EARTH_IMG_OPT;
  }

  function drawNaturalEarth(angle){
    var scale=EARTHR/64,opts=earthMapOptions(angle,scale);
    if(!VIEW_SOUTH){
      /* 128px North-polar texture: one 2bpp palette image instead of
         three independently transformed monochrome images. */
      if(!EARTH_NORTH){
        EARTH_NORTH=require("orbit.north");
        EARTH_NORTH_MASKS=EARTH_NORTH.get();
      }
      g.drawImage(EARTH_NORTH_MASKS[0],EARTHX,EARTHY,opts);
      return;
    }
    /* Retain the existing South-polar map until its 128px conversion. */
    if(!EARTH_MAP){
      EARTH_MAP=require("orbit.earth");
      EARTH_MASKS=EARTH_MAP.get(true);
    }
    var colors=[GREEN,CYAN,WHITE],i;
    opts.scale=EARTHR/32;
    for(i=0;i<3;i++){
      g.setColor(colors[i]);
      g.drawImage(EARTH_MASKS[i],EARTHX,EARTHY,opts);
    }
  }

  function loadMetrics(){
    var r=Bangle.tenkyuMonitor;return r&&r.performance?r.stats:undefined;
  }
  function noteLight(on){
    var r=Bangle.tenkyuMonitor;if(r&&r.light)r.light(on,Date.now());
  }
  function drawEarth(sol){
    var m=loadMetrics();
    if(!m)return drawEarthContent(sol);
    var t=Date.now();m.earth_n++;
    try{return drawEarthContent(sol);}finally{m.earth_ms+=Date.now()-t;}
  }
  function drawEarthContent(sol){
    buildLightingInto(sol.dec,EARTHX,EARTHY);
    var sunAng=Math.atan2(SUNY-EARTHY,SUNX-EARTHX);
    var baseA=sunAng+(VIEW_SOUTH?sol.ha:-sol.ha);
    var ca=Math.cos(baseA),sa=Math.sin(baseA);
    var mapA=baseA+(VIEW_SOUTH?1:-1)*(Math.PI/2-rad(TESTLON));

    /* Ocean is a cheap solid disk; land/sea-ice/ice-sheet are image pixels. */
    g.setColor(EARTH_TEXTURE===2?BLACK:BLUE).fillCircle(EARTHX,EARTHY,EARTHR);
    if(EARTH_TEXTURE===1){
      drawNaturalEarth(mapA);
      /* Darken the night hemisphere, then restore outlines on both sides. */
      g.setColor(DARKBLUE).fillPoly(LIGHTNIGHT);
      g.setColor(WHITE);
      if(VIEW_SOUTH){
        g.drawImage(EARTH_MASKS[3],EARTHX,EARTHY,
          earthMapOptions(mapA,EARTHR/32));
      }else{
        g.drawImage(EARTH_NORTH_MASKS[1],EARTHX,EARTHY,
          earthMapOptions(mapA,EARTHR/64));
      }
    }else{
      if(EARTH_TEXTURE===2)drawEarthMesh(ca,sa);
      else g.setColor(DARKBLUE).fillPoly(LIGHTNIGHT);
    }
    g.setColor(EARTH_TEXTURE===2?BLUE:WHITE);
    g.drawPoly(LIGHTTERM,false);
    if(EARTH_TEXTURE===2){
      g.drawCircle(EARTHX,EARTHY,EARTHR-1);
      g.drawCircle(EARTHX,EARTHY,EARTHR);
      g.drawCircle(EARTHX,EARTHY,EARTHR+1);
    }else g.drawCircle(EARTHX,EARTHY,EARTHR);
  }

  function moonData(nowMs){
    if(nowMs===undefined)nowMs=virtualNowMs();
    var age=(nowMs-NEWMOON)/86400000;
    age=age%SYNODIC;
    if(age<0)age+=SYNODIC;
    var phase=age/SYNODIC;

    /* North-side view: new Moon lies toward the Sun; phase increases CCW visually. */
    var a=SUNANG+(VIEW_SOUTH?1:-1)*phase*2*Math.PI;
    var ca=Math.cos(a),sa=Math.sin(a);
    return {
      age:age,
      phase:phase,
      x:Math.round(EARTHX+MOONORBIT*ca),
      y:Math.round(EARTHY+MOONORBIT*sa),
      ux:ca,uy:sa,vx:-sa,vy:ca
    };
  }

  function rebuildMoonGeometry(nowMs){
    var m=moonData(nowMs);
    var lit,far,near,i,j,fx,fy,nx,ny;
    var ux=m.ux,uy=m.uy,vx=m.vx,vy=m.vy;

    if(MOON_NATIVE){
      try{
        MOON_LIT_MAT[4]=m.x; MOON_LIT_MAT[5]=m.y;

        MOON_FAR_MAT[0]=ux; MOON_FAR_MAT[1]=uy;
        MOON_FAR_MAT[2]=vx; MOON_FAR_MAT[3]=vy;
        MOON_FAR_MAT[4]=m.x; MOON_FAR_MAT[5]=m.y;

        MOON_NEAR_MAT[0]=-ux; MOON_NEAR_MAT[1]=-uy;
        MOON_NEAR_MAT[2]=vx; MOON_NEAR_MAT[3]=vy;
        MOON_NEAR_MAT[4]=m.x; MOON_NEAR_MAT[5]=m.y;

        lit=g.transformVertices(MOONLIT,MOON_LIT_MAT);
        far=g.transformVertices(MOONFAROUT,MOON_FAR_MAT);
        near=g.transformVertices(MOONFAR,MOON_NEAR_MAT);
      }catch(ex){
        MOON_NATIVE=false;
      }
    }

    if(!MOON_NATIVE){
      lit=[];
      for(i=0;i<MOONLIT.length;i+=2)
        lit.push(m.x+MOONLIT[i],m.y+MOONLIT[i+1]);

      far=[];near=[];j=0;
      for(i=0;i<MOONFAR.length;i+=2,j+=2){
        fx=MOONFAROUT[i];fy=MOONFAROUT[i+1];
        nx=MOONFAR[i];ny=MOONFAR[i+1];
        far[j]=(m.x+ux*fx+vx*fy+0.5)|0;
        far[j+1]=(m.y+uy*fx+vy*fy+0.5)|0;
        near[j]=(m.x-ux*nx+vx*ny+0.5)|0;
        near[j+1]=(m.y-uy*nx+vy*ny+0.5)|0;
      }
    }

    MOON_CACHE_DATA=m;
    MOON_CACHE_LIT=lit;
    MOON_CACHE_FAR=far;
    MOON_CACHE_NEAR=near;
  }

  function drawMoon(frozen){
    var m=loadMetrics();
    if(!m)return drawMoonContent(frozen);
    var t=Date.now();m.moon_n++;
    try{return drawMoonContent(frozen);}finally{m.moon_ms+=Date.now()-t;}
  }
  function drawMoonContent(frozen){
    var nowMs=virtualNowMs();
    var bucket=Math.floor(nowMs/MOON_CACHE_MS);

    /* Cache lunar geometry for 30 minutes; motion stays sub-pixel at this scale. */
    if(!frozen&&bucket!==MOON_CACHE_BUCKET || MOON_CACHE_DATA===undefined){
      var lm=loadMetrics();if(lm)lm.moon_geom++;
      rebuildMoonGeometry(nowMs);
      MOON_CACHE_BUCKET=bucket;
    }

    var m=MOON_CACHE_DATA;
    g.setColor(0x8410).drawCircle(EARTHX,EARTHY,MOONORBIT);
    if(!hitsPatch(m.x,m.y,MOONR+2))return m;
    g.setColor(NAVY).fillCircle(m.x,m.y,MOONR);
    g.setColor(YELLOW).fillPoly(MOON_CACHE_LIT);
    g.setColor(BLACK).fillPoly(MOON_CACHE_FAR);
    g.setColor(WHITE).drawPoly(MOON_CACHE_NEAR,false);
    // Global eclipse alert: accent the outer lunar rim, not the phase boundary.
    if(eclipseActive)g.setColor(RED).drawCircle(m.x,m.y,MOONR);
    return m;
  }


  function midnightAngle(sol){
    var p=displayParts(frameTime),hour=p.h+p.mi/60+p.s/3600;
    return SUNANG+(VIEW_SOUTH?1:-1)*(sol.ha-hour*Math.PI/12);
  }

  // Keep the same local midnight reference as the optional Roman numerals.
  var hourLines=new Uint8Array(48);
  function prepareHourLines(sol,include){
    var base=midnightAngle(sol),ca=Math.cos(base),sa=Math.sin(base);
    var cs=0.8660254037844386,ss=VIEW_SOUTH?0.5:-0.5;
    for(var i=0;i<48;i+=4){
      var x=Math.round(EARTHX+EARTHR*ca),y=Math.round(EARTHY+EARTHR*sa);
      var u=Math.round(EARTHX+MOONORBIT*ca),v=Math.round(EARTHY+MOONORBIT*sa);
      // A small solar-time drift can move a rounded endpoint by one pixel.
      if(include&&(x!==hourLines[i]||y!==hourLines[i+1]||
          u!==hourLines[i+2]||v!==hourLines[i+3])){
        include(hourLines[i+2],hourLines[i+3],1);
        include(u,v,1);
      }
      hourLines[i]=x;hourLines[i+1]=y;hourLines[i+2]=u;hourLines[i+3]=v;
      var nc=ca*cs-sa*ss;sa=sa*cs+ca*ss;ca=nc;
    }
  }
  function drawHourLines(){
    if(!patchRect)g.setClipRect(0,24,W-1,H-1);
    g.setColor(0x8410);
    for(var i=0;i<48;i+=4)
      g.drawLine(hourLines[i],hourLines[i+1],hourLines[i+2],hourLines[i+3]);
    if(!patchRect)g.setClipRect(0,0,W-1,H-1);
  }

  function drawOrbitHours(sol){
    if(!HOURENABLED)return;
    var base=midnightAngle(sol),dir=VIEW_SOUTH?1:-1,radius=MOONORBIT+7;
    // Rotate one unit vector around the dial. For step=1 this replaces
    // 48 trigonometric calls with just 4 per full dial redraw.
    var da=dir*HOURSTEP*Math.PI/12,cs=Math.cos(da),ss=Math.sin(da);
    var ca=Math.cos(base),sa=Math.sin(base);
    g.setBgColor(BLACK).setColor(HOURCOLOR).setFont("Vector",HOURSIZE).setFontAlign(0,0);
    for(var h=0;h<24;h+=HOURSTEP){
      var x=Math.round(EARTHX+radius*ca),y=Math.round(EARTHY+radius*sa);
      if(hitsPatch(x,y,2*HOURSIZE+3))g.drawString(ROMAN[h%12],x,y,true);
      var nc=ca*cs-sa*ss;
      sa=sa*cs+ca*ss;ca=nc;
    }
  }

  var lastObserverDay;
  function drawObserver(sol){
    frameSolar=sol;
    var sunAng=Math.atan2(SUNY-EARTHY,SUNX-EARTHX);
    var rr=EARTHR*Math.cos(rad(TESTLAT));
    var a=sunAng+(VIEW_SOUTH?sol.ha:-sol.ha);
    var px=EARTHX+rr*Math.cos(a),py=EARTHY+rr*Math.sin(a);
    var rx=px-EARTHX,ry=py-EARTHY;
    var len=Math.sqrt(rx*rx+ry*ry)||1;
    var ux=rx/len,uy=ry/len;
    var x=Math.round(px),y=Math.round(py);
    var rs=riseSetHourAngle(TESTLAT,sol.dec);

    /* Draw sunrise/sunset rays at +/-H0; omit them in polar day/night. */
    if(!rs.polar){
      var ar=a-rs.h0,as=a+rs.h0;
      g.setColor(0xF81F);
      g.drawLine(EARTHX,EARTHY,
        Math.round(EARTHX+Math.cos(ar)*MOONORBIT),
        Math.round(EARTHY+Math.sin(ar)*MOONORBIT));
      g.drawLine(EARTHX,EARTHY,
        Math.round(EARTHX+Math.cos(as)*MOONORBIT),
        Math.round(EARTHY+Math.sin(as)*MOONORBIT));
    }

    /* Extend the zenith line into the lunar-orbit region. */
    // End the wide colored observer ray before the rest graph.
    var zenEndR=restVisible?MOONORBIT-3:MOONORBIT+MOONR/2;
    var zen=Math.max(0,Math.round(zenEndR-rr));
    var zx=Math.round(px+ux*zen),zy=Math.round(py+uy*zen);

    /* Draw the 5 px-wide zenith line as one filled quadrilateral. */
    var hw=2;
    var qx=-uy*hw,qy=ux*hw;
    lastObserverDay=sol.el>=0;
    g.setColor(lastObserverDay?0x07E0:YELLOW).fillPoly([
      Math.round(x+qx),Math.round(y+qy),
      Math.round(zx+qx),Math.round(zy+qy),
      Math.round(zx-qx),Math.round(zy-qy),
      Math.round(x-qx),Math.round(y-qy)
    ]);

    g.setColor(RED).fillCircle(x,y,2);
  }


  function drawSatelliteIcon(x,y){
    g.drawRect(x,y+2,x+3,y+5);
    g.fillRect(x+5,y+2,x+7,y+5);
    g.drawRect(x+9,y+2,x+12,y+5);
    g.drawLine(x+6,y+1,x+6,y);
    g.setPixel(x+6,y);
  }

  function fitLocationLine(text,maxW){
    var size=14,min=8,t=text||"";
    maxW=Math.max(12,maxW|0);
    while(size>min){
      g.setFont("Vector",size);
      if(g.stringWidth(t)<=maxW)break;
      size--;
    }
    g.setFont("Vector",size);
    if(g.stringWidth(t)>maxW){
      while(t.length>1&&g.stringWidth(t+"~")>maxW)t=t.substr(0,t.length-1);
      if(t!==text)t+="~";
    }
    return {text:t,size:size,width:g.stringWidth(t)};
  }

  function placeLabelLayout(right,maxW){
    var country=fitLocationLine(LOCCOUNTRY,maxW);
    var place=fitLocationLine(LOCNAME,maxW);
    var yPlace=H-2-place.size;
    var yCountry=yPlace-1-country.size;
    return {right:right,country:country,place:place,yCountry:yCountry,yPlace:yPlace};
  }

  function moonHitsLabel(m,line,y,right){
    if(!m||!line)return false;
    var x=right-line.width,r=MOONR+2;
    var nx=Math.max(x,Math.min(m.x,right));
    var ny=Math.max(y,Math.min(m.y,y+line.size));
    var dx=m.x-nx,dy=m.y-ny;
    return dx*dx+dy*dy<=r*r;
  }

  function placeLabelHitsMoon(p,m){
    return moonHitsLabel(m,p.country,p.yCountry,p.right)||
           moonHitsLabel(m,p.place,p.yPlace,p.right);
  }

  function drawLocationStatus(moon){
    if(LOCMODE===0){
      /* Two-line country/place label: fit to width and shift around the Moon. */
      var right=W-2,p=placeLabelLayout(right,W-4);
      if(placeLabelHitsMoon(p,moon)){
        var moonRight=moon.x+MOONR+3;
        var rightSpace=right-moonRight;
        var pr=rightSpace>=24?placeLabelLayout(right,rightSpace):undefined;
        var leftRight=moon.x-MOONR-3;
        var leftSpace=leftRight-2;
        var pl=leftSpace>=24?placeLabelLayout(leftRight,leftSpace):undefined;
        if(pr&&pl)p=(rightSpace>=leftSpace)?pr:pl;
        else if(pr)p=pr;
        else if(pl)p=pl;
        if(pl&&p===pl)p.left=true;
      }
      /* Align both lines to the screen edge on their selected side. */
      var labelX=p.left?2:p.right;
      g.setBgColor(BLACK).setColor(WHITE).setFontAlign(p.left?-1:1,-1);
      g.setFont("Vector",p.country.size);
      g.drawString(p.country.text,labelX,p.yCountry);
      g.setFont("Vector",p.place.size);
      g.drawString(p.place.text,labelX,p.yPlace);
      return;
    }

    g.setColor(BLACK).fillRect(W-61,H-19,W-1,H-1);
    g.setBgColor(BLACK).setColor(WHITE).setFont("6x8").setFontAlign(1,-1);
    g.drawString(LOCLAT,W-2,H-18);
    g.drawString(LOCLON,W-2,H-9);
    if(LOCMODE===2){
      g.setColor(CYAN);
      drawSatelliteIcon(W-60,H-17);
    }
  }

  /* Load eclipse modules only when enabled; numeric lunar tables are lazy. */
  function loadEclipseModule(name){
    var source=Storage.read(name);
    if(!source)throw new Error("Missing "+name);
    var exports={};(new Function("exports",source))(exports);return exports;
  }
  function updateEclipse(){
    if(!ECLIPSE_ENABLED)return false;
    try{
      if(!eclipseDisplay){
        var engine=loadEclipseModule("orbit.eclipse");
        var renderer=loadEclipseModule("orbit.ecldraw");
        eclipseDisplay=renderer.create(engine);
        ECLIPSE_UPDATE_MS=renderer.UPDATE_MS;
      }
      var active=eclipseDisplay.update(new Date(virtualNowMs()));
      if(active&&restVisible)stopPreview();
      // Keep 5-minute checks far from eclipse; tighten to 1 minute near
      // the penumbral boundary, 30 seconds once the global eclipse starts.
      nextEclipseCheck=Date.now()+(active?30000:
        (eclipseDisplay.getState()?60000:300000));
      return active;
    }catch(e){
      perf.eclipseError=String(e);
      ECLIPSE_ENABLED=false;
      eclipseDisplay=undefined;
      return false;
    }
  }
  function drawEclipse(sol){
    if(!eclipseActive||!eclipseDisplay)return;
    eclipseDisplay.draw(g,{radiusPx:EARTHR,cx:EARTHX,cy:EARTHY,
      longitudeDeg:TESTLON,south:VIEW_SOUTH,
      rotationRad:SUNANG+(VIEW_SOUTH?sol.ha:-sol.ha)});
  }

  function initRest(){
    try{
      restService=REST_MEASURE?Bangle.orbitRest:undefined;
      if(!restService){
        var source=Storage.read("orbit.rest");
        if(!source)return;
        var exports={};(new Function("exports",source))(exports);
        if(REST_MEASURE)restService=exports.install(Bangle,Storage,E);
        else restService=savedRestView(exports);
      }
    }catch(e){perf.restError=String(e);restService=undefined;}
  }

  // Decode completed bins without registering sensors, advancing time or saving.
  function savedRestView(mod){
    function read(name){
      var h=Storage.readJSON(name,1);
      if(h&&h.v>=2&&h.v<=5&&isFinite(h.end)&&typeof h.levels==="string"&&
         h.levels.length===576&&!/[^0-9a-f]/i.test(h.levels))return h;
    }
    var saved=read("orbit.rest.recovered.json")||read("orbit.rest.json");
    var data=mod.create({compact:true,nowMs:Date.now(),saved:saved});
    var view={visit:data.visit,stageFor:mod.stageFor};
    return {sync:function(){},getEngine:function(){return view;},
      draw:function(graphics,map){mod.draw(graphics,view,map);}};
  }
  function sunEvents(noon){
    var sol=solarPosition(noon,TESTLAT,TESTLON);
    var rs=riseSetHourAngle(TESTLAT,sol.dec);
    if(rs.polar)return {polar:rs.day?1:-1};
    var halfDay=rs.h0*43200000/Math.PI;
    var solarNoon=noon-sol.ha*43200000/Math.PI;
    return {polar:0,rise:solarNoon-halfDay,set:solarNoon+halfDay};
  }

  function two(n){return ("0"+n).slice(-2);}
  function saveFrame(manual){
    if(typeof g.asBMP!=="function")return;
    var d=new Date(),day=d.getFullYear()+"-"+two(d.getMonth()+1)+"-"+two(d.getDate());
    if(!manual&&(d.getHours()!==0||d.getMinutes()!==0||capturedDay===day))return;
    var stem="orbit-"+day+"-"+(manual?two(d.getHours())+two(d.getMinutes())+two(d.getSeconds()):"midnight");
    var name=stem+".bmp",i=0;
    while(Storage.read(name,0,1)!==undefined){
      if(!manual){capturedDay=day;return;}
      name=stem+"-"+(++i)+".bmp";
    }
    try{
      var bmp=g.asBMP();
    if(bmp&&Storage.getFree()>=bmp.length+65536&&Storage.write(name,bmp)!==false&&!manual)capturedDay=day;
    }catch(e){fault("capture",e);}
  }
  function armMidnight(){
    var d=new Date();
    d=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1);
    midnightTimer=setTimeout(function(){
      if(killed)return;
      armMidnight();
      if(mode==="tenkyu"&&!busy&&selectedDayOffset===0)drawBase();
      else if(!busy)try{saveFrame(false);}catch(e){perf.captureError=String(e);}
    },Math.max(1,d.getTime()-Date.now()+25));
  }
  function queueTip(x,y){if((!patchRect||x>=patchRect[0]&&x<=patchRect[2]&&y>=patchRect[1]&&y<=patchRect[3])&&x>=0&&x<W&&y>=0&&y<H&&tipCount<tipPixels.length)tipPixels[tipCount++]=(y<<8)|x;}
  var liveTip,liveVisible=false,tipBackground;
  function restoreLiveTip(){
    if(tipBackground){
      g.setPixel(liveTip[0],liveTip[1],tipBackground[0]);
      g.setPixel(liveTip[2],liveTip[3],tipBackground[1]);
      tipBackground=undefined;
    }
  }
  function paintLiveTip(){
    if(!liveVisible||!liveTip||tipBackground)return;
    tipBackground=[g.getPixel(liveTip[0],liveTip[1]),g.getPixel(liveTip[2],liveTip[3])];
    g.setColor(WHITE);
    g.setPixel(liveTip[0],liveTip[1]);g.setPixel(liveTip[2],liveTip[3]);
  }
  function setLiveTip(x,y,x2,y2,visible){
    liveTip=[x,y,x2,y2];liveVisible=visible;
  }
  function recordDraw(kind,start){
    var r=Bangle.tenkyuMonitor;
    if(r&&r.performance)try{r.recordDraw(kind,start,Date.now());}catch(e){fault("monitor",e);}
  }
  function paintTips(first){

    g.setColor(WHITE);
    for(var i=first||0;i<tipCount;i++)g.setPixel(tipPixels[i]&255,tipPixels[i]>>8);
    paintLiveTip();
  }

  // Only foreground pixels inside the rewritten clock/header can be lost.
  function paintClockTips(header){
    var box=TIMEBOX;
    if(!box&&!header)return;
    var top=header?0:box.y,bottom=box?box.y+box.h-1:23;
    if(header)bottom=Math.max(23,bottom);
    if(bottom<EARTHY-MOONORBIT-REST_MAX_HEIGHT-2)return;
    g.setColor(WHITE);
    for(var i=0;i<tipCount;i++){
      var pixel=tipPixels[i],y=pixel>>8;
      if(y<top||y>bottom)continue;
      var x=pixel&255;
      if(header&&y<24||box&&x>=box.x&&x<box.x+box.w&&y>=box.y&&y<box.y+box.h)
        g.setPixel(x,y);
    }
  }
  // Convert the day's sunrise and sunset to absolute five-minute
  // bucket boundaries once; yesterday uses the same clock times.
  var restSunFirst=0,restSunLast=0;
  function prepareRestDayBuckets(now){
    var d=new Date(now);
    var dayStart=new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime();
    if(restSunDay!==dayStart){
      restSunDay=dayStart;
      var sun=sunEvents(dayStart+43200000);
      restSunPolar=sun.polar;
      if(!sun.polar){
        // A bar is labeled by its END instant: bucket b ends at
        // (b+1)*300000. Preserve the old sunrise-inclusive rule.
        restSunFirst=Math.ceil(sun.rise/300000)-1;
        restSunLast=Math.ceil(sun.set/300000)-1;
      }
    }
    return {first:restSunFirst,last:restSunLast,polar:restSunPolar};
  }
  // Diagnostic comparison is run on demand, never during routine redraw.
  function drawRest(sol){
    restRetry=false;
    if(!restVisible||eclipseActive||selectedDayOffset!==0)return;
    if(!restService)initRest();
    if(!restService){restRetry=true;return;}
    try{drawRestHistory(sol);}catch(e){restRetry=true;fault("rest",e);perf.restError=String(e);}
  }
  function drawRestHistory(sol){
    var m=loadMetrics();
    if(!m)return drawRestHistoryContent(sol);
    var t=Date.now();m.graph_n++;
    try{return drawRestHistoryContent(sol);}finally{m.graph_ms+=Date.now()-t;}
  }
  function drawRestHistoryContent(sol){
    var now=Date.now();
    try{restService.sync(now);}catch(e){restRetry=true;fault("sync",e);perf.restSyncError=String(e);}
    if(!patchRect)tipCount=0;
    liveTip=tipBackground=undefined;
    var args={clip:patchRect,setLiveTip:setLiveTip,queueTip:queueTip,nowMs:now,radiusPx:MOONORBIT,
      maxHeightPx:REST_MAX_HEIGHT,cx:EARTHX,cy:EARTHY,south:VIEW_SOUTH,
      currentAngleRad:SUNANG+(VIEW_SOUTH?sol.ha:-sol.ha),
      dayBuckets:prepareRestDayBuckets(now),perf:perf.restParts};
    var request=loadMetrics()&&Storage.read("orbit.perfrequest");
    if(!REST_MEASURE||!request){
      restService.draw(g,args);
      var m=loadMetrics();if(m)m.hist_bins+=args.perf.historyBins||0;
      return;
    }
    Bangle.tenkyuMonitor.staged(restService,g,args);
  }

  function paintHeader(){
    g.reset().setColor(g.theme.bg).fillRect(0,0,W-1,23);
    try{Bangle.drawWidgets();}catch(e){perf.widgetError=String(e);}
    if(!widgetDrawWrapper||perf.widgetError)drawHeaderClock();
  }
  // Keep only the first fault per clock session, even if error handling fails.
  function fault(where,e){
    if(faultSaved||!loadMetrics())return;
    faultSaved=true;
    try{
      var info={at:Date.now(),stage:where,error:String(e).slice(0,96),
        free:process.memory(false).free};
      if(restService&&restService.saveStatus)info.history=restService.saveStatus();
      Storage.writeJSON("orbit.fault.json",info);
    }catch(ignore){}
  }
  function earlyTime(){
    if(TIMEPOS!==0)return;
    g.reset();
    drawHeaderClock();
    g.flip();
  }
  function recoverFrame(e){
    restRetry=true;chargePatch=undefined;
    fault("draw",e);
    busy=false;
    perf.renderError=String(e);
    try{paintHeader();g.flip();}catch(headerError){perf.headerError=String(headerError);}
  }

  function cancelProgressive(){
    renderGeneration++;
    clear(renderTimer);renderTimer=undefined;
    busy=false;
  }
  // On opening/returning to the clock, show each completed layer rather
  // than holding the "Orbit..." acknowledgement until the final g.flip().
  // The inexpensive initial Sun/orbit frame precedes map/HRM/eclipse loads.
  // Periodic five-minute refreshes still use the single-flip drawBase().
  function drawProgressively(){
    if(killed||mode!=="tenkyu")return;
    cancelProgressive();busy=true;liveTip=tipBackground=undefined;
    var ticket=renderGeneration,step=0,sol,moon;
    var perfStart=Date.now(),stageStart;
    TIMEBOX=undefined;
    lastClockMinute=Math.floor(Date.now()/60000);
    lastBaseBucket=Math.floor(Date.now()/300000);
    frameTime=virtualNowMs();lastSkyBucket=Math.floor(Date.now()/skyInterval);
    g.reset().setBgColor(BLACK).setColor(BLACK).clear();
    paintHeader();
    try{g.flip();}catch(e){}
    sol=safeSolar();prepareHourLines(sol);drawHourLines();
    drawSun();
    g.setColor(0x8410).drawCircle(EARTHX,EARTHY,MOONORBIT);
    g.setColor(CYAN).drawCircle(EARTHX,EARTHY,EARTHR);
    try{g.flip();}catch(e){}
    recordDraw("opening",perfStart);
    function nextLayer(){
      renderTimer=undefined;
      if(killed||mode!=="tenkyu"||ticket!==renderGeneration)return;
      try{
        stageStart=Date.now();
        if(step===0){
          if(!earthCacheReady){/* map now comes from fixed flash masks */earthCacheReady=true;}
          timed(perf.staged,"earth",function(){drawEarth(sol);});
        }else if(step===1){
          eclipseActive=updateEclipse();
          // The first minute timer was armed before eclipse discovery.
          // Switch to 30-second updates when the initial shadow is active.
          if(eclipseActive){
            // The fast opening frame was drawn before the eclipse check.
            // Recolor the Sun without repainting the axis over the Earth.
            drawSun(true);
            armMinute();
          }
          drawEclipse(sol);
          if(!moonCacheReady){buildMoonCache();moonCacheReady=true;}
          moon=timed(perf.staged,"moon",drawMoon);
          timed(perf.staged,"dial",function(){drawOrbitHours(sol);});
        }else{
          // Final pass restores the widget/header area below.
          // The yellow/green observer zenith line stays beneath rest history.
          drawObserver(sol);
          rememberChargeBackground(sol,moon);
          timed(perf.staged,"rest",function(){drawRest(sol);});
          drawLocationStatus(moon);drawDateTime(moon);
          paintHeader();
        }
        try{if(step===2)paintTips();g.flip();if(step===2)saveFrame(false);}catch(e){}
        perf.staged["stage"+step]=Date.now()-stageStart;
        recordDraw("opening",stageStart);
        step++;
        if(step<3)renderTimer=setTimeout(nextLayer,12);
        else{
          endPerf(perf.staged,perfStart);
          busy=false;
        }
      }catch(e){
        // A failed incremental stage must not leave touch permanently blocked.
        cancelProgressive();
        recoverFrame(e);
      }
    }
    renderTimer=setTimeout(nextLayer,12);
  }

  var chargePatch,powerDraw;
  function rememberChargeBackground(sol,moon){
    chargePatch=undefined;
    if(!REST_MEASURE||!restVisible||selectedDayOffset!==0||!Bangle.isCharging||!Bangle.isCharging())return;
    if(!powerDraw){
      try{
        var source=Storage.read("orbit.power");
        if(source){powerDraw={};(new Function("exports",source))(powerDraw);}
      }catch(e){powerDraw=undefined;return;}
    }
    if(!powerDraw||!powerDraw.capture)return;
    chargePatch=powerDraw.capture(g,{cx:EARTHX,cy:EARTHY,radius:MOONORBIT,height:REST_MAX_HEIGHT,
      angle:SUNANG+(VIEW_SOUTH?sol.ha:-sol.ha),south:VIEW_SOUTH,
      bucket:Math.floor(Date.now()/300000),moon:moon},
      typeof process!=="undefined"&&process.env?process.env.VERSION:"");
  }
  function drawChargeOnly(){
    if(!chargePatch||!powerDraw||busy||selectedDayOffset!==0||
       chargePatch.bucket!==Math.floor(Date.now()/300000))return false;
    earlyTime();
    var sol=safeSolar();
    var ok=powerDraw.draw(g,chargePatch,function(){
      var p=chargePatch,box=[p.x,p.y,p.x+p.w-1,p.y+p.h-1],keep=0;
      for(var i=0;i<tipCount;i++){
        var pixel=tipPixels[i],x=pixel&255,y=pixel>>8;
        if(x<box[0]||x>box[2]||y<box[1]||y>box[3])tipPixels[keep++]=pixel;
      }
      tipCount=keep;patchRect=box;
      try{drawRest(sol);}finally{patchRect=undefined;}
    },function(){
      drawLocationStatus(chargePatch.moon);drawDateTime(chargePatch.moon);
    },function(){drawTimeOnly();try{Bangle.drawWidgets();}catch(e){}drawHeaderClock();paintTips();});
    if(ok)lastClockMinute=Math.floor(Date.now()/60000);
    else chargePatch=undefined;
    return ok;
  }

  function drawBase(kind){
    var m=loadMetrics();if(m){m.full++;if(restRetry)m.retries++;}
    var start=Date.now();
    liveTip=tipBackground=undefined;
    cancelProgressive();
    busy=true;
    try{drawFullFrame();}catch(e){recoverFrame(e);}
    busy=false;recordDraw(kind||"other",start);
  }
  function drawFullFrame(){
    var perfStart=Date.now();
    // A timer may request a normal redraw before the staged opening has
    // completed; build any missing caches only in that exceptional path.
    if(!earthCacheReady){earthCacheReady=true;}
    if(!moonCacheReady){buildMoonCache();moonCacheReady=true;}
    TIMEBOX=undefined;
    lastClockMinute=Math.floor(Date.now()/60000);
    lastBaseBucket=Math.floor(Date.now()/300000);
    frameTime=virtualNowMs();lastSkyBucket=Math.floor(Date.now()/skyInterval);
    g.reset().setBgColor(BLACK).setColor(BLACK).clear();
    paintHeader();g.flip();
    eclipseActive=updateEclipse();
    var sol=safeSolar();
    prepareHourLines(sol);drawHourLines();drawSun();
    timed(perf.full,"earth",function(){drawEarth(sol);});
    drawEclipse(sol); // Earth's shadow first.
    var moon=timed(perf.full,"moon",drawMoon);
    timed(perf.full,"dial",function(){drawOrbitHours(sol);});
    // Observer zenith line is behind the rest graph.
    drawObserver(sol);
    rememberChargeBackground(sol,moon);
    timed(perf.full,"rest",function(){drawRest(sol);});
    drawLocationStatus(moon);
    drawDateTime(moon);
    try{Bangle.drawWidgets();}catch(e){}
    drawHeaderClock();
    try{paintTips();g.flip();saveFrame(false);}catch(err){}
    endPerf(perf.full,perfStart);
    perf.count++;
  }

  function clearTaps(){
    clear(tapTimer);tapTimer=undefined;tapCount=0;
  }


  function civilDay(y,m,d){
    y-=m<=2?1:0;
    var era=Math.floor(y/400),yoe=y-era*400;
    var mp=m+(m>2?-3:9);
    var doy=Math.floor((153*mp+2)/5)+d-1;
    var doe=yoe*365+Math.floor(yoe/4)-Math.floor(yoe/100)+doy;
    return era*146097+doe-719468;
  }
  function dayNumber(d){
    return civilDay(d.getFullYear(),d.getMonth()+1,d.getDate());
  }

  function stopOrbitTimers(){
    clear(minuteTimer);minuteTimer=undefined;
    clear(idleTimer);idleTimer=undefined;
    clearTaps();
  }
  // Draw a minimal first frame *before* performing expensive navigation.
  // g.flip makes the input acknowledgement visible even on the MiP LCD.
  function showTransition(label){
    try{
      var w=g.getWidth(),h=g.getHeight();
      g.reset().setBgColor(BLACK).setColor(BLACK).fillRect(0,24,w-1,h-1);
      g.setColor(WHITE).setFont("6x8",2).setFontAlign(0,0)
        .drawString(label,w>>1,(h+24)>>1);
      try{g.flip();}catch(e){}
    }catch(e){}
  }
  function queueTransition(label,run){
    if(killed)return;
    stopOrbitTimers();
    cancelProgressive();
    clear(transitionTimer);transitionTimer=undefined;
    mode="transition";interactive=false;
    try{Bangle.setLocked(false);}catch(e){}
    try{Bangle.setBacklight(true);noteLight(true);}catch(e){}
    showTransition(label);
    // Yield one event loop before the new screen's heavy drawing starts.
    transitionTimer=setTimeout(function(){
      transitionTimer=undefined;
      if(!killed&&mode==="transition")run();
    },0);
  }

  function armIdle(){
    clear(idleTimer);
    if(mode!=="tenkyu"||!interactive)return;
    if(VIEWLIGHT_MS>0)idleTimer=setTimeout(goIdle,VIEWLIGHT_MS);
  }

  function startInteraction(){
    if(killed||mode!=="tenkyu")return;
    interactive=true;
    try{Bangle.setLocked(false);}catch(e){}
    try{if(!Bangle.isLCDOn())Bangle.setLCDPower(1);}catch(e){}
    try{Bangle.setBacklight(true);noteLight(true);}catch(e){}
    armIdle();
  }

  function goIdle(){
    clear(idleTimer);idleTimer=undefined;
    clearTaps();
    interactive=false;
    /* Bangle.js 2 uses a memory-in-pixel LCD which is normally left powered.
       Only switch the backlight off here. Forcing LCD power off bypasses the
       normal Q3 wake path because lcdPowerTimeout is intentionally zero. */
    try{Bangle.setBacklight(false);noteLight(false);}catch(e){}
    try{Bangle.setLocked(true);}catch(e){} // Keep LCD on, disable power-hungry touch.
  }

  function startOrbit(keepInteractive){
    if(killed)return;
    if(calendar&&calendar.isActive())calendar.stop();
    mode="tenkyu";
    drawProgressively();
    armMinute();
    interactive=!!keepInteractive;
    if(interactive){
      try{Bangle.setLocked(false);}catch(e){}
      try{Bangle.setBacklight(true);noteLight(true);}catch(e){}
      armIdle();
    }else{
      try{Bangle.setLocked(true);}catch(e){}
    }
  }

  function setDateFromCalendar(d){
    if(d){
      hasSelectedDate=true;
      selectedDayOffset=dayNumber(d)-dayNumber(new Date());
    }else{
      hasSelectedDate=false;
      selectedDayOffset=0;
    }
    MOON_CACHE_BUCKET=-1;
  }


  function backToClock(){
    queueTransition("Orbit...",function(){startOrbit(true);});
  }

  function showRestPage(timeout){
    mode="rest";
    idleTimer=setTimeout(backToClock,timeout*1000);
    drawRestPage();
  }

  function drawRestPage(){
    if(killed||mode!=="rest")return;
    var now=Date.now(),d=new Date(now),slot=300000;
    var first=Math.floor(new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime()/slot);
    var left=21,top=28,step=76,base=top+54,half,i,y,x;
    // One physical pixel per five-minute interval on Bangle.js 2.
    function locate(b){
      var n=b-first;
      if(n<0||n>=288)return false;
      x=left+n%144;y=base+(n>=144?step:0);
      return true;
    }
    function charging(b,p){
      if(locate(b))g.setColor(RED).drawLine(x,y,x,y-Math.round(48*p/100));
    }
    try{
      g.reset().setBgColor(BLACK).setColor(BLACK).fillRect(0,24,175,175);
      g.setFont("6x8",1).setFontAlign(0,0);
      for(half=0;half<2;half++){
        y=base+half*step;
        g.setColor(WHITE).drawRect(left-1,y-54,left+144,y+1);
        g.setColor(CYAN).drawString(half?"PM":"AM",9,y-35);
        for(i=0;i<3;i++)g.setColor(WHITE).drawString(""+i,9,y-24*i);
        for(i=0;i<=12;i++){
          x=left+12*i;
          g.setColor(WHITE).drawLine(x,y+2,x,y+4);
          if(!(i%2))g.drawString(""+(half*12+i),x,y+10);
        }
      }
      if(!restService)initRest();
      if(!REST_MEASURE)g.setColor(CYAN).drawString("OFF",9,base-17);
      if(!restService){
        g.setColor(WHITE).drawString("No data",93,base-24);
      }else{
        restService.sync(now);
        var engine=restService.getEngine(),sun=prepareRestDayBuckets(now);
        engine.visit(now,function(b,v){
          if(!locate(b))return;
          var day=sun.polar?sun.polar>0:b>=sun.first&&b<sun.last;
          var level=engine.stageFor(v);
          g.setColor(day?0x07E0:YELLOW).drawLine(x,y,x,y-24*level);
        },function(b){
          if(locate(b))g.setColor(WHITE).drawLine(x,y,x,y-1);
        },function(b){
          if(locate(b))g.setColor(WHITE).setPixel(x,y-51);
        },charging);
        var live=engine.getLive&&engine.getLive(now);
        if(live&&live.charging)charging(live.bucket,live.chargePercent);
        if(locate(Math.floor(now/slot)))g.setColor(CYAN).drawLine(x,y-56,x,y-53);
        minuteTimer=setTimeout(drawRestPage,slot-now%slot+100);
      }
      g.flip();
    }catch(e){perf.restPageError=String(e);backToClock();}
  }

  function openCalendar(){
    if(killed||mode!=="tenkyu")return;
    queueTransition("Calendar...",function(){
      mode="calendar";
      if(!calendar)try{
        var source=Storage.read("orbit.cal.js");
        if(source)calendar=eval(source).create();
      }catch(e){perf.calendarError=String(e);}
      if(!calendar){startOrbit(true);return;}
      var focus=hasSelectedDate?virtualDate():new Date();
      try{
        calendar.start({
          focusDate:focus,
          selectedDate:hasSelectedDate?focus:undefined,
          onSelect:function(d,offset){
            if(killed)return;
            if(!d){setDateFromCalendar(undefined);return;}
            if(typeof offset==="number"&&isFinite(offset)){
              selectedDayOffset=offset|0;
              hasSelectedDate=true;
              MOON_CACHE_BUCKET=-1;
            }else setDateFromCalendar(d);
          },
          onReturn:function(d,timeout){
            if(killed||mode!=="calendar"||resetOnWake)return;
            setDateFromCalendar(d);
            if(timeout&&REST_PAGE)queueTransition("Rest...",function(){showRestPage(timeout);});
            else backToClock();
          }
        });
      }catch(e){startOrbit(true);}
    });
  }

  function openSettings(){
    if(killed||mode!=="tenkyu")return;
    queueTransition("Settings...",function(){
      var src=Storage.read("orbit.settings.js");
      if(!src){startOrbit(true);return;}
      cleanup();
      try{
        var fn=eval(src);
        if(typeof fn==="function")fn(function(){load("orbit.app.js");});
        else load("orbit.app.js");
      }catch(e){load("orbit.app.js");}
    });
  }

  function onTouch(button,xy){
    if(killed||restVisible)return;
    if(mode==="rest"){backToClock();return;}
    if(mode==="calendar"){
      if(calendar)calendar.touch(xy);
      return;
    }
    if(mode!=="tenkyu"||busy)return;
    try{if(!Bangle.isLCDOn())return;}catch(e){}

    tapCount++;
    if(tapCount===1){
      // The 400ms single/double-tap disambiguation now has an immediate cue.
      try{g.setColor(YELLOW).fillCircle(8,g.getHeight()-8,3);g.flip();}catch(e){}
      clear(tapTimer);
      tapTimer=setTimeout(function(){
        tapTimer=undefined;
        if(killed||mode!=="tenkyu")return;
        tapCount=0;
        openCalendar();
      },400);
      return;
    }
    if(tapCount>=2){
      clear(tapTimer);tapTimer=undefined;tapCount=0;
      openSettings();
    }
  }

  function stopPreview(){
    clear(restTimer);restTimer=undefined;restVisible=false;
    clear(restRedrawTimer);restRedrawTimer=undefined;
    tipCount=0;liveVisible=false;liveTip=tipBackground=chargePatch=undefined;
  }
  function expirePreview(){
    stopPreview();
    if(!killed&&mode==="tenkyu")drawBase();
  }
  function onSwipe(lr,ud){
    if(killed)return;
    if(mode==="tenkyu"&&lr&&!ud){
      clearTaps();
      if(!REST_SWIPE||busy||eclipseActive||selectedDayOffset!==0||
         (Bangle.isLCDOn&&!Bangle.isLCDOn()))return;
      if(!restVisible){
        restVisible=true;
        drawBase();
        if(!restVisible)return; // A fresh eclipse check can cancel the preview.
      }
      clear(restTimer);
      restTimer=setTimeout(expirePreview,10000);
      return;
    }
    if(ud>0){clearTaps();try{saveFrame(true);}catch(e){perf.captureError=String(e);}return;}
    if(mode==="calendar"&&calendar)calendar.swipe(lr,ud);
  }

  function onFaceUp(up){
    // A second gesture while illuminated must not extend the backlight timer.
    if(up&&mode==="tenkyu"&&!interactive)startInteraction();
  }

  function onTwist(){
    if(mode==="tenkyu"&&!interactive)startInteraction();
  }

  function onLCD(on){
    if(!on){
      stopPreview();
      noteLight(false);cancelProgressive(); // Don't spend CPU on layers while LCD is off.
      try{Bangle.setLocked(true);}catch(e){}
      clear(minuteTimer);minuteTimer=undefined;
      clear(transitionTimer);transitionTimer=undefined;
      clearTaps();
      clear(idleTimer);idleTimer=undefined;
      interactive=false;

      if(mode==="calendar"&&calendar)calendar.stop();
      if(mode!=="tenkyu"){
        /* Preserve the selected calendar date across LCD power cycles. */
        resetOnWake=true;
      }
      return;
    }

    if(resetOnWake){
      resetOnWake=false;
      queueTransition("Orbit...",function(){startOrbit(true);});
      return;
    }
    if(mode==="tenkyu"){
      interactive=true;
      try{Bangle.setLocked(false);}catch(e){}
      try{Bangle.setBacklight(true);noteLight(true);}catch(e){}
      // Existing clock drawing may be expensive after LCD power restoration.
      queueTransition("Orbit...",function(){
        mode="tenkyu";interactive=true;drawProgressively();armMinute();armIdle();
      });
    }
  }

  function onButton(){
    if(killed||restVisible||mode==="transition")return;
    queueTransition("Launcher...",function(){
      cleanup();
      Bangle.showLauncher();
    });
  }

  // Restore a clipped region in the same layer order as the full frame.
  function updateRegion(sky){
    var now=Date.now(),bin=Math.floor(now/300000),start=now;
    if(!frameSolar||!MOON_CACHE_DATA||busy||bin<lastBaseBucket||restVisible&&bin-lastBaseBucket>1){
      drawBase("scheduled");return;
    }
    var sol=safeSolar(),dir=VIEW_SOUTH?1:-1,a=SUNANG+dir*sol.ha;
    var radius=MOONORBIT+REST_MAX_HEIGHT/2;
    var x=EARTHX+radius*Math.cos(a),y=EARTHY+radius*Math.sin(a);
    var pad=REST_MAX_HEIGHT/2+8;
    var box=[Math.floor(x-pad),Math.floor(y-pad),Math.ceil(x+pad),Math.ceil(y+pad)];
    function include(x,y,r){
      box[0]=Math.min(box[0],Math.floor(x-r));box[1]=Math.min(box[1],Math.floor(y-r));
      box[2]=Math.max(box[2],Math.ceil(x+r));box[3]=Math.max(box[3],Math.ceil(y+r));
    }
    function rays(pos){
      var az=SUNANG+dir*pos.ha,rs=riseSetHourAngle(TESTLAT,pos.dec);
      var angles=rs.polar?[az]:[az,az-rs.h0,az+rs.h0];
      angles.forEach(function(t){include(EARTHX+MOONORBIT*Math.cos(t),EARTHY+MOONORBIT*Math.sin(t),6);});
    }
    if(sky){
      include(EARTHX,EARTHY,EARTHR+3);rays(frameSolar);rays(sol);
      var old=MOON_CACHE_DATA;
      if(Math.floor(virtualNowMs()/MOON_CACHE_MS)!==MOON_CACHE_BUCKET){
        var next=moonData(virtualNowMs());
        include(old.x,old.y,MOONR+2);include(next.x,next.y,MOONR+2);
        // Captions can switch sides as the Moon touches them.
        if(old.x!==next.x||old.y!==next.y){
          if(Math.max(old.y,next.y)+MOONR>=H-40||Math.min(old.y,next.y)-MOONR<60){
            drawBase("scheduled");return;
          }
        }
      }
      frameTime=virtualNowMs();lastSkyBucket=Math.floor(now/skyInterval);
      prepareHourLines(sol,include);
    }
    earlyTime();
    chargePatch=undefined;
    restoreLiveTip();
    box[0]=Math.max(0,box[0]);box[1]=Math.max(24,box[1]);
    box[2]=Math.min(W-1,box[2]);box[3]=Math.min(H-1,box[3]);
    // Keep historical overlay pixels outside this region.
    var keep=0;
    for(var i=0;i<tipCount;i++){
      var pixel=tipPixels[i],px=pixel&255,py=pixel>>8;
      if(px<box[0]||px>box[2]||py<box[1]||py>box[3])tipPixels[keep++]=pixel;
    }
    tipCount=keep;patchRect=box;
    var lm=loadMetrics();if(lm)lm[sky?"sky_patch":"rest_patch"]++;
    try{
      g.setClipRect(box[0],box[1],box[2],box[3]);
      g.setColor(BLACK).fillRect(box[0],box[1],box[2],box[3]);drawHourLines();drawSun();
      if(sky||hitsPatch(EARTHX,EARTHY,EARTHR+3))drawEarth(sky?sol:frameSolar);
      var moon=drawMoon(!sky);
      drawOrbitHours(sky?sol:frameSolar);drawObserver(sky?sol:frameSolar);
      rememberChargeBackground(sol,moon);
      drawRest(sol);drawLocationStatus(moon);drawDateTime(moon);
    }finally{patchRect=undefined;g.setClipRect(0,0,W-1,H-1);}
    lastBaseBucket=bin;lastClockMinute=Math.floor(now/60000);
    drawHeaderClock();if(TIMEPOS!==0)drawTimeOnly();paintClockTips(true);paintTips(keep);g.flip();
    recordDraw("partial",start);
  }

  function armMinute(){
    clear(minuteTimer);
    // Normal minute clock updates are cheap. Eclipse ephemerides normally run
    // every 5 minutes, and switch to 30-second tracking only during eclipses.
    var tick=ECLIPSE_ENABLED&&eclipseActive?ECLIPSE_UPDATE_MS:60000;
    minuteTimer=setTimeout(function(){
      minuteTimer=undefined;
      if(!killed&&mode==="tenkyu"){
        armMinute(); // schedule before any allocation-heavy render
        try{
          var wasActive=eclipseActive;
          if(ECLIPSE_ENABLED&&(restVisible||Date.now()>=nextEclipseCheck))eclipseActive=updateEclipse();
          /* Rebuild Earth when shadow moves/disappears: no accumulated black trail.
             Far from eclipse, keep the original five-minute base refresh. */
          var skyDue=Math.floor(Date.now()/skyInterval)!==lastSkyBucket;
          if(restRetry||wasActive||eclipseActive||
             (safeSolar().el>=0)!==lastObserverDay)drawBase("scheduled");
          else if(skyDue||restVisible&&Math.floor(Date.now()/300000)!==lastBaseBucket)updateRegion(skyDue);
          else if(REST_MEASURE&&restVisible&&Bangle.isCharging&&Bangle.isCharging()){
            var chargeStart=Date.now();
            if(!drawChargeOnly()){
              drawTimeOnly();paintClockTips(false);g.flip();
            }
            recordDraw("other",chargeStart);
          }else if(Math.floor(Date.now()/60000)!==lastClockMinute){
            lastClockMinute=Math.floor(Date.now()/60000);
            var lm=loadMetrics();if(lm)lm.minute++;
            var timeStart=Date.now();
            restoreLiveTip();drawTimeOnly();paintClockTips(false);paintLiveTip();try{g.flip();}catch(e){}
            recordDraw("other",timeStart);
          }
        }catch(e){recoverFrame(e);}
        if(wasActive!==eclipseActive)armMinute();
      }
    },tick-(Date.now()%tick)+25);
  }

  // A new live two-pixel marker (or its removal) is visible before the next bin.
  var restRedrawTimer;
  function onWearChange(visible){
    if(killed||!restVisible||mode!=="tenkyu"||selectedDayOffset!==0||busy||!liveTip)return;
    var start=Date.now();
    restoreLiveTip();liveVisible=visible;
    paintLiveTip();g.flip();recordDraw("wear",start);
  }
  function onRestChange(){
    if(!restVisible)return;
    if(killed||mode!=="tenkyu"||selectedDayOffset!==0||restRedrawTimer!==undefined)return;
    function refresh(){
      restRedrawTimer=undefined;
      if(killed||mode!=="tenkyu"||selectedDayOffset!==0)return;
      if(Bangle.isLCDOn&&!Bangle.isLCDOn())return;
      if(busy){restRedrawTimer=setTimeout(refresh,150);return;}
      drawBase();
    }
    restRedrawTimer=setTimeout(refresh,50);
  }

  function cleanup(){
    if(killed)return;
    stopPreview();
    noteLight(false);killed=true;clear(midnightTimer);clear(restRedrawTimer);chargePatch=undefined;powerDraw=undefined;
    clear(transitionTimer);transitionTimer=undefined;
    stopOrbitTimers();cancelProgressive();
    if(eclipseDisplay)eclipseDisplay.reset();
    // The boot-owned recorder keeps running in menus and other apps.
    restService=undefined;
    eclipseDisplay=undefined;
    if(calendar)calendar.stop();
    removeWidgetRedrawHook();
    try{Bangle.setUI();}catch(e){}
    try{Bangle.removeListener("faceUp",onFaceUp);}catch(e){}
    try{Bangle.removeListener("twist",onTwist);}catch(e){}
    try{Bangle.removeListener("lcdPower",onLCD);}catch(e){}
    try{Bangle.removeListener("charging",onRestChange);Bangle.removeListener("orbitWear",onWearChange);}catch(e){}
    try{E.removeListener("kill",cleanup);}catch(e){}
  }

  // Keep recording even when neither chart will request the service.
  if(REST_MEASURE&&!Bangle.orbitRest)initRest();
  layoutBodies();
  buildSunCache();
  buildLightingCache();
  // Defer costly map/ephemeris/rest loading until after the first real frame.
  try{Bangle.setUI({mode:"custom",clock:1,touch:onTouch,swipe:onSwipe,btn:onButton});}catch(e){}
  /* Load widgets only after setUI, as required for clock/widget state tracking. */
  try{if(typeof WIDGETS==="undefined")Bangle.loadWidgets();}catch(e){}
  installWidgetRedrawHook();
  Bangle.on("faceUp",onFaceUp);
  Bangle.on("twist",onTwist);
  Bangle.on("lcdPower",onLCD);
  if(REST_SWIPE&&REST_MEASURE){
    Bangle.on("charging",onRestChange);
    Bangle.on("orbitWear",onWearChange);
  }
  E.on("kill",cleanup);
  try{Bangle.setLocked(false);}catch(e){}
  armMinute();
  armMidnight();
  try{drawProgressively();}catch(e){recoverFrame(e);}
  armIdle(); // Also enforce a finite timeout when the system timeout is zero.
})();


