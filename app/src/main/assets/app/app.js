(function(){
  "use strict";
  var APP_VERSION = "1.21";
  var APP_VERSION_CODE = 22;
  // フィードバックフォーム（他アプリと共通。フォーム側で対象アプリを選ぶ）
  var FEEDBACK_URL = "https://docs.google.com/forms/d/e/1FAIpQLSdjpb5M2tBvlSvaW4_9JNNCQXbIRAhSEvvzs9u5tfqqeKmGqQ/viewform";
  var PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=jp.k3286.kantansakusenboard";
  var LS_PLAYS = "kantan-sakusen-plays-v1";
  var LS_ROSTER = "kantan-sakusen-roster-v1";
  var LS_ROSTER_COUNTS = "kantan-sakusen-roster-counts-v1";
  var LS_SHOW_NAME = "kantan-sakusen-show-name-v1";
  var MAX_RECORD_MS = 60000;
  var COORD_VERSION = 2;

  var $ = function(id){ return document.getElementById(id); };
  var canvas = $("court"), ctx = canvas.getContext("2d");
  var mainCtx = ctx; // 静的コート描画中だけ ctx を背景キャンバスへ差し替える
  var statusEl = $("status");
  var btnRec = $("btnRec"), btnPlay = $("btnPlay"), btnVideo = $("btnVideo"),
      btnReset = $("btnReset"), btnSave = $("btnSave"), playName = $("playName");

  /* コート座標（v1.5〜）: 実寸比（FIBA 28m×15m）を5倍した単位。
     フル 140×75（左右にゴール）、ハーフ 75×70 の縦向き（上がゴール、
     下がセンターライン）。線の描き方はアイコン（木目コート・白線・
     ゴールは小さい円と線の記号・破線のフリースローアーク・小さい
     センターサークル）に合わせる。旧版の作戦（ハーフ100×70横向き／
     フル140×70）は開くときにこの座標へ変換する。 */
  var court = "half";
  function courtW(){ return court === "full" ? 140 : 75; }
  function courtH(){ return court === "full" ? 75 : 70; }
  // コート下の余白（少人数の作戦で選手を一時的にコート外へ出す場所）
  var BENCH_H = 15;
  function viewH(){ return courtH() + BENCH_H; }
  /* フルコートは横長で小さく見えるため、座標・保存形式は変えず
     表示だけ上下を広げる（選手・ボールの形は歪ませない）。
     ハーフはもともと縦長なので等倍のまま。動画側も同じ倍率。 */
  var FULL_VIEW_SCALE_Y = 1.25;
  function viewScaleY(){ return court === "full" ? FULL_VIEW_SCALE_Y : 1; }
  function displayH(){ return viewH() * viewScaleY(); }
  // 選手は丸ではなく、タンクトップ型ユニフォームで描く
  // （深いU字の首元、脇の白ライン、脇から裾までまっすぐ）
  // （半幅・半高さ、コート座標単位。動画側 VideoExporter と同じ寸法・形）
  var PLAYER_SCALE = 0.8; // ハーフコートは今のまま
  var FULL_PLAYER_SCALE = 0.92; // フルコートだけ15%拡大（0.8×1.15）
  var BENCH_SCALE_MAX = 0.72; // 余白ではコート内より少し小さく（人数が多いとさらに縮小）
  function playerScale(){ return court === "full" ? FULL_PLAYER_SCALE : PLAYER_SCALE; }
  function playerHW(){ return 3.35 * playerScale(); }
  function playerHH(){ return 4.7 * playerScale(); }
  var DEFAULT_NUMBER_START = 4; // 初期背番号は味方・相手とも4から（動画側も同じ）
  var DEFAULT_VISIBLE_COUNT = 5; // メンバー人数に上限なし。初期表示は各チーム5人

  function isPlayerId(id){ return /^[br]\d+$/.test(id || ""); }
  function playerTeam(id){ return isPlayerId(id) ? id.charAt(0) : ""; }
  function playerIndex(id){
    var n = Number(String(id || "").slice(1));
    return isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  }
  function defaultLabel(id){ return String(playerIndex(id) + DEFAULT_NUMBER_START); }

  // ---- 選手名・背番号（名簿） ----
  // id（b0、b1、…／r0、r1、…）ごとの {name, number, hidden} と、
  // チームごとの人数を端末内に保存する。人数に上限は置かず、初期値は
  // 各チーム5人で、その5人を表示する。6人目以降は初期状態では
  // コート下の余白（非表示）に入り、表示／非表示で入れ替えられる。
  // コート切替・最初に戻すでも残り、保存した作戦と動画にも含める。
  function cleanMember(name, number, hidden){
    return {name:String(name || "").trim().slice(0,12),
            number:String(number || "").trim().slice(0,3), hidden:!!hidden};
  }
  function loadRoster(){
    var parsed = {}, out = {};
    try { parsed = JSON.parse(localStorage.getItem(LS_ROSTER) || "{}") || {}; }
    catch(e){ parsed = {}; }
    if(!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
    Object.keys(parsed).forEach(function(id){
      if(isPlayerId(id) && parsed[id])
        out[id] = cleanMember(parsed[id].name, parsed[id].number, parsed[id].hidden);
    });
    return out;
  }
  var roster = loadRoster();
  function inferredRosterCounts(source){
    var counts = {b:DEFAULT_VISIBLE_COUNT, r:DEFAULT_VISIBLE_COUNT};
    Object.keys(source || {}).forEach(function(id){
      if(isPlayerId(id))
        counts[playerTeam(id)] = Math.max(counts[playerTeam(id)], playerIndex(id) + 1);
    });
    return counts;
  }
  function validCount(v){
    var n = Number(v);
    return isFinite(n) && n >= 1 ? Math.floor(n) : 0;
  }
  function loadRosterCounts(){
    var inferred = inferredRosterCounts(roster), parsed = null;
    try { parsed = JSON.parse(localStorage.getItem(LS_ROSTER_COUNTS) || "null"); }
    catch(e){ parsed = null; }
    if(!parsed) return inferred;
    return {
      b:Math.max(validCount(parsed.b) || inferred.b, inferred.b === DEFAULT_VISIBLE_COUNT ? 1 : inferred.b),
      r:Math.max(validCount(parsed.r) || inferred.r, inferred.r === DEFAULT_VISIBLE_COUNT ? 1 : inferred.r)
    };
  }
  var rosterCounts = loadRosterCounts();
  function rosterCountsCopy(){ return {b:rosterCounts.b, r:rosterCounts.r}; }
  function storeRoster(){
    try {
      localStorage.setItem(LS_ROSTER, JSON.stringify(roster));
      localStorage.setItem(LS_ROSTER_COUNTS, JSON.stringify(rosterCounts));
    } catch(e){}
  }
  function setMember(id, name, number, hidden){
    if(!isPlayerId(id)) return;
    if(hidden === undefined)
      hidden = roster[id] ? roster[id].hidden : playerIndex(id) >= DEFAULT_VISIBLE_COUNT;
    roster[id] = cleanMember(name, number, hidden);
    rosterCounts[playerTeam(id)] =
      Math.max(rosterCounts[playerTeam(id)], playerIndex(id) + 1);
  }
  function rosterList(){
    return pieces.filter(function(p){ return !p.ball; }).map(function(p){
      return {id:p.id, name:p.name || "", number:p.number || "",
              hidden:!!p.hidden, benchScale:p.benchScale || BENCH_SCALE_MAX};
    });
  }
  function normalizeRosterCounts(counts, list){
    var inferred = {b:DEFAULT_VISIBLE_COUNT, r:DEFAULT_VISIBLE_COUNT};
    (list || []).forEach(function(r){
      if(r && isPlayerId(r.id))
        inferred[playerTeam(r.id)] =
          Math.max(inferred[playerTeam(r.id)], playerIndex(r.id) + 1);
    });
    if(!counts) return inferred;
    return {b:validCount(counts.b) || inferred.b,
            r:validCount(counts.r) || inferred.r};
  }
  function replaceRoster(list, counts){
    roster = {};
    (list || []).forEach(function(r){
      if(r && isPlayerId(r.id))
        roster[r.id] = cleanMember(r.name, r.number, r.hidden);
    });
    rosterCounts = normalizeRosterCounts(counts, list);
    Object.keys(roster).forEach(function(id){
      if(playerIndex(id) >= rosterCounts[playerTeam(id)]) delete roster[id];
    });
    storeRoster();
  }

  function defaultCourtPos(team, index){
    var blue, red, pos;
    if(court === "full"){
      blue = [[30,37.5],[55,15],[55,60],[85,26],[85,49]];
      red  = [[45,37.5],[70,19],[70,56],[100,32],[100,45]];
    } else {
      // 縦向きハーフ（上がゴール）: 味方は下から攻める配置
      blue = [[37.5,50],[10,38],[65,38],[15,15],[60,15]];
      red  = [[37.5,41],[19,30],[56,30],[25,17],[50,17]];
    }
    pos = (team === "b" ? blue : red)[index];
    if(pos) return {x:pos[0], y:pos[1]};
    // 6人目以降を表示したときの初期位置。人数が増えてもコート内に収める
    var extra = index - DEFAULT_VISIBLE_COUNT;
    var col = extra % 5, row = Math.floor(extra / 5);
    if(court === "full"){
      return {x:(team === "b" ? 16 : 84) + col * 13,
              y:Math.min(68, 12 + (row % 4) * 16 + Math.floor(row / 4) * 2.5)};
    }
    return {x:9 + col * 14 + (team === "r" ? 3 : 0),
            y:Math.max(8, (team === "b" ? 61 : 33) -
              (row % 3) * 8 - Math.floor(row / 3) * 2)};
  }
  function defaultPos(id){ return defaultCourtPos(playerTeam(id), playerIndex(id)); }

  /* 非表示選手はコート下の余白へ、チームごとに格子状に置く。
     人数が多いときは余白に収まるようユニフォームを少し小さくする。 */
  function layoutBench(list){
    list = list || pieces;
    ["b", "r"].forEach(function(team){
      var hidden = list.filter(function(p){
        return !p.ball && p.hidden && playerTeam(p.id) === team;
      });
      if(!hidden.length) return;
      var teamW = courtW() / 2, left = team === "b" ? 0 : teamW;
      var maxCols = Math.max(1, Math.floor(teamW / 4.2));
      var cols = Math.min(hidden.length, maxCols);
      var rows = Math.ceil(hidden.length / cols);
      var cellW = teamW / cols, cellH = BENCH_H / rows;
      var scale = Math.min(BENCH_SCALE_MAX,
        cellW / (playerHW() * 2) * 0.96,
        cellH / (playerHH() * 2) * 0.96);
      scale = Math.max(0.18, scale);
      hidden.forEach(function(p, slot){
        var col = slot % cols, row = Math.floor(slot / cols);
        p.x = left + cellW * (col + 0.5);
        p.y = courtH() + cellH * (row + 0.5) + (rows === 1 ? 0.8 : 0);
        p.benchScale = scale;
      });
    });
  }
  function syncPiecesFromRoster(list){
    list.forEach(function(p){
      if(p.ball) return;
      var r = roster[p.id];
      p.name = r ? r.name || "" : "";
      p.number = r ? r.number || "" : "";
      p.hidden = r ? !!r.hidden : playerIndex(p.id) >= DEFAULT_VISIBLE_COUNT;
      p.label = defaultLabel(p.id);
    });
    layoutBench(list);
    return list;
  }
  function rebuildPieces(oldPieces, sourceByNewId){
    var oldById = {}, oldBall = null;
    (oldPieces || []).forEach(function(p){
      oldById[p.id] = p;
      if(p.ball) oldBall = p;
    });
    var next = initialPieces();
    next.forEach(function(p){
      if(p.ball){
        if(oldBall){ p.x = oldBall.x; p.y = oldBall.y; }
        return;
      }
      var old = oldById[sourceByNewId && sourceByNewId[p.id]];
      if(!old || p.hidden) return;
      if(old.y > courtH()){
        var d = defaultPos(p.id); p.x = d.x; p.y = d.y;
      } else { p.x = old.x; p.y = old.y; }
    });
    layoutBench(next);
    return next;
  }
  /* メンバー構成を変えたあとも記録を使えるよう、残った選手の位置を
     新しいidへ移し、追加選手は現在の配置、削除選手は除く。 */
  function remapFrames(sourceByNewId, nextPieces){
    if(!frames.length) return;
    frames = frames.map(function(frame){
      var pos = {};
      if(frame.pos && frame.pos.ball) pos.ball = frame.pos.ball.slice();
      nextPieces.forEach(function(p){
        if(p.ball) return;
        var oldId = sourceByNewId && sourceByNewId[p.id];
        var oldPos = oldId && frame.pos ? frame.pos[oldId] : null;
        if(oldPos){
          var v = oldPos.slice();
          if(p.hidden && v[1] <= courtH()) v = [p.x, p.y];
          else if(!p.hidden && v[1] > courtH()){
            var d = defaultPos(p.id); v = [d.x, d.y];
          }
          pos[p.id] = v;
        } else {
          pos[p.id] = [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];
        }
      });
      return {t:frame.t, pos:pos};
    });
  }
  function applyRosterReplacement(list, counts, sourceByNewId){
    var oldPieces = pieces;
    replaceRoster(list, counts);
    pieces = rebuildPieces(oldPieces, sourceByNewId || {});
    remapFrames(sourceByNewId || {}, pieces);
  }

  // ---- 選手名ラベルの表示切替（メンバー手入力） ----
  // 既定は表示。メンバー手入力で消すとボード・再生・動画の名前ラベルだけ消え、
  // 背番号と名前データ自体はそのまま残る。端末内に保存する。
  var showName = loadShowName();
  function loadShowName(){
    try { return localStorage.getItem(LS_SHOW_NAME) !== "0"; }
    catch(e){ return true; }
  }
  function setShowName(v){
    showName = !!v;
    var t = $("toggleShowName");
    if(t) t.checked = showName;
    try { localStorage.setItem(LS_SHOW_NAME, showName ? "1" : "0"); } catch(e){}
    draw();
  }

  function initialPieces(){
    var list = [];
    ["b", "r"].forEach(function(team){
      for(var i = 0; i < rosterCounts[team]; i++){
        var pos = defaultCourtPos(team, i);
        list.push({id:team + i, label:String(i + DEFAULT_NUMBER_START),
          color:team === "b" ? "#2563eb" : "#dc2626",
          x:pos.x, y:pos.y, name:"", number:"", hidden:false, benchScale:BENCH_SCALE_MAX});
      }
    });
    var first = defaultCourtPos("b", 0);
    list.push({id:"ball", label:"", color:"#f97316",
      x:first.x + 3.5, y:first.y - 3, ball:true});
    return syncPiecesFromRoster(list);
  }
  var pieces = initialPieces();
  var mode = "idle"; // idle | recording | playing | exporting
  var exportPercent = 0;
  var frames = [], recStart = 0, recTimer = null;

  function resize(){
    var availW = canvas.parentElement.clientWidth;
    var maxH = Math.max(260, window.innerHeight * 0.68);
    var w = Math.min(availW, maxH * courtW() / displayH());
    // DPRは2まで（高DPR端末でキャンバスが無駄に大きくなり、
    // メモリと描画負荷だけ増えるため。見た目はほぼ変わらない）
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var pw = Math.round(w * dpr);
    var ph = Math.round(w * displayH() / courtW() * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = (w * displayH() / courtW()) + "px";
    // 同じ大きさならバッキングストアを作り直さない（再確保と全面再描画を避ける）
    if(canvas.width !== pw) canvas.width = pw;
    if(canvas.height !== ph) canvas.height = ph;
    draw();
  }
  window.addEventListener("resize", resize);
  function sx(x){ return x / courtW() * canvas.width; }
  function sy(y){ return y / viewH() * canvas.height; }
  function sr(r){ return r / courtW() * canvas.width; }
  function srY(r){ return sr(r) * viewScaleY(); }
  // コートの円は表示の縦伸ばしに合わせて楕円に（選手・ボールは円のまま）
  function courtEllipse(x, y, r){
    ctx.beginPath();
    ctx.ellipse(sx(x), sy(y), sr(r), srY(r), 0, 0, Math.PI*2);
    ctx.stroke();
  }

  /* ゴール側の局所座標 (u,v) をコート座標へ写す。
     u: エンドライン（境界線）からコート内側への距離、v: 中心からの横距離。
     side: "left"|"right"（フル）／"top"（ハーフ縦向き） */
  function basketMapper(side){
    if(side === "left")  return function(u,v){ return [3 + u, 37.5 + v]; };
    if(side === "right") return function(u,v){ return [137 - u, 37.5 + v]; };
    return function(u,v){ return [37.5 + v, 3 + u]; }; // top
  }
  function line(pts, dashed){
    ctx.beginPath();
    pts.forEach(function(p,i){
      if(i === 0) ctx.moveTo(sx(p[0]), sy(p[1]));
      else ctx.lineTo(sx(p[0]), sy(p[1]));
    });
    if(dashed) ctx.setLineDash([sr(1.6), sr(1.2)]); else ctx.setLineDash([]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function arcPts(map, cu, cv, r, a0, a1){
    var pts = [], n = 40, i, a;
    for(i=0;i<=n;i++){
      a = a0 + (a1 - a0) * i / n;
      pts.push(map(cu + r * Math.cos(a), cv + r * Math.sin(a)));
    }
    return pts;
  }

  function drawBasket(side){
    var map = basketMapper(side);
    // ペイント（キー）: 長さ5.8m=29、幅4.9m=24.5
    line([map(0,-12.25), map(29,-12.25), map(29,12.25), map(0,12.25), map(0,-12.25)]);
    // フリースローサークル r=1.8m=9: 外側は実線、ペイント内は破線（アイコン仕様）
    line(arcPts(map, 29, 0, 9, -Math.PI/2, Math.PI/2));
    line(arcPts(map, 29, 0, 9, Math.PI/2, Math.PI*1.5), true);
    // 3ポイント: リング中心から6.75m=33.75、コーナー直線はサイドライン
    // （中心から34.5）から0.9m=4.5内側なので中心から30
    var hoopU = 7.875, r3 = 33.75, cornerV = 30;
    var cornerU = hoopU + Math.sqrt(r3*r3 - cornerV*cornerV);
    line([map(0,-cornerV), map(cornerU,-cornerV)]);
    line([map(0, cornerV), map(cornerU, cornerV)]);
    var pts = [], v;
    for(v=-cornerV; v<=cornerV; v+=1.5)
      pts.push(map(hoopU + Math.sqrt(r3*r3 - v*v), v));
    line(pts);
    // ノーチャージセミサークル: リング中心から1.25m=6.25
    line(arcPts(map, hoopU, 0, 6.25, -Math.PI/2, Math.PI/2));
    // バックボードとリング（アイコンと同じ線の記号: 小さい円＋線）
    line([map(6,-4.5), map(6,4.5)]);
    line([map(6,0), map(hoopU,0)]);
    var c = map(hoopU, 0);
    courtEllipse(c[0], c[1], 2.25);
  }

  function drawWood(cw, ch){
    // アイコンの木目: 明るい板（#d0a36c）に板ごとの濃淡と木目線
    ctx.fillStyle = "#d0a36c"; ctx.fillRect(0,0,cw,ch);
    var vertical = court !== "full"; // 板はコートの長手方向に走る
    var band = (vertical ? cw : ch) / 13, i, j;
    var tints = [0,-10,6,-6,10,-12,4,-4,8,-8,2,-10,6];
    for(i=0;i<13;i++){
      var t = tints[i % tints.length];
      ctx.fillStyle = "rgb(" + (208+t) + "," + (163+t) + "," + (108+t) + ")";
      if(vertical) ctx.fillRect(band*i, 0, band+1, ch);
      else ctx.fillRect(0, band*i, cw, band+1);
    }
    ctx.strokeStyle = "rgba(172,127,77,.8)";
    ctx.lineWidth = Math.max(1, cw/500);
    for(i=1;i<13;i++){
      ctx.beginPath();
      if(vertical){ ctx.moveTo(band*i,0); ctx.lineTo(band*i,ch); }
      else { ctx.moveTo(0,band*i); ctx.lineTo(cw,band*i); }
      ctx.stroke();
    }
    // 木目の筋（決定的な疑似乱数で毎回同じ絵にする）
    var seed = 7;
    function rnd(){ seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
    ctx.strokeStyle = "rgba(188,141,88,.55)";
    for(j=0;j<110;j++){
      var a = rnd(), b = rnd(), len = 0.05 + rnd() * 0.22, drift = (rnd()-0.5) * 0.01;
      ctx.beginPath();
      if(vertical){
        ctx.moveTo(a*cw, b*ch); ctx.lineTo((a+drift)*cw, (b+len)*ch);
      } else {
        ctx.moveTo(b*cw, a*ch); ctx.lineTo((b+len)*cw, (a+drift)*ch);
      }
      ctx.stroke();
    }
  }

  /* 静的なコート（木目・ライン・余白）は一度だけ別キャンバスに描き、
     毎フレームは貼り付け＋選手・ボールだけ描く。以前はドラッグ・再生の
     たびに木目110本とライン一式を全面再描画していた（計測: 1描画で
     stroke約168回・塗り面積が画面の約1.8倍）。見た目は同一。 */
  var courtCache = null, courtCacheKey = "";
  function drawCourtStatic(cw, ch){
    var W = courtW(), H = courtH();
    drawWood(cw, Math.round(ch * H / viewH()));
    drawBench(cw, ch);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = Math.max(2, sr(0.85));
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    // 外枠（アイコンの白い縁取り）と境界線（0.6m=3 内側）
    ctx.strokeRect(sx(0.7), sy(0.7), sx(W-1.4), sy(H-1.4));
    ctx.strokeRect(sx(3), sy(3), sx(W-6), sy(H-6));
    if(court === "full"){
      line([[W/2,3],[W/2,H-3]]);
      courtEllipse(W/2, H/2, 9);
      drawBasket("left");
      drawBasket("right");
    } else {
      // 下辺がセンターライン。センターサークルは半円だけ見せる
      var pts = [], i, a;
      for(i=0;i<=40;i++){
        a = Math.PI + Math.PI * i / 40;
        pts.push([W/2 + 9*Math.cos(a), (H-3) + 9*Math.sin(a)]);
      }
      line(pts);
      drawBasket("top");
    }
  }
  function draw(){
    var cw = canvas.width, ch = canvas.height;
    var key = court + ":" + cw + "x" + ch;
    if(key !== courtCacheKey){
      if(!courtCache) courtCache = document.createElement("canvas");
      courtCache.width = cw; courtCache.height = ch;
      ctx = courtCache.getContext("2d");
      drawCourtStatic(cw, ch);
      ctx = mainCtx;
      courtCacheKey = key;
    }
    ctx.drawImage(courtCache, 0, 0);
    pieces.forEach(function(p){
      if(p.ball) drawBall(p, cw);
      else drawPlayer(p, cw);
    });
  }
  function drawBench(cw, ch){
    var top = sy(courtH());
    ctx.fillStyle = "#1a1c53"; ctx.fillRect(0, top, cw, ch - top);
    ctx.strokeStyle = "rgba(255,255,255,.55)";
    ctx.lineWidth = Math.max(1.5, sr(0.5));
    ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(cw, top); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cw/2, top); ctx.lineTo(cw/2, ch); ctx.stroke();
  }
  function drawBall(p, cw){
    var x = sx(p.x), y = sy(p.y), br = sr(2.4);
    ctx.beginPath(); ctx.arc(x,y,br,0,Math.PI*2);
    ctx.fillStyle = "#f97316"; ctx.fill();
    ctx.strokeStyle = "#7c2d12"; ctx.lineWidth = Math.max(1.5,cw/350); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x-br,y); ctx.lineTo(x+br,y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x,y-br); ctx.lineTo(x,y+br); ctx.stroke();
  }
  /* タンクトップ型ユニフォームの輪郭。肩は平らに、首元は深い丸いU字、
     脇ぐりから脇へなめらかに広がり、脇から裾まではまっすぐ下ろす。
     裾の角だけ少し丸める。 */
  var uniformScale = PLAYER_SCALE;
  function uniformPath(x, y){
    var u = sr(uniformScale);
    function X(v){ return x + v*u; }
    function Y(v){ return y + v*u; }
    ctx.beginPath();
    ctx.moveTo(X(-1.3), Y(-4.7));                    // 首元 左
    ctx.lineTo(X(-2.62), Y(-4.7));                   // 左肩
    ctx.quadraticCurveTo(X(-2.82), Y(-4.7), X(-2.84), Y(-4.42));
    ctx.bezierCurveTo(X(-2.92), Y(-3.1), X(-3.3), Y(-1.6), X(-3.35), Y(-0.25)); // 左脇ぐり
    ctx.lineTo(X(-3.35), Y(4.35));                   // 左脇〜裾（まっすぐ）
    ctx.quadraticCurveTo(X(-3.35), Y(4.7), X(-3.0), Y(4.7));
    ctx.lineTo(X(3.0), Y(4.7));                      // 裾
    ctx.quadraticCurveTo(X(3.35), Y(4.7), X(3.35), Y(4.35));
    ctx.lineTo(X(3.35), Y(-0.25));                   // 右脇〜裾（まっすぐ）
    ctx.bezierCurveTo(X(3.3), Y(-1.6), X(2.92), Y(-3.1), X(2.84), Y(-4.42)); // 右脇ぐり
    ctx.quadraticCurveTo(X(2.82), Y(-4.7), X(2.62), Y(-4.7)); // 右肩
    ctx.lineTo(X(1.3), Y(-4.7));
    // 首元の深いU字
    ctx.bezierCurveTo(X(1.3), Y(-3.82), X(0.72), Y(-3.3), X(0), Y(-3.3));
    ctx.bezierCurveTo(X(-0.72), Y(-3.3), X(-1.3), Y(-3.82), X(-1.3), Y(-4.7));
    ctx.closePath();
  }
  /* ユニフォームの縁取りは脇ぐりの白ラインだけ（首元・裾には付けない）。
     輪郭でクリップして中だけに描く。 */
  function drawUniformTrim(x, y, u){
    ctx.save();
    uniformPath(x, y); ctx.clip();
    ctx.strokeStyle = "rgba(255,255,255,.95)";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1.6, sr(0.55 * uniformScale));
    [-1, 1].forEach(function(sign){
      ctx.beginPath();
      ctx.moveTo(x + sign*2.02*u, y - 4.85*u);
      ctx.bezierCurveTo(x + sign*2.12*u, y - 3.05*u,
                        x + sign*2.82*u, y - 1.35*u,
                        x + sign*3.42*u, y - 0.32*u);
      ctx.stroke();
    });
    ctx.restore();
  }
  function drawPlayer(p, cw){
    var x = sx(p.x), y = sy(p.y);
    var onBench = p.y > courtH();
    uniformScale = playerScale() * (onBench ? (p.benchScale || BENCH_SCALE_MAX) : 1);
    var u = sr(uniformScale);
    uniformPath(x, y);
    ctx.fillStyle = p.color; ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = Math.max(2,cw/260);
    ctx.lineJoin = "round"; ctx.stroke();
    drawUniformTrim(x, y, u);
    // 背番号はユニフォーム中央に大きく
    var label = p.number || p.label;
    var numSize = label.length >= 3 ? 3.2 : (label.length === 2 ? 4.0 : 4.6);
    ctx.fillStyle = "#fff";
    ctx.font = "bold " + Math.round(sr(numSize * uniformScale)) + "px sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(label, x, y + 1.15*u);
    if(showName && p.name && !onBench) drawName(p, x, y + sr(playerHH()));
    uniformScale = playerScale();
  }
  var nameWidthCache = {}; // 名前＋文字サイズ → 幅（毎フレーム測り直さない）
  function drawName(p, x, yTop){
    var name = p.name.length > 8 ? p.name.slice(0,8) : p.name;
    var fs = Math.max(9, sr(2.3));
    ctx.font = "bold " + Math.round(fs) + "px sans-serif";
    var cacheKey = Math.round(fs) + ":" + name;
    var tw = nameWidthCache[cacheKey];
    if(tw === undefined){
      tw = ctx.measureText(name).width;
      if(Object.keys(nameWidthCache).length > 64) nameWidthCache = {};
      nameWidthCache[cacheKey] = tw;
    }
    var pad = fs * 0.35, bw = tw + pad*2, bh = fs * 1.35;
    var bx = Math.min(Math.max(x - bw/2, 2), canvas.width - bw - 2);
    var by = Math.min(yTop + fs*0.18, canvas.height - bh - 2);
    ctx.fillStyle = "rgba(26,28,83,.82)";
    ctx.beginPath();
    if(ctx.roundRect) ctx.roundRect(bx, by, bw, bh, bh/2);
    else ctx.rect(bx, by, bw, bh);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(name, bx + bw/2, by + bh/2 + 1);
  }

  function snapshot(){
    var pos = {};
    pieces.forEach(function(p){ pos[p.id] = [Math.round(p.x*10)/10, Math.round(p.y*10)/10]; });
    return pos;
  }
  function applyPos(pos){
    pieces.forEach(function(p){ var v = pos[p.id]; if(v){ p.x = v[0]; p.y = v[1]; } });
  }
  /* 再生位置を選手へ直接書き込む（二分探索＋オブジェクト生成なし。
     以前は毎フレーム先頭から線形探索し、位置オブジェクトを作っていた）。 */
  function applyPosAt(t){
    if(!frames.length) return;
    if(t <= frames[0].t){ applyPos(frames[0].pos); return; }
    var last = frames[frames.length-1];
    if(t >= last.t){ applyPos(last.pos); return; }
    var lo = 1, hi = frames.length - 1;
    while(lo < hi){
      var mid = (lo + hi) >> 1;
      if(frames[mid].t >= t) hi = mid; else lo = mid + 1;
    }
    var a = frames[lo-1], b = frames[lo];
    var k = (t - a.t) / Math.max(1, b.t - a.t);
    pieces.forEach(function(p){
      var av = a.pos[p.id], bv = b.pos[p.id];
      if(av && bv){
        p.x = av[0] + (bv[0]-av[0])*k;
        p.y = av[1] + (bv[1]-av[1])*k;
      } else if(av){ p.x = av[0]; p.y = av[1]; }
    });
  }
  /* 旧版（coordVersionなし）の座標を新座標へ変換する。
     旧ハーフ 100×70 横向き（右がゴール）→ 新 75×70 縦向き（上がゴール）へ回転、
     旧フル 140×70 → 新 140×75 へ縦だけ伸ばす。 */
  function migrateFrames(play){
    var list = play.frames || [];
    if(play.coordVersion === COORD_VERSION) return list;
    return list.map(function(f){
      var pos = {}, id;
      for(id in f.pos){
        var v = f.pos[id];
        pos[id] = play.court === "full"
          ? [v[0], Math.round(v[1] * 75 / 70 * 10) / 10]
          : [Math.round(v[1] * 75 / 70 * 10) / 10,
             Math.round((70 - v[0] * 0.7) * 10) / 10];
      }
      return {t:f.t, pos:pos};
    });
  }

  function setStatus(html){ statusEl.innerHTML = html; }
  function refreshButtons(){
    var busy = (mode === "playing" || mode === "exporting");
    btnRec.disabled = busy;
    btnRec.textContent = (mode === "recording") ? "⏹ 記録を止める" : "⏺ 記録";
    btnRec.className = (mode === "recording") ? "recording" : "";
    var hasRec = frames.length >= 2;
    btnPlay.disabled = busy || mode === "recording" || !hasRec;
    // 作成中はボタンが中止ボタンになる（二度押し防止と中止を兼ねる）
    btnVideo.disabled = (mode === "playing" || mode === "recording" || !hasRec);
    btnVideo.textContent = (mode === "exporting")
      ? ("⏳ 作成中 " + exportPercent + "%（タップで中止）") : "動画で送る";
    btnSave.disabled = busy || mode === "recording" || !hasRec;
    btnReset.disabled = busy;
    $("btnHalf").disabled = busy || mode === "recording";
    $("btnFull").disabled = busy || mode === "recording";
    $("btnOcrOpen").disabled = busy || mode === "recording";
    $("btnMemberOpen").disabled = busy || mode === "recording";
  }

  // ---- ドラッグ／タップ（タップで選手名・背番号の編集） ----
  // ボールの近くにいる選手（ボールを持っている選手）を動かすときは、
  // ボールも相対位置を保って一緒についてくる。記録のスナップショットに
  // ボール位置も入るため、再生・動画でも同じ動きになる。
  // ボールを直接ドラッグすれば、ボールだけを動かせる（パスなど）。
  var BALL_FOLLOW_DIST = 7.5; // コート座標単位（初期配置の選手〜ボールは約4.6）
  var drag = null;
  var lastTap = null; // {id, t} ボール保持選手の2回タップ判定
  var pendingEditor = null;
  function clampCourt(v, max){ return Math.min(max - 2, Math.max(2, v)); }
  function ballPiece(){
    for(var i=0;i<pieces.length;i++) if(pieces[i].ball) return pieces[i];
    return null;
  }
  function toCourt(e){
    var rect = canvas.getBoundingClientRect();
    var cx = e.touches ? e.touches[0].clientX : e.clientX;
    var cy = e.touches ? e.touches[0].clientY : e.clientY;
    return { x:(cx-rect.left)/rect.width*courtW(),
             y:(cy-rect.top)/rect.height*viewH() };
  }
  function onDown(e){
    if(mode === "playing" || mode === "exporting") return;
    var pt = toCourt(e), best = null, bestD = 1e9;
    pieces.forEach(function(p){
      // ユニフォームの縦長に合わせた楕円で当たり判定（少し大きめに拾う）
      var scale = p.ball ? 1 : (p.y > courtH() ? (p.benchScale || BENCH_SCALE_MAX) : 1);
      var d = p.ball ? Math.hypot(p.x-pt.x, p.y-pt.y) / 6
        : Math.hypot((p.x-pt.x)/((playerHW()+1.4)*scale+0.5),
                     (p.y-pt.y)/((playerHH()+1.4)*scale+0.5));
      if(d < 1 && d < bestD){ best = p; bestD = d; }
    });
    if(best){
      // ボールを持っている選手を2回タップ（2回目はそのままドラッグ可）で
      // ボールだけを掴む。選手は動かない。
      var ball0 = ballPiece();
      var holdsBall = !best.ball && ball0 &&
        Math.hypot(ball0.x-best.x, ball0.y-best.y) <= BALL_FOLLOW_DIST;
      if(holdsBall && lastTap && lastTap.id === best.id &&
         Date.now() - lastTap.t < 450){
        if(pendingEditor){ clearTimeout(pendingEditor); pendingEditor = null; }
        lastTap = null;
        drag = {piece:ball0, dx:ball0.x-pt.x, dy:ball0.y-pt.y,
                startX:pt.x, startY:pt.y, startT:Date.now(), moved:false,
                pieceStartX:ball0.x, pieceStartY:ball0.y, ball:null,
                ballStartX:0, ballStartY:0, ballOnly:true};
        setStatus("ボールだけ動かせます。そのままドラッグしてください。");
        e.preventDefault();
        return;
      }
      drag = {piece:best, dx:best.x-pt.x, dy:best.y-pt.y,
              startX:pt.x, startY:pt.y, startT:Date.now(), moved:false,
              pieceStartX:best.x, pieceStartY:best.y, ball:null,
              ballStartX:0, ballStartY:0};
      if(!best.ball){
        var ball = ballPiece();
        if(ball && Math.hypot(ball.x-best.x, ball.y-best.y) <= BALL_FOLLOW_DIST){
          drag.ball = ball;
          drag.ballStartX = ball.x; drag.ballStartY = ball.y;
        }
      }
      e.preventDefault();
    }
  }
  function onMove(e){
    if(!drag) return;
    var pt = toCourt(e);
    if(Math.hypot(pt.x-drag.startX, pt.y-drag.startY) > 1.6 && !drag.moved){
      drag.moved = true;
    }
    drag.piece.x = clampCourt(pt.x + drag.dx, courtW());
    drag.piece.y = clampCourt(pt.y + drag.dy,
      drag.piece.ball ? courtH() : viewH());
    if(drag.ball){
      drag.ball.x = clampCourt(
        drag.ballStartX + (drag.piece.x - drag.pieceStartX), courtW());
      drag.ball.y = clampCourt(
        drag.ballStartY + (drag.piece.y - drag.pieceStartY), courtH());
    }
    draw(); e.preventDefault();
  }
  function onUp(){
    if(!drag) return;
    var d = drag; drag = null;
    if(d.ballOnly) return;
    // ベンチへ置いた選手は非表示、コートへ戻した選手は表示に戻す
    if(d.moved && !d.piece.ball){
      var toBench = d.piece.y > courtH();
      if(toBench !== !!d.piece.hidden){
        d.piece.hidden = toBench;
        setMember(d.piece.id, d.piece.name, d.piece.number, toBench);
        storeRoster();
        layoutBench(pieces);
        setStatus(toBench ? "コート外へ出しました（非表示）。"
                          : "コートへ戻しました（表示）。");
        draw();
      } else { layoutBench(pieces); draw(); }
    }
    // 動かさず短く触れたらタップ: 選手の名前・背番号を編集する。
    // ボール保持選手は2回タップ判定のため少し待ってから開く。
    if(!d.moved && Date.now() - d.startT < 800 &&
       mode === "idle" && !d.piece.ball){
      var ball = ballPiece();
      var holds = ball && Math.hypot(ball.x-d.piece.x, ball.y-d.piece.y) <= BALL_FOLLOW_DIST;
      if(holds){
        lastTap = {id:d.piece.id, t:Date.now()};
        var piece = d.piece;
        if(pendingEditor) clearTimeout(pendingEditor);
        pendingEditor = setTimeout(function(){
          pendingEditor = null; lastTap = null; openPlayerEditor(piece);
        }, 450);
      } else openPlayerEditor(d.piece);
    }
  }
  canvas.addEventListener("mousedown", onDown);
  canvas.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  canvas.addEventListener("touchstart", onDown, {passive:false});
  canvas.addEventListener("touchmove", onMove, {passive:false});
  canvas.addEventListener("touchend", onUp);
  canvas.addEventListener("touchcancel", function(){ drag = null; });

  // ---- 選手名・背番号の編集 ----
  var editing = null;
  function openPlayerEditor(p){
    editing = p;
    var team = p.id.charAt(0) === "b" ? "味方（青）" : "相手（赤）";
    $("playerEditorTitle").textContent = team + "の選手";
    $("playerName").value = p.name || "";
    $("playerNumber").value = p.number || ""; $("playerNumber").placeholder = "例：" + p.label;
    $("playerEditor").hidden = false;
  }
  function closePlayerEditor(){ $("playerEditor").hidden = true; editing = null; }
  function savePlayerEditor(name, number){
    if(!editing) return;
    setMember(editing.id, name, number);
    editing.name = roster[editing.id].name;
    editing.number = roster[editing.id].number;
    storeRoster();
    setStatus("選手名・背番号を保存しました。");
    closePlayerEditor(); draw();
  }
  $("playerSave").addEventListener("click", function(){
    savePlayerEditor($("playerName").value, $("playerNumber").value);
  });
  $("playerClear").addEventListener("click", function(){ savePlayerEditor("", ""); });
  $("playerCancel").addEventListener("click", closePlayerEditor);


  // ---- メンバー手入力（人数上限なし。表示選手を選ぶ） ----
  function memberRows(team){
    return Array.prototype.slice.call(
      document.querySelectorAll("#member" + (team === "b" ? "Blue" : "Red") + " .member-row"));
  }
  function updateMemberCounts(){
    ["b", "r"].forEach(function(team){
      var rows = memberRows(team);
      var visible = rows.filter(function(row){
        return row.querySelector(".m-vis").getAttribute("data-hidden") !== "1";
      }).length;
      var el = $(team === "b" ? "memberBlueCount" : "memberRedCount");
      if(el) el.textContent = rows.length + "人・表示" + visible + "人";
      rows.forEach(function(row, index){
        var label = String(index + DEFAULT_NUMBER_START);
        row.querySelector(".m-label").textContent = label;
        row.querySelector(".m-no").placeholder = label;
      });
    });
  }
  function memberRowEl(member, team, sourceId){
    var row = document.createElement("div"); row.className = "member-row";
    row.setAttribute("data-id", sourceId || "");
    row.setAttribute("data-team", team);
    var label = document.createElement("span");
    label.className = "m-label";
    var no = document.createElement("input");
    no.className = "m-no"; no.value = member.number || "";
    no.maxLength = 3; no.setAttribute("inputmode","numeric");
    no.setAttribute("aria-label", "背番号");
    var name = document.createElement("input");
    name.className = "m-name"; name.value = member.name || "";
    name.maxLength = 12; name.placeholder = "名前";
    name.setAttribute("aria-label", "名前");
    var vis = document.createElement("button");
    vis.type = "button"; vis.className = "m-vis";
    vis.setAttribute("data-hidden", member.hidden ? "1" : "0");
    vis.textContent = member.hidden ? "非表示" : "表示";
    vis.setAttribute("aria-label", "表示・非表示の切り替え");
    vis.addEventListener("click", function(){
      var h = vis.getAttribute("data-hidden") !== "1";
      vis.setAttribute("data-hidden", h ? "1" : "0");
      vis.textContent = h ? "非表示" : "表示";
      row.classList.toggle("is-hidden", h);
      updateMemberCounts();
    });
    var del = document.createElement("button");
    del.type = "button"; del.className = "m-del"; del.textContent = "×";
    del.title = "このメンバーを削除";
    del.setAttribute("aria-label", "このメンバーを削除");
    del.addEventListener("click", function(){
      if(memberRows(team).length <= 1){
        alert("各チーム1人は必要です。");
        return;
      }
      row.remove();
      updateMemberCounts();
    });
    if(member.hidden) row.classList.add("is-hidden");
    row.appendChild(label); row.appendChild(no); row.appendChild(name);
    row.appendChild(vis); row.appendChild(del);
    return row;
  }
  function appendMemberRow(team, member, sourceId){
    var box = $(team === "b" ? "memberBlue" : "memberRed");
    var row = memberRowEl(member, team, sourceId);
    box.appendChild(row);
    updateMemberCounts();
    return row;
  }
  function openMemberEditor(){
    $("toggleShowName").checked = showName;
    $("memberBlue").innerHTML = ""; $("memberRed").innerHTML = "";
    pieces.filter(function(p){ return !p.ball; }).forEach(function(p){
      appendMemberRow(playerTeam(p.id), p, p.id);
    });
    $("memberEditor").hidden = false;
    updateMemberCounts();
  }
  function closeMemberEditor(){ $("memberEditor").hidden = true; }
  $("btnMemberOpen").addEventListener("click", openMemberEditor);
  $("memberCancel").addEventListener("click", closeMemberEditor);
  [["memberAddBlue", "b"], ["memberAddRed", "r"]].forEach(function(pair){
    $(pair[0]).addEventListener("click", function(){
      // 追加した人はまず非表示。表示したい人を「表示」に切り替える
      var row = appendMemberRow(pair[1],
        {name:"", number:"", hidden:true}, "");
      row.scrollIntoView({block:"nearest"});
      row.querySelector(".m-name").focus();
    });
  });
  $("memberClear").addEventListener("click", function(){
    document.querySelectorAll("#memberEditor .member-row input")
      .forEach(function(input){ input.value = ""; });
  });
  $("toggleShowName").checked = showName;
  $("toggleShowName").addEventListener("change", function(){
    setShowName(this.checked);
  });
  $("memberSave").addEventListener("click", function(){
    var list = [], counts = {b:0, r:0}, sourceByNewId = {};
    ["b", "r"].forEach(function(team){
      memberRows(team).forEach(function(row, index){
        var id = team + index;
        var sourceId = row.getAttribute("data-id");
        if(sourceId) sourceByNewId[id] = sourceId;
        list.push({id:id,
          name:row.querySelector(".m-name").value,
          number:row.querySelector(".m-no").value,
          hidden:row.querySelector(".m-vis").getAttribute("data-hidden") === "1"});
        counts[team]++;
      });
    });
    if(!counts.b || !counts.r){
      alert("各チーム1人は必要です。");
      return;
    }
    applyRosterReplacement(list, counts, sourceByNewId);
    closeMemberEditor(); draw();
    var visible = {b:0, r:0};
    pieces.forEach(function(p){
      if(!p.ball && !p.hidden) visible[playerTeam(p.id)]++;
    });
    setStatus("メンバーを保存しました（味方" + counts.b + "人・表示" + visible.b +
      "人／相手" + counts.r + "人・表示" + visible.r + "人）。");
  });

  // ---- コート切替 ----
  function setCourt(c){
    if(mode === "recording" || mode === "playing" || mode === "exporting") return;
    court = c;
    $("btnHalf").className = c === "half" ? "active" : "";
    $("btnFull").className = c === "full" ? "active" : "";
    frames = []; pieces = initialPieces(); drag = null;
    setStatus(c === "half" ? "ハーフコート（縦向き）にしました。" : "フルコートにしました。");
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
      // 動いていない間は同じ位置のフレームを積まない（再生・保存・動画の
      // データが軽くなる。止まっている時間は前後の補間でそのまま再現される）
      var lastPos = frames[frames.length-1].pos, moved = false;
      for(var i=0;i<pieces.length;i++){
        var v = lastPos[pieces[i].id];
        if(!v || Math.abs(v[0]-pieces[i].x) > 0.05 ||
           Math.abs(v[1]-pieces[i].y) > 0.05){ moved = true; break; }
      }
      if(moved) frames.push({t: Math.round(t), pos: snapshot()});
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
      applyPosAt(Math.min(t, duration)); draw();
      if(t < duration){ requestAnimationFrame(step); }
      else { mode = "idle"; setStatus("再生が終わりました。"); refreshButtons();
        }
    })();
  });

  // ---- 動画で送る（Android側でMP4化して共有） ----
  btnVideo.addEventListener("click", function(){
    if(mode === "exporting"){
      if(window.AndroidVideo && window.AndroidVideo.cancelExport){
        window.AndroidVideo.cancelExport();
        setStatus("動画の作成を中止しています…");
      }
      return;
    }
    if(mode !== "idle" || frames.length < 2) return;
    if(!window.AndroidVideo || !window.AndroidVideo.exportVideo){
      setStatus("動画の書き出しはアプリ版でできます。");
      return;
    }
    mode = "exporting"; exportPercent = 0;
    setStatus("⏳ 動画を作成中… 0%");
    refreshButtons();
    var name = (playName.value || "作戦").trim() || "作戦";
    var payload = JSON.stringify({court:court, coordVersion:COORD_VERSION,
      frames:frames, players:rosterList(), showName:showName});
    try {
      window.AndroidVideo.exportVideo(payload, name);
    } catch(err){
      mode = "idle"; setStatus("動画の作成に失敗しました。"); refreshButtons();
    }
  });
  window.onVideoProgress = function(percent){
    if(mode !== "exporting") return;
    exportPercent = percent;
    setStatus("⏳ 動画を作成中… " + percent + "%");
    refreshButtons();
  };
  window.onVideoResult = function(ok, message){
    mode = "idle";
    setStatus(ok ? "動画ができました。送るアプリを選んでください。"
                 : (message === "作成をやめました" ? "動画の作成をやめました。"
                    : "動画の作成に失敗しました。" + (message ? "（" + message + "）" : "")));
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
    list.unshift({id: Date.now(), name:name, date:Date.now(), court:court,
      coordVersion:COORD_VERSION, frames:frames, players:rosterList(),
      rosterCounts:rosterCountsCopy()});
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
    if(play.players) replaceRoster(play.players, play.rosterCounts);
    pieces = initialPieces();
    frames = migrateFrames(play);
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

  /* ---- メンバー表のOCR取り込み（AndroidOcr ブリッジ） ----
     スコアシートアプリと同じ仕様: 紙のメンバー表を撮影／写真選択し、
     プレビューで読み取る範囲を枠で選んでから、ML Kit（日本語・
     モデル同梱版、端末内で完結）で読み取った行テキスト＋座標を受け取る。
     行を y 座標で表の行にまとめ、背番号・氏名を抽出する（ライセンス
     番号は作戦ボードでは使わない）。全部そろっていなくても読み取れた
     項目だけの部分行として拾い、登録前に確認画面で編集できる。
     抽出できなかった生テキストは捨てずに参考表示する。
     写真や名前が外部に送信されることはない。 */
  var ocrTeam = "b"; // 取り込み先: "b"=味方（青） "r"=相手（赤）
  var ocrRawTexts = [];
  var ocrRect = {l:0.04, t:0.05, r:0.96, b:0.95};

  function ocrAvailable(){
    return ["capture","pick","recognizeFull","recognizeRegion","cancelImage"]
      .every(function(m){ return window.AndroidOcr && typeof window.AndroidOcr[m] === "function"; });
  }
  function ocrNormalize(s){
    return String(s == null ? "" : s)
      .replace(/[０-９Ａ-Ｚａ-ｚ]/g, function(c){
        return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
      })
      .replace(/[⓪①-⑳㉑-㉟㊱-㊿]/g, function(c){
        var code = c.charCodeAt(0);
        if(code === 0x24EA) return "0";
        if(code <= 0x2473) return String(code - 0x2460 + 1);
        if(code <= 0x325F) return String(code - 0x3251 + 21);
        return String(code - 0x32B1 + 36);
      });
  }
  function ocrTokens(cells){
    var tokens = [];
    ocrNormalize(cells.join(" ")).split(/[\s　]+/).forEach(function(tok){
      if(tok === "") return;
      var joined = tok;
      while(/(\d)[\-‐―－・.](\d)/.test(joined))
        joined = joined.replace(/(\d)[\-‐―－・.](\d)/g, "$1$2");
      joined.match(/\d+|\D+/g).forEach(function(part){ tokens.push(part); });
    });
    return tokens;
  }
  function ocrGroupRows(lines){
    var items = (lines || []).map(function(l){
      return {text:String(l.text == null ? "" : l.text),
        left:Number(l.left)||0, top:Number(l.top)||0,
        right:Number(l.right)||0, bottom:Number(l.bottom)||0};
    }).filter(function(l){ return l.text.trim() !== ""; });
    items.sort(function(a,b){
      var ca = (a.top+a.bottom)/2, cb = (b.top+b.bottom)/2;
      return ca - cb || a.left - b.left;
    });
    var groups = [];
    items.forEach(function(it){
      var g = groups.length ? groups[groups.length-1] : null;
      if(g){
        var overlap = Math.min(g.bottom,it.bottom) - Math.max(g.top,it.top);
        var minH = Math.min(g.bottom-g.top, it.bottom-it.top);
        if(minH > 0 && overlap > minH * 0.3){
          g.cells.push(it);
          g.top = Math.min(g.top,it.top); g.bottom = Math.max(g.bottom,it.bottom);
          return;
        }
      }
      groups.push({top:it.top, bottom:it.bottom, cells:[it]});
    });
    return groups.map(function(g){
      g.cells.sort(function(a,b){ return a.left - b.left; });
      return g.cells.map(function(c){ return c.text; });
    });
  }
  function ocrCleanName(name){
    var s = String(name || "");
    s = s.replace(/^[|│｜¦┃┆┇┊┋╎╏║▏▕]+/, "");
    s = s.replace(/[|│｜¦┃┆┇┊┋╎╏║▏▕]+$/, "");
    s = s.replace(/^[lI](?=[ぁ-んァ-ヶ一-龠々ー])/, "");
    s = s.replace(/([ぁ-んァ-ヶ一-龠々ー])[lI]$/, "$1");
    return s;
  }
  function ocrIsHeaderName(name){
    return /メンバー表|選手氏名|背番号|ライセンス|氏名|出場時限|ファウル|タイム|コーチ|大会|提出|Player/i.test(name);
  }
  /* 1行から背番号・氏名を抽出（スコアシートの ocrParseRow と同じ判定。
     氏名より後ろの1〜2桁が背番号、無ければ氏名より前の1〜2桁。
     3桁以上はライセンス番号とみなして使わない）。 */
  function ocrParseRow(cells){
    var tokens = ocrTokens(cells);
    if(tokens.length >= 3 && tokens.every(function(t){ return /^\d$/.test(t); }))
      return null; // ライセンスのマスだけの行
    var nameParts = [], nameLast = -1, smallNums = [];
    tokens.forEach(function(tok,i){
      if(/^\d{1,2}$/.test(tok)) smallNums.push({tok:tok,i:i});
      else if(!/^\d+$/.test(tok) && /[A-Za-zぁ-んァ-ヶ一-龠々ー]/.test(tok)){
        nameParts.push(tok); nameLast = i;
      }
    });
    var name = ocrCleanName(nameParts.join(""));
    if(ocrIsHeaderName(name)) return null;
    var no = "";
    if(smallNums.length){
      var after = smallNums.filter(function(s){ return nameLast >= 0 && s.i > nameLast; });
      no = (after.length ? after[0] : smallNums[0]).tok;
    }
    if(no === "" && name === "") return null;
    return {no:no, name:name};
  }
  /* 公式スコアシートの選手表形式（NO.／ライセンス／氏名／背番号）。
     氏名が読めていれば部分行として拾う。 */
  function ocrParseSheetRow(cells){
    var tokens = ocrTokens(cells), nameIdx = [];
    tokens.forEach(function(tok,i){
      if(!/^\d+$/.test(tok) && /[ぁ-んァ-ヶ一-龠々ー]/.test(tok)) nameIdx.push(i);
    });
    if(!nameIdx.length) return null;
    var first = nameIdx[0], last = nameIdx[nameIdx.length-1];
    var leftDigits = "", rightNo = "";
    tokens.forEach(function(tok,i){
      if(i < first) leftDigits += tok.replace(/[^\d]/g,"");
      else if(i > last && rightNo === "" && /^\d{1,2}$/.test(tok)) rightNo = tok;
    });
    var nameParts = [], i;
    for(i=first;i<=last;i++)
      if(!/^\d+$/.test(tokens[i]) && /[ぁ-んァ-ヶ一-龠々ー]/.test(tokens[i]))
        nameParts.push(tokens[i]);
    var name = ocrCleanName(nameParts.join(""));
    if(!name || ocrIsHeaderName(name)) return null;
    if(leftDigits.length < 3 && rightNo === "") return null;
    return {no:rightNo, name:name};
  }

  function setOcrTeam(t){
    ocrTeam = t;
    $("ocrTeamBlue").className = t === "b" ? "active" : "";
    $("ocrTeamRed").className = t === "r" ? "active" : "";
    $("ocrConfirmBlue").className = t === "b" ? "active" : "";
    $("ocrConfirmRed").className = t === "r" ? "active" : "";
  }
  $("ocrTeamBlue").addEventListener("click", function(){ setOcrTeam("b"); });
  $("ocrTeamRed").addEventListener("click", function(){ setOcrTeam("r"); });
  $("ocrConfirmBlue").addEventListener("click", function(){ setOcrTeam("b"); });
  $("ocrConfirmRed").addEventListener("click", function(){ setOcrTeam("r"); });

  $("btnOcrOpen").addEventListener("click", function(){
    if(mode !== "idle") return;
    if(!ocrAvailable()){
      setStatus("メンバー表の取り込みはアプリ版でできます。");
      return;
    }
    setOcrTeam(ocrTeam);
    $("ocrSource").hidden = false;
  });
  $("ocrSourceCancel").addEventListener("click", function(){ $("ocrSource").hidden = true; });
  $("ocrCapture").addEventListener("click", function(){
    $("ocrSource").hidden = true;
    setStatus("⏳ カメラを開いています…");
    try { window.AndroidOcr.capture(); }
    catch(e){ setStatus("カメラを開けませんでした。"); }
  });
  $("ocrPick").addEventListener("click", function(){
    $("ocrSource").hidden = true;
    setStatus("⏳ 写真の選択を開いています…");
    try { window.AndroidOcr.pick(); }
    catch(e){ setStatus("写真の選択を開けませんでした。"); }
  });

  /* 範囲選択（スコアシートアプリと同じ操作感）: 枠はドラッグ移動、
     四隅と辺のつまみでリサイズ。写真はピンチで相対的に拡大でき
     （指の間隔2倍で約1.46倍）、拡大中は枠の外側ドラッグでパン、
     外側ダブルタップで拡大リセット／その場所を拡大、＋／−ボタンでも
     1.25倍ずつ。座標は画像に対する割合（0〜1）で保持し、拡大状態に
     影響されない。拡大時は選択範囲のつまみが表示領域内に収まるよう寄せる。 */
  var ocrView = {scale:1, tx:0, ty:0};
  var ocrDrag = null, ocrPointers = {}, ocrPinch = null, ocrLastTap = null;
  function ocrClamp(v, lo, hi){ return Math.min(hi, Math.max(lo, v)); }
  function ocrStageBox(){ return $("ocrStage").getBoundingClientRect(); }
  function clampOcrView(){
    var stage = $("ocrStage"), w = stage.clientWidth, h = stage.clientHeight;
    ocrView.scale = ocrClamp(ocrView.scale, 1, 5);
    if(!w || !h || ocrView.scale <= 1){
      if(ocrView.scale <= 1){ ocrView.tx = 0; ocrView.ty = 0; }
      return;
    }
    ocrView.tx = ocrClamp(ocrView.tx, w * (1 - ocrView.scale), 0);
    ocrView.ty = ocrClamp(ocrView.ty, h * (1 - ocrView.scale), 0);
  }
  function layoutOcrView(){
    clampOcrView();
    var zoom = $("ocrZoom");
    zoom.style.transform = "translate(" + ocrView.tx + "px," + ocrView.ty +
      "px) scale(" + ocrView.scale + ")";
    zoom.style.setProperty("--ocr-zoom", ocrView.scale);
  }
  function resetOcrView(){
    ocrView = {scale:1, tx:0, ty:0};
    layoutOcrView();
  }
  function layoutOcrRect(){
    var stage = $("ocrStage"), img = $("ocrImg");
    if(img.naturalWidth > 0 && img.naturalHeight > 0)
      stage.style.aspectRatio = img.naturalWidth + " / " + img.naturalHeight;
    var w = stage.clientWidth, h = stage.clientHeight;
    if(!w || !h) return;
    var rect = $("ocrRect");
    rect.style.left = (ocrRect.l * w) + "px";
    rect.style.top = (ocrRect.t * h) + "px";
    rect.style.width = ((ocrRect.r - ocrRect.l) * w) + "px";
    rect.style.height = ((ocrRect.b - ocrRect.t) * h) + "px";
    layoutOcrView();
  }
  function fitOcrRectInView(){
    var stage = $("ocrStage"), w = stage.clientWidth, h = stage.clientHeight;
    if(!w || !h) return;
    var scale = ocrView.scale, margin = 24;
    var visL = (margin - ocrView.tx) / (w * scale);
    var visR = (w - margin - ocrView.tx) / (w * scale);
    var visT = (margin - ocrView.ty) / (h * scale);
    var visB = (h - margin - ocrView.ty) / (h * scale);
    var r = ocrRect, cx = (r.l + r.r) / 2, cy = (r.t + r.b) / 2;
    var halfW = Math.min((r.r - r.l) / 2, (visR - visL) / 2);
    var halfH = Math.min((r.b - r.t) / 2, (visB - visT) / 2);
    halfW = Math.max(halfW, Math.min(0.04, (visR - visL) / 2));
    halfH = Math.max(halfH, Math.min(0.04, (visB - visT) / 2));
    var l = cx - halfW, rr = cx + halfW, t = cy - halfH, b = cy + halfH;
    if(l < visL){ rr += visL - l; l = visL; }
    if(rr > visR){ l -= rr - visR; rr = visR; }
    if(t < visT){ b += visT - t; t = visT; }
    if(b > visB){ t -= b - visB; b = visB; }
    ocrRect = {l:ocrClamp(l,0,1), t:ocrClamp(t,0,1),
               r:ocrClamp(rr,0,1), b:ocrClamp(b,0,1)};
    layoutOcrRect();
  }
  function setOcrZoom(scale, imageX, imageY, screenX, screenY){
    var prev = ocrView.scale;
    scale = ocrClamp(scale, 1, 5);
    ocrView = {scale:scale, tx:screenX - imageX * scale, ty:screenY - imageY * scale};
    layoutOcrView();
    if(scale > prev) fitOcrRectInView();
  }
  function zoomOcrBy(factor){
    var stage = $("ocrStage"), w = stage.clientWidth, h = stage.clientHeight;
    if(!w || !h) return;
    var fx = (ocrRect.l + ocrRect.r) / 2, fy = (ocrRect.t + ocrRect.b) / 2;
    var sx2 = ocrClamp(ocrView.tx + fx * w * ocrView.scale, 0, w);
    var sy2 = ocrClamp(ocrView.ty + fy * h * ocrView.scale, 0, h);
    setOcrZoom(ocrView.scale * factor, fx * w, fy * h, sx2, sy2);
  }
  window.onOcrImageReady = function(json){
    var data = null;
    try { data = JSON.parse(json); } catch(e){}
    if(!data || !data.preview){ setStatus("写真を開けませんでした。"); return; }
    ocrRect = {l:0.04, t:0.05, r:0.96, b:0.95};
    ocrDrag = null; ocrPointers = {}; ocrPinch = null; ocrLastTap = null;
    var img = $("ocrImg"), stage = $("ocrStage");
    if(data.width > 0 && data.height > 0)
      stage.style.aspectRatio = data.width + " / " + data.height;
    img.onload = function(){ layoutOcrRect(); };
    img.src = data.preview;
    $("ocrCrop").hidden = false;
    resetOcrView();
    if(img.complete && img.naturalWidth > 0) layoutOcrRect();
    setStatus("読み取る範囲を選んでください。");
  };
  function ocrPoint(e){
    var box = ocrStageBox(), scale = ocrView.scale || 1;
    return {
      fx: ocrClamp(((e.clientX - box.left) - ocrView.tx) / (box.width * scale), 0, 1),
      fy: ocrClamp(((e.clientY - box.top) - ocrView.ty) / (box.height * scale), 0, 1)
    };
  }
  function ocrPinchState(){
    var ids = Object.keys(ocrPointers);
    if(ids.length < 2) return null;
    var a = ocrPointers[ids[0]], b = ocrPointers[ids[1]], box = ocrStageBox();
    return {distance:Math.hypot(b.x - a.x, b.y - a.y),
            cx:(a.x + b.x) / 2 - box.left, cy:(a.y + b.y) / 2 - box.top};
  }
  (function(){
    var stage = $("ocrStage");
    stage.addEventListener("pointerdown", function(e){
      var id = e.pointerId === undefined ? "mouse" : e.pointerId;
      ocrPointers[id] = {x:e.clientX, y:e.clientY};
      if(stage.setPointerCapture){
        try { stage.setPointerCapture(id); } catch(err){}
      }
      var count = Object.keys(ocrPointers).length;
      if(count === 2){
        if(ocrDrag && ocrDrag.orig){
          ocrRect = Object.assign({}, ocrDrag.orig);
          layoutOcrRect();
        }
        var pinch = ocrPinchState();
        ocrPinch = {distance:Math.max(1, pinch.distance), cx:pinch.cx, cy:pinch.cy,
          view:{scale:ocrView.scale, tx:ocrView.tx, ty:ocrView.ty}};
        ocrDrag = null; ocrLastTap = null;
        e.preventDefault();
        return;
      }
      if(count > 2){ e.preventDefault(); return; }
      var handle = e.target.dataset ? e.target.dataset.handle : null;
      var p = ocrPoint(e);
      ocrDrag = {pointerId:id,
        mode: handle || (e.target.id === "ocrRect" ? "move" : "pan"),
        startFx:p.fx, startFy:p.fy, startX:e.clientX, startY:e.clientY,
        startTime:Date.now(), moved:false,
        orig:Object.assign({}, ocrRect),
        view:{scale:ocrView.scale, tx:ocrView.tx, ty:ocrView.ty}};
      e.preventDefault();
    });
    stage.addEventListener("pointermove", function(e){
      var id = e.pointerId === undefined ? "mouse" : e.pointerId;
      if(ocrPointers[id]) ocrPointers[id] = {x:e.clientX, y:e.clientY};
      if(ocrPinch){
        var pinch = ocrPinchState();
        if(!pinch) return;
        var start = ocrPinch, base = start.view;
        // 指の間隔の変化をそのまま倍率にすると効きすぎるため指数で弱める
        // （間隔2倍で約1.46倍）。拡大した状態でも相対的に細かく効く
        var scale = base.scale * Math.pow(pinch.distance / start.distance, 0.55);
        var imageX = (start.cx - base.tx) / base.scale;
        var imageY = (start.cy - base.ty) / base.scale;
        setOcrZoom(scale, imageX, imageY, pinch.cx, pinch.cy);
        e.preventDefault();
        return;
      }
      if(!ocrDrag || ocrDrag.pointerId !== id) return;
      if(Math.hypot(e.clientX - ocrDrag.startX, e.clientY - ocrDrag.startY) > 8)
        ocrDrag.moved = true;
      if(ocrDrag.mode === "pan"){
        if(ocrView.scale > 1){
          ocrView.tx = ocrDrag.view.tx + e.clientX - ocrDrag.startX;
          ocrView.ty = ocrDrag.view.ty + e.clientY - ocrDrag.startY;
          layoutOcrView();
        }
        e.preventDefault();
        return;
      }
      var p = ocrPoint(e);
      var dx = p.fx - ocrDrag.startFx, dy = p.fy - ocrDrag.startFy;
      var o = ocrDrag.orig, m = ocrDrag.mode, MIN = 0.08;
      var r = {l:o.l, t:o.t, r:o.r, b:o.b};
      if(m === "move"){
        var w = o.r - o.l, h = o.b - o.t;
        r.l = Math.min(1 - w, Math.max(0, o.l + dx));
        r.t = Math.min(1 - h, Math.max(0, o.t + dy));
        r.r = r.l + w; r.b = r.t + h;
      } else {
        if(m.indexOf("w") >= 0) r.l = Math.min(o.r - MIN, Math.max(0, o.l + dx));
        if(m.indexOf("e") >= 0) r.r = Math.max(o.l + MIN, Math.min(1, o.r + dx));
        if(m.indexOf("n") >= 0) r.t = Math.min(o.b - MIN, Math.max(0, o.t + dy));
        if(m.indexOf("s") >= 0) r.b = Math.max(o.t + MIN, Math.min(1, o.b + dy));
      }
      ocrRect = r;
      layoutOcrRect();
      e.preventDefault();
    });
    function endPointer(e, cancelled){
      var id = e.pointerId === undefined ? "mouse" : e.pointerId;
      var wasPinch = !!ocrPinch;
      delete ocrPointers[id];
      if(wasPinch){
        ocrPinch = null; ocrLastTap = null;
        var ids = Object.keys(ocrPointers);
        if(ids.length === 1){
          var rest = ocrPointers[ids[0]];
          ocrDrag = {pointerId:ids[0], mode:"pan", startX:rest.x, startY:rest.y,
            startTime:Date.now(), moved:true,
            view:{scale:ocrView.scale, tx:ocrView.tx, ty:ocrView.ty}};
        } else ocrDrag = null;
        return;
      }
      if(!ocrDrag || ocrDrag.pointerId !== id) return;
      var drag = ocrDrag;
      ocrDrag = null;
      if(!cancelled && drag.mode === "pan" && !drag.moved &&
          Date.now() - drag.startTime < 350){
        var now = Date.now();
        if(ocrLastTap && now - ocrLastTap.time < 400 &&
            Math.hypot(e.clientX - ocrLastTap.x, e.clientY - ocrLastTap.y) < 48){
          ocrLastTap = null;
          if(ocrView.scale > 1.01) resetOcrView();
          else {
            var box = ocrStageBox();
            var x = e.clientX - box.left, y = e.clientY - box.top;
            setOcrZoom(2.5, x, y, x, y);
          }
        } else {
          ocrLastTap = {time:now, x:e.clientX, y:e.clientY};
        }
      }
    }
    stage.addEventListener("pointerup", function(e){ endPointer(e, false); });
    stage.addEventListener("pointercancel", function(e){ endPointer(e, true); });
    document.querySelector(".ocr-zoom-btns").addEventListener("pointerdown", function(e){
      e.stopPropagation();
    });
    $("ocrZoomIn").addEventListener("click", function(){ zoomOcrBy(1.25); });
    $("ocrZoomOut").addEventListener("click", function(){ zoomOcrBy(1 / 1.25); });
    window.addEventListener("resize", function(){
      if(!$("ocrCrop").hidden) layoutOcrRect();
    });
  })();
  $("ocrCropTop").addEventListener("click", function(){
    ocrRect = {l:0.03,t:0.02,r:0.97,b:0.50}; layoutOcrRect();
  });
  $("ocrCropBottom").addEventListener("click", function(){
    ocrRect = {l:0.03,t:0.50,r:0.97,b:0.98}; layoutOcrRect();
  });
  $("ocrCropAll").addEventListener("click", function(){
    ocrRect = {l:0.02,t:0.02,r:0.98,b:0.98}; layoutOcrRect();
  });
  function startOcr(full){
    $("ocrCrop").hidden = true;
    setStatus("⏳ メンバー表を読み取っています…");
    try {
      if(full) window.AndroidOcr.recognizeFull();
      else window.AndroidOcr.recognizeRegion(ocrRect.l, ocrRect.t, ocrRect.r, ocrRect.b);
    } catch(e){ setStatus("読み取りを開始できませんでした。"); }
  }
  $("ocrCropRun").addEventListener("click", function(){ startOcr(false); });
  $("ocrCropFull").addEventListener("click", function(){ startOcr(true); });
  $("ocrCropCancel").addEventListener("click", function(){
    $("ocrCrop").hidden = true;
    try { window.AndroidOcr.cancelImage(); } catch(e){}
    $("ocrSource").hidden = false;
  });

  // 確認画面（読み取れた分だけ入れて、手で直してから登録）
  function ocrRowEl(r){
    var row = document.createElement("div"); row.className = "ocr-row";
    var no = document.createElement("input");
    no.className = "o-no"; no.value = r.no || "";
    no.setAttribute("inputmode","numeric"); no.placeholder = "No.";
    var name = document.createElement("input");
    name.className = "o-name"; name.value = r.name || "";
    name.placeholder = "選手氏名";
    var del = document.createElement("button");
    del.type = "button"; del.className = "o-del"; del.textContent = "×";
    del.title = "この行を削除";
    del.addEventListener("click", function(){ row.remove(); });
    row.appendChild(no); row.appendChild(name); row.appendChild(del);
    return row;
  }
  function openOcrConfirm(rows){
    var box = $("ocrRows"); box.innerHTML = "";
    rows.forEach(function(r){ box.appendChild(ocrRowEl(r)); });
    $("ocrRawWrap").hidden = !ocrRawTexts.length;
    $("ocrRaw").textContent = ocrRawTexts.join("\n");
    setOcrTeam(ocrTeam);
    $("ocrConfirm").hidden = false;
  }
  $("ocrAddRow").addEventListener("click", function(){
    $("ocrRows").appendChild(ocrRowEl({no:"",name:""}));
  });
  $("ocrConfirmCancel").addEventListener("click", function(){
    $("ocrConfirm").hidden = true;
    setStatus("メンバー表の取り込みをキャンセルしました。");
  });
  $("ocrApply").addEventListener("click", function(){
    var rows = [];
    document.querySelectorAll("#ocrRows .ocr-row").forEach(function(rowEl){
      var no = rowEl.querySelector(".o-no").value.trim();
      var name = rowEl.querySelector(".o-name").value.trim();
      if(no === "" && name === "") return;
      rows.push({no:no, name:name});
    });
    if(!rows.length){ alert("登録する行がありません。"); return; }
    var teamLabel = ocrTeam === "b" ? "味方（青）" : "相手（赤）";
    var hasExisting = pieces.some(function(p){
      return !p.ball && playerTeam(p.id) === ocrTeam && (p.name || p.number);
    });
    if(hasExisting && !confirm(teamLabel + "には既に名前・背番号が入っています。読み取った " +
        rows.length + " 人で置き換えますか？")) return;
    var list = [], counts = rosterCountsCopy(), sourceByNewId = {};
    pieces.forEach(function(p){
      if(p.ball || playerTeam(p.id) === ocrTeam) return;
      list.push({id:p.id, name:p.name || "", number:p.number || "",
                 hidden:!!p.hidden});
      sourceByNewId[p.id] = p.id;
    });
    rows.forEach(function(row, index){
      // 人数に上限なし。初期表示は最初の5人で、残りは余白へ入れる
      list.push({id:ocrTeam + index, name:row.name, number:row.no,
                 hidden:index >= DEFAULT_VISIBLE_COUNT});
    });
    counts[ocrTeam] = rows.length;
    applyRosterReplacement(list, counts, sourceByNewId);
    $("ocrConfirm").hidden = true;
    draw();
    setStatus(teamLabel + "に " + rows.length + " 人を登録しました" +
      (rows.length > DEFAULT_VISIBLE_COUNT
        ? "（最初の5人を表示、残りはコート下の余白です）。" : "。"));
  });

  window.onOcrResult = function(json){
    var data = null;
    try { data = JSON.parse(json); } catch(e){}
    var lines = (data && data.lines) || [];
    if(!lines.length){
      setStatus("メンバー表の文字を読み取れませんでした。明るい場所で、表がまっすぐ写るように撮り直してください。");
      return;
    }
    var rows = [], raw = [];
    ocrGroupRows(lines).forEach(function(cells){
      var parsed = ocrParseSheetRow(cells) || ocrParseRow(cells);
      if(parsed) rows.push(parsed);
      else raw.push(cells.join(" "));
    });
    ocrRawTexts = raw;
    openOcrConfirm(rows);
  };
  window.onOcrError = function(code, detail){
    if(code === 1){ setStatus("メンバー表の取り込みをキャンセルしました。"); return; }
    var msg;
    if(code === 2) msg = "画像を開けませんでした。";
    else if(code === 4) msg = "カメラ／写真のアプリが見つかりませんでした。";
    else msg = "メンバー表の文字を読み取れませんでした。明るい場所で、表がまっすぐ写るように撮り直してください。";
    setStatus(msg + (detail ? "（" + detail + "）" : ""));
  };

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

  // ---- 設定：テーマカラー（画面の外枠）と背景（枠の中） ----
  /* 役割分担: テーマカラー（柄つき）は画面全体を囲む外枠、背景（色・写真）は
     外枠の内側全体。両方同時に効き、同時に保存・復元する。
     保存キーは従来の2つのままなので、旧版でテーマだけ／背景だけ選んでいた
     人は「外枠=その柄・中=デフォルト」「外枠=デフォルト・中=その背景」
     としてそのまま引き継がれる。写真は端末内だけに保存し外へ送らない。 */
  var THEME_KEY = "kantan-sakusen-theme-v1";
  var BG_KEY = "kantan-sakusen-bg-v1";
  var THEME_NAMES = ["asanoha","ichimatsu","shippou","kikkou","stripe","dot","argyle","chevron"];
  var THEME_LABELS = {asanoha:"麻の葉", ichimatsu:"市松", shippou:"七宝",
    kikkou:"亀甲", stripe:"ストライプ", dot:"ドット", argyle:"アーガイル",
    chevron:"シェブロン"};
  var BG_LABELS = {"#111827":"黒", "#14532d":"緑", "#7f1d1d":"赤",
    "#713f12":"茶", "#334155":"グレー", "#581c87":"紫", "#831843":"ピンク"};
  var themeName = "";
  try {
    var themeRaw = localStorage.getItem(THEME_KEY);
    if(themeRaw && THEME_NAMES.indexOf(themeRaw) >= 0) themeName = themeRaw;
  } catch(e){}
  var bgSetting = {kind:"default", color:"", data:"", overlay:65};
  try {
    var bgParsed = JSON.parse(localStorage.getItem(BG_KEY) || "null");
    if(bgParsed && (bgParsed.kind === "color" || bgParsed.kind === "image")){
      bgSetting = {kind:bgParsed.kind, color:bgParsed.color || "",
        data:bgParsed.data || "",
        overlay:Math.min(85, Math.max(40, Number(bgParsed.overlay) || 65))};
    }
  } catch(e){}
  function saveTheme(){ try { localStorage.setItem(THEME_KEY, themeName); } catch(e){} }
  function saveBgSetting(){
    try { localStorage.setItem(BG_KEY, JSON.stringify(bgSetting)); } catch(e){}
  }
  function bgLabel(){
    if(bgSetting.kind === "image") return "写真";
    if(bgSetting.kind === "color") return BG_LABELS[bgSetting.color] || "色";
    return "デフォルト";
  }
  /* 枠の中（#screen と設定プレビューの内側）へ背景を適用する */
  function paintInner(el){
    if(!el) return;
    el.style.backgroundImage = ""; el.style.backgroundColor = "";
    el.style.backgroundSize = ""; el.style.backgroundPosition = "";
    el.style.backgroundRepeat = "";
    if(bgSetting.kind === "color" && bgSetting.color){
      el.style.backgroundColor = bgSetting.color;
      el.style.backgroundImage = "none";
    } else if(bgSetting.kind === "image" && bgSetting.data){
      var a = bgSetting.overlay / 100;
      el.style.backgroundColor = "#1a1c53";
      el.style.backgroundImage = "linear-gradient(rgba(10,11,40," + a + "), rgba(10,11,40," + a + ")), url(\"" + bgSetting.data + "\")";
      el.style.backgroundSize = "cover";
      el.style.backgroundPosition = "center center";
      el.style.backgroundRepeat = "no-repeat";
    }
  }
  function applyAppearance(){
    var b = document.body;
    if(themeName) b.setAttribute("data-theme", themeName);
    else b.removeAttribute("data-theme");
    paintInner($("screen"));
    var pv = $("pvFrame");
    if(pv){
      if(themeName) pv.setAttribute("data-theme", themeName);
      else pv.removeAttribute("data-theme");
    }
    paintInner($("pvInner"));
    document.querySelectorAll(".theme-swatch").forEach(function(sw){
      var v = sw.getAttribute("data-theme");
      sw.classList.toggle("selected",
        (themeName === "" && v === "default") || v === themeName);
    });
    document.querySelectorAll(".bg-swatch").forEach(function(sw){
      var v = sw.getAttribute("data-bg");
      sw.classList.toggle("selected",
        (bgSetting.kind === "default" && v === "default") ||
        (bgSetting.kind === "color" && v === bgSetting.color));
    });
    var ov = $("bgOverlay"); if(ov) ov.value = bgSetting.overlay;
    var ovv = $("bgOverlayVal"); if(ovv) ovv.textContent = bgSetting.overlay + "%";
    var st = $("bgStatus");
    if(st) st.textContent = "いまの組み合わせ：外枠は「" +
      (themeName ? THEME_LABELS[themeName] : "デフォルト") +
      "」、枠の中は「" + bgLabel() + "」です。";
  }
  $("themeSwatches").addEventListener("click", function(ev){
    var btn = ev.target.closest ? ev.target.closest(".theme-swatch") : null;
    if(!btn) return;
    var v = btn.getAttribute("data-theme");
    themeName = THEME_NAMES.indexOf(v) >= 0 ? v : "";
    saveTheme(); applyAppearance();
  });
  $("bgSwatches").addEventListener("click", function(ev){
    var btn = ev.target.closest ? ev.target.closest(".bg-swatch") : null;
    if(!btn) return;
    var v = btn.getAttribute("data-bg");
    bgSetting = v === "default"
      ? {kind:"default", color:"", data:"", overlay:bgSetting.overlay || 65}
      : {kind:"color", color:v, data:"", overlay:bgSetting.overlay || 65};
    saveBgSetting(); applyAppearance();
  });
  var bgBusy = false;
  function setBgBusy(on){
    bgBusy = on;
    $("btnBgPick").disabled = on; $("btnBgReset").disabled = on;
    $("btnBgPick").textContent = on ? "⏳ 処理中…" : "🖼 写真から選ぶ";
  }
  window.__bgPicked = function(dataUrl){
    setBgBusy(false);
    if(!dataUrl) return;
    bgSetting = {kind:"image", color:"", data:dataUrl, overlay:bgSetting.overlay || 65};
    saveBgSetting(); applyAppearance();
  };
  $("btnBgPick").addEventListener("click", function(){
    if(bgBusy) return;
    setBgBusy(true);
    if(window.AndroidBg && window.AndroidBg.pickImage){
      window.AndroidBg.pickImage();
    } else {
      $("bgFileInput").click();
      // ブラウザでキャンセルされた場合は focus 復帰で処理中を終わらせる
      window.addEventListener("focus", function once(){
        window.removeEventListener("focus", once);
        setTimeout(function(){ if(bgBusy) setBgBusy(false); }, 400);
      });
    }
  });
  $("bgFileInput").addEventListener("change", function(){
    var f = this.files && this.files[0];
    this.value = "";
    if(!f){ setBgBusy(false); return; }
    var url = URL.createObjectURL(f), img = new Image();
    img.onload = function(){
      var scale = Math.min(1, 1080 / Math.max(img.width, img.height));
      var c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      window.__bgPicked(c.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = function(){ URL.revokeObjectURL(url); setBgBusy(false); };
    img.src = url;
  });
  $("btnBgReset").addEventListener("click", function(){
    bgSetting = {kind:"default", color:"", data:"", overlay:65};
    saveBgSetting(); applyAppearance();
  });
  $("bgOverlay").addEventListener("input", function(){
    bgSetting.overlay = Math.min(85, Math.max(40, Number(this.value) || 65));
    saveBgSetting(); applyAppearance();
  });
  applyAppearance();

  // ---- 設定：アプリ情報（使い方・プライバシーは外ページ、スコアシートと同じ並び） ----
  var HELP_URL = "https://k3286.github.io/kantan-sakusen-board/help.html";
  var PRIVACY_URL = "https://k3286.github.io/kantan-sakusen-board/privacy-policy.html";
  function openExternal(url){
    if(window.AndroidLink && window.AndroidLink.open) window.AndroidLink.open(url);
    else window.open(url, "_blank");
  }
  [["linkHelp", HELP_URL], ["linkPrivacy", PRIVACY_URL],
   ["linkFeedback", FEEDBACK_URL]].forEach(function(pair){
    $(pair[0]).addEventListener("click", function(){ openExternal(pair[1]); });
  });
  $("settingsVersion").textContent = APP_VERSION;

  // ---- 更新のお知らせ ----
  /* 公開中のバージョン情報ファイル（GitHub Pages の docs/version.json）を取得し、
     自分より新しい版があればバナーを出す。取得はこの確認だけに使い、
     個人情報は送らない。取得できないとき（オフライン等）は静かに何もしない。
     version.json は Play で公開されてから上げる運用（先に上げない）。 */
  var UPDATE_INFO_URL = "https://k3286.github.io/kantan-sakusen-board/version.json";
  var UPDATE_DISMISS_KEY = "kantan-sakusen-board-update-dismissed";

  function checkForUpdate(manual){
    var statusEl2 = $("updateCheckStatus");
    if(manual && statusEl2) statusEl2.textContent = "確認しています…";
    if(!window.fetch){
      if(manual && statusEl2) statusEl2.textContent = "確認できませんでした。";
      return Promise.resolve();
    }
    return fetch(UPDATE_INFO_URL + "?t=" + Date.now(), {cache:"no-store"})
      .then(function(r){ return r.json(); })
      .then(function(info){
        if(!info || typeof info.versionCode !== "number"){
          if(manual && statusEl2) statusEl2.textContent = "確認できませんでした。";
          return;
        }
        if(info.versionCode <= APP_VERSION_CODE){
          if(manual && statusEl2)
            statusEl2.textContent = "最新版です（バージョン " + APP_VERSION + "）。";
          return;
        }
        if(manual && statusEl2)
          statusEl2.textContent = "新しいバージョン " + (info.versionName || "") + " があります。";
        var dismissed = 0;
        try { dismissed = parseInt(localStorage.getItem(UPDATE_DISMISS_KEY) || "0", 10) || 0; }
        catch(e){ /* ignore */ }
        if(dismissed >= info.versionCode && !manual) return;
        showUpdateBanner(info);
      })
      .catch(function(){
        if(manual && statusEl2) statusEl2.textContent = "確認できませんでした。通信状態を確かめてください。";
      });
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
    var scr = $("screen"); if(scr) scr.insertBefore(bar, scr.firstChild);
  }
  window.__update = {checkForUpdate:checkForUpdate, showUpdateBanner:showUpdateBanner,
    UPDATE_INFO_URL:UPDATE_INFO_URL, UPDATE_DISMISS_KEY:UPDATE_DISMISS_KEY};
  window.addEventListener("load", function(){ setTimeout(function(){ checkForUpdate(false); }, 1500); });
  $("btnCheckUpdate").addEventListener("click", function(){ checkForUpdate(true); });

  resize(); refreshButtons(); renderList(); updateBannerVisibility();
  // テスト用フック（レンダーテストから状態を確認する）
  window.__sakusen = {
    version: APP_VERSION, versionCode: APP_VERSION_CODE, feedbackUrl: FEEDBACK_URL, helpUrl: HELP_URL, privacyUrl: PRIVACY_URL,
    ocrParse: function(lines){
      var rows = [], raw = [];
      ocrGroupRows(lines).forEach(function(cells){
        var parsed = ocrParseSheetRow(cells) || ocrParseRow(cells);
        if(parsed) rows.push(parsed); else raw.push(cells.join(" "));
      });
      return {rows:rows, raw:raw};
    },
    state: function(){ return {mode:mode, court:court, frames:frames.length,
      pieces:pieces.length, tab:curTab, courtW:courtW(), courtH:courtH(),
      canvasW:canvas.clientWidth, canvasH:canvas.clientHeight,
      players:rosterList(), rosterCounts:rosterCountsCopy(),
      showName:showName,
      viewH:viewH(), benchH:BENCH_H, viewScaleY:viewScaleY(), displayH:displayH(),
      playerShape:{halfW:playerHW(), halfH:playerHH()}, ocrRect:Object.assign({}, ocrRect), ocrView:Object.assign({}, ocrView), theme:themeName, bg:{kind:bgSetting.kind, color:bgSetting.color, overlay:bgSetting.overlay},
      pos:pieces.map(function(p){ return {id:p.id,x:p.x,y:p.y,label:p.label,
        hidden:!!p.hidden, benchScale:p.benchScale || BENCH_SCALE_MAX}; }),
      banner: AD_TABS.indexOf(curTab) >= 0}; }
  };
})();
