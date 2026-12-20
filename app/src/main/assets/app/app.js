(function(){
  "use strict";
  var APP_VERSION = "1.4";
  var APP_VERSION_CODE = 5;
  // フィードバックフォーム（他アプリと共通。フォーム側で対象アプリを選ぶ）
  var FEEDBACK_URL = "https://docs.google.com/forms/d/e/1FAIpQLSdjpb5M2tBvlSvaW4_9JNNCQXbIRAhSEvvzs9u5tfqqeKmGqQ/viewform";
  var PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=jp.k3286.kantansakusenboard";
  var LS_PLAYS = "kantan-sakusen-plays-v1";
  var LS_GUIDE = "kantan-sakusen-guide-seen-v1";
  var MAX_RECORD_MS = 60000;

  var $ = function(id){ return document.getElementById(id); };
  var canvas = $("court"), ctx = canvas.getContext("2d");
  var statusEl = $("status");
  var btnRec = $("btnRec"), btnPlay = $("btnPlay"), btnVideo = $("btnVideo"),
      btnReset = $("btnReset"), btnSave = $("btnSave"), playName = $("playName");

  // コート座標: ハーフ 100x70（右にリング）、フル 140x70（左右にリング）
  var court = "half";
  function courtW(){ return court === "full" ? 140 : 100; }
  var H = 70, R = 4.2;

  function initialPieces(){
    var pieces = [], i;
    var blue, red;
    if(court === "full"){
      blue = [[30,35],[55,14],[55,56],[85,24],[85,46]];
      red  = [[45,35],[70,18],[70,52],[100,30],[100,42]];
    } else {
      blue = [[18,35],[38,14],[38,56],[55,24],[55,46]];
      red  = [[30,35],[48,18],[48,52],[64,30],[64,42]];
    }
    for(i=0;i<5;i++) pieces.push({id:"b"+i,label:String(i+1),color:"#2563eb",x:blue[i][0],y:blue[i][1]});
    for(i=0;i<5;i++) pieces.push({id:"r"+i,label:"D",color:"#dc2626",x:red[i][0],y:red[i][1]});
    pieces.push({id:"ball",label:"",color:"#f97316",x:blue[0][0]+3,y:31,ball:true});
    return pieces;
  }
  var pieces = initialPieces();
  var mode = "idle"; // idle | recording | playing | exporting
  var frames = [], recStart = 0, recTimer = null;

  function resize(){
    var w = canvas.parentElement.clientWidth;
    var dpr = window.devicePixelRatio || 1;
    canvas.style.height = (w * H / courtW()) + "px";
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(w * H / courtW() * dpr);
    draw();
  }
  window.addEventListener("resize", resize);
  function sx(x){ return x / courtW() * canvas.width; }
  function sy(y){ return y / H * canvas.height; }
  function sr(r){ return r / courtW() * canvas.width; }

  function drawBasket(side){ // side: "right" | "left"
    var W = courtW();
    var edge = side === "right" ? W - 1.5 : 1.5;
    var dir = side === "right" ? -1 : 1;
    var paintX = side === "right" ? W - 22 : 1.5;
    ctx.strokeRect(sx(paintX), sy(23), sx(20.5), sy(24));
    ctx.beginPath();
    ctx.arc(sx(side === "right" ? W - 22 : 22), sy(35), sr(9),
      side === "right" ? Math.PI/2 : -Math.PI/2,
      side === "right" ? Math.PI*1.5 : Math.PI/2);
    ctx.stroke();
    // 3ポイントライン
    ctx.beginPath();
    ctx.moveTo(sx(edge), sy(6));
    ctx.lineTo(sx(edge + dir*10.5), sy(6));
    ctx.arc(sx(edge + dir*5.5), sy(35), sr(29.5),
      side === "right" ? -Math.PI/2 - 0.17 : Math.PI/2 + 0.17,
      side === "right" ? Math.PI/2 + 0.17 : Math.PI*1.5 - 0.17,
      side === "left");
    ctx.lineTo(sx(edge), sy(64));
    ctx.stroke();
    // バックボードとリング
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = Math.max(3, canvas.width/140);
    ctx.beginPath();
    ctx.moveTo(sx(edge + dir*2), sy(29)); ctx.lineTo(sx(edge + dir*2), sy(41));
    ctx.stroke();
    ctx.strokeStyle = "#c2410c";
    ctx.lineWidth = Math.max(2, canvas.width/200);
    ctx.beginPath(); ctx.arc(sx(edge + dir*5), sy(35), sr(2.6), 0, Math.PI*2); ctx.stroke();
  }

  function draw(){
    var cw = canvas.width, ch = canvas.height, W = courtW(), i;
    ctx.fillStyle = "#d9a05b"; ctx.fillRect(0,0,cw,ch);
    ctx.strokeStyle = "rgba(160,105,45,.35)";
    ctx.lineWidth = Math.max(1, cw/500);
    for(i=1;i<14;i++){ ctx.beginPath(); ctx.moveTo(0,ch*i/14); ctx.lineTo(cw,ch*i/14); ctx.stroke(); }
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.lineWidth = Math.max(2, cw/220);
    ctx.strokeRect(sx(1.5), sy(1.5), sx(W-3), sy(67));
    if(court === "full"){
      ctx.beginPath(); ctx.moveTo(sx(W/2), sy(1.5)); ctx.lineTo(sx(W/2), sy(68.5)); ctx.stroke();
      ctx.beginPath(); ctx.arc(sx(W/2), sy(35), sr(12), 0, Math.PI*2); ctx.stroke();
      drawBasket("left");
    } else {
      ctx.beginPath(); ctx.arc(sx(1.5), sy(35), sr(12), -Math.PI/2, Math.PI/2); ctx.stroke();
    }
    drawBasket("right");
    pieces.forEach(function(p){
      var x = sx(p.x), y = sy(p.y);
      if(p.ball){
        var br = sr(2.4);
        ctx.beginPath(); ctx.arc(x,y,br,0,Math.PI*2);
        ctx.fillStyle = "#f97316"; ctx.fill();
        ctx.strokeStyle = "#7c2d12"; ctx.lineWidth = Math.max(1.5,cw/350); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x-br,y); ctx.lineTo(x+br,y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x,y-br); ctx.lineTo(x,y+br); ctx.stroke();
      } else {
        var pr = sr(R);
        ctx.beginPath(); ctx.arc(x,y,pr,0,Math.PI*2);
        ctx.fillStyle = p.color; ctx.fill();
        ctx.strokeStyle = "#fff"; ctx.lineWidth = Math.max(2,cw/260); ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "bold " + Math.round(pr*1.05) + "px sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(p.label, x, y + pr*0.05);
      }
    });
  }

  function snapshot(){
    var pos = {};
    pieces.forEach(function(p){ pos[p.id] = [Math.round(p.x*10)/10, Math.round(p.y*10)/10]; });
    return pos;
  }
  function applyPos(pos){
    pieces.forEach(function(p){ var v = pos[p.id]; if(v){ p.x = v[0]; p.y = v[1]; } });
  }
  function posAt(t){
    if(!frames.length) return null;
    if(t <= frames[0].t) return frames[0].pos;
    var last = frames[frames.length-1];
    if(t >= last.t) return last.pos;
    for(var i=1;i<frames.length;i++){
      if(frames[i].t >= t){
        var a = frames[i-1], b = frames[i];
        var k = (t - a.t) / Math.max(1, b.t - a.t), pos = {}, id;
        for(id in a.pos){
          pos[id] = [a.pos[id][0] + (b.pos[id][0]-a.pos[id][0])*k,
                     a.pos[id][1] + (b.pos[id][1]-a.pos[id][1])*k];
        }
        return pos;
      }
    }
    return last.pos;
  }

  function setStatus(html){ statusEl.innerHTML = html; }
  function refreshButtons(){
    var busy = (mode === "playing" || mode === "exporting");
    btnRec.disabled = busy;
    btnRec.textContent = (mode === "recording") ? "⏹ 記録を止める" : "⏺ 記録";
    btnRec.className = (mode === "recording") ? "recording" : "";
    var hasRec = frames.length >= 2;
    btnPlay.disabled = busy || mode === "recording" || !hasRec;
    btnVideo.disabled = busy || mode === "recording" || !hasRec;
    btnVideo.textContent = (mode === "exporting") ? "⏳ 動画を作成中…" : "動画で送る";
    btnSave.disabled = busy || mode === "recording" || !hasRec;
    btnReset.disabled = busy;
    $("btnHalf").disabled = busy || mode === "recording";
    $("btnFull").disabled = busy || mode === "recording";
  }

  // ---- ドラッグ ----
  var drag = null;
  function toCourt(e){
    var rect = canvas.getBoundingClientRect();
    var cx = e.touches ? e.touches[0].clientX : e.clientX;
    var cy = e.touches ? e.touches[0].clientY : e.clientY;
    return { x:(cx-rect.left)/rect.width*courtW(), y:(cy-rect.top)/rect.height*H };
  }
  function onDown(e){
    if(mode === "playing" || mode === "exporting") return;
    var pt = toCourt(e), best = null, bestD = 1e9;
    pieces.forEach(function(p){
      var d = Math.hypot(p.x-pt.x, p.y-pt.y);
      if(d < (p.ball ? 6 : R + 2.5) && d < bestD){ best = p; bestD = d; }
    });
    if(best){ drag = {piece:best, dx:best.x-pt.x, dy:best.y-pt.y}; e.preventDefault(); }
  }
  function onMove(e){
    if(!drag) return;
    var pt = toCourt(e);
    drag.piece.x = Math.min(courtW()-2, Math.max(2, pt.x + drag.dx));
    drag.piece.y = Math.min(68, Math.max(2, pt.y + drag.dy));
    draw(); e.preventDefault();
  }
  canvas.addEventListener("mousedown", onDown);
  canvas.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", function(){ drag = null; });
  canvas.addEventListener("touchstart", onDown, {passive:false});
  canvas.addEventListener("touchmove", onMove, {passive:false});
  canvas.addEventListener("touchend", function(){ drag = null; });
  canvas.addEventListener("touchcancel", function(){ drag = null; });

  // ---- コート切替 ----
  function setCourt(c){
    if(mode === "recording" || mode === "playing" || mode === "exporting") return;
    court = c;
    $("btnHalf").className = c === "half" ? "active" : "";
    $("btnFull").className = c === "full" ? "active" : "";
    frames = []; pieces = initialPieces(); drag = null;
    setStatus(c === "half" ? "ハーフコートにしました。" : "フルコートにしました。");
    resize(); refreshButtons();
  }
  $("btnHalf").addEventListener("click", function(){ setCourt("half"); });
  $("btnFull").addEventListener("click", function(){ setCourt("full"); });

  // ---- 記録 ----
  function stopRecording(){
    clearInterval(recTimer); recTimer = null;
    frames.push({t: Math.round(performance.now() - recStart), pos: snapshot()});
    mode = "idle";
    setStatus("記録できました（" + (frames[frames.length-1].t/1000).toFixed(1) +
      "秒）。「再生」で確認できます。");
    refreshButtons();
  }
  btnRec.addEventListener("click", function(){
    if(mode === "recording"){ stopRecording(); return; }
    if(mode !== "idle") return;
    frames = [{t:0, pos:snapshot()}];
    recStart = performance.now();
    mode = "recording";
    setStatus('<span class="dot"></span>記録中… 選手を動かしてください');
    recTimer = setInterval(function(){
      var t = performance.now() - recStart;
      frames.push({t: Math.round(t), pos: snapshot()});
      if(t >= MAX_RECORD_MS) stopRecording();
    }, 50);
    refreshButtons();
  });

  // ---- 再生 ----
  btnPlay.addEventListener("click", function(){
    if(mode !== "idle" || frames.length < 2) return;
    mode = "playing"; setStatus("▶ 再生中…"); refreshButtons();
    var duration = frames[frames.length-1].t, start = performance.now();
    (function step(){
      var t = performance.now() - start;
      applyPos(posAt(Math.min(t, duration))); draw();
      if(t < duration){ requestAnimationFrame(step); }
      else { mode = "idle"; setStatus("再生が終わりました。"); refreshButtons(); }
    })();
  });

  // ---- 動画で送る（Android側でMP4化して共有） ----
  btnVideo.addEventListener("click", function(){
    if(mode !== "idle" || frames.length < 2) return;
    if(!window.AndroidVideo || !window.AndroidVideo.exportVideo){
      setStatus("動画の書き出しはアプリ版でできます。");
      return;
    }
    mode = "exporting";
    setStatus("⏳ 動画を作成中… そのままお待ちください");
    refreshButtons();
    var name = (playName.value || "作戦").trim() || "作戦";
    var payload = JSON.stringify({court:court, frames:frames});
    try {
      window.AndroidVideo.exportVideo(payload, name);
    } catch(err){
      mode = "idle"; setStatus("動画の作成に失敗しました。"); refreshButtons();
    }
  });
  window.onVideoResult = function(ok, message){
    mode = "idle";
    setStatus(ok ? "動画ができました。送るアプリを選んでください。"
                 : ("動画の作成に失敗しました。" + (message ? "（" + message + "）" : "")));
    refreshButtons();
  };

  // ---- 保存・一覧 ----
  function loadPlays(){
    try { return JSON.parse(localStorage.getItem(LS_PLAYS) || "[]"); }
    catch(e){ return []; }
  }
  function storePlays(list){ localStorage.setItem(LS_PLAYS, JSON.stringify(list)); }
  function fmtDate(ts){
    var d = new Date(ts);
    function p(n){ return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "/" + p(d.getMonth()+1) + "/" + p(d.getDate());
  }
  btnSave.addEventListener("click", function(){
    if(frames.length < 2) return;
    var name = (playName.value || "").trim() || "名前なしの作戦";
    var list = loadPlays();
    list.unshift({id: Date.now(), name:name, date:Date.now(), court:court, frames:frames});
    try {
      storePlays(list);
      setStatus("「" + name + "」を保存しました。作戦一覧から開けます。");
      renderList();
    } catch(e){
      setStatus("保存できませんでした。作戦一覧から古い作戦を消してください。");
    }
  });
  function renderList(){
    var list = loadPlays(), box = $("playList");
    box.innerHTML = "";
    $("listEmpty").style.display = list.length ? "none" : "block";
    list.forEach(function(play){
      var row = document.createElement("div"); row.className = "play-item";
      var meta = document.createElement("div"); meta.className = "meta";
      var nm = document.createElement("div"); nm.className = "name"; nm.textContent = play.name;
      var dt = document.createElement("div"); dt.className = "date";
      var sec = play.frames && play.frames.length ?
        (play.frames[play.frames.length-1].t/1000).toFixed(1) : "0";
      dt.textContent = fmtDate(play.date) + " ・ " +
        (play.court === "full" ? "フルコート" : "ハーフコート") + " ・ " + sec + "秒";
      meta.appendChild(nm); meta.appendChild(dt);
      var open = document.createElement("button"); open.textContent = "開く";
      open.addEventListener("click", function(){ openPlay(play); });
      var del = document.createElement("button"); del.textContent = "消す"; del.className = "del";
      del.addEventListener("click", function(){
        if(!confirm("「" + play.name + "」を消しますか？")) return;
        storePlays(loadPlays().filter(function(p){ return p.id !== play.id; }));
        renderList();
      });
      row.appendChild(meta); row.appendChild(open); row.appendChild(del);
      box.appendChild(row);
    });
  }
  function openPlay(play){
    court = play.court === "full" ? "full" : "half";
    $("btnHalf").className = court === "half" ? "active" : "";
    $("btnFull").className = court === "full" ? "active" : "";
    pieces = initialPieces();
    frames = play.frames || [];
    if(frames.length) applyPos(frames[0].pos);
    playName.value = play.name || "";
    switchTab("board");
    resize();
    setStatus("「" + play.name + "」を開きました。「再生」で確認できます。");
    refreshButtons();
  }

  // ---- 最初に戻す ----
  btnReset.addEventListener("click", function(){
    if(mode === "playing" || mode === "exporting") return;
    if(mode === "recording"){ clearInterval(recTimer); recTimer = null; }
    mode = "idle"; frames = []; pieces = initialPieces(); drag = null;
    setStatus("最初に戻しました。"); draw(); refreshButtons();
  });

  // ---- タブ ----
  /* バナー広告は「作戦一覧」と「設定」の下だけに出し、ボード画面では隠す
     （ネイティブ側 AndroidAd へ通知）。ブラウザ確認時などブリッジが
     無い環境では何もしない。 */
  var AD_TABS = ["list", "settings"];
  var curTab = "board";
  function updateBannerVisibility(){
    if(window.AndroidAd){
      try { window.AndroidAd.setBannerVisible(AD_TABS.indexOf(curTab) >= 0); }
      catch(e){ /* 広告の失敗で本体を止めない */ }
    }
  }
  function switchTab(name){
    curTab = name;
    updateBannerVisibility();
    document.querySelectorAll("#tabs button").forEach(function(b){
      b.className = b.getAttribute("data-tab") === name ? "active" : "";
    });
    document.querySelectorAll(".tab").forEach(function(s){
      s.className = "tab" + (s.id === "tab-" + name ? " active" : "");
    });
    if(name === "list") renderList();
    if(name === "board") resize();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll("#tabs button").forEach(function(b){
    b.addEventListener("click", function(){ switchTab(b.getAttribute("data-tab")); });
  });

  // ---- 設定・案内 ----
  $("btnGuide").addEventListener("click", function(){ $("guide").hidden = false; });
  $("btnGuideClose").addEventListener("click", function(){
    $("guide").hidden = true;
    try { localStorage.setItem(LS_GUIDE, "1"); } catch(e){}
  });
  $("btnHelp").addEventListener("click", function(){
    var box = $("helpBox"); box.hidden = !box.hidden;
  });
  function openExternal(url){
    if(window.AndroidLink && window.AndroidLink.open) window.AndroidLink.open(url);
    else window.open(url, "_blank");
  }
  $("linkFeedback").addEventListener("click", function(){
    openExternal(FEEDBACK_URL);
  });
  $("versionLine").textContent = "かんたん作戦ボード バージョン " + APP_VERSION;
  if(!localStorage.getItem(LS_GUIDE)) $("guide").hidden = false;

  // ---- 更新のお知らせ ----
  /* 公開中のバージョン情報ファイル（GitHub Pages の docs/version.json）を取得し、
     自分より新しい版があればバナーを出す。取得はこの確認だけに使い、
     個人情報は送らない。取得できないとき（オフライン等）は静かに何もしない。
     version.json は Play で公開されてから上げる運用（先に上げない）。 */
  var UPDATE_INFO_URL = "https://k3286.github.io/kantan-sakusen-board/version.json";
  var UPDATE_DISMISS_KEY = "kantan-sakusen-board-update-dismissed";

  function checkForUpdate(){
    if(!window.fetch) return Promise.resolve();
    return fetch(UPDATE_INFO_URL + "?t=" + Date.now(), {cache:"no-store"})
      .then(function(r){ return r.json(); })
      .then(function(info){
        if(!info || typeof info.versionCode !== "number") return;
        if(info.versionCode <= APP_VERSION_CODE) return;
        var dismissed = 0;
        try { dismissed = parseInt(localStorage.getItem(UPDATE_DISMISS_KEY) || "0", 10) || 0; }
        catch(e){ /* ignore */ }
        if(dismissed >= info.versionCode) return;
        showUpdateBanner(info);
      })
      .catch(function(){ /* 取得できないときは何もしない（通常どおり始まる） */ });
  }

  function showUpdateBanner(info){
    if(document.getElementById("updateBanner")) return;
    var bar = document.createElement("div");
    bar.id = "updateBanner";
    bar.className = "update-banner";
    var msg = document.createElement("span");
    msg.className = "update-banner-msg";
    msg.textContent = "新しいバージョン " + (info.versionName || "") + " があります。更新しますか？";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "update-banner-btn";
    btn.textContent = "Playで更新";
    btn.addEventListener("click", function(){
      if(window.AndroidUpdate && window.AndroidUpdate.openStorePage)
        window.AndroidUpdate.openStorePage();
      else openExternal(PLAY_STORE_URL);
    });
    var close = document.createElement("button");
    close.type = "button";
    close.className = "update-banner-close";
    close.setAttribute("aria-label", "閉じる");
    close.textContent = "×";
    close.addEventListener("click", function(){
      try { localStorage.setItem(UPDATE_DISMISS_KEY, String(info.versionCode)); }
      catch(e){ /* ignore */ }
      bar.remove();
    });
    bar.appendChild(msg);
    bar.appendChild(btn);
    bar.appendChild(close);
    if(document.body) document.body.insertBefore(bar, document.body.firstChild);
  }
  window.__update = {checkForUpdate:checkForUpdate, showUpdateBanner:showUpdateBanner,
    UPDATE_INFO_URL:UPDATE_INFO_URL, UPDATE_DISMISS_KEY:UPDATE_DISMISS_KEY};
  window.addEventListener("load", function(){ setTimeout(checkForUpdate, 1500); });

  resize(); refreshButtons(); renderList(); updateBannerVisibility();
  // テスト用フック（レンダーテストから状態を確認する）
  window.__sakusen = {
    version: APP_VERSION, versionCode: APP_VERSION_CODE, feedbackUrl: FEEDBACK_URL,
    state: function(){ return {mode:mode, court:court, frames:frames.length,
      pieces:pieces.length, tab:curTab,
      banner: AD_TABS.indexOf(curTab) >= 0}; }
  };
})();
