(function(){
  "use strict";
  var APP_VERSION = "1.15";
  var APP_VERSION_CODE = 16;
  // フィードバックフォーム（他アプリと共通。フォーム側で対象アプリを選ぶ）
  var FEEDBACK_URL = "https://docs.google.com/forms/d/e/1FAIpQLSdjpb5M2tBvlSvaW4_9JNNCQXbIRAhSEvvzs9u5tfqqeKmGqQ/viewform";
  var PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=jp.k3286.kantansakusenboard";
  var LS_PLAYS = "kantan-sakusen-plays-v1";
  var LS_GUIDE = "kantan-sakusen-guide-seen-v1";
  var LS_ROSTER = "kantan-sakusen-roster-v1";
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
  function benchSlot(id){
    var i = Number(id.charAt(1)), blue = id.charAt(0) === "b";
    var halfW = courtW() / 2;
    return {x: (blue ? 0 : halfW) + halfW * (0.11 + 0.17 * i),
            y: courtH() + BENCH_H / 2 + 0.8};
  }
  // 選手は丸ではなく、タンクトップ型ユニフォームで描く
  // （深いU字の首元、脇の白ライン、脇から裾までまっすぐ）
  // （半幅・半高さ、コート座標単位。動画側 VideoExporter と同じ寸法・形）
  var PLAYER_SCALE = 0.8; // 大きすぎないサイズに
  var PLAYER_HW = 3.35 * PLAYER_SCALE, PLAYER_HH = 4.7 * PLAYER_SCALE;

  // ---- 選手名・背番号（名簿） ----
  // id（b0〜b4/r0〜r4）ごとの {name, number}。端末内に保存し、
  // コート切替・最初に戻すでも残る。保存した作戦と動画にも含める。
  var roster = loadRoster();
  function loadRoster(){
    try { return JSON.parse(localStorage.getItem(LS_ROSTER) || "{}") || {}; }
    catch(e){ return {}; }
  }
  function storeRoster(){
    try { localStorage.setItem(LS_ROSTER, JSON.stringify(roster)); } catch(e){}
  }
  function cleanMember(name, number, hidden){
    return {name:(name || "").trim().slice(0,12),
            number:(number || "").trim().slice(0,3), hidden:!!hidden};
  }
  function setMember(id, name, number, hidden){
    if(hidden === undefined) hidden = roster[id] && roster[id].hidden;
    roster[id] = cleanMember(name, number, hidden);
  }
  function rosterList(){
    return pieces.filter(function(p){ return !p.ball; }).map(function(p){
      return {id:p.id, name:p.name || "", number:p.number || "", hidden:!!p.hidden};
    });
  }
  function applyRoster(list){
    (list || []).forEach(function(r){
      if(r && r.id) roster[r.id] = cleanMember(r.name, r.number, r.hidden);
    });
    pieces.forEach(function(p){
      var r = roster[p.id];
      if(r){ p.name = r.name || ""; p.number = r.number || ""; p.hidden = !!r.hidden; }
    });
    placeHiddenOnBench();
    storeRoster();
  }

  // 非表示選手はコート下の余白へ置く（表示に戻すときは初期配置へ）
  function placeHiddenOnBench(){
    pieces.forEach(function(p){
      if(!p.ball && p.hidden){ var b = benchSlot(p.id); p.x = b.x; p.y = b.y; }
    });
  }
  function defaultPos(id){
    var keep = court, list;
    list = initialPieces();
    for(var i=0;i<list.length;i++) if(list[i].id === id) return list[i];
    return {x:courtW()/2, y:courtH()/2};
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
    var pieces = [], i, blue, red;
    if(court === "full"){
      blue = [[30,37.5],[55,15],[55,60],[85,26],[85,49]];
      red  = [[45,37.5],[70,19],[70,56],[100,32],[100,45]];
    } else {
      // 縦向きハーフ（上がゴール）: 味方は下から攻める配置
      blue = [[37.5,50],[10,38],[65,38],[15,15],[60,15]];
      red  = [[37.5,41],[19,30],[56,30],[25,17],[50,17]];
    }
    for(i=0;i<5;i++) pieces.push({id:"b"+i,label:String(i+1),color:"#2563eb",
      x:blue[i][0],y:blue[i][1],name:"",number:""});
    for(i=0;i<5;i++) pieces.push({id:"r"+i,label:"D",color:"#dc2626",
      x:red[i][0],y:red[i][1],name:"",number:""});
    pieces.push({id:"ball",label:"",color:"#f97316",
      x:blue[0][0]+3.5,y:blue[0][1]-3,ball:true});
    pieces.forEach(function(p){
      var r = roster[p.id];
      if(r){ p.name = r.name || ""; p.number = r.number || ""; p.hidden = !!r.hidden; }
      if(!p.ball && p.hidden){ var b = benchSlot(p.id); p.x = b.x; p.y = b.y; }
    });
    return pieces;
  }
  var pieces = initialPieces();
  var mode = "idle"; // idle | recording | playing | exporting
  var frames = [], recStart = 0, recTimer = null;

  function resize(){
    var availW = canvas.parentElement.clientWidth;
    var maxH = Math.max(260, window.innerHeight * 0.68);
    var w = Math.min(availW, maxH * courtW() / viewH());
    var dpr = window.devicePixelRatio || 1;
    canvas.style.width = w + "px";
    canvas.style.height = (w * viewH() / courtW()) + "px";
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(w * viewH() / courtW() * dpr);
    draw();
  }
  window.addEventListener("resize", resize);
  function sx(x){ return x / courtW() * canvas.width; }
  function sy(y){ return y / viewH() * canvas.height; }
  function sr(r){ return r / courtW() * canvas.width; }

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
    ctx.beginPath(); ctx.arc(sx(c[0]), sy(c[1]), sr(2.25), 0, Math.PI*2); ctx.stroke();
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
      ctx.beginPath(); ctx.arc(sx(W/2), sy(H/2), sr(9), 0, Math.PI*2); ctx.stroke();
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
    uniformScale = PLAYER_SCALE * (onBench ? 0.72 : 1);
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
      var d = p.ball ? Math.hypot(p.x-pt.x, p.y-pt.y) / 6
        : Math.hypot((p.x-pt.x)/(PLAYER_HW+2.2), (p.y-pt.y)/(PLAYER_HH+2.2));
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
        if(toBench) placeHiddenOnBench();
        setStatus(toBench ? "コート外へ出しました（非表示）。"
                          : "コートへ戻しました（表示）。");
        draw();
      } else if(toBench){ placeHiddenOnBench(); draw(); }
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
    $("playerNumber").value = p.number || "";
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


  // ---- メンバー手入力（一覧で青5人・赤5人をまとめて入力） ----
  function memberRowEl(piece, index){
    var row = document.createElement("div"); row.className = "member-row";
    row.setAttribute("data-id", piece.id);
    var label = document.createElement("span");
    label.className = "m-label"; label.textContent = String(index + 1);
    var no = document.createElement("input");
    no.className = "m-no"; no.value = piece.number || "";
    no.maxLength = 3; no.setAttribute("inputmode","numeric");
    no.placeholder = "No.";
    no.setAttribute("aria-label", "背番号");
    var name = document.createElement("input");
    name.className = "m-name"; name.value = piece.name || "";
    name.maxLength = 12; name.placeholder = "名前";
    name.setAttribute("aria-label", "名前");
    var vis = document.createElement("button");
    vis.type = "button"; vis.className = "m-vis";
    vis.setAttribute("data-hidden", piece.hidden ? "1" : "0");
    vis.textContent = piece.hidden ? "非表示" : "表示";
    vis.setAttribute("aria-label", "表示・非表示の切り替え");
    vis.addEventListener("click", function(){
      var h = vis.getAttribute("data-hidden") !== "1";
      vis.setAttribute("data-hidden", h ? "1" : "0");
      vis.textContent = h ? "非表示" : "表示";
      row.classList.toggle("is-hidden", h);
    });
    if(piece.hidden) row.classList.add("is-hidden");
    row.appendChild(label); row.appendChild(no); row.appendChild(name);
    row.appendChild(vis);
    return row;
  }
  function openMemberEditor(){
    $("toggleShowName").checked = showName;
    var blue = $("memberBlue"), red = $("memberRed");
    blue.innerHTML = ""; red.innerHTML = "";
    pieces.filter(function(p){ return !p.ball; }).forEach(function(p){
      var box = p.id.charAt(0) === "b" ? blue : red;
      box.appendChild(memberRowEl(p, Number(p.id.charAt(1))));
    });
    $("memberEditor").hidden = false;
  }
  function closeMemberEditor(){ $("memberEditor").hidden = true; }
  $("btnMemberOpen").addEventListener("click", openMemberEditor);
  $("memberCancel").addEventListener("click", closeMemberEditor);
  $("memberClear").addEventListener("click", function(){
    document.querySelectorAll("#memberEditor .member-row input")
      .forEach(function(input){ input.value = ""; });
  });
  $("toggleShowName").checked = showName;
  $("toggleShowName").addEventListener("change", function(){
    setShowName(this.checked);
  });
  $("memberSave").addEventListener("click", function(){
    var count = 0;
    document.querySelectorAll("#memberEditor .member-row").forEach(function(row){
      var name = row.querySelector(".m-name").value;
      var number = row.querySelector(".m-no").value;
      var hidden = row.querySelector(".m-vis").getAttribute("data-hidden") === "1";
      setMember(row.getAttribute("data-id"), name, number, hidden);
      if(name.trim() || number.trim()) count++;
    });
    pieces.forEach(function(p){
      if(p.ball) return;
      var wasBench = p.y > courtH();
      p.hidden = !!(roster[p.id] && roster[p.id].hidden);
      if(p.hidden) { var b = benchSlot(p.id); p.x = b.x; p.y = b.y; }
      else if(wasBench){ var d = defaultPos(p.id); p.x = d.x; p.y = d.y; }
    });
    applyRoster([]);
    closeMemberEditor(); draw();
    setStatus(count
      ? "メンバー" + count + "人分を保存しました。"
      : "メンバーの名前・背番号を消しました。");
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
      coordVersion:COORD_VERSION, frames:frames, players:rosterList()});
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
    if(play.players) applyRoster(play.players);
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

  // 範囲選択（枠のドラッグ移動・右下つまみでリサイズ）
  function layoutOcrRect(){
    var stage = $("ocrStage"), rect = $("ocrRect");
    rect.style.left = (ocrRect.l * 100) + "%";
    rect.style.top = (ocrRect.t * 100) + "%";
    rect.style.width = ((ocrRect.r - ocrRect.l) * 100) + "%";
    rect.style.height = ((ocrRect.b - ocrRect.t) * 100) + "%";
    stage.style.aspectRatio = "";
  }
  window.onOcrImageReady = function(json){
    var data = null;
    try { data = JSON.parse(json); } catch(e){}
    if(!data || !data.preview){ setStatus("写真を開けませんでした。"); return; }
    $("ocrImg").src = data.preview;
    ocrRect = {l:0.04, t:0.05, r:0.96, b:0.95};
    $("ocrCrop").hidden = false;
    layoutOcrRect();
    setStatus("読み取る範囲を選んでください。");
  };
  (function(){
    var dragOcr = null;
    function stagePt(e){
      var box = $("ocrStage").getBoundingClientRect();
      return {x:(e.clientX-box.left)/box.width, y:(e.clientY-box.top)/box.height};
    }
    $("ocrRect").addEventListener("pointerdown", function(e){
      var pt = stagePt(e);
      dragOcr = {resize: e.target === $("ocrHandle"),
        startX:pt.x, startY:pt.y, rect:Object.assign({}, ocrRect)};
      e.preventDefault(); e.stopPropagation();
    });
    window.addEventListener("pointermove", function(e){
      if(!dragOcr) return;
      var pt = stagePt(e), dx = pt.x - dragOcr.startX, dy = pt.y - dragOcr.startY;
      var r0 = dragOcr.rect;
      if(dragOcr.resize){
        ocrRect.r = Math.min(1, Math.max(r0.l + 0.08, r0.r + dx));
        ocrRect.b = Math.min(1, Math.max(r0.t + 0.08, r0.b + dy));
      } else {
        var w = r0.r - r0.l, h = r0.b - r0.t;
        ocrRect.l = Math.min(1 - w, Math.max(0, r0.l + dx));
        ocrRect.t = Math.min(1 - h, Math.max(0, r0.t + dy));
        ocrRect.r = ocrRect.l + w; ocrRect.b = ocrRect.t + h;
      }
      layoutOcrRect();
    });
    window.addEventListener("pointerup", function(){ dragOcr = null; });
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
    if(rows.length > 5){
      alert("登録できるのは5人までです（" + rows.length + "行あります）。行を減らしてください。");
      return;
    }
    var teamLabel = ocrTeam === "b" ? "味方（青）" : "相手（赤）";
    var hasExisting = pieces.some(function(p){
      return !p.ball && p.id.charAt(0) === ocrTeam && (p.name || p.number);
    });
    if(hasExisting && !confirm(teamLabel + "には既に名前・背番号が入っています。読み取った " +
        rows.length + " 人で置き換えますか？")) return;
    for(var i=0;i<5;i++){
      var id = ocrTeam + i;
      if(rows[i]) setMember(id, rows[i].name, rows[i].no);
      else setMember(id, "", "");
    }
    applyRoster([]);
    $("ocrConfirm").hidden = true;
    draw();
    setStatus(teamLabel + "に " + rows.length + " 人を登録しました。");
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
     text:"「メンバーを手入力」や「メンバー表を取り込む」で、選手名・背番号を入れられます。"}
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
    $("guideText").textContent = "自由に作戦を作ってみてください。設定からいつでも見直せます。";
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
  $("btnGuide").addEventListener("click", startGuide);
  $("btnGuideClose").addEventListener("click", endGuide);
  $("btnGuideReplay").addEventListener("click", function(){
    pieces = initialPieces(); guidePlay();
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
  $("settingsVersion").textContent = APP_VERSION;
  if(!localStorage.getItem(LS_GUIDE)) startGuide();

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
      players:rosterList(), showName:showName, guideStep:guideStep,
      viewH:viewH(), benchH:BENCH_H,
      playerShape:{halfW:PLAYER_HW, halfH:PLAYER_HH},
      pos:pieces.map(function(p){ return {id:p.id,x:p.x,y:p.y}; }),
      banner: AD_TABS.indexOf(curTab) >= 0}; }
  };
})();
