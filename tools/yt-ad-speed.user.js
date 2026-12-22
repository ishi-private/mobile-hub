// ==UserScript==
// @name         My Blocker（iPad 版・YouTube 広告の早送り）
// @namespace    mobile-hub
// @version      0.2.1
// @description  YouTube の広告をミュート＋倍速で早送りし、広告中は動きのない覆い（直前の画面かサムネイル）を重ねる。他サイトの埋め込みプレーヤーにも効く
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @run-at       document-start
// @grant        none
// @updateURL    https://ishi-private.github.io/mobile-hub/tools/yt-ad-speed.user.js
// @downloadURL  https://ishi-private.github.io/mobile-hub/tools/yt-ad-speed.user.js
// ==/UserScript==

// iPad の Safari 用（無料アプリ「Userscripts」で動かす）。元は自作の Chrome 拡張 My Blocker の
// content.js の「高速モード」と「広告の覆い」を、拡張の仕組み（background・chrome.debugger・chrome.storage）なしで動くように移したもの。
//  - スキップボタンは押さない: YouTube のスキップボタンは合成クリック（el.click 等）を無視し、本物のクリックを送る
//    chrome.debugger は Safari に無い。代わりに広告をミュート＋16倍速で進め、止まったら終端の少し手前へ1回シークする
//  - 埋め込み（www.youtube.com/embed/…、mobile-hub のカラオケ/ASMR のミニプレーヤー等）でも動く（Userscripts は既定で iframe にも入る）
//  - ライバー画像は出さない（PC 版は background が画像集を読んで照合する。こちらは止め絵かサムネイルと文字だけ）
//  - YouTube のネイティブ関数は上書きしない・ページへ通信を足さない（サムネイルの <img> だけ。YouTube 自身も読む i.ytimg.com）
(function () {
  'use strict';
  if (window.__mbYtIpad) return;
  window.__mbYtIpad = true;

  var POLL_MS = 300;
  var FAST_RATES = [16, 8, 4, 2]; // 上から順に試す（ブラウザが受け付けない倍率は例外になる）
  var STALL_MS = 2000; // currentTime がこの時間進まなければ「止まった」
  var GRACE_MS = 2500; // 広告長/倍率 にこの猶予を足しても終わらなければ終端手前へシーク
  var SEEK_MARGIN_S = 0.3; // 終端ちょうどではなく少し手前へ（ちょうどだと凍る実測が PC 版にある）
  // 倍速が実際に効いているかの見張り。WebKit（Playwright の WebKit 26、2026-12-23 実測）は playbackRate=16 を受け付けて
  // 読み返しても 16 なのに、再生は約1倍速のままだった。この時間たっても実効倍率が SLOW_RATE 未満なら、待たずに終端手前へシークする
  var MEASURE_MS = 900;
  var SLOW_RATE = 3;
  var RESTORE_WATCH_MS = 4000; // 広告後、元のミュート/速度を保ち直す期間（YouTube が自分の保存値で上書きするため）
  // 終端手前へシークしても広告が終わらない（位置が進まない）とき、この時間後に「終端の1秒手前へシークして再生」をもう1回だけ試す（0.2.0〜）
  var SEEK2_AFTER_MS = 2500;
  var SEEK2_MARGIN_S = 1.0;
  // 0.2.1〜: 広告が一時停止のまま進まないときは、ミュートした上で play() を促す（iPad の実ログ 2026-12-23: ミニプレーヤーの1回目のポッドで
  // 広告の video が paused=1 のまま 28 秒。倍速もシークも、再生されていなければ広告は終わらない。2本目で play() したら0.5秒で終わった）
  var PLAY_KICK_MS = 800;   // この間隔で再試行
  var PLAY_KICK_MAX = 8;    // 1本の広告で最大何回
  var DUR_EPS_S = 0.5;      // 長さがこれ未満しか変わらなければ同じ広告（WebKit はシーク後に長さが少し変わり、別の広告と誤判定して止まっていた）
  // 観測ログ（0.2.0〜、利用者の指示「モバイルでスキップに10秒以上かかる。状況を観測して改善」）: 広告ポッド1つごとに、
  // 倍率を受け付けたか・実効倍率・シークした時刻と前後の位置・終わった時刻を、自分の Worker（/mb-ios-log）へ送る。
  // 送るのは広告の動きだけ（動画ID・ページの種類・端末の UA）。ページあたり最大 LOG_MAX 件
  var LOG_URL = 'https://anime-favorites-sync.kazitayoshiki.workers.dev/mb-ios-log';
  var LOG_MAX = 12;
  var VERSION = '0.2.1';
  var CAP_EVERY_TICKS = 3; // 本編の画面を写し取る間隔（≒0.9秒。iPad の負担を抑える）
  var CAP_MAX_W = 960;

  var snap = null; // { muted, rate } 広告中のみ
  var restore = null; // { muted, rate, until }
  var fast = null; // { at, dur, lastT, lastTAt, seeked, rate }
  var cap = null; // { vid, cv: [canvas, canvas], cur, n, lastT }
  var cover = null; // { host, canPop, shown, fs, bg, thumb, key }
  var tick = 0;
  var ep = null; // 観測ログ: { at, vid, ads: [ { at, dur, rate, eff, seek: [ {at, why, from, to} ], end } ], samples }
  var logSent = 0;

  function log(m) { try { console.log('[MB-YT-IPAD] ' + m); } catch (_) {} }

  function findPlayer() {
    return document.querySelector('#movie_player') || document.querySelector('.html5-video-player');
  }
  function isAd(p) {
    return !!p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting'));
  }
  function videoId() {
    var p = location.pathname, m;
    if (p === '/watch') return new URLSearchParams(location.search).get('v');
    m = p.match(/^\/(?:embed|shorts|live)\/([\w-]{6,20})/);
    return m ? m[1] : null;
  }

  function setRate(v, f) {
    while (f.rateIdx < FAST_RATES.length) {
      var r = FAST_RATES[f.rateIdx];
      if (v.playbackRate === r) return;
      try { v.playbackRate = r; if (v.playbackRate === r) return; } catch (_) {}
      f.rateIdx++;
    }
  }

  function restoreStep(v) {
    if (snap) {
      restore = { muted: snap.muted, rate: snap.rate, until: Date.now() + RESTORE_WATCH_MS };
      snap = null;
      fast = null;
      sendEp();
      log('restoring muted=' + restore.muted + ' rate=' + restore.rate);
    }
    if (!restore) return;
    if (Date.now() > restore.until) { restore = null; return; }
    if (!v) return;
    if (v.muted !== restore.muted) v.muted = restore.muted;
    if (v.playbackRate !== restore.rate) { try { v.playbackRate = restore.rate; } catch (_) {} }
  }

  function sendEp() {
    var e = ep; ep = null;
    if (!e || logSent >= LOG_MAX) return;
    var now = Date.now();
    if (fast && fast.ad && fast.ad.end == null) fast.ad.end = now - e.at;
    e.ads.forEach(function (a) { if (a.end == null) a.end = now - e.at; });
    logSent++;
    var rec = { v: VERSION, kind: 'ad', page: window === window.top ? 'top' : 'frame', path: location.pathname.split('/')[1] || '', vid: e.vid, ms: now - e.at,
      ads: e.ads, samples: e.samples, hidden: document.hidden ? 1 : 0, at: e.at };
    log('ad pod done in ' + rec.ms + 'ms ' + JSON.stringify(e.ads));
    try { fetch(LOG_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(rec), keepalive: true, credentials: 'omit' }).catch(function () {}); } catch (_) {}
  }

  // ミュート + 倍速で広告を自然に最後まで進める。早送りが効いていない（止まった／想定時間を過ぎた）ときだけ終端手前へ1回シーク
  function speedStep(p, now) {
    var v = p && p.querySelector('video');
    if (!isAd(p)) { restoreStep(v); return; }
    if (!v) return;
    if (!snap) {
      snap = { muted: v.muted, rate: v.playbackRate };
      restore = null;
      ep = { at: now, vid: videoId(), ads: [], samples: [] };
      log('ad start: snapshot muted=' + v.muted + ' rate=' + v.playbackRate);
    }
    var t = v.currentTime, dur = v.duration;
    // ポッド内で次の広告に替わった（長さが変わった／先頭へ巻き戻った）ら計り直す
    // 長さが分かっていない間（NaN）は NaN !== NaN になるので、「分からない→分からない」は同じ広告とみなす。分からない→分かった も同じ広告
    var durChanged = fast && !(dur === fast.dur || (isNaN(dur) && isNaN(fast.dur)) || isNaN(fast.dur) || (isFinite(dur) && Math.abs(dur - fast.dur) < DUR_EPS_S));
    if (fast && isNaN(fast.dur) && isFinite(dur)) fast.dur = dur;
    if (!fast || durChanged || t < fast.lastT - 1) {
      if (fast && fast.ad) fast.ad.end = now - ep.at;
      fast = { at: now, dur: dur, lastT: t, lastTAt: now, seeked: false, seek2: false, endKick: false, playAt: 0, playN: 0, rateIdx: fast ? fast.rateIdx : 0, t0: null, t0At: 0 };
      if (ep && ep.ads.length < 8) { fast.ad = { at: now - ep.at, dur: isFinite(dur) ? +dur.toFixed(1) : null, seek: [] }; ep.ads.push(fast.ad); }
    }
    if (fast.ad && fast.ad.dur === null && isFinite(dur)) fast.ad.dur = +dur.toFixed(1);
    // 0.6秒ごとの様子（最大60件）: [経過ms, 位置, 倍率, 一時停止, readyState]
    if (ep && tick % 2 === 0 && ep.samples.length < 60) ep.samples.push([now - ep.at, +t.toFixed(2), v.playbackRate, v.paused ? 1 : 0, v.readyState]);
    if (!v.muted) v.muted = true;
    setRate(v, fast);
    if (fast.ad && fast.ad.rate == null) fast.ad.rate = v.playbackRate;
    if (t !== fast.lastT) { fast.lastT = t; fast.lastTAt = now; }
    // 一時停止のままなら再生を促す（ミュート済みなので Safari の自動再生の制限に掛からない）
    if (v.paused && v.readyState >= 2 && fast.playN < PLAY_KICK_MAX && now - fast.playAt > PLAY_KICK_MS) {
      fast.playAt = now; fast.playN++;
      var rec = fast.ad && fast.ad.play !== undefined ? fast.ad.play : (fast.ad ? (fast.ad.play = []) : null);
      var entry = rec && rec.length < 8 ? { at: now - ep.at, t: +t.toFixed(2) } : null;
      if (entry) rec.push(entry);
      try {
        var pp = v.play();
        if (pp && pp.then) pp.then(function () { if (entry) entry.ok = 1; }, function (e) { if (entry) entry.err = String(e && e.name || e).slice(0, 40); });
      } catch (e) { if (entry) entry.err = String(e && e.name || e).slice(0, 40); }
      log('ad paused -> play() #' + fast.playN + ' (t=' + t.toFixed(1) + ')');
    }
    // 終端の手前で止まった（シーク済み・未シークに関わらず）→ 終端1秒手前へ戻して再生を促す（1回だけ）
    if (!fast.endKick && isFinite(dur) && dur > 1 && t >= dur - SEEK_MARGIN_S - 0.2 && now - fast.lastTAt > 1500) {
      fast.endKick = true;
      try { v.currentTime = Math.max(0, dur - SEEK2_MARGIN_S); } catch (_) {}
      try { var pk = v.play(); if (pk && pk.catch) pk.catch(function () {}); } catch (_) {}
      if (fast.ad) fast.ad.seek.push({ at: now - ep.at, why: 'endkick', from: +t.toFixed(2), to: +(dur - SEEK2_MARGIN_S).toFixed(2), paused: v.paused ? 1 : 0, rs: v.readyState });
      log('stuck at end -> endkick (t=' + t.toFixed(1) + '/' + dur.toFixed(1) + ')');
      return;
    }
    // 2段目: 終端手前へシークしたのに位置が進まないまま広告が終わらない → 終端の1秒手前へシークして再生を促す（1回だけ）
    if (fast.seeked && !fast.seek2 && isFinite(dur) && now - fast.seekedAt > SEEK2_AFTER_MS && now - fast.lastTAt > SEEK2_AFTER_MS - 500) {
      fast.seek2 = true;
      try { v.currentTime = Math.max(0, dur - SEEK2_MARGIN_S); } catch (_) {}
      try { var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (_) {}
      if (fast.ad) fast.ad.seek.push({ at: now - ep.at, why: 'seek2', from: +t.toFixed(2), to: +(dur - SEEK2_MARGIN_S).toFixed(2), paused: v.paused ? 1 : 0, rs: v.readyState });
      log('still stuck -> seek2 (t=' + t.toFixed(1) + '/' + dur.toFixed(1) + ')');
      return;
    }
    if (fast.seeked || !isFinite(dur) || dur <= 1 || t >= dur - SEEK_MARGIN_S - 0.2) return;
    // 再生が進み始めた時点から実効倍率を測る（読み込み待ちの時間を含めない）
    if (fast.t0 === null) { if (t > 0 && !v.paused && v.readyState >= 3) { fast.t0 = t; fast.t0At = now; } }
    var eff = fast.t0 !== null && now - fast.t0At >= MEASURE_MS ? (t - fast.t0) / ((now - fast.t0At) / 1000) : null;
    if (eff !== null && fast.ad && fast.ad.eff == null) fast.ad.eff = +eff.toFixed(2);
    var slow = eff !== null && eff < SLOW_RATE;
    var rate = FAST_RATES[Math.min(fast.rateIdx, FAST_RATES.length - 1)];
    var stalled = now - fast.lastTAt > STALL_MS;
    var overdue = now - fast.at > (dur * 1000) / rate + GRACE_MS;
    if (!stalled && !overdue && !slow) return;
    try { v.currentTime = dur - SEEK_MARGIN_S; } catch (_) {}
    fast.seeked = true;
    fast.seekedAt = now;
    if (fast.ad) fast.ad.seek.push({ at: now - ep.at, why: slow ? 'slow' : stalled ? 'stalled' : 'overdue', from: +t.toFixed(2), to: +(dur - SEEK_MARGIN_S).toFixed(2), paused: v.paused ? 1 : 0, rs: v.readyState });
    log((slow ? 'slow(' + ((t - fast.t0) / ((now - fast.t0At) / 1000)).toFixed(1) + 'x)' : stalled ? 'stalled' : 'overdue') + ' -> seek near end (t=' + t.toFixed(1) + '/' + dur.toFixed(1) + ')');
  }

  // ---- 覆い ----
  function capture(p) {
    if (document.hidden || !p || isAd(p) || tick % CAP_EVERY_TICKS !== 0) return;
    var vid = videoId();
    var v = p.querySelector('video');
    if (!vid || !v || v.readyState < 2 || !v.videoWidth || !(v.currentTime > 0)) return;
    if (!cap || cap.vid !== vid) cap = { vid: vid, cv: [document.createElement('canvas'), document.createElement('canvas')], cur: 0, n: 0, lastT: -1 };
    if (v.paused && v.currentTime === cap.lastT) return;
    var w = Math.min(CAP_MAX_W, v.videoWidth), h = Math.round(v.videoHeight * (w / v.videoWidth));
    var next = cap.cv[1 - cap.cur];
    if (next.width !== w || next.height !== h) { next.width = w; next.height = h; }
    try { next.getContext('2d').drawImage(v, 0, 0, w, h); } catch (_) { return; }
    cap.cur = 1 - cap.cur;
    cap.n++;
    cap.lastT = v.currentTime;
  }

  // 1つ前に写した画面（広告に切り替わる瞬間の映像を拾わないよう、最新の1枚は使わない）
  function frame() {
    if (!cap || cap.vid !== videoId() || cap.n === 0) return null;
    return cap.n >= 2 ? cap.cv[1 - cap.cur] : cap.cv[cap.cur];
  }

  function build() {
    var host = document.createElement('div');
    host.setAttribute('data-mb-yt-cover', '');
    var canPop = typeof host.showPopover === 'function';
    if (canPop) host.setAttribute('popover', 'manual');
    host.style.cssText = 'position:fixed;inset:auto;margin:0;padding:0;border:0;overflow:hidden;pointer-events:none;' +
      'background:#0f0f0f;color:#f1f1f1;z-index:2147483647;display:none;box-sizing:border-box;';
    var root = host.attachShadow({ mode: 'closed' });
    var bg = document.createElement('canvas');
    bg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;filter:brightness(.45);display:none;';
    var thumb = document.createElement('img');
    thumb.alt = '';
    thumb.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;filter:brightness(.45);display:none;';
    var box = document.createElement('div');
    box.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;' +
      'font-family:"YouTube Sans","Roboto","Hiragino Sans","Noto Sans JP",sans-serif;user-select:none;-webkit-user-select:none;text-shadow:0 1px 4px rgba(0,0,0,.8);';
    var title = document.createElement('div');
    title.textContent = '⏩ 広告を早送り中…';
    title.style.cssText = 'font-size:20px;font-weight:600;letter-spacing:.05em;';
    var sub = document.createElement('div');
    sub.textContent = 'My Blocker（iPad）';
    sub.style.cssText = 'font-size:12px;opacity:.55;';
    box.append(title, sub);
    root.append(bg, thumb, box);
    document.documentElement.appendChild(host);
    return { host: host, canPop: canPop, shown: false, fs: null, bg: bg, thumb: thumb, key: null };
  }

  function render() {
    var c = cover, f = frame(), vid = videoId();
    var key = f ? 'frame' : vid ? 'thumb:' + vid : 'none';
    if (key === c.key) return;
    c.key = key;
    c.bg.style.display = 'none';
    c.thumb.style.display = 'none';
    if (f) {
      c.bg.width = f.width; c.bg.height = f.height;
      try { c.bg.getContext('2d').drawImage(f, 0, 0); c.bg.style.display = 'block'; } catch (_) {}
    } else if (vid) {
      // 動画の前の広告（まだ本編を写していない）: サムネイル。hqdefault は全動画にある
      c.thumb.onload = function () { c.thumb.style.display = 'block'; };
      c.thumb.src = 'https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg';
    }
  }

  function hide() {
    if (!cover || !cover.shown) return;
    cover.shown = false;
    cover.key = null;
    cover.host.style.display = 'none';
    if (cover.canPop) { try { cover.host.hidePopover(); } catch (_) {} }
  }

  function coverStep(p) {
    capture(p);
    if (!p || !isAd(p) || document.hidden) { hide(); return; }
    if (!cover || !cover.host.isConnected) cover = build();
    var c = cover, r = p.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) { hide(); return; }
    var s = c.host.style;
    s.left = r.left + 'px'; s.top = r.top + 'px'; s.width = r.width + 'px'; s.height = r.height + 'px';
    var fs = document.fullscreenElement || document.webkitFullscreenElement || null;
    if (c.shown && fs !== c.fs && c.canPop) { try { c.host.hidePopover(); } catch (_) {} c.shown = false; }
    render();
    if (!c.shown) {
      s.display = 'block';
      if (c.canPop) { try { c.host.showPopover(); } catch (_) {} }
      else if (fs && c.host.parentNode !== fs) fs.appendChild(c.host);
      else if (!fs && c.host.parentNode !== document.documentElement) document.documentElement.appendChild(c.host);
      c.shown = true;
      c.fs = fs;
    }
  }

  function onTick() {
    tick++;
    var p = findPlayer();
    var now = Date.now();
    try { speedStep(p, now); } catch (e) { log('speed error ' + e); }
    try { coverStep(p); } catch (e) { log('cover error ' + e); }
  }

  setInterval(onTick, POLL_MS);
  log('started (' + (window === window.top ? 'top' : 'frame') + ' ' + location.pathname + ')');
})();
