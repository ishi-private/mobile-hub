/* ミニプレイヤー（2026-12-23 ユーザー指示）: 推しの歌動画を画面の右下で流す。mobile-hub トップと nijisanji/songs.html が使う。
   曲 = data/nijisanji-songs.js（scrape/15）。好きな曲（★）と外した曲は整理データ part=gallery の songFav {動画ID: true|false}・songOff {動画ID: true}。
     songFav に無い曲は、データ側の defaultFav（最初から★の曲）に入っていれば★。
   トップでは開いたときに★の曲からランダムに1曲流し、終わったら次の曲へ。「すべて」に切り替えると推しの歌動画すべてから選ぶ。
   ブラウザは操作前の音つき自動再生を止めることがある。止められたら「タップで再生」を出し、画面のどこかを最初に押したときに流す。
   ✕ で閉じると 🎵 ボタンだけになり、次に開いたときも閉じたまま（localStorage hub-player-off）。
   使い方: HubPlayer.start({auto: true}) / HubPlayer.play(動画ID) / HubPlayer.random() / HubPlayer.isFav(id) / HubPlayer.toggleFav(id) / HubPlayer.onChange(fn) */
(function () {
  var DATA = window.NIJISANJI_SONGS, C = window.NijiCuration;
  if (!DATA) return;
  var LS = { off: "hub-player-off", pool: "hub-player-pool", last: "hub-player-last" };
  function get(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 無視 */ } }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var byId = {}, cur = null, listeners = [], now = null, player = null, recent = [], errs = 0, armed = null, timer = 0, el, fab;
  DATA.songs.forEach(function (s) { byId[s.id] = s; });
  var defs = {}; (DATA.defaultFav || []).forEach(function (id) { defs[id] = 1; });

  function data() { return (cur && cur.data) || {}; }
  function isFav(id) { var f = data().songFav || {}; return id in f ? !!f[id] : !!defs[id]; }
  function isOff(id) { return !!(data().songOff || {})[id]; }
  function change(fn) {
    if (!C) return Promise.reject(new Error("保存の部品が読めない"));
    return C.update("gallery", fn, cur || undefined).then(function (r) { cur = { data: r.data, rev: r.rev }; notify(); return r; });
  }
  function toggleFav(id) { var v = !isFav(id); return change(function (d) { d.songFav = d.songFav || {}; d.songFav[id] = v; }); }
  function toggleOff(id) { var v = !isOff(id); return change(function (d) { d.songOff = d.songOff || {}; if (v) d.songOff[id] = true; else delete d.songOff[id]; }); }
  function notify() { paint(); listeners.forEach(function (f) { f(); }); }
  var ready = (C ? C.load("gallery") : Promise.resolve({ data: {}, rev: "" })).then(function (r) { cur = r; }).catch(function () { cur = null; });

  var css = document.createElement("style");
  css.textContent = [
    "#hub-player{position:fixed;right:24px;bottom:20px;width:320px;z-index:50;background:rgba(18,18,28,.94);color:#f4f4f8;border:1px solid rgba(255,255,255,.18);border-radius:14px;overflow:hidden;box-shadow:0 8px 28px rgba(0,0,0,.5);font-size:.78rem}",
    "#hub-player[hidden],#hub-player-fab[hidden],#hub-player .hint[hidden]{display:none}",
    "#hub-player .v{position:relative;aspect-ratio:16/9;background:#000}#hub-player iframe{width:100%;height:100%;border:0;display:block}",
    "#hub-player .hint{position:absolute;left:0;right:0;bottom:0;text-align:center;background:rgba(0,0,0,.72);padding:5px;pointer-events:none}",
    "#hub-player .t{display:block;padding:7px 10px 0;color:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    "#hub-player .b{display:flex;gap:6px;padding:7px 10px 9px;align-items:center}",
    "#hub-player button,#hub-player-fab{font:inherit;color:#fff;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.22);border-radius:999px;padding:5px 10px;cursor:pointer;white-space:nowrap}",
    "#hub-player button[aria-pressed=true]{color:#ffd479;border-color:#ffd479}#hub-player .x{margin-left:auto}",
    "#hub-player-fab{position:fixed;right:16px;bottom:16px;z-index:50;background:rgba(18,18,28,.92);padding:10px 14px;font-size:.82rem}",
    "@media (max-width:999px){#hub-player{right:8px;bottom:8px;width:250px}#hub-player button{padding:5px 8px}body.hub-player-open{padding-bottom:240px!important}}"
  ].join("\n");
  document.head.appendChild(css);

  function build() {
    if (el) return;
    el = document.createElement("section"); el.id = "hub-player"; el.hidden = true; el.setAttribute("aria-label", "ミニプレイヤー");
    el.innerHTML = '<div class="v"><div id="hub-player-frame"></div><div class="hint" hidden>▶ 画面をタップすると流れます</div></div><a class="t" target="_blank" rel="noopener"></a>' +
      '<div class="b"><button type="button" data-a="next">⏭ 次の曲</button><button type="button" data-a="fav"></button><button type="button" data-a="pool"></button><button type="button" class="x" data-a="close" aria-label="プレイヤーを閉じる">✕</button></div>';
    fab = document.createElement("button"); fab.type = "button"; fab.id = "hub-player-fab"; fab.hidden = true; fab.textContent = "🎵 曲を流す";
    document.body.appendChild(el); document.body.appendChild(fab);
    fab.addEventListener("click", function () { set(LS.off, ""); random(); });
    el.addEventListener("click", function (e) {
      var b = e.target.closest("[data-a]"); if (!b) return;
      if (b.dataset.a === "next") random();
      if (b.dataset.a === "close") close();
      if (b.dataset.a === "fav" && now) { b.disabled = true; toggleFav(now.id).catch(function () { /* 表示は変えない */ }).then(function () { b.disabled = false; }); }
      if (b.dataset.a === "pool") { set(LS.pool, all() ? "" : "all"); paint(); random(); }
    });
  }
  function all() { return get(LS.pool) === "all"; }
  function pool() {
    var ok = DATA.songs.filter(function (s) { return !isOff(s.id); });
    if (all()) return ok;
    var fav = ok.filter(function (s) { return isFav(s.id); });
    return fav.length ? fav : ok;
  }
  function paint() {
    if (!el || !now) return;
    var t = el.querySelector(".t"); t.textContent = "♪ " + now.title; t.title = now.title; t.href = "https://www.youtube.com/watch?v=" + now.id;
    var f = el.querySelector("[data-a=fav]"), on = isFav(now.id); f.textContent = on ? "★ 好き" : "☆ 好き"; f.setAttribute("aria-pressed", String(on));
    var p = el.querySelector("[data-a=pool]"); p.textContent = all() ? "すべて" : "★だけ"; p.title = "流す曲: " + (all() ? "推しの歌動画すべて" : "★を付けた曲だけ") + "（押すと切り替え）";
  }
  function random() {
    var p = pool(); if (!p.length) return;
    var skip = recent.slice(-Math.min(recent.length, Math.floor(p.length / 2))), last = recent.length ? recent[recent.length - 1] : get(LS.last);
    var c = p.filter(function (s) { return skip.indexOf(s.id) < 0 && s.id !== last; }); if (!c.length) c = p;
    play(c[Math.floor(Math.random() * c.length)].id);
  }
  var api;
  function ytApi() {
    return api = api || new Promise(function (ok) {
      if (window.YT && window.YT.Player) return ok();
      var old = window.onYouTubeIframeAPIReady; window.onYouTubeIframeAPIReady = function () { if (old) old(); ok(); };
      var s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; document.head.appendChild(s);
    });
  }
  function disarm() { clearInterval(timer); if (armed) { document.removeEventListener("click", armed, true); armed = null; } if (el) el.querySelector(".hint").hidden = true; }
  // 流れているか。曲の前の広告中は状態が -1 のまま時間だけ進む（2026-12-23 公開版で確認）ので、時間も見る
  function started() {
    if (!player || !player.getPlayerState) return false;
    return player.getPlayerState() === 1 || (player.getCurrentTime && player.getCurrentTime() > 0.2);
  }
  function watchStart() {  // 自動再生が止められたら案内を出し、最初のタップで流す。遅れて始まったら案内を消す
    disarm();
    var n = 0;
    timer = setInterval(function () {
      if (started()) { disarm(); return; }
      if (++n < 9 || armed || (player.getPlayerState && player.getPlayerState() === 3)) return;  // 4.5秒待っても始まらない
      el.querySelector(".hint").hidden = false;
      armed = function (e) { if (e.target.closest && e.target.closest("[data-a]")) { disarm(); return; } document.removeEventListener("click", armed, true); if (player && player.playVideo) player.playVideo(); };
      document.addEventListener("click", armed, true);
    }, 500);
  }
  function play(id) {
    if (!byId[id]) return;
    build(); now = byId[id]; recent.push(id); set(LS.last, id); el.hidden = false; fab.hidden = true;
    document.body.classList.add("hub-player-open"); document.documentElement.classList.add("has-player"); paint();
    if (player && player.loadVideoById) { player.loadVideoById(id); watchStart(); return; }
    if (player) return;  // 準備中。準備ができたら now を流す
    player = {};
    ytApi().then(function () {
      player = new window.YT.Player("hub-player-frame", {
        videoId: now.id, host: "https://www.youtube.com", playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
        events: {
          onReady: function (e) { if (now.id !== id) e.target.loadVideoById(now.id); else e.target.playVideo(); watchStart(); },
          onStateChange: function (e) { if (e.data === 1) { errs = 0; disarm(); } if (e.data === 0 && !el.hidden) random(); },
          onError: function () { if (++errs <= 5 && !el.hidden) random(); }  // 埋め込み不可・削除済みは次の曲へ
        }
      });
    });
  }
  function close() {
    disarm(); set(LS.off, "1"); if (player && player.stopVideo) player.stopVideo();
    el.hidden = true; fab.hidden = false; document.body.classList.remove("hub-player-open"); document.documentElement.classList.remove("has-player");
  }
  function start(o) {
    build();
    return ready.then(function () { if (now) return; if (o && o.auto && !get(LS.off)) random(); else fab.hidden = false; });
  }
  window.HubPlayer = { start: start, play: play, random: random, ready: ready, isFav: isFav, isOff: isOff, toggleFav: toggleFav, toggleOff: toggleOff, onChange: function (f) { listeners.push(f); }, now: function () { return now; } };
})();
