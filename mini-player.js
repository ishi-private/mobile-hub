/* mobile-hub のミニプレイヤー（独立した部品。2026-12-23 ユーザー指示）＋ 推しの歌エンドレス（nijisanji/songs.html の舞台）
   ・全ページの右下に出る。プレーヤーは1つだけ。読み込みの1行は build.ps1 が全ページに入れる（ページごとに書かない。songs.html だけは舞台が使うので自分で書く）。
   ・右下では動画を映さない（2026-12-23 ユーザー指示）。出るのはサムネイルと曲名・ボタンだけで、∧ を押すと上に動画が開く（∨ で戻る。覚えるのはそのタブの間だけ）。舞台（songs.html）は動画のページなので映す。
     閉じている間も動画の枠は消さず、スキップボタンの所だけを透明にしてサムネイルに重ねる（.min .v）。My Blocker は「枠がその位置で一番手前にあるとき」しかボタンを押せないため。
     ボタンの位置は枠の右から12px・下から25px・大きさ114×36（2026-12-23 実測、枠の幅228・312で同じ）。押せるようにするのは広告の間・マウスのある端末だけ。
   ・同じ所から再開: 曲・キューを localStorage mini-player-state、再生位置を mini-player-pos {k: 曲, t: 秒, p: 流れていたか, at: 時刻} に入れる。
     ✕ で閉じても、タブを閉じても、再読み込みしても、次は同じ曲の同じ位置から。広告の間（状態 -1）の時刻は広告の位置なので記録しない。
   ・ページを移っても曲を止めない: 最初に開いたページ（親）がプレーヤーを持ち続け、同じドメイン内のリンクは画面いっぱいの iframe に開いて上に重ねる。
     読み直すと曲が切れて広告がまた入るため。URL・題名・戻る/進むは親が合わせる（再読み込みすればそのページがふつうに開く）。
     例外は SOLO（自前の YouTube プレーヤーが主役のページ）。iframe の中では My Blocker の広告スキップが効かなくなるので、ふつうに移って続きの位置から流す。
   ・自分から流し始めるのは mobile-hub トップ・にじさんじ・リンク集だけ。ほかのページを直接開いたときは、直前（10分以内）まで流れていれば続きを流し、そうでなければ 🎵 ボタンだけ出す。
   ・ページ側のプレーヤー（PAGE_PLAYER・special-list.js）が開いている間は止めて隠し、閉じたら続きを流す。
   ・複数のタブ（2027-01-02 ユーザー指示「複数のタブで同じ動画が再生されるように同期」）: 音を出すタブは1つ（started = true）。ほかのタブは remote に相手の状態を写して同じ曲・キューを出し、
     ⏸・⏭・つぎの曲・✕ は相手へ送る（BroadcastChannel "song-loop"。同じブラウザの中だけ）。全タブで実際に流すと音が重なり、広告もタブの数だけ入るため。
     ∧（動画を出す）を押すと、そのタブが続きの位置から引き継ぐ（take）。相手が返事をしない・閉じたときも引き継ぐ。両方が流し始めたら since が新しい方が残る。
   ・最初の曲はランダム。「⏭ 次へ」= すぐ次の曲、「曲を選ぶ」= 候補が9曲出て、選んだ曲がキューに入る（押した順）。キューが空なら曲の終わりでランダムに続ける（画面には書かない）。★（お気に入り）は無い（2027-01-02 ユーザー指示）。
   ・音量（2027-01-02）: 🔊 でつまみを出す。YouTube 側のつまみはこの大きさの枠では下が切れて下げられない（実測）ため。localStorage mini-player-vol {v, m} に覚え、タブ間でも揃える。iPad・iPhone はページから音量を変えられないので出さない（本体のボタンで変える）。
   ・歌っている人: 曲ごとに x.vo（名前の並び）。歌動画 = データの livers ＋ 題名にあるほかのライバー、歌枠 = setlists の who・cast（scrape/17。その曲を歌った人。読めなければ「歌った人は不明」）。
   ・プレーヤーの iframe は必ず親ページの直下に置く（My Blocker の広告スキップが「親が最上位ページの /embed/ID」だけを対象にするため）。
     DOM の中で動かすと読み直しになるので、位置は CSS だけで変える（舞台の枠 #lp-screen が見えていればその上、見えなければ右下）。
   曲 = 歌動画（data/nijisanji-songs.js）＋歌枠の1曲（data/nijisanji-karaoke.js の配信 × data/nijisanji-setlists.js の開始時刻。次の曲の開始までを1曲とする。メン限は除く）。
   選び方: 種類 → ライバー → 曲 の順にくじを引く（曲数の多い人・歌枠ばかりに偏らせない）。同じ人は続けない・最近の曲は出さない。
   既定は歌動画だけ（トップから始めたときは★の曲だけ）。歌枠（長い配信の途中から）は広告が2回入り、始まらないことがあるため（2026-12-23 実測）。 */
(function () {
  if (window.SongLoop) return;
  var HERE = new URL(document.currentScript.src), ROOT = new URL("./", HERE).href, NJ = ROOT + "nijisanji/", V = HERE.search.slice(3) || "1";
  var parentHost = null;
  try { if (window !== window.top && window.top.SongLoop && window.top.SongLoop.isHost) parentHost = window.top.SongLoop; } catch (e) { /* ほかのサイトの中 */ }
  if (parentHost) { parentHost.adopt(window); return; }

  // ══ ここから親（プレーヤーを持つページ）══
  var LS = { pool: "song-loop-pool", who: "song-loop-who", off: "song-loop-off", state: "mini-player-state", pos: "mini-player-pos", vol: "mini-player-vol", video: "mini-player-video" }, FRESH = 600000, MAX = 480, PICK = 9;
  function get(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 無視 */ } }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function load(src) { return new Promise(function (ok, ng) { var e = document.createElement("script"); e.src = src; e.onload = ok; e.onerror = ng; document.head.appendChild(e); }); }
  function rnd(a) { return a[Math.floor(Math.random() * a.length)]; }
  var INTRO = { intro: true }, MYST = { myst: true };
  var D, P, S, pool = get(LS.pool) || "song", who = get(LS.who), songs = [], sets = null, setsP = null, setsNg = false, setsCb = [];
  var q = [INTRO], i = 0, recent = [];              // q[i] = 今の曲、q[i+1]〜 = キュー
  var player = null, ready = false, started = false, errs = 0, moving = 0, played = 0, seek = null, wd = null, dead = 0, armed = false, asked = false, hushed = false, cueAt = 0, paused = false, video = false;
  try { video = sessionStorage.getItem(LS.video) === "1"; } catch (e) { /* 無視 */ }
  var restored = false, resumeAt = null, from = 0;  // restored = 前回の続きを読み込んだ（まだ流していない）、resumeAt = {k, t} 次に流すときの開始位置、from = 今の曲を流し始めた位置
  var SOLO = /\/(pokemon\/Matome\/op-ed|self\/anime-(op-ed|medley))\.html$/, PAGE_PLAYER = "#mini-player-bar:not([hidden]),#ae-player:not([hidden])";
  var PATH = location.origin + location.pathname, TOP = PATH === ROOT || PATH === ROOT + "index.html", AUTO = TOP || PATH.indexOf(NJ) === 0 || PATH === ROOT + "links.html";
  var view = null, baseView = null, me = Date.now().toString(36) + Math.random().toString(36).slice(2, 8), remote = null, since = 0, cmdN = 0, cmds = {}, orphanAt = 0, sd, fab, pk = null, frame = null, booted = false, chan = null;
  if (["all", "song", "live"].indexOf(pool) < 0) pool = "song";
  // 既定の音量は20（2027-01-02 ユーザー指示「音量が大きい」）。前の既定の100のまま残っている端末は1回だけ20に直す
  var vol = { v: 20, m: false }; try { vol = JSON.parse(get(LS.vol)) || vol; if (!get("mini-player-vol20")) { set("mini-player-vol20", "1"); if (vol.v === 100) { vol.v = 20; set(LS.vol, JSON.stringify(vol)); } } } catch (e) { /* 無視 */ }
  // 音量をページから変えられない端末（iOS）では出さない。iPad は Mac を名乗る
  var IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  function live() { return started || !!remote; }

  // ── ほかのタブとの同期 ──
  function post(m) { if (!chan) return; m.id = me; try { chan.postMessage(m); } catch (e) { /* 閉じた後 */ } }
  function tell() {  // 今の状態をほかのタブへ（音を出しているタブだけ）
    if (!started || !q[i].key) return;
    post({ type: "state", since: since, q: q.slice(1), i: i - 1, paused: paused || armed || hushed, played: played, pool: pool, who: who, vol: vol });
  }
  function follow(m) {  // 相手の曲・キューを写す。同じ曲は今ある物を使い回す（カードを作り直さない・「つぎの曲」の印がずれない）
    var mine = started; if (mine) { savePos(true); started = false; clearTimeout(moving); moving = 0; seek = wd = resumeAt = null; was = false; if (ready) player.pauseVideo(); }
    var have = {}; q.forEach(function (x) { if (x.key) have[x.key] = x; }); songs.forEach(function (x) { if (!have[x.key]) have[x.key] = x; });
    q = [INTRO].concat(m.q.map(function (x) { return have[x.key] || x; })); i = m.i + 1;
    remote = m; orphanAt = 0; restored = armed = false; paused = m.paused; played = m.played; pool = m.pool; who = m.who; if (m.vol) { vol = m.vol; volPaint(); } hint("");
    if (pool === "live" || pool === "all") loadSets();
    count(); if (view) view.clock(); paint();
  }
  function orphan() {  // 相手がいなくなった: 同じ曲の続きをいつでも流せる状態に戻す
    if (!remote) return; var p = readPos(); remote = null; restored = true; paused = false;
    resumeAt = p && p.k === q[i].key && p.t > 3 ? { k: p.k, t: p.t } : null; paint();
  }
  function take() {  // このタブで続きを流す
    var p = readPos(), x = q[i]; cmds = {}; remote = null; restored = paused = false; if (!x.key) return;
    resumeAt = p && p.k === x.key && p.t > 3 ? { k: p.k, t: p.t } : null; lead(); set(LS.off, ""); paint(); if (ready) cue(); else yt();
  }
  function lead() { volSend(); started = true; since = Date.now(); orphanAt = 0; }
  // 相手に頼む。1.5秒返事が無ければ、いなくなったとみなして自分で行う
  function ask(c, arg, alone) {
    var n = ++cmdN, to = remote.id; cmds[n] = alone || function () {}; post({ type: "cmd", to: to, n: n, c: c, arg: arg });
    setTimeout(function () { var f = cmds[n]; if (!f) return; delete cmds[n]; if (remote && remote.id === to) orphan(); f(); }, 1500);
  }
  function askPlay() { ask("play", null, take); paused = false; btns(); }
  function obey(m) {
    post({ type: "ack", to: m.id, n: m.n }); var a = m.arg;
    if (m.c === "go") go(a); else if (m.c === "song") playSong(a); else if (m.c === "close") close(); else if (m.c === "vol") setVol(a.v, a.m);
    else if (m.c === "pause") { if (!paused) toggle(); } else if (m.c === "pool") { pool = a.pool; who = a.who; set(LS.pool, pool); set(LS.who, who); if (pool === "live" || pool === "all") loadSets(); count(); tell(); }
    else if (m.c === "queue") {
      var have = {}; q.concat(songs).forEach(function (x) { if (x.key) have[x.key] = x; });
      q = q.slice(0, i + 1).concat(a.map(function (x) { return have[x.key] || x; })); paint();
    }
    else if (m.c === "play") {
      if (hushed) { post({ type: "fail", to: m.id }); return; }  // このタブはページ側のプレーヤーを使っている
      var t0 = ready ? player.getCurrentTime() || 0 : 0; set(LS.off, ""); if (paused) toggle(); else if (ready && player.getPlayerState() !== 1) player.playVideo(); paint();
      // 裏のタブでは再生を始められない端末（iPad など）がある。3秒たっても動かなければ、頼んだタブに任せる（広告は状態 -1 のまま時刻が進む）
      setTimeout(function () { if (!started || paused) return; var s = ready ? player.getPlayerState() : -1, t = ready ? player.getCurrentTime() || 0 : 0; if (s !== 1 && s !== 3 && Math.abs(t - t0) < .3) post({ type: "fail", to: m.id }); }, 3000);
    }
  }
  function hear(m) {
    if (!m || !m.type || m.id === me || (m.to && m.to !== me)) return;
    if (m.type === "ask") { if (started) tell(); }
    else if (m.type === "state") {
      if (started && (since > m.since || (since === m.since && me > m.id))) { tell(); return; }  // こちらが後から流し始めた
      if (remote && remote.id !== m.id && remote.since > m.since) return;
      follow(m);
    }
    else if (m.type === "cmd") { if (started) obey(m); }
    else if (m.type === "ack") delete cmds[m.n];
    else if (m.type === "fail") { if (remote && remote.id === m.id) take(); }
    else if (m.type === "bye" && remote && remote.id === m.id) { orphan(); if (m.playing) { orphanAt = Date.now(); adoptSoon(); } }
  }
  // 流していたタブが閉じられた: 見えているタブが続きを引き継ぐ（再読み込みなら、そのタブが自分で続きを流すので待つ）
  function adoptSoon() {
    setTimeout(function () {
      if (!orphanAt || Date.now() - orphanAt > 15000 || document.hidden || live() || hushed || get(LS.off)) return;
      post({ type: "ask" }); setTimeout(function () { if (orphanAt && !live() && !document.hidden && !hushed) take(); }, 400);
    }, 1500);
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden && orphanAt) adoptSoon(); });

  // ── データ ──
  function libs() {
    var d = new Date(), day = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
    return Promise.all([
      window.OshiStore || load(NJ + "oshi-store.js?v=" + V), window.NijiCuration || load(NJ + "curation-store.js?v=" + V),
      window.NIJISANJI_SONGS || load(ROOT + "data/nijisanji-songs.js?v=" + day), window.NIJISANJI_ROSTER || load(ROOT + "data/nijisanji-roster.js?v=" + day)
    ]).then(function () { return window.HubPlayer || load(ROOT + "hub-player.js?v=" + V); }).then(function () {
      D = window.NIJISANJI_SONGS; P = window.HubPlayer; S = window.OshiStore; api.P = P;
      songs = D.songs.map(function (s) {
        return { key: s.id, id: s.id, t: 0, end: 0, title: s.title, livers: s.livers, kind: s.kind === "original" ? "オリジナル" : "歌ってみた", date: s.about ? (s.date || "").slice(0, 4) + "年ごろ" : (s.date || "").replace(/-/g, "/"), ch: s.ch, song: true, vo: s.livers.map(name).concat(others(s)) };
      });
      return P.ready;
    });
  }
  // 題名に名前があるのに livers に無い人（データの livers は推しだけ）。2文字以下の名前（叶・える 等）は区切りに挟まれているときだけ
  function others(s) {
    var t = s.title.normalize("NFKC"), f = t.replace(/[\s・]/g, "");
    return window.NIJISANJI_ROSTER.livers.filter(function (l) {
      if (s.livers.indexOf(l.slug) >= 0) return false; var n = l.name.normalize("NFKC");
      return n.length > 2 ? f.indexOf(n.replace(/[\s・]/g, "")) >= 0 : new RegExp("(^|[×✕x/、,&+・【\\[(\\s]|by|with)\\s*" + n + "\\s*($|[×✕x/、,&+・】\\])\\s])").test(t);
    }).map(function (l) { return l.name; });
  }
  function loadSets() {
    return setsP = setsP || Promise.all([load(ROOT + "data/nijisanji-karaoke.js?v=" + D.fetchedAt.slice(0, 10)), load(ROOT + "data/nijisanji-setlists.js?v=" + D.fetchedAt.slice(0, 10))]).then(function () {
      var K = window.NIJISANJI_KARAOKE, NS = window.NIJISANJI_SETLISTS, T = NS.sets, W = NS.who || {}, C = NS.cast || {}, by = {}, out = [];
      Object.keys(K.livers).forEach(function (sl) {
        K.livers[sl].items.forEach(function (it) {
          if (it.members || !T[it.id]) return;
          if (by[it.id]) { if (by[it.id].indexOf(sl) < 0) by[it.id].push(sl); return; }
          var ls = by[it.id] = [sl], d = it.ts ? new Date(it.ts * 1000) : null;
          var date = d ? (it.approx && !it.day ? d.getFullYear() + "年ごろ" : d.getFullYear() + "/" + ("0" + (d.getMonth() + 1)).slice(-2) + "/" + ("0" + d.getDate()).slice(-2)) : "";
          T[it.id].forEach(function (x, n) {
            var nx = T[it.id][n + 1], end = Math.min(nx ? nx[0] : it.dur || 1e9, x[0] + MAX);
            if (end - x[0] < 45) return;  // 短すぎるものは曲ではないことが多い
            // その曲を歌った人: 0 = 不明、1 = 全員、[slug か名前, "?" = ほかにも]。コラボでない配信は枠の人
            var w = (W[it.id] || [])[n] || 0, cast = C[it.id], sang = !cast ? null : w === 1 ? cast : w || null;
            if (sang && !sang.some(function (p) { return p === "?" || S.liver(p) && D.targets.indexOf(p) >= 0; })) return;  // 推しが歌っていない曲は流さない
            out.push({ vo: !cast ? null : sang ? sang.map(function (p) { return p === "?" ? "ほか" : name(p); }) : ["歌った人は不明（出演: " + cast.map(name).join("・") + "）"], key: it.id + "@" + x[0], id: it.id, t: x[0], end: end, title: x[1] + (x[2] ? " / " + x[2] : ""), livers: sang ? sang.filter(function (p) { return D.targets.indexOf(p) >= 0; }) : ls, kind: "歌枠", date: date, ch: it.title, stream: true });
          });
        });
      });
      sets = out;
    }).catch(function () { setsNg = true; sets = []; }).then(function () { count(); setsCb.splice(0).forEach(function (f) { f(sets.length, window.NIJISANJI_KARAOKE); }); });
  }
  function name(sl) { var l = S.liver(sl); return l ? l.name : sl; }

  // ── くじ ──
  function usable(list) { return list.filter(function (x) { return (!who || x.livers.indexOf(who) >= 0) && !P.isOff(x.id); }); }
  function groups() {
    var a = usable(songs), b = usable(sets || []);
    if (pool === "song") return [a];
    if (pool === "live") return [b];
    return [a, b];
  }
  // avoid = 出さない曲の key、near = 出したくないライバー（ほかにいなければ出す）
  function draw(avoid, near) {
    var gs = groups().map(function (g) { return g.filter(function (x) { return avoid.indexOf(x.key) < 0; }); }).filter(function (g) { return g.length; }); if (!gs.length) return null;
    var g = rnd(gs), keep = recent.slice(-Math.min(300, Math.floor(g.length / 2)));
    var c = g.filter(function (x) { return keep.indexOf(x.key) < 0; }); if (!c.length) c = g;
    if (who) return rnd(c);
    var by = {}; c.forEach(function (x) { x.livers.forEach(function (l) { (by[l] = by[l] || []).push(x); }); });
    var ls = Object.keys(by).filter(function (l) { return near.indexOf(l) < 0; });
    return ls.length ? rnd(by[rnd(ls)]) : rnd(c);
  }
  function auto() { var c = q[i]; return draw(c && c.key ? [c.key] : [], (c && c.livers) || []) || (c && c.key ? draw([], []) : null); }
  function nine() {
    var out = [], ban = q.slice(i).map(function (x) { return x.key; }), near = [];
    while (out.length < PICK) { var x = draw(ban, near); if (!x) break; out.push(x); ban.push(x.key); near = near.concat(x.livers); }
    return out;
  }
  function used(x) { recent.push(x.key); return x; }

  // ── 見た目（親ページに置く部分。ページの CSS に左右されないよう #sd / #sd-pick の下だけに書く）──
  function css() {
    if (css.done) return; css.done = true;
    var e = document.createElement("style");
    e.textContent = [
      "#sd,#sd *,#sd-pick,#sd-pick *,#sd-fab{box-sizing:border-box;letter-spacing:normal}",
      "#sd{position:fixed;right:16px;bottom:16px;width:320px;z-index:950;background:#fff;color:#464646;border:4px solid #eb6968;border-radius:10px;overflow:hidden;box-shadow:4px 4px 0 #a14b4a,0 8px 26px rgba(0,0,0,.35);font:500 13px/1.4 'M PLUS 1','Hiragino Sans','Yu Gothic',sans-serif}",
      "#sd .v{position:relative;aspect-ratio:16/9;background:#000}#sd iframe{position:absolute;inset:0;width:100%;height:100%;border:0;display:block}",
      "#sd .hint{margin:7px 9px 0;text-align:center;background:#464646;color:#fff;border-radius:6px;padding:5px;pointer-events:none}#sd.stage .hint{position:absolute;left:0;right:0;bottom:0;margin:0;border-radius:0;background:rgba(0,0,0,.78);padding:6px}#sd .hint[hidden]{display:none}",
      "#sd .h{min-width:0}#sd .th{display:none}#sd .t{display:block;padding:7px 10px 0;color:#464646;font-weight:800;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#sd .n{padding:1px 10px 0;font-size:11px;color:#6f6464;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      "#sd .b{display:flex;gap:4px;padding:7px 8px 9px;align-items:center}#sd .b button{padding:5px 7px}",
      "#sd .vp{display:flex;gap:8px;padding:7px 9px 9px;align-items:center}#sd .vp[hidden],#sd .b[hidden]{display:none}#sd .vp input{flex:1;min-width:0;height:24px;margin:0;accent-color:#d95554;cursor:pointer}#sd .vp output{min-width:2.2em;text-align:right;font-variant-numeric:tabular-nums}#sd.stage .vp{display:none}",
      "#sd button,#sd-pick button,#sd-fab{font:inherit;font-weight:700;color:#464646;background:#fff;border:2px solid #eb6968;border-radius:7px;padding:5px 9px;cursor:pointer;white-space:nowrap}",
      "#sd button.m,#sd-pick button.m,#sd-fab{background:#d95554;border-color:#d95554;color:#fff}#sd .c{margin-left:auto;line-height:0}#sd .c svg{width:16px;height:18px;transition:transform .2s}#sd .c[aria-expanded=true] svg{transform:rotate(180deg)}",
      "#sd.stage{position:absolute;right:auto;bottom:auto;border:0;border-radius:0;box-shadow:none;background:#000}#sd.stage.fix{position:fixed}#sd.stage .h,#sd.stage .b{display:none}#sd.stage .v{aspect-ratio:auto;height:100%}",
      "#sd.min .h{display:grid;grid-template-columns:88px minmax(0,1fr);column-gap:9px;align-content:center;height:58px;padding:8px 9px 0 8px}#sd.min .th{display:block;grid-row:1/3;width:88px;height:50px;object-fit:cover;border-radius:5px;background:#fcd3d9}#sd.min .t{padding:0;align-self:end}#sd.min .n{padding:2px 0 0}",
      "#sd.min .v{position:absolute;left:8px;top:8px;width:88px;height:50px;aspect-ratio:auto;overflow:hidden;opacity:0;pointer-events:none;z-index:1}#sd.min .v iframe{inset:auto;left:-207px;top:-112px;width:320px;height:180px}@media (hover:hover) and (pointer:fine){#sd.min.ad .v{pointer-events:auto}}",
      "#sd.off{visibility:hidden;pointer-events:none}",
      "#sd-fab{position:fixed;right:16px;bottom:16px;z-index:950;padding:10px 15px;font:700 14px 'M PLUS 1','Hiragino Sans',sans-serif;box-shadow:3px 3px 0 #a14b4a}#sd-fab[hidden]{display:none}",
      "#sd-frame{position:fixed;inset:0;width:100%;height:100%;border:0;z-index:900;background:#fff}html.sd-cover,html.sd-cover body{overflow:hidden!important}html.sd-cover body>*:not(#sd):not(#sd-fab):not(#sd-frame):not(#sd-pick):not(#sp-player){visibility:hidden!important}",
      "#sd-pick{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:10px;background:rgba(90,40,42,.55);color:#464646;font:500 14px/1.4 'M PLUS 1','Hiragino Sans','Yu Gothic',sans-serif}",
      "#sd-pick .p{width:min(860px,100%);max-height:100%;overflow:auto;background:#fff9ef;border:7px solid #eb6968;border-radius:14px;padding:14px 18px 16px;box-shadow:6px 6px 0 #a14b4a;overscroll-behavior:contain}",
      "#sd-pick h2{margin:0;font-size:20px;font-weight:900;color:#d95554}#sd-pick .s{margin:2px 0 10px;font-size:12px;color:#6f6464}",
      "#sd-pick .g{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}",
      "#sd-pick .g button{position:relative;display:block;padding:0;text-align:left;white-space:normal;border:3px solid #f0c4c4;overflow:hidden;background:#fff}#sd-pick .g button:hover{border-color:#eb6968}#sd-pick .g button[aria-pressed=true]{border-color:#86b52b;box-shadow:0 0 0 2px #b5e063}",
      "#sd-pick .g img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;background:#fcd3d9}#sd-pick .g b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;height:2.8em;margin:5px 7px 0;font-size:13px;font-weight:800}#sd-pick .g small{display:block;margin:1px 7px 6px;font-size:11px;font-weight:500;color:#6f6464;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      "#sd-pick .g i{position:absolute;left:5px;top:5px;font-style:normal;font-size:12px;font-weight:800;background:#b5e063;color:#34500a;border-radius:6px;padding:2px 8px}",
      "#sd-pick .q{margin:12px 0 0;padding:0;list-style:none;font-size:13px}#sd-pick .q li{display:flex;gap:8px;align-items:center;padding:3px 0;border-top:1px dashed #f0c4c4}#sd-pick .q span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#sd-pick .q button{padding:1px 8px;border-width:1px}",
      "#sd-pick .f{display:flex;gap:8px;flex-wrap:wrap;margin:10px -18px -16px;padding:10px 18px 12px;position:sticky;bottom:-16px;background:#fff9ef;border-top:2px solid #f0c4c4}#sd-pick .f button{padding:8px 14px}#sd-pick .f .r{margin-left:auto}",
      "#sd button:focus-visible,#sd-pick button:focus-visible,#sd-fab:focus-visible{outline:3px solid #3d8fdc;outline-offset:2px}",
      "@media (max-width:768px){#sd{right:8px;bottom:8px;width:284px}#sd button{padding:5px 7px;font-size:12px}#sd-pick .p{padding:10px 10px 12px;border-width:5px}#sd-pick .g{gap:6px}#sd-pick .g b{font-size:11px;margin:4px 5px 0}#sd-pick .g small{font-size:10px;margin:0 5px 5px}#sd-pick .g button{border-width:2px}#sd-pick .f button{padding:8px 10px;font-size:12px}}"
    ].join("\n");
    document.head.appendChild(e);
  }
  function build() {
    css();
    sd = document.createElement("section"); sd.id = "sd"; sd.className = "off"; sd.setAttribute("aria-label", "ミニプレイヤー");
    sd.innerHTML = '<div class="v"><div id="sd-yt"></div></div><div class="h"><img class="th" alt=""><a class="t" target="_blank" rel="noopener"></a><div class="n"></div></div><div class="hint" role="status" hidden></div>' +
      '<div class="b"><button type="button" data-sd="pause"></button><button type="button" class="m" data-sd="skip" title="すぐ次の曲にする">⏭ 次へ</button><button type="button" data-sd="pick" title="次に流す曲を候補から選ぶ">曲を選ぶ</button>' + (IOS ? "" : '<button type="button" data-sd="vol" title="音量" aria-label="音量を変える">🔊</button>') + '<button type="button" class="c" data-sd="video"><svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 8 5.5l5 5"/></svg></button><button type="button" data-sd="close" aria-label="プレイヤーを閉じる">✕</button></div>' +
      '<div class="vp" hidden><button type="button" data-sd="mute"></button><input type="range" min="0" max="100" step="1" aria-label="音量"><output></output><button type="button" data-sd="volx">戻る</button></div>';
    sd.querySelector(".vp input").addEventListener("input", function () { setVol(+this.value, false); });
    if (!fab) makeFab(); fab.onclick = null; fab.dataset.sd = "open"; fab.hidden = true; document.body.appendChild(sd);
    document.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-sd]"); if (!b) return; var a = b.dataset.sd;
      if (a === "pick") pick(); if (a === "skip") go(1); if (a === "close") close(); if (a === "open") open(); if (a === "pause") toggle(); if (a === "video") showVideo(!video);
      if (a === "vol" || a === "volx") { sd.querySelector(".b").hidden = a === "vol"; sd.querySelector(".vp").hidden = a !== "vol"; volRead(); sd.querySelector(a === "vol" ? ".vp input" : "[data-sd=vol]").focus({ preventScroll: true }); }
      if (a === "mute") setVol(vol.v || 20, !(vol.m || !vol.v));
    });
  }
  // ── 音量 ──
  function volPaint() {
    if (!sd || IOS) return; var off = vol.m || !vol.v, e = sd.querySelector(".vp"), n = off ? 0 : vol.v, r = e.querySelector("input"), m = e.querySelector("button");
    if (+r.value !== n) r.value = n; e.querySelector("output").textContent = n; m.textContent = sd.querySelector("[data-sd=vol]").textContent = off ? "🔇" : "🔊"; m.title = off ? "音を出す" : "消音"; m.setAttribute("aria-label", m.title);
  }
  function volSend() { if (!ready || IOS) return; player.setVolume(vol.v); if (vol.m) player.mute(); else player.unMute(); }
  function setVol(v, m) {
    volN = 0; vol = { v: v, m: !!m }; set(LS.vol, JSON.stringify(vol)); volPaint();
    if (remote) ask("vol", vol); else { volSend(); tell(); }
  }
  // YouTube 側のボタンで変えたぶんを写す。広告の間は My Blocker が消音するので見ない。広告明けの一瞬を拾わないよう3秒続いたら
  var volN = 0;
  function volRead() {
    if (remote || !ready || !started || IOS || player.getPlayerState() !== 1) { volPaint(); return; }
    var v = Math.round(player.getVolume()), m = player.isMuted(); volN = v !== vol.v || m !== vol.m ? volN + 1 : 0; if (volN > 6) { volN = 0; vol = { v: v, m: m }; set(LS.vol, JSON.stringify(vol)); tell(); } volPaint();
  }
  function hint(t) { var h = sd.querySelector(".hint"); h.textContent = t || ""; h.hidden = !t; }
  function btns() {
    var b = sd.querySelector("[data-sd=pause]"), c = sd.querySelector("[data-sd=video]"), t = paused ? "▶" : "⏸";
    if (b.textContent !== t) { b.textContent = t; b.title = paused ? "再生" : "一時停止"; b.setAttribute("aria-label", b.title); }
    var on = video && !remote, ct = remote ? "別のタブで再生中。押すとこのタブに移して動画を出す" : on ? "動画をしまう" : "動画を出す";
    if (c.title !== ct) { c.setAttribute("aria-expanded", String(on)); c.title = ct; c.setAttribute("aria-label", ct); }
  }
  function showVideo(on) { if (remote) { video = true; take(); return; } video = on; try { sessionStorage.setItem(LS.video, on ? "1" : ""); } catch (e) { /* 無視 */ } place(); }
  function toggle() {
    if (remote) { if (paused) askPlay(); else { ask("pause"); paused = true; btns(); } return; }
    if (!ready || !started) return;
    if (paused) { paused = false; if (player.getPlayerState() !== 5 && player.getCurrentTime() > 0) player.playVideo(); else cue(); }
    else { paused = true; armed = false; hint(""); player.pauseVideo(); var p = readPos(); if (p) { p.p = false; set(LS.pos, JSON.stringify(p)); } }
    btns(); tell();
  }
  function makeFab() { fab = document.createElement("button"); fab.type = "button"; fab.id = "sd-fab"; fab.textContent = "🎵 曲を流す"; document.body.appendChild(fab); }
  function url(x) { return "https://www.youtube.com/watch?v=" + x.id + (x.t ? "&t=" + x.t + "s" : ""); }
  function vocals(x) { return x.vo || x.livers.map(name); }
  function names(x) { var n = vocals(x); return n.slice(0, 3).join("・") + (n.length > 3 ? " ほか" + (n.length - 3) + "人" : ""); }
  function nextText() { var n = q.length - i - 1; return n > 0 ? "つぎ: " + q[i + 1].title + (n > 1 ? "（ほか" + (n - 1) + "曲）" : "") : ""; }
  function paint() {
    var x = q[i]; save(); tell();
    if (x.key) {
      var t = sd.querySelector(".t"); t.textContent = "♪ " + x.title; t.title = x.title; t.href = url(x); var th = sd.querySelector(".th"), im = "https://i.ytimg.com/vi/" + x.id + "/mqdefault.jpg"; if (th.src !== im) th.src = im; var sn = sd.querySelector(".n"); sn.textContent = [remote ? "別のタブで再生中" : "", "🎤 " + names(x), nextText()].filter(Boolean).join("｜"); sn.title = "歌: " + vocals(x).join("・");
    }
    if (view) view.paint(); if (pk) pk.paint(); place();
  }
  function say(t) { if (view) view.say(t); if (pk) pk.say(t); if (!view && !pk && sd) hint(t); }
  function count() { if (view) view.count(); }

  // ── プレーヤーの置き場所 ──
  var boxKey = "";
  var padStyle = "html.sd-pad body{padding-bottom:290px!important}html.sd-pad.sd-min body{padding-bottom:140px!important}";
  function place() {
    if (!sd) return; var x = q[i], shut = !live() || hushed || !x.key || !!get(LS.off), st = null;
    if (view && !shut && !remote) {
      var r = view.$("lp-screen").getBoundingClientRect(), h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
      if (r.height && h > r.height * .45) st = r;
    }
    sd.classList.toggle("stage", !!st); sd.classList.toggle("fix", !!st && !!frame); sd.classList.toggle("off", shut || (!!st && moving > 0));
    var min = !st && (!video || !!remote), yf = sd.querySelector(".v iframe"); sd.classList.toggle("min", min); btns();
    if (yf && yf.tabIndex !== (min ? -1 : 0)) { yf.tabIndex = min ? -1 : 0; yf.setAttribute("aria-hidden", String(min)); }
    if (st) { sd.style.cssText = "left:" + (st.left + (frame ? 0 : scrollX)) + "px;top:" + (st.top + (frame ? 0 : scrollY)) + "px;width:" + st.width + "px;height:" + st.height + "px"; }
    else sd.style.cssText = corner(8);
    fab.style.cssText = corner(16);
    var ft = started || restored ? "▶ 曲の続き" : "🎵 曲を流す"; if (fab.textContent !== ft) fab.textContent = ft;
    fab.hidden = !(booted && !hushed && get(LS.off) || (booted && !live() && !view && !hushed));
    var w = frame ? frame.contentWindow : window; try { w.document.documentElement.classList.toggle("sd-pad", !shut && !st); w.document.documentElement.classList.toggle("sd-min", min); } catch (e) { /* 読み込み中 */ }
    // トップの背景写真（hub-bg.js）が、プレイヤーの実際の位置と大きさに合わせて並べ直す
    if (TOP && !frame) { var b = shut || st ? null : sd.getBoundingClientRect(), k = b ? [b.left, b.top, b.right].map(Math.round).join() : ""; if (k !== boxKey) { boxKey = k; window.dispatchEvent(new Event("sd-place")); } }
  }
  // ページ側の右下・下端に固定された部品（推しを編集・保存バー）と重ならないように持ち上げる
  var lift = 0;
  // 横にはみ出したページをスマホで見ると、fixed の右下が画面の外になる。見えている範囲の右下に合わせる（指で拡大中はそのまま）
  function corner(m) {
    var v = window.visualViewport, r = 0, b = 0;
    if (v && !frame && Math.abs(v.scale - 1) < .02) { r = innerWidth - v.offsetLeft - v.width; b = innerHeight - v.offsetTop - v.height; }
    r = r > 24 ? Math.round(r) : 0; b = b > 24 ? Math.round(b) : 0;
    return (r ? "right:" + (r + m) + "px;" : "") + (b || lift ? "bottom:" + (b + (lift || m)) + "px" : "");
  }
  if (window.visualViewport) ["scroll", "resize"].forEach(function (t) { visualViewport.addEventListener(t, function () { if (booted) place(); else if (fab) fab.style.cssText = corner(16); }); });
  function lifts() {
    var w = frame ? frame.contentWindow : window, n = 0;
    try { [].forEach.call(w.document.querySelectorAll(".savebar,.edit-fab"), function (e) { var r = e.getBoundingClientRect(); if (r.height && r.bottom > w.innerHeight - 40) n = Math.max(n, w.innerHeight - r.top + 8); }); } catch (e) { /* 読み込み中 */ }
    lift = Math.round(n);
  }
  (function loop() { if (view && booted) place(); requestAnimationFrame(loop); })();

  // ── 舞台（songs.html。親そのもの、または重ねた iframe の中）──
  function makeView(win, cfg) {
    var doc = win.document, $ = function (n) { return doc.getElementById(n); }, dom = {}, note = "";
    function cardOf(x, k) {
      var e = doc.createElement("article"); e.className = "sl"; e.style.setProperty("--k", k); e._x = x;
      if (x.intro) { e.classList.add("intro"); e.appendChild($("lp-intro").content.cloneNode(true)); return e; }
      if (x.myst) { e.classList.add("myst"); e.innerHTML = '<div class="pic">？</div><div class="cap"><div class="ct"><p class="tt">なにが来るかはおたのしみ</p><p class="by">「曲を選ぶ」で決められます</p></div></div>'; return e; }
      e.innerHTML = '<div class="pic"><img alt="" src="https://i.ytimg.com/vi/' + x.id + '/hqdefault.jpg"></div>' +
        '<div class="cap"><div class="ct"><p class="tt" title="' + esc(x.title) + '">' + esc(x.title) + '</p><p class="by">' + esc(names(x)) + '</p></div>' +
        '<a class="more" href="' + url(x) + '" target="_blank" rel="noopener">' + (x.stream ? "続きを聴く" : "YouTube") + "</a></div>";
      return e;
    }
    var v = {
      win: win, $: $,
      say: function (t) { note = t; $("lp-msg").textContent = t; },
      paint: function () {
        var tr = $("lp-track");
        Object.keys(dom).forEach(function (n) { var x = q[n] || (+n === q.length ? MYST : null); if (n < i - 2 || n > i + 2 || dom[n]._x !== x) { dom[n].remove(); delete dom[n]; } });
        for (var k = Math.max(0, i - 2); k <= i + 2 && k <= q.length; k++) if (!dom[k]) tr.appendChild(dom[k] = cardOf(q[k] || MYST, k));
        tr.style.setProperty("--i", i);
        Object.keys(dom).forEach(function (n) { dom[n].classList.toggle("now", +n === i); dom[n].inert = +n !== i; });
        [].forEach.call(doc.querySelectorAll("[data-go='-1']"), function (b) { b.disabled = i <= 1; });
        doc.body.classList.toggle("lp-on", live()); $("lp-next").textContent = live() ? (remote ? "別のタブで再生中（右下の ∧ でこのタブに移せます）" + (nextText() ? "｜" : "") : "") + nextText() : "";
        var x = q[i], e = $("lp-src");  // いま流れている曲の出典
        e.innerHTML = !x.key ? "<li>再生を始めると、ここに元の動画が出ます。</li>" : '<li>曲: <b>' + esc(x.title) + "</b>（" + esc(x.kind) + (x.date ? "・" + esc(x.date) : "") + "）</li><li>歌: " + vocals(x).map(esc).join("・") + "</li>" +
          '<li>' + (x.stream ? "元の配信: " : "元の動画: ") + '<a href="' + url(x) + '" target="_blank" rel="noopener">' + esc(x.stream ? x.ch : x.title) + "</a>" + (x.song && x.ch ? "（" + esc(x.ch) + "）" : "") + "</li>";
        if (cfg.onChange) cfg.onChange();
      },
      clock: function () { $("lp-clock").textContent = [played / 3600, played / 60 % 60, played % 60].map(function (n) { return ("0" + Math.floor(n)).slice(-2); }).join(":"); },
      count: function () {
        var a = usable(songs), n = { song: a.length, live: sets ? usable(sets).length : 0 }; n.all = n.song + n.live;
        [].forEach.call($("lp-pool").children, function (b) { b.setAttribute("aria-pressed", String(b.dataset.v === pool)); b.querySelector("span").textContent = !sets && (b.dataset.v === "live" || b.dataset.v === "all") ? "…" : n[b.dataset.v].toLocaleString(); });
        if ($("lp-who").value !== who) $("lp-who").value = who;  // 別のタブで変えたとき
        if (note && $("lp-msg").textContent !== note) $("lp-msg").textContent = note;
      }
    };
    $("lp-who").innerHTML = '<option value="">推し全員</option>' + D.targets.filter(function (t) { return S.liver(t); }).map(function (t) { return '<option value="' + esc(t) + '">' + esc(name(t)) + "</option>"; }).join("");
    $("lp-who").value = who; if ($("lp-who").value !== who) $("lp-who").value = who = "";
    function changed() {
      count(); var none = !groups().some(function (g) { return g.length; }) && !(!sets && (pool === "live" || pool === "all"));
      v.say(none ? (setsNg && pool === "live" ? "歌枠のデータを読み込めませんでした" : "条件に合う曲がありません")
        : pool === "live" || pool === "all" ? "歌枠の曲は長い配信の途中から流すので、始まるまでに広告が多めに入ります（始まらない曲は自動で次へ進みます）" : "");
      if (remote) ask("pool", { pool: pool, who: who }); else if (!started) first();
    }
    $("lp-pool").addEventListener("click", function (e) { var b = e.target.closest("[data-v]"); if (!b) return; pool = b.dataset.v; set(LS.pool, pool); changed(); });
    $("lp-who").addEventListener("change", function () { who = this.value; set(LS.who, who); changed(); });
    $("lp").addEventListener("click", function (e) {
      if (e.target.closest(".start")) { go(1); return; }
      var g = e.target.closest("[data-go]"); if (g) { go(+g.dataset.go); return; }
      if (e.target.closest("[data-pick]")) pick();
    });
    // 横になぞる・← → は、選ばずに送る
    var sx = null, sy = 0;
    $("lp-stage").addEventListener("pointerdown", function (e) { sx = e.clientX; sy = e.clientY; });
    win.addEventListener("pointerup", function (e) { if (sx === null) return; var dx = e.clientX - sx, dy = e.clientY - sy; sx = null; if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1); });
    win.addEventListener("pointercancel", function () { sx = null; });
    doc.addEventListener("keydown", function (e) { if (view !== v || pk || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.ctrlKey || e.altKey || e.metaKey) return; if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); });
    if (cfg.onSets) { if (sets) cfg.onSets(sets.length, window.NIJISANJI_KARAOKE); else setsCb.push(cfg.onSets); }
    return v;
  }
  function attach(win, cfg) {
    var v = makeView(win, cfg); if (win === window) baseView = v;
    view = v; v.count(); v.clock(); loadSets(); if (!frame && win === window) boot(true); else paint();
  }

  // ── つぎの曲を選ぶ（9曲）──
  function pick() {
    if (pk) return; var back = document.activeElement, el = document.createElement("div"), list = nine();
    el.id = "sd-pick"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "次に流す曲を選ぶ");
    el.innerHTML = '<div class="p"><h2>次に流す曲を選ぶ</h2><p class="s" role="status"></p><div class="g"></div><ol class="q"></ol><div class="f"><button type="button" data-p="re">🎲 引き直す</button><button type="button" data-p="skip">⏭ 次へ</button><button type="button" class="m r" data-p="x">閉じる</button></div></div>';
    var hint = function () { return list.length ? (list.length < PICK ? "条件に合う曲は " + list.length + " 曲です。" : "") + "押した順にキューへ入ります。もう一度押すと外れます。" : "条件に合う曲がありません"; };
    function key(e) { if (e.key === "Escape") shut(); }
    function shut() { el.remove(); pk = null; document.removeEventListener("keydown", key); if (back && back.focus) back.focus(); }
    pk = {
      say: function (t) { el.querySelector(".s").textContent = t; }, shut: shut,
      paint: function () {
        [].forEach.call(el.querySelectorAll(".g button"), function (b, n) { var k = q.indexOf(list[n], i + 1), on = k > i, m = b.querySelector("i"); b.setAttribute("aria-pressed", String(on)); m.hidden = !on; m.style.display = on ? "" : "none"; m.textContent = on ? "✓ " + (k - i) + "番目" : ""; });
        el.querySelector(".q").innerHTML = q.slice(i + 1).map(function (x, n) { return "<li><b>" + (n + 1) + ".</b><span>" + esc(x.title) + "（" + esc(names(x)) + '）</span><button type="button" data-del="' + n + '" aria-label="キューから外す">✕</button></li>'; }).join("");
      }
    };
    function cards() {
      el.querySelector(".g").innerHTML = list.map(function (x, n) { return '<button type="button" data-n="' + n + '" title="' + esc(x.title) + '"><img alt="" src="https://i.ytimg.com/vi/' + x.id + '/mqdefault.jpg"><b>' + esc(x.title) + "</b><small>" + esc(names(x)) + "</small><i></i></button>"; }).join("");
      pk.say(hint()); pk.paint();
    }
    el.addEventListener("click", function (e) {
      if (e.target === el) { shut(); return; }
      var b = e.target.closest("button"); if (!b) return;
      if (b.dataset.n) { var x = list[b.dataset.n], k = q.indexOf(x, i + 1); if (k > i) q.splice(k, 1); else q.push(used(x)); queued(); }
      else if (b.dataset.del) { q.splice(i + 1 + +b.dataset.del, 1); queued(); }
      else if (b.dataset.p === "re") { list = nine(); cards(); }
      else if (b.dataset.p === "skip") { shut(); go(1); }
      else if (b.dataset.p === "x") shut();
    });
    document.body.appendChild(el); document.addEventListener("keydown", key); cards(); el.querySelector("[data-p=x]").focus({ preventScroll: true });
  }

  function queued() { paint(); if (remote) ask("queue", q.slice(i + 1)); }

  // ── 再生 ──
  function cue() {
    var x = q[i]; clearTimeout(moving); seek = wd = null; armed = asked = paused = false; hint("");
    if (!x.key) { moving = 0; if (ready) player.pauseVideo(); return; }
    if (ready) player.pauseVideo();
    moving = setTimeout(function () {  // 舞台ではカードが着いてから重ねる
      moving = 0; place(); if (!ready || hushed) return;
      from = resumeAt && resumeAt.k === x.key ? resumeAt.t : x.t || 0; resumeAt = null;
      seek = from ? { t: from, n: 0 } : null; cueAt = Date.now(); wd = { from: cueAt, at: cueAt, t: -1 };
      player.loadVideoById(from ? { videoId: x.id, startSeconds: from } : { videoId: x.id });
    }, view && sd.classList.contains("stage") || view && i <= 1 ? 520 : 1);
  }
  function go(d) {
    if (!booted) return;
    if (remote) { ask("go", d, function () { go(d); }); return; }
    if (d > 0 && !started && restored) { restored = false; lead(); set(LS.off, ""); paint(); cue(); return; }  // 前回の続き
    var n = i + d; if (n < 1) return; restored = false; resumeAt = null;
    if (n >= q.length) { var x = auto(); if (!x) { say("条件に合う曲がありません"); return; } q.push(used(x)); }
    if (d > 0) set(LS.off, "");
    i = n; if (!started) lead();
    if (i > 40) { q.splice(1, i - 20); i = 20; }  // 長く流しても溜め込まない
    paint(); cue();
  }
  function first() { restored = false; resumeAt = null; q.length = 1; i = 0; var x = auto(); if (x) q.push(used(x)); paint(); }
  function close() { if (remote) { ask("close"); set(LS.off, "1"); paint(); return; } savePos(true); set(LS.off, "1"); if (ready) player.pauseVideo(); paint(); }
  function open() { set(LS.off, ""); if (remote) { paint(); askPlay(); return; } if (!started) { go(1); return; } paint(); if (ready && player.getPlayerState() !== 5 && player.getCurrentTime() > 0) player.playVideo(); else cue(); }
  // ほかのプレーヤーを使う間は止めて隠す。why: api = ページが呼んだ（カラオケ・ASMR の画面下）、page = ページ側のプレーヤーが開いている（PAGE_PLAYER）
  var why = { api: false, page: false }, was = false;
  function hush(on) { why.api = !!on; hushing(); }
  function hushing() {
    var on = why.api || why.page; if (hushed === on) return; hushed = on; if (!sd) return; place();
    if (remote && !get(LS.off)) { if (on) { was = !paused; if (was) { ask("pause"); paused = true; } } else if (was) { was = false; askPlay(); } return; }
    tell(); if (!started || get(LS.off)) return;
    if (on) { was = !paused && (!ready || player.getPlayerState() !== 2); if (ready) { savePos(true); player.pauseVideo(); } }
    else if (was) { if (ready && player.getPlayerState() !== 5 && player.getCurrentTime() > 0) player.playVideo(); else cue(); }
  }
  function pagePlayer() {
    var w = frame ? frame.contentWindow : window, on = false; try { on = !!w.document.querySelector(PAGE_PLAYER); } catch (e) { /* 移動中 */ }
    if (on !== why.page) { why.page = on; hushing(); } return on;
  }
  // 続きの保存。まだ流していないタブは書かない（ほかのタブの続きを消さないため）
  function save() { if (!started) return; var b = Math.max(1, i - 5); set(LS.state, JSON.stringify({ q: q.slice(b), i: i - b + 1, played: played })); }
  function savePos(p) {  // 本編の再生中・一時停止中だけ（広告の間は状態が -1 で、時刻は広告の位置）。曲の切り替え中・開始位置へ移る途中は書かない
    var x = q[i]; if (!ready || !started || !x.key || moving || seek) return; var st = player.getPlayerState(); if (st !== 1 && st !== 2) return;
    var v = player.getVideoData && player.getVideoData(); if (v && v.video_id && v.video_id !== x.id) return;
    set(LS.pos, JSON.stringify({ k: x.key, t: Math.floor(player.getCurrentTime() * 10) / 10, p: p, at: Date.now() }));
  }
  function readPos() { try { return JSON.parse(get(LS.pos) || "null"); } catch (e) { return null; } }
  function restore() {
    try {
      var s = JSON.parse(get(LS.state) || "null"), p = readPos(); if (!s || !s.q.length || !s.q[s.i - 1]) return null;
      var fresh = {}; songs.forEach(function (x) { fresh[x.key] = x; });
      q = [INTRO].concat(s.q.map(function (x) { return fresh[x.key] || x; })); i = s.i; played = s.played || 0; recent = s.q.map(function (x) { return x.key; }); restored = true;
      if (p && p.k === q[i].key && p.t > 3) resumeAt = { k: p.k, t: p.t };
      return { play: !p || p.p !== false };
    } catch (e) { return null; }
  }
  // 続きの位置から始まらなかったら、次の曲へ飛ばさず同じ曲の頭から流し直す（1回だけ。流し直すと from が頭になる）
  function again() { var x = q[i]; if (!x.key || from <= (x.t || 0)) return false; resumeAt = null; cue(); return true; }
  var ytOn = false;
  function yt() {
    if (ytOn) return; ytOn = true; var old = window.onYouTubeIframeAPIReady;
    function make() {
      // 最初の動画IDを付けて作る（付けないと iframe の URL が /embed/? になり、My Blocker の広告スキップの対象から外れる）
      var f = q[i].key ? q[i] : q[i + 1] || songs[0];
      player = new window.YT.Player("sd-yt", { videoId: f.id, width: "100%", height: "100%", host: "https://www.youtube.com", playerVars: { playsinline: 1, rel: 0 }, events: {
        onReady: function () { ready = true; volSend(); if (remote) return; if (started && !get(LS.off)) cue(); },
        onStateChange: function (e) {
          if (!started) { if (e.data === 1) player.pauseVideo(); return; }  // 別のタブに移した後
          if (e.data === 1) { errs = 0; armed = paused = false; asked = true; hint(""); tell(); }
          if (e.data === 2 && !moving && !paused) { paused = true; tell(); }
          btns();
          if (e.data === 2 && !hushed && !get(LS.off)) savePos(false);  // 手で止めた: 次に開いたときも勝手に流さない
          if (e.data === 0 && started && !moving && !hushed && q[i].key) go(1);
        },
        onError: function () { if (hushed || !started || moving || again()) return; if (++errs <= 5) go(1); else say("続けて再生できませんでした。「次へ」を押してください"); }  // 埋め込み不可・削除済みは次へ
      } });
    }
    if (window.YT && window.YT.Player) { make(); return; }
    window.onYouTubeIframeAPIReady = function () { if (old) old(); make(); };
    if (window.YT && window.YT.loading) return;  // ページ側が読み込み中
    load("https://www.youtube.com/iframe_api").catch(function () { say("YouTube のプレーヤーを読み込めませんでした"); });
  }
  // 始まらないまま止まった曲は飛ばす（長い配信の途中からだと、広告のあと本編が出ないことがある）。位置が25秒動かない／歌枠で75秒たっても始まらないとき。
  // 歌枠が2回続けて始まらなければ、そのあとは歌動画だけにする（保存はしない）
  function stuck(x) {
    if (!wd) return false; var st = player.getPlayerState(), t = player.getCurrentTime() || 0, now = Date.now();
    if (st === 1 && (!from || t > from - 8)) { wd = null; dead = 0; return false; }
    // ブラウザに自動再生を止められた: 案内を出し、最初のタップで流す
    if (!asked && now - cueAt > 4500 && st !== 1 && st !== 3 && t < .2) { armed = asked = true; hint("▶ 画面をタップすると流れます"); tell(); }
    if (armed && t > .2) { armed = false; hint(""); }
    if (st === 2 || st === 5 || paused || armed || document.hidden) { wd.at = wd.from = now; return false; }  // 一時停止中・裏のタブは数えない
    if (Math.abs(t - wd.t) > .2) { wd.t = t; wd.at = now; }
    if (now - wd.at < 25000 && !(x.stream && now - wd.from > 75000)) return false;
    wd = null; if (again()) return true;
    if (x.stream && ++dead >= 2) { dead = 0; pool = "song"; count(); say("歌枠の曲が続けて始まらなかったので、歌動画に切り替えました"); }
    go(1); return true;
  }
  setInterval(function () {
    if (!booted) { if (fab) fab.hidden = pagePlayer() || hushed; return; } lifts(); pagePlayer(); if (!view) place(); syncUrl();
    var x = q[i]; if (!ready || !x.key || moving || hushed || !started || get(LS.off)) { if (sd) sd.classList.remove("ad"); return; }
    sd.classList.toggle("ad", player.getPlayerState() === -1 && !paused && !armed);  // 広告の間は状態が -1
    if (stuck(x)) return;
    if (player.getPlayerState() !== 1) return;  // 広告の間は -1
    played += .5; if (view) view.clock();
    var t = player.getCurrentTime();
    if (seek) { if (t < seek.t - 8 && seek.n < 3) { seek.n++; player.seekTo(seek.t, true); return; } seek = null; }  // 広告のあと開始位置が効かなかったとき
    savePos(true); volRead(); if (!x.stream) return;
    if (t >= x.end - .5 && t < x.end + 20) go(1);
  }, 500);
  function tap(e) { if (!armed || (e.target.closest && e.target.closest("[data-sd],[data-go],[data-pick],.start"))) return; armed = false; hint(""); if (!ready) return; player.playVideo();
    // 動画そのものを押さないと流れない端末（iPhone など）では、動画を出して押してもらう
    setTimeout(function () { var s = player.getPlayerState(); if (!paused && !hushed && !get(LS.off) && s !== 1 && s !== 3 && !(player.getCurrentTime() > .2)) { video = true; place(); armed = true; hint("▶ 動画をタップすると流れます"); } }, 3000); }

  // ── ページの移動（曲を止めない）──
  var rs = history.replaceState.bind(history), ps = history.pushState.bind(history);
  history.replaceState = function () { if (!frame) return rs.apply(null, arguments); };  // 重ねている間、下のページに URL を書き換えさせない
  function solo(u) { return SOLO.test(u.pathname); }
  function inside(u) { return u.origin === location.origin && /(\/|\.html)$/.test(u.pathname) && !solo(u); }  // 同じドメインのページ（planner も含む）
  function keeps() { return booted && ready && started && !get(LS.off) && !why.page; }  // 流しているときだけ重ねる
  function visit(u) {
    var ev = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(ev);  // 編集中の内容があるページ
    if (ev.defaultPrevented && !confirm("保存していない変更があります。移動しますか？")) return;
    ps({ sd: 1 }, "", u.href); cover(u.href);
  }
  function onLink(e, win) {
    if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest("a[href]"); if (!a || a.hasAttribute("download") || (a.target && a.target !== "_self")) return;
    var u = new URL(a.href, win.document.baseURI); if (!/^https?:$/.test(u.protocol)) return;
    if (u.hash && u.href.split("#")[0] === win.location.href.split("#")[0]) return;  // ページ内
    if (win !== window) { if (!inside(u)) { e.preventDefault(); location.href = u.href; } return; }  // 重ねた中: 同じドメイン内はそのまま iframe の中で移る
    if (!inside(u) || !keeps()) return;
    e.preventDefault(); visit(u);
  }
  // リンクではなく location.href = … で移るページ（お気に入りのカードなど）。Navigation API のあるブラウザだけ。無ければふつうに移って続きの位置から流す
  if (window.navigation && navigation.addEventListener) navigation.addEventListener("navigate", function (e) {
    if (frame || e.defaultPrevented || !e.cancelable || e.navigationType !== "push" || e.hashChange || e.formData || e.downloadRequest != null || e.destination.sameDocument) return;
    var u = new URL(e.destination.url); if (!inside(u) || !keeps()) return;
    e.preventDefault(); setTimeout(function () { visit(u); }, 0);
  });
  var baseTitle = "";
  function cover(href) {
    window.dispatchEvent(new Event("sd-leave")); if (!frame) baseTitle = document.title;
    frame = document.createElement("iframe"); frame.id = "sd-frame"; frame.title = "ページ"; frame.allow = "autoplay; fullscreen; clipboard-write"; view = null;
    frame.src = href; document.body.appendChild(frame); document.documentElement.classList.add("sd-cover"); place();
  }
  function uncover() { if (!frame) return; frame.remove(); frame = null; view = baseView; document.documentElement.classList.remove("sd-cover"); document.title = baseTitle; hush(false); paint(); }
  function syncUrl() {
    if (!frame) return; var w = frame.contentWindow;
    try { if (w.location.href === "about:blank" || w.document.readyState === "loading") return; if (!w.__miniPlayer) adopt(w); if (w.location.href !== location.href) rs({ sd: 1 }, "", w.location.href); if (w.document.title) document.title = w.document.title; } catch (e) { /* 移動中 */ }
  }
  window.addEventListener("popstate", function (e) {
    if (!(e.state && e.state.sd)) { uncover(); return; }
    var to = location.href; if (!frame) { cover(to); return; }
    setTimeout(function () { try { if (frame && location.href === to && frame.contentWindow.location.href !== to) frame.contentWindow.location.replace(to); } catch (x) { /* 移動中 */ } }, 400);
  });
  function wire(win) {  // 親・重ねたページの両方に付ける
    win.document.addEventListener("click", tap, true); win.document.addEventListener("click", function (e) { onLink(e, win); });
    var s = win.document.createElement("style"); s.textContent = padStyle; win.document.head.appendChild(s);
  }
  function adopt(win) {  // 重ねた iframe のページ（この JS を読んだ時点で呼ばれる。この JS の無いページ＝planner 等は syncUrl から）
    if (win.__miniPlayer) return; win.__miniPlayer = true;
    if (solo(win.location)) { location.replace(win.location.href); return; }
    var ls = [], p = P ? Object.create(P) : null; if (p) { p.onChange = function (f) { ls.push(f); }; win.HubPlayer = p; }
    var fn = function () { ls.forEach(function (f) { f(); }); }; childFn = fn; view = null; wire(win);
    // My Blocker は iframe の中の target="_blank" のクリックをすべて止める（広告対策）。押す直前に名前つきの target へ替える（rel=noopener なので毎回新しいタブで開く）
    ["pointerdown", "touchstart", "mousedown", "keydown"].forEach(function (t) {
      win.addEventListener(t, function (e) { var a = e.target.closest && e.target.closest('a[target="_blank"]'); if (a) { a.target = "nj-new"; a.relList.add("noopener"); } }, { capture: true, passive: true });
    });
    win.addEventListener("pagehide", function () { if (childFn === fn) childFn = null; if (view && view.win === win) view = null; hush(false); });
    win.SongLoop = { start: function (c) { attach(win, c); }, playSong: playSong, go: go, now: now, hush: hush, host: window };
  }
  var childFn = null;
  function now() { var x = q[i]; return live() && x.key ? x : null; }
  function playSong(id) {  // 一覧から: 今の曲の次に差し込んですぐ流す（キューは残す）
    if (remote) { ask("song", id, function () { playSong(id); }); return; }
    var x = songs.filter(function (s) { return s.id === id; })[0]; if (!x) return; if (!started && !restored) q.length = i + 1; restored = false;
    q.splice(i + 1, 0, used(x)); go(1); if (view) view.$("lp").scrollIntoView({ block: "start" });
  }

  function boot(stage, force) {
    if (booted) { paint(); return; } build(); wire(window); booted = true;
    P.onChange(function () { count(); paint(); if (childFn) childFn(); });
    if (pool === "live" || pool === "all") loadSets();
    var prev = restore(); if (!prev) first(); else paint();
    channel(); post({ type: "ask" });  // 流しているタブがあれば state が返り、follow で同じ曲になる
    setTimeout(function () {
      if (remote) { if (force && paused) askPlay(); place(); return; }
      if (!started && (force || (!get(LS.off) && (prev ? prev.play : !stage)))) go(1);
      yt(); place();
    }, 300);
  }
  // まだプレイヤーを出していないページ（🎵 ボタンだけ）も、別のタブで流れ始めたら同じ曲を出す。データを読むのは見えているときだけ
  var wake = null;
  function channel() {
    if (chan || !window.BroadcastChannel) return;
    chan = new BroadcastChannel("song-loop"); chan.onmessage = function (e) { if (booted) hear(e.data); else if (wake && e.data && e.data.type === "state") wake(); };
  }
  var api = window.SongLoop = { isHost: true, P: null, adopt: adopt, start: function (c) { libs().then(function () { attach(window, c); }); }, playSong: playSong, go: go, now: now, hush: hush, host: window, queue: function () { return q.slice(i + 1); }, player: function () { return player; }, state: function () { return { i: i, started: started, remote: remote && remote.id, paused: paused, key: q[i].key, queue: q.length - i - 1, framed: !!frame, stage: sd && sd.classList.contains("stage"), off: sd && sd.classList.contains("off") }; } };
  window.addEventListener("pagehide", function () { if (!started) return; var on = ready && !paused && !armed && !hushed; if (ready && player.getPlayerState() === 1) savePos(true); post({ type: "bye", playing: on }); });
  window.addEventListener("pageshow", function (e) { if (e.persisted && booted) { post({ type: "ask" }); tell(); } });
  if (!document.getElementById("lp")) {  // 舞台の無いページ: 読み込みが落ち着いてから右下に出す
    var kick = function () { setTimeout(function () {
      var p = readPos(), go1 = function (force) { return libs().then(function () { boot(false, force); }); };
      if (!get(LS.off) && (AUTO || (p && p.p && Date.now() - p.at < FRESH))) { go1(false).catch(function () { /* データが読めなければ出さない */ }); return; }
      css(); makeFab(); fab.style.cssText = corner(16); if (get(LS.state)) fab.textContent = "▶ 曲の続き";  // ボタンだけ。曲のデータは押されてから読む
      var busy = false; wake = function () {
        if (busy || get(LS.off)) return; if (document.hidden) { late = true; return; }
        busy = true; go1(false).catch(function () { busy = false; });
      };
      var late = false; document.addEventListener("visibilitychange", function () { if (late && !document.hidden && !booted) { late = false; post({ type: "ask" }); } });
      channel();
      fab.onclick = function () { busy = true; fab.disabled = true; go1(true).catch(function () { fab.textContent = "読み込めませんでした"; }).then(function () { fab.disabled = false; }); };
    }, 300); };
    if (document.readyState === "complete") kick(); else window.addEventListener("load", kick);
  }
})();
