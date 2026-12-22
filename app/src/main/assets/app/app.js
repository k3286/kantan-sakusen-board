(function(){
  "use strict";
  var APP_VERSION = "1.16";
  var APP_VERSION_CODE = 17;
  // フィードバックフォーム（他アプリと共通。フォーム側で対象アプリを選ぶ）
  var FEEDBACK_URL = "https://docs.google.com/forms/d/e/1FAIpQLSdjpb5M2tBvlSvaW4_9JNNCQXbIRAhSEvvzs9u5tfqqeKmGqQ/viewform";
  var PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=jp.k3286.kantansakusenboard";
  var LS_PLAYS = "kantan-sakusen-plays-v1";
  var LS_GUIDE = "kantan-sakusen-guide-seen-v1";
  var LS_ROSTER = "kantan-sakusen-roster-v1";
  var LS_ROSTER_COUNTS = "kantan-sakusen-roster-counts-v1";
  var LS_SHOW_NAME = "kantan-sakusen-show-name-v1";
  var MAX_RECORD_MS = 60000;
  var COORD_VERSION = 2;

  var $ = function(id){ return document.getElementById(id); };
  var canvas = $("court"), ctx = canvas.getContext("2d");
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
  var PLAYER_SCALE = 0.8; // 大きすぎないサイズに
  var PLAYER_HW = 3.35 * PLAYER_SCALE, PLAYER_HH = 4.7 * PLAYER_SCALE;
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
              hidden:!!p.hidden, benchScale:p.benchScale || 0.72};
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
      var scale = Math.min(0.72,
        cellW / (PLAYER_HW * 2) * 0.96,
        cellH / (PLAYER_HH * 2) * 0.96);
      scale = Math.max(0.18, scale);
      hidden.forEach(function(p, slot){
        var col = slot % cols, row = Math.floor(slot / cols);
        p.x = left + cellW * (col + 0.5);
        p.y = courtH() + cellH * (row + 0.5) + (rows === 1 ? 0.8 : 0);
        p.benchScale = scale;
      });
    });
  }
  function placeHiddenOnBench(list){ layoutBench(list || pieces); }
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
          x:pos.x, y:pos.y, name:"", number:"", hidden:false, benchScale:0.72});
      }
    });
    var first = defaultCourtPos("b", 0);
    list.push({id:"ball", label:"", color:"#f97316",
      x:first.x + 3.5, y:first.y - 3, ball:true});
    return syncPiecesFromRoster(list);
  }
  var pieces = initialPieces();
  var mode = "idle"; // idle | recording | playing | exporting
  var frames = [], recStart = 0, recTimer = null;

  function resize(){
    var availW = canvas.parentElement.clientWidth;
    var maxH = Math.max(260, window.innerHeight * 0.68);
    var w = Math.min(availW, maxH * courtW() / displayH());
    var dpr = window.devicePixelRatio || 1;
    canvas.style.width = w + "px";
    canvas.style.height = (w * displayH() / courtW()) + "px";
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(w * displayH() / courtW() * dpr);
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

  function draw(){
    var cw = canvas.width, ch = canvas.height, W = courtW(), H = courtH();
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
    ctx.lineWidth = Math.max(1.6, sr(0.44));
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
    uniformScale = PLAYER_SCALE * (onBench ? (p.benchScale || 0.72) : 1);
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
    if(showName && p.name && !onBench) drawName(p, x, y + sr(PLAYER_HH));
    uniformScale = PLAYER_SCALE;
  }
  function drawName(p, x, yTop){
    var name = p.name.length > 8 ? p.name.slice(0,8) : p.name;
    var fs = Math.max(9, sr(2.3));
    ctx.font = "bold " + Math.round(fs) + "px sans-serif";
    var tw = ctx.measureText(name).width;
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
    btnVideo.disabled = busy || mode === "recording" || !hasRec;
    btnVideo.textContent = (mode === "exporting") ? "⏳ 動画を作成中…" : "動画で送る";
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
      var scale = p.ball ? 1 : (p.y > courtH() ? (p.benchScale || 0.72) : 1);
      var d = p.ball ? Math.hypot(p.x-pt.x, p.y-pt.y) / 6
        : Math.hypot((p.x-pt.x)/((PLAYER_HW+1.4)*scale+0.5),
                     (p.y-pt.y)/((PLAYER_HH+1.4)*scale+0.5));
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
        placeHiddenOnBench();
        setStatus(toBench ? "コート外へ出しました（非表示）。"
                          : "コートへ戻しました（表示）。");
        draw();
      } else { placeHiddenOnBench(); draw(); }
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
      else { mode = "idle"; setStatus("再生が終わりました。"); refreshButtons();
        }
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
    var payload = JSON.stringify({court:court, coordVersion:COORD_VERSION,
      frames:frames, players:rosterList(), showName:showName});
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

  /* ---- 初回案内（見せる動画風の自動再生アニメーション） ----
     操作させる形ではなく、選手とボールが自動で動く様子を見せる。
     説明は時間で自動で進み、スキップ／もう一度見るだけ置く。
     終わったら元のボード（配置・記録・作戦名）に戻す。 */
  var GUIDE_SCENES = [
    {until:3000, title:"選手を動かして作戦づくり",
     text:"青と赤の選手、ボールを指でドラッグして動かせます。こんな動きを、まず見てください。"},
    {until:6000, title:"⏺ 記録",
     text:"「記録」を押してから選手を動かすと、その動きが記録されます。"},
    {until:9000, title:"▶ 再生して確認",
     text:"「再生」を押すと、記録した動きをもう一度見られます。"},
    {until:12000, title:"動画で送る・保存",
     text:"「動画で送る」でMP4動画にしてLINEなどへ送れます。名前を付けて保存もできます。"},
    {until:15000, title:"名前も入れられます",
     text:"「メンバーを手入力」や「メンバー表を取り込む」で、選手名・背番号を入れられます。人数も増やせて、表示する選手を選べます。"}
  ];
  var GUIDE_TOTAL_MS = GUIDE_SCENES[GUIDE_SCENES.length - 1].until;
  var guideStep = -1, guideSnapshot = null, guideRaf = null, guideStartAt = 0, guidePlaying = false;
  function guideActive(){ return guidePlaying; }
  function guidePiece(id){
    for(var i=0;i<pieces.length;i++) if(pieces[i].id === id) return pieces[i];
    return null;
  }
  function ease(k){ return k < .5 ? 2*k*k : 1 - Math.pow(-2*k + 2, 2) / 2; }
  function movePiece(id, from, to, k){
    var p = guidePiece(id); if(!p) return;
    p.x = from[0] + (to[0] - from[0]) * k;
    p.y = from[1] + (to[1] - from[1]) * k;
  }
  /* 1回の作戦の動き（記録・再生で同じ動きを見せる） */
  function guideMotion(k){
    var e = ease(Math.min(1, Math.max(0, k)));
    movePiece("b0", [37.5,50], [30,28], e);
    movePiece("b3", [15,15], [24,12], e);
    movePiece("b4", [60,15], [52,20], e);
    movePiece("r0", [37.5,41], [33,34], e);
    // ボールはb0と一緒に運び、最後にb3へパス
    var ball = guidePiece("ball");
    if(ball){
      if(e < .7){ var b0 = guidePiece("b0"); ball.x = b0.x + 3; ball.y = b0.y + 2; }
      else {
        var t = ease((e - .7) / .3), b3 = guidePiece("b3");
        ball.x = 33 + (b3.x - 33) * t; ball.y = 30 + (b3.y - 30) * t;
      }
    }
  }
  function guideFrame(now){
    if(!guideActive()) return;
    var t = now - guideStartAt;
    if(t >= GUIDE_TOTAL_MS){ guideFinish(); return; }
    var scene = 0;
    while(scene < GUIDE_SCENES.length - 1 && t >= GUIDE_SCENES[scene].until) scene++;
    if(scene !== guideStep){
      guideStep = scene;
      $("guideTitle").textContent = GUIDE_SCENES[scene].title;
      $("guideText").textContent = GUIDE_SCENES[scene].text;
      $("guideStepLabel").textContent =
        "初回案内 " + (scene + 1) + " / " + GUIDE_SCENES.length;
    }
    $("guideProgressBar").style.width = (t / GUIDE_TOTAL_MS * 100) + "%";
    // 場面ごとの動き：動かす→記録しながら→再生→静止→静止
    if(scene === 0) guideMotion(t / 3000);
    else if(scene === 1) guideMotion((t - 3000) / 3000);
    else if(scene === 2) guideMotion((t - 6000) / 3000);
    else guideMotion(1);
    draw();
    guideRaf = requestAnimationFrame(guideFrame);
  }
  function guidePlay(){
    guideStep = -1; guidePlaying = true; guideStartAt = performance.now();
    $("btnGuideClose").textContent = "スキップ";
    if(guideRaf) cancelAnimationFrame(guideRaf);
    guideRaf = requestAnimationFrame(guideFrame);
  }
  function guideFinish(){
    if(guideRaf) cancelAnimationFrame(guideRaf);
    guideRaf = null; guidePlaying = false; guideStep = GUIDE_SCENES.length;
    $("guideTitle").textContent = "案内はおわりです";
    $("guideText").textContent = "自由に作戦を作ってみてください。";
    $("guideStepLabel").textContent = "初回案内";
    $("guideProgressBar").style.width = "100%";
    $("btnGuideClose").textContent = "わかった";
    guideMotion(1); draw();
  }
  function startGuide(){
    if(mode === "playing" || mode === "exporting") return;
    switchTab("board");
    if(!guideSnapshot){
      guideSnapshot = {court:court, pieces:JSON.parse(JSON.stringify(pieces)),
        frames:JSON.parse(JSON.stringify(frames)), playName:playName.value};
    }
    if(mode === "recording"){ clearInterval(recTimer); recTimer = null; }
    mode = "idle"; court = "half";
    $("btnHalf").className = "active"; $("btnFull").className = "";
    pieces = initialPieces(); drag = null;
    pieces.forEach(function(p){
      if(!p.ball) p.hidden = playerIndex(p.id) >= DEFAULT_VISIBLE_COUNT;
    });
    placeHiddenOnBench();
    resize(); refreshButtons();
    $("guide").hidden = false;
    guidePlay();
  }
  function endGuide(){
    if(guideRaf) cancelAnimationFrame(guideRaf);
    guideRaf = null; guidePlaying = false; guideStep = -1;
    $("guide").hidden = true;
    try { localStorage.setItem(LS_GUIDE, "1"); } catch(e){}
    if(guideSnapshot){
      court = guideSnapshot.court;
      $("btnHalf").className = court === "half" ? "active" : "";
      $("btnFull").className = court === "full" ? "active" : "";
      pieces = guideSnapshot.pieces; frames = guideSnapshot.frames;
      playName.value = guideSnapshot.playName;
      guideSnapshot = null;
    }
    if(mode === "recording"){ clearInterval(recTimer); recTimer = null; }
    if(mode !== "exporting") mode = "idle";
    resize(); refreshButtons();
    setStatus("自由に作戦を作ってみてください。");
  }
  $("btnGuideClose").addEventListener("click", endGuide);
  $("btnGuideReplay").addEventListener("click", function(){
    pieces = initialPieces();
    pieces.forEach(function(p){
      if(!p.ball) p.hidden = playerIndex(p.id) >= DEFAULT_VISIBLE_COUNT;
    });
    placeHiddenOnBench();
    guidePlay();
  });
  // ---- 設定：テーマカラー（柄つき）と背景カスタマイズ ----
  /* スコアシートアプリと同じ柄・同じ考え方。変えるのは一番後ろの背景だけ。
     テーマ（柄）と背景（色・写真）はどちらか一方を最後に選んだ方が効く。
     設定は端末内（localStorage）にだけ保存する。写真は外へ送らない。 */
  var THEME_KEY = "kantan-sakusen-theme-v1";
  var BG_KEY = "kantan-sakusen-bg-v1";
  var THEME_NAMES = ["asanoha","ichimatsu","shippou","kikkou","stripe","dot","argyle","chevron"];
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
  function saveBgSetting(){
    try { localStorage.setItem(BG_KEY, JSON.stringify(bgSetting)); } catch(e){}
  }
  function applyAppearance(){
    var b = document.body;
    if(themeName) b.setAttribute("data-theme", themeName);
    else b.removeAttribute("data-theme");
    b.style.backgroundImage = ""; b.style.backgroundColor = "";
    b.style.backgroundSize = ""; b.style.backgroundPosition = "";
    b.style.backgroundRepeat = ""; b.style.backgroundAttachment = "";
    if(bgSetting.kind === "color" && bgSetting.color){
      b.style.backgroundColor = bgSetting.color;
    } else if(bgSetting.kind === "image" && bgSetting.data){
      var a = bgSetting.overlay / 100;
      b.style.backgroundColor = "#1a1c53";
      b.style.backgroundImage = "linear-gradient(rgba(10,11,40," + a + "), rgba(10,11,40," + a + ")), url(\"" + bgSetting.data + "\")";
      b.style.backgroundSize = "cover";
      b.style.backgroundPosition = "center center";
      b.style.backgroundRepeat = "no-repeat";
      b.style.backgroundAttachment = "fixed";
    }
    document.querySelectorAll(".theme-swatch").forEach(function(sw){
      var v = sw.getAttribute("data-theme");
      sw.classList.toggle("selected",
        bgSetting.kind === "default" &&
        ((themeName === "" && v === "default") || v === themeName));
    });
    document.querySelectorAll(".bg-swatch").forEach(function(sw){
      var v = sw.getAttribute("data-bg");
      sw.classList.toggle("selected",
        (bgSetting.kind === "default" && !themeName && v === "default") ||
        (bgSetting.kind === "color" && v === bgSetting.color));
    });
    var ov = $("bgOverlay"); if(ov) ov.value = bgSetting.overlay;
    var ovv = $("bgOverlayVal"); if(ovv) ovv.textContent = bgSetting.overlay + "%";
    var st = $("bgStatus");
    if(st) st.textContent = "現在の背景：" + (bgSetting.kind === "image"
      ? "写真（黒かぶせ " + bgSetting.overlay + "%）"
      : bgSetting.kind === "color" ? "色（" + bgSetting.color + "）"
      : themeName ? "テーマカラー" : "デフォルト");
  }
  $("themeSwatches").addEventListener("click", function(ev){
    var btn = ev.target.closest ? ev.target.closest(".theme-swatch") : null;
    if(!btn) return;
    var v = btn.getAttribute("data-theme");
    themeName = THEME_NAMES.indexOf(v) >= 0 ? v : "";
    bgSetting = {kind:"default", color:"", data:"", overlay:bgSetting.overlay || 65};
    try { localStorage.setItem(THEME_KEY, themeName); } catch(e){}
    saveBgSetting(); applyAppearance();
  });
  $("bgSwatches").addEventListener("click", function(ev){
    var btn = ev.target.closest ? ev.target.closest(".bg-swatch") : null;
    if(!btn) return;
    var v = btn.getAttribute("data-bg");
    themeName = "";
    try { localStorage.setItem(THEME_KEY, ""); } catch(e){}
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
    themeName = "";
    try { localStorage.setItem(THEME_KEY, ""); } catch(e){}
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
    themeName = "";
    try { localStorage.setItem(THEME_KEY, ""); } catch(e){}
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
  if(!localStorage.getItem(LS_GUIDE)) startGuide();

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
    if(document.body) document.body.insertBefore(bar, document.body.firstChild);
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
      showName:showName, guideStep:guideStep,
      viewH:viewH(), benchH:BENCH_H, viewScaleY:viewScaleY(), displayH:displayH(),
      playerShape:{halfW:PLAYER_HW, halfH:PLAYER_HH}, ocrRect:Object.assign({}, ocrRect), ocrView:Object.assign({}, ocrView), theme:themeName, bg:{kind:bgSetting.kind, color:bgSetting.color, overlay:bgSetting.overlay},
      pos:pieces.map(function(p){ return {id:p.id,x:p.x,y:p.y,label:p.label,
        hidden:!!p.hidden, benchScale:p.benchScale || 0.72}; }),
      banner: AD_TABS.indexOf(curTab) >= 0}; }
  };
})();
