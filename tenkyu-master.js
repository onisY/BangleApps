(function () {
  "use strict";
  const local = location.protocol === "file:" && document.getElementById("portable-tenkyu");
  if (!local && (location.origin !== "https://onisy.github.io" ||
      !/^\/BangleApps\/(index\.html)?$/.test(location.pathname))) return;
  const previous = document.getElementById("tenkyu-master");
  if (previous) return previous.querySelector("button").click();

  const panel = document.createElement("div");
  panel.id = "tenkyu-master";
  panel.style.cssText = "padding:12px;margin:8px 0;border:1px solid #8193a8;border-radius:8px";
  const status = document.createElement("span");
  status.setAttribute("role","status");
  const retry = document.createElement("button");
  retry.className = "btn btn-sm";
  retry.style.margin = "4px 8px";
  retry.textContent = "再取得";
  panel.append(status, retry);
  if (local) local.append(panel);
  else document.getElementById("tab-navigate").before(panel);

  async function fetchApps(signal) {
    async function read(url) {
      const response = await fetch(url, {signal, cache:"no-store", credentials:"omit"});
      if (!response.ok) throw Error("HTTP " + response.status + " " + url.split("/").pop());
      if (/text\/html/i.test(response.headers.get("content-type"))) throw Error("HTML応答");
      if (!url.endsWith(".dat")) {
        const text = await response.text();
        if (!text.trim() || /^\s*</.test(text)) throw Error("ファイル異常");
        return text;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length || bytes[0] === 60) throw Error("データ異常");
      let data = "";
      for (let i=0;i<bytes.length;i+=8192)
        data += String.fromCharCode(...bytes.subarray(i,i+8192));
      return data;
    }
    const repo = "onisY/BangleApps";
    const sha = JSON.parse(await read("https://api.github.com/repos/"+repo+"/commits/master")).sha;
    if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("コミット不明");
    const apps = await Promise.all(["orbit","orbitlab"].map(async id => {
      const root = "https://raw.githubusercontent.com/"+repo+"/"+sha+"/apps/"+id+"/";
      const app = JSON.parse(await read(root+"metadata.json"));
      const files = app.storage;
      if (app.id !== id || !/^\d+\.\d+$/.test(app.version) ||
          !app.supports.includes("BANGLEJS2") || !files.some(f=>f.name===id+".app.js") ||
          new Set(files.map(f=>f.name)).size !== files.length ||
          app.data.some(d=>d.url || d.content !== undefined || files.some(f=>f.name===d.name)))
        throw Error(id+" の構成異常");
      await Promise.all(files.map(async f => {
        if (!/^[-\w]+\.(js|dat)$/.test(f.url) || !f.name.startsWith(id) ||
            f.name.endsWith(".json") || f.name==="RAM") throw Error("対象外ファイル");
        f.content = await read(root+f.url);
      }));
      // AppInfo transforms JS in place. Give each install its own working copy.
      Object.defineProperty(app,"storage",{enumerable:true, get:()=>files.map(f=>({...f}))});
      return app;
    }));
    return {sha,apps};
  }

  async function publish(apps) {
    if (local) return window.renderTenkyu(apps, retry);
    for (let i=0;i<150 && !appJSON.length;i++)
      await new Promise(resolve=>setTimeout(resolve,100));
    const all = typeof originalAppJSON !== "undefined" && originalAppJSON || appJSON;
    if (!all.length) throw Error("一覧未取得");
    for (const app of apps) {
      for (const list of new Set([all,appJSON])) {
        const index = list.findIndex(a=>a.id===app.id);
        if (index>=0) list[index]=app;
        else if (list===all || (typeof CHOSENDEVICE!=="undefined" && CHOSENDEVICE.id==="BANGLEJS2"))
          list.push(app);
      }
    }
    refreshLibrary({dontChangeSearchBox:true});
    if (typeof haveInstalledApps!=="undefined" && haveInstalledApps) refreshMyApps();
  }

  retry.onclick = async function () {
    retry.disabled = true;
    if (local) document.querySelector("#choices").replaceChildren();
    status.textContent = "tenkyu • master 取得中… 完了まで更新をお待ちください";
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),45000);
    try {
      const {sha,apps} = await fetchApps(controller.signal);
      await publish(apps);
      status.textContent = "master "+sha.slice(0,7)+" ｜ tenkyu "+apps[0].version+" ｜ Monitor "+apps[1].version;
    } catch (e) {
      status.textContent = "master 取得失敗（"+e.message+"）。表示中の版は最新版未確認です。";
    } finally {
      controller.abort();
      clearTimeout(timer);
      retry.disabled = false;
    }
  };
  retry.click();
})();
