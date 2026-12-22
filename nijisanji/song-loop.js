/* 推しの歌エンドレス（songs.html の上の部分）。2026-12-23 ユーザー指示「曲単位の視聴は 七瀬さんの話エンドレス のような手軽な形・横スクロール・ランダム重視」
   曲 = 歌動画（data/nijisanji-songs.js）＋歌枠の1曲（data/nijisanji-karaoke.js の配信 × data/nijisanji-setlists.js の開始時刻。次の曲の開始までを1曲とする。メン限は除く）。
   選び方: 種類 → ライバー → 曲 の順にくじを引く（曲数の多い人・歌枠ばかりに偏らせない）。同じ人は続けない・最近の曲は出さない。
   表示: カードは今の曲の前後だけを置き、まん中に YouTube の公式プレーヤーを1つだけ重ねる（曲ごとに作り直すと自動再生の許可が切れるため、loadVideoById で替える）。
   既定は歌動画だけ。歌枠（長い配信の途中から）は、動画の前と飛んだ直後の2回広告が入り、曲まで1分近くかかることがあるため（2026-12-23 実測）。
   使い方: SongLoop.start({name: 名前を返す関数, onChange: 曲が替わったとき}) / SongLoop.playSong(歌動画のID) / SongLoop.now() */
(function () {
  var D = window.NIJISANJI_SONGS, P = window.HubPlayer, S = window.OshiStore;
  var LS = { pool: "song-loop-pool", who: "song-loop-who" }, MAX = 480;  // 歌枠の1曲の長さの上限（秒。曲のあとの雑談が長いとき用）
  var $ = function (i) { return document.getElementById(i); };
  function get(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 無視 */ } }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var cfg = {}, pool = get(LS.pool) || "song", who = get(LS.who), songs = [], sets = null, setsP = null, setsNg = false;
  var q = [], i = 0, dom = {}, recent = [], player = null, ready = false, started = false, errs = 0, moving = 0, played = 0, seek = null, wd = null, dead = 0;

  songs = D.songs.map(function (s) {
    return { key: s.id, id: s.id, t: 0, end: 0, title: s.title, livers: s.livers, kind: s.kind === "original" ? "オリジナル" : "歌ってみた", date: s.about ? (s.date || "").slice(0, 4) + "年ごろ" : (s.date || "").replace(/-/g, "/"), ch: s.ch, song: true };
  });
  function load(src) { return new Promise(function (ok, ng) { var e = document.createElement("script"); e.src = src; e.onload = ok; e.onerror = ng; document.head.appendChild(e); }); }
  function loadSets() {
    return setsP = setsP || Promise.all([load("../data/nijisanji-karaoke.js?v=" + cfg.v), load("../data/nijisanji-setlists.js?v=" + cfg.v)]).then(function () {
      var K = window.NIJISANJI_KARAOKE, T = window.NIJISANJI_SETLISTS.sets, by = {}; sets = [];
      Object.keys(K.livers).forEach(function (sl) {
        K.livers[sl].items.forEach(function (it) {
          if (it.members || !T[it.id]) return;
          if (by[it.id]) { if (by[it.id].indexOf(sl) < 0) by[it.id].push(sl); return; }
          var ls = by[it.id] = [sl], d = it.ts ? new Date(it.ts * 1000) : null;
          var date = d ? (it.approx && !it.day ? d.getFullYear() + "年ごろ" : d.getFullYear() + "/" + ("0" + (d.getMonth() + 1)).slice(-2) + "/" + ("0" + d.getDate()).slice(-2)) : "";
          T[it.id].forEach(function (x, n) {
            var nx = T[it.id][n + 1], end = Math.min(nx ? nx[0] : it.dur || 1e9, x[0] + MAX);
            if (end - x[0] < 45) return;  // 短すぎるものは曲ではないことが多い
            sets.push({ key: it.id + "@" + x[0], id: it.id, t: x[0], end: end, title: x[1] + (x[2] ? " / " + x[2] : ""), livers: ls, kind: "歌枠", date: date, ch: it.title, stream: true });
          });
        });
      });
    }).catch(function () { setsNg = true; sets = []; });
  }

  // ── くじ ──
  function rnd(a) { return a[Math.floor(Math.random() * a.length)]; }
  function usable(list) { return list.filter(function (x) { return (!who || x.livers.indexOf(who) >= 0) && !P.isOff(x.id); }); }
  function groups() {
    var a = usable(songs), b = usable(sets || []);
    if (pool === "fav") return [a.filter(function (x) { return P.isFav(x.id); })];
    if (pool === "song") return [a];
    if (pool === "live") return [b];
    return [a, b];
  }
  function draw() {
    var gs = groups().filter(function (g) { return g.length; }); if (!gs.length) return null;
    var g = rnd(gs), last = q[q.length - 1], keep = recent.slice(-Math.min(300, Math.floor(g.length / 2)));
    var c = g.filter(function (x) { return keep.indexOf(x.key) < 0; }); if (!c.length) c = g;
    if (pool === "fav" || who) return rnd(c);
    var by = {}; c.forEach(function (x) { x.livers.forEach(function (l) { (by[l] = by[l] || []).push(x); }); });
    var ls = Object.keys(by).filter(function (l) { return !last || !last.livers || last.livers.indexOf(l) < 0; });
    return ls.length ? rnd(by[rnd(ls)]) : rnd(c);
  }
  function fill() { while (q.length < i + 4) { var x = draw(); if (!x) break; q.push(x); recent.push(x.key); } }

  // ── カード ──
  function url(x) { return "https://www.youtube.com/watch?v=" + x.id + (x.t ? "&t=" + x.t + "s" : ""); }
  function names(x) { var n = x.livers.map(cfg.name); return n.slice(0, 3).join("・") + (n.length > 3 ? " ほか" + (n.length - 3) + "人" : ""); }
  function card(x, k) {
    var e = document.createElement("article"); e.className = "sl"; e.dataset.k = k; e.style.setProperty("--k", k);
    if (x.intro) { e.classList.add("intro"); e.appendChild($("lp-intro").content.cloneNode(true)); return e; }
    e.innerHTML = '<div class="pic"><img alt="" src="https://i.ytimg.com/vi/' + x.id + '/hqdefault.jpg"></div>' +
      '<div class="cap"><div class="ct"><p class="tt" title="' + esc(x.title) + '">' + esc(x.title) + '</p><p class="by">' + esc(names(x)) + '</p></div>' +
      (x.song ? '<button type="button" class="star" data-fav="' + x.id + '"></button>' : "") +
      '<a class="more" href="' + url(x) + '" target="_blank" rel="noopener">' + (x.stream ? "続きを聴く" : "YouTube") + "</a></div>";
    return e;
  }
  function stars() {
    [].forEach.call(document.querySelectorAll("[data-fav]"), function (b) { var on = P.isFav(b.dataset.fav); b.textContent = on ? "★" : "☆"; b.setAttribute("aria-pressed", String(on)); b.setAttribute("aria-label", on ? "好きな曲から外す" : "好きな曲に入れる"); });
  }
  function paint() {
    fill(); var tr = $("lp-track");
    for (var k = Math.max(0, i - 2); k <= i + 2 && k < q.length; k++) if (!dom[k]) tr.appendChild(dom[k] = card(q[k], k));
    tr.style.setProperty("--i", i);
    Object.keys(dom).forEach(function (n) {
      var on = +n === i; dom[n].classList.toggle("now", on); dom[n].inert = !on;
      if (n < i - 2 || n > i + 2) { dom[n].remove(); delete dom[n]; }
    });
    [].forEach.call(document.querySelectorAll("[data-go]"), function (b) { b.disabled = b.dataset.go === "-1" ? i <= 0 : i + 1 >= q.length; });
    stars(); src();
  }
  function src() {  // いま流れている曲の出典
    var x = q[i], e = $("lp-src"); if (!x || x.intro) { e.innerHTML = "<li>再生を始めると、ここに元の動画が出ます。</li>"; return; }
    e.innerHTML = '<li>曲: <b>' + esc(x.title) + "</b>（" + esc(x.kind) + (x.date ? "・" + esc(x.date) : "") + "）</li><li>歌: " + x.livers.map(cfg.name).map(esc).join("・") + "</li>" +
      '<li>' + (x.stream ? "元の配信: " : "元の動画: ") + '<a href="' + url(x) + '" target="_blank" rel="noopener">' + esc(x.stream ? x.ch : x.title) + "</a>" + (x.song && x.ch ? "（" + esc(x.ch) + "）" : "") + "</li>";
  }

  // ── 再生 ──
  function cue() {
    var x = q[i], f = $("lp-screen"); clearTimeout(moving); f.classList.remove("on"); seek = wd = null;
    if (!x || x.intro) { if (ready) player.pauseVideo(); return; }
    if (ready) player.pauseVideo();
    moving = setTimeout(function () {  // カードが着いてから重ねる
      f.classList.add("on"); if (!ready) return;
      seek = x.t ? { t: x.t, n: 0 } : null; wd = { from: Date.now(), at: Date.now(), t: -1 };
      player.loadVideoById(x.t ? { videoId: x.id, startSeconds: x.t } : { videoId: x.id });
    }, 520);
  }
  function go(d) {
    var n = i + d; if (n < 0) return; fill(); if (n >= q.length) return;
    i = n; begin(); paint(); cue(); if (cfg.onChange) cfg.onChange();
  }
  function begin() { if (started) return; started = true; document.body.classList.add("lp-on"); }
  function refill(jump) {  // 流す曲の選び直し。今の曲はそのまま、次からを引き直す
    q.length = i + 1; Object.keys(dom).forEach(function (n) { if (+n > i) { dom[n].remove(); delete dom[n]; } });
    paint(); var none = q.length <= i + 1; $("lp-msg").textContent = none ? (pool === "fav" ? "★の曲がありません。カードの ☆ を押すと入ります" : setsNg && pool === "live" ? "歌枠のデータを読み込めませんでした" : "条件に合う曲がありません") : pool === "live" || pool === "all" ? "歌枠の曲は長い配信の途中から流すので、始まるまでに広告が多めに入ります（始まらない曲は自動で次へ進みます）" : "";
    if (jump && started && !none) go(1);
  }
  function api() {
    var old = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function () {
      if (old) old();
      // 最初の動画IDを付けて作る（付けないと iframe の URL が /embed/? になり、My Blocker の広告スキップの対象から外れる）
      var first = q[i] && !q[i].intro ? q[i] : q[i + 1] || songs[0];
      player = new window.YT.Player("lp-yt", { videoId: first.id, width: "100%", height: "100%", host: "https://www.youtube.com", playerVars: { playsinline: 1, rel: 0 }, events: {
        onReady: function () { ready = true; if (started && q[i] && !q[i].intro) cue(); },
        onStateChange: function (e) {
          if (e.data === 1) errs = 0;
          if (e.data === 0 && started && $("lp-screen").classList.contains("on")) go(1);
        },
        onError: function () { if (++errs <= 5) go(1); else $("lp-msg").textContent = "続けて再生できませんでした。「つぎの曲」を押してください"; }  // 埋め込み不可・削除済みは次へ
      } });
    };
    load("https://www.youtube.com/iframe_api").catch(function () { $("lp-msg").textContent = "YouTube のプレーヤーを読み込めませんでした"; });
  }
  // 始まらないまま止まった曲は飛ばす（長い配信の途中からだと、広告のあと本編が出ないことがある）。位置が25秒動かない／歌枠で75秒たっても始まらないとき。
  // 歌枠が2回続けて始まらなければ、そのあとは歌動画だけにする（保存はしない）
  function stuck(x) {
    if (!wd) return false; var st = player.getPlayerState(), t = player.getCurrentTime() || 0, now = Date.now();
    if (st === 1 && (!x.t || t > x.t - 8)) { wd = null; dead = 0; return false; }
    if (st === 2 || st === 5 || document.hidden) { wd.at = wd.from = now; return false; }  // 一時停止中・裏のタブは数えない
    if (Math.abs(t - wd.t) > .2) { wd.t = t; wd.at = now; }
    if (now - wd.at < 25000 && !(x.stream && now - wd.from > 75000)) return false;
    wd = null;
    if (x.stream && ++dead >= 2) { dead = 0; pool = "song"; count(); refill(true); $("lp-msg").textContent = "歌枠の曲が続けて始まらなかったので、歌動画に切り替えました"; }
    else go(1);
    return true;
  }
  function clock(s) { return [s / 3600, s / 60 % 60, s % 60].map(function (n) { return ("0" + Math.floor(n)).slice(-2); }).join(":"); }
  setInterval(function () {
    var x = q[i]; if (!ready || !x || x.intro || !$("lp-screen").classList.contains("on")) return;
    if (stuck(x)) return;
    if (player.getPlayerState() !== 1) return;  // 広告の間は -1
    played += .5; $("lp-clock").textContent = clock(played);
    if (!x.stream) return;
    var t = player.getCurrentTime();
    if (seek) { if (t < seek.t - 8 && seek.n < 3) { seek.n++; player.seekTo(seek.t, true); return; } if (t >= seek.t - 8) seek = null; }  // 広告のあと開始位置が効かなかったとき
    if (t >= x.end - .5 && t < x.end + 20) go(1);
  }, 500);

  function count() {
    var a = usable(songs), n = { fav: a.filter(function (x) { return P.isFav(x.id); }).length, song: a.length, live: sets ? usable(sets).length : 0 }; n.all = n.song + n.live;
    [].forEach.call($("lp-pool").children, function (b) { b.setAttribute("aria-pressed", String(b.dataset.v === pool)); b.querySelector("span").textContent = !sets && (b.dataset.v === "live" || b.dataset.v === "all") ? "…" : n[b.dataset.v].toLocaleString(); });
  }
  function start(o) {
    cfg = o; q = [{ intro: true }];
    if (["all", "fav", "song", "live"].indexOf(pool) < 0) pool = "song";
    $("lp-who").innerHTML = '<option value="">推し全員</option>' + D.targets.filter(function (t) { return S.liver(t); }).map(function (t) { return '<option value="' + esc(t) + '">' + esc(cfg.name(t)) + "</option>"; }).join("");
    $("lp-who").value = who; if ($("lp-who").value !== who) $("lp-who").value = who = "";
    count(); refill(false); api();
    loadSets().then(function () { count(); if (pool === "all" || pool === "live") refill(false); if (cfg.onSets) cfg.onSets(sets.length); });
    $("lp-pool").addEventListener("click", function (e) { var b = e.target.closest("[data-v]"); if (!b) return; pool = b.dataset.v; set(LS.pool, pool); count(); refill(true); });
    $("lp-who").addEventListener("change", function () { who = this.value; set(LS.who, who); count(); refill(true); });
    $("lp").addEventListener("click", function (e) {
      var g = e.target.closest("[data-go]"); if (g) { go(+g.dataset.go); return; }
      if (e.target.closest(".start")) { go(1); return; }
      var f = e.target.closest("[data-fav]"); if (!f) return; f.disabled = true;
      P.toggleFav(f.dataset.fav).catch(function (x) { $("lp-msg").textContent = "★を保存できませんでした: " + x.message; }).then(function () { f.disabled = false; });
    });
    P.onChange(function () { stars(); count(); });
    // 横になぞる・← → でも送れる
    var sx = null, sy = 0, st = $("lp-stage");
    st.addEventListener("pointerdown", function (e) { sx = e.clientX; sy = e.clientY; });
    window.addEventListener("pointerup", function (e) { if (sx === null) return; var dx = e.clientX - sx, dy = e.clientY - sy; sx = null; if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1); });
    window.addEventListener("pointercancel", function () { sx = null; });
    document.addEventListener("keydown", function (e) { if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.ctrlKey || e.altKey || e.metaKey) return; if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); });
  }
  function playSong(id) {  // 下の一覧から: 今の曲の次に差し込んで流す
    var x = songs.filter(function (s) { return s.id === id; })[0]; if (!x) return;
    q.length = i + 1; Object.keys(dom).forEach(function (n) { if (+n > i) { dom[n].remove(); delete dom[n]; } });
    q.push(x); recent.push(x.key); go(1); $("lp").scrollIntoView({ block: "start" });
  }
  window.SongLoop = { start: start, playSong: playSong, go: go, now: function () { var x = q[i]; return x && !x.intro ? x : null; }, queue: function () { return q; }, player: function () { return player; } };
})();
