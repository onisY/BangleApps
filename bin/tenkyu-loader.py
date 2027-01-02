"""Run with Python 3 from a checkout with core and webtools submodules."""
from pathlib import Path
from urllib.parse import quote
import base64
import html

root = Path(__file__).resolve().parents[1]
def read(path):
    return (root / path).read_text(encoding="utf8")
def script(source):
    data = base64.b64encode(source.encode()).decode()
    return '<script src="data:text/javascript;charset=utf-8;base64,' + data + '"></script>'

loader = read("tenkyu-master.js")
bookmark = "javascript:" + quote(loader, safe="()!*,.-_~")
page = """<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tenkyu | Bangle.js 2</title>
<style>
body{background:#0b1726;color:#eef7ff;font:16px/1.65 system-ui;margin:8vh auto;padding:0 5%;max-width:620px}
h1{font-size:40px;margin:0}small,a{color:#80decf}button{background:#8ce9d8;color:#081928;border:0;padding:11px 18px;border-radius:7px;cursor:pointer;font-weight:bold;margin:6px 5px 6px 0}
button:disabled{opacity:.5}textarea,progress{width:100%;accent-color:#80decf}details{margin-top:32px;color:#c6d8ed}summary{cursor:pointer}#note{color:#ffd794}
</style>
<small>ONISY　/　BANGLE.JS 2</small><h1>tenkyu</h1>
<div id="portable-tenkyu"></div>
<p>更新するアプリを選び、時計に接続してください。確認後に書き込みます。転送中はこの画面を開いたままにしてください。</p>
<div id="choices"></div>
<progress max="100" value="0"></progress><div role="status" id="result"></div><div id="note"></div>
<details><summary>既存のアップローダーで使う</summary>
<p>下のリンクをブックマークバーにドラッグするか、コードをコピーしてブックマークのURL欄に保存します。
<a href="https://onisy.github.io/BangleApps/?id=orbit">自分のアップローダー</a>を開き、保存したブックマークを実行してください。ページを読み直した場合は再実行してください。</p>
<a href="BOOKMARK">tenkyu 更新</a> <button id="copy">コードをコピー</button><textarea readonly rows="3">BOOKMARK</textarea></details>
""".replace("BOOKMARK", html.escape(bookmark))
page += "<!--" + read("core/LICENSE") + "-->"
for path in ["webtools/uart.js","core/js/utils.js","webtools/heatshrink.js",
             "core/lib/espruinotools.js","core/js/comms.js","core/js/appinfo.js"]:
    page += script(read(path))
page += """<script>
const SETTINGS={pretokenise:true,minify:false,autoReload:true};
let device={};
UART.ports=UART.ports.filter(e=>e.includes("Bluetooth"));
Const.CONNECTION_DEVICE="Bluetooth";
const result=document.querySelector("#result"), bar=document.querySelector("progress");
const Progress={show(o){if(Number.isFinite(o.percent))bar.value=o.percent},hide(){}};
function showToast(msg){document.querySelector("#note").textContent=msg}
document.querySelector("#copy").onclick=async function(){
  const box=document.querySelector("textarea");
  box.select();
  try{await navigator.clipboard.writeText(box.value);this.textContent="コピーしました"}
  catch(e){this.textContent="選択したコードをコピーしてください"}
};
window.renderTenkyu=function(apps,retry){
  const choices=document.querySelector("#choices");
  choices.replaceChildren();
  for(const app of apps){
    const button=document.createElement("button");
    button.textContent=app.name+" "+app.version+" を転送";
    choices.append(button);
    button.onclick=async()=>{
      if(retry.disabled)return;
      retry.disabled=true;
      for(const b of choices.children)b.disabled=true;
      bar.value=0;
      showToast("");
      try{
        if(!navigator.bluetooth)throw Error("Web Bluetooth が利用できません。対応ブラウザで開いてください。");
        result.textContent="時計に接続中…";
        device=await Comms.getDeviceInfo();
        if(device.id!=="BANGLEJS2")throw Error("Bangle.js 2 専用です");
        device.appsInstalled=device.apps.filter(Boolean);
        const old=device.appsInstalled.find(a=>a.id===app.id);
        if(!confirm(app.name+"　"+(old?old.version:"未導入")+" → "+app.version+" を書き込みますか？")){
          result.textContent="書き込みを取り消しました";return;
        }
        result.textContent=app.name+" を転送中…";
        const written=await Comms.uploadApp(app,{device});
        if(!written || written.version!==app.version)throw Error("転送結果を確認できません");
        bar.value=100;
        result.textContent=app.name+" "+app.version+" の転送完了";
      }catch(e){result.textContent="転送未完了　"+(e.message||e)}
      finally{retry.disabled=false;for(const b of choices.children)b.disabled=false}
    };
  }
};
</script>"""
Path("tenkyu-loader.html").write_text(page+script(loader)+"</html>", encoding="utf8")
