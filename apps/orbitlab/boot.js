(function(){
  if(Bangle.tenkyuMonitor)return;
  var storage=require("Storage");
  var mode=(storage.readJSON("orbitlab.json",1)||{}).mode;
  if(["Eco","Power","Performance","Full"].indexOf(mode)<0)return;
  try{
    var source=storage.read("orbitlab.monitor");
    if(source)(new Function("mode",source))(mode);
  }catch(e){Bangle.orbitMonitorError=String(e);}
})();
