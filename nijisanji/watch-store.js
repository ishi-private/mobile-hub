/**
 * 視聴履歴（2026-12-23）。mobile-hub のミニプレーヤー・「YouTube で開く」・カードの ✓ と、PC の Chrome（yt-memo 拡張）の
 * 再生位置を、クラウド（Worker の /watch）の1か所にまとめる。
 *
 * - 合言葉（Worker の secret WATCH_KEY）が要る。各端末で1回入力し、その端末の localStorage（nj-watch-key）に保存する。
 *   公開ページのコードには書かない。合言葉が無い端末では何も記録せず、表示もしない
 * - 記録はまず端末の待ち行列（nj-watch-queue）に入れ、20秒ごと・ページを離れるときにまとめて送る（届かなければ次に送り直す）
 * - 読み込んだ履歴は端末にも控える（nj-watch-cache）。次に開いたときはまず控えで表示し、クラウドの最新で描き直す
 * - 状態: 視聴済み = 手で ✓ にした、または見た一番先の位置が長さの 90% 以上。途中 = 30秒以上見た、または YouTube で開いた。それ以外は未視聴
 *
 * 使い方: NijiWatch.state(id) → {st: "none"|"part"|"done", pct, pos, opened}
 *         NijiWatch.progress(id, 秒, 長さ) / NijiWatch.open(id) / NijiWatch.mark(id, true|false) / NijiWatch.onChange(fn)
 *         NijiWatch.bar(el) … 「視聴履歴」の状態と合言葉の入力欄を el の中に作る
 */
(function () {
  var BASE = "https://anime-favorites-sync.kazitayoshiki.workers.dev";
  var KEY_LS = "nj-watch-key", CACHE_LS = "nj-watch-cache", QUEUE_LS = "nj-watch-queue";
  var DONE_RATIO = 0.9, PART_MIN_S = 30, FLUSH_MS = 20000;
  var SRC = /iPad|iPhone|Android|Mobile/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)) ? "hub-m" : "hub-pc";
  function ls(k, d) { try { var x = localStorage.getItem(k); return x == null ? d : JSON.parse(x); } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var key = ""; try { key = localStorage.getItem(KEY_LS) || ""; } catch (e) {}
  var v = (ls(CACHE_LS, {}) || {}).v || {};
  var queue = ls(QUEUE_LS, []) || [];
  var subs = [], status = key ? "loading" : "nokey", sending = false;

  function emit() { subs.forEach(function (f) { try { f(); } catch (e) {} }); }
  function post(body, timeout) {
    var ac = typeof AbortController === "function" ? new AbortController() : null;
    var to = ac ? setTimeout(function () { ac.abort(); }, timeout || 8000) : 0;
    return fetch(BASE + "/watch", { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body), cache: "no-store", signal: ac ? ac.signal : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.ok) throw new Error(j.error || "HTTP " + r.status); return j; }); })
      .finally(function () { clearTimeout(to); });
  }
  // Worker と同じ規則で端末の表示にもすぐ反映する
  function apply(ev) {
    var e = v[ev.id] || { p: 0, m: 0, d: 0 };
    if (ev.k === "p") { if (ev.at >= (e.t || 0)) e.p = Math.round(ev.p); e.m = Math.max(e.m || 0, Math.round(ev.p)); if (ev.d) e.d = Math.round(ev.d); }
    else if (ev.k === "o") e.o = ev.at;
    else if (ev.k === "w") { if (ev.w === 0) { delete v[ev.id]; return; } e.w = 1; }
    e.t = Math.max(e.t || 0, ev.at); e.s = ev.s; v[ev.id] = e;
  }
  function saveLocal() { lsSet(CACHE_LS, { v: v, at: Date.now() }); lsSet(QUEUE_LS, queue); }
  function load() {
    if (!key) { status = "nokey"; emit(); return Promise.resolve(); }
    return post({ key: key, op: "get" }).then(function (j) {
      v = j.v || {};
      queue.forEach(apply);  // まだ送れていない分を上に重ねる
      status = "ok"; saveLocal(); emit();
    }).catch(function (e) { status = /bad key/.test(e.message) ? "badkey" : "offline"; emit(); });
  }
  function flush(leaving) {
    if (!key || !queue.length || sending || status === "badkey") return;
    var evs = queue.slice(0, 200), body = JSON.stringify({ key: key, op: "push", events: evs });
    if (leaving && navigator.sendBeacon) {
      if (navigator.sendBeacon(BASE + "/watch", new Blob([body], { type: "text/plain" }))) { queue = queue.slice(evs.length); lsSet(QUEUE_LS, queue); }
      return;
    }
    sending = true;
    post({ key: key, op: "push", events: evs }).then(function () {
      queue = queue.slice(evs.length); lsSet(QUEUE_LS, queue);
      if (status !== "ok") { status = "ok"; emit(); }
    }).catch(function (e) { if (/bad key/.test(e.message)) { status = "badkey"; emit(); } }).finally(function () { sending = false; });
  }
  function add(ev) {
    if (!key || !/^[\w-]{11}$/.test(ev.id)) return;
    ev.at = Date.now(); ev.s = SRC;
    // 同じ動画の再生位置は、待ち行列の最後の1件を置き換える（一番先の位置は控えておく）
    var last = queue[queue.length - 1];
    if (ev.k === "p" && last && last.k === "p" && last.id === ev.id) {
      if (last.p > ev.p) queue.splice(queue.length - 1, 0, { id: ev.id, k: "p", p: last.p, d: last.d, at: last.at, s: last.s });
      queue[queue.length - 1] = ev;
    } else queue.push(ev);
    if (queue.length > 600) queue = queue.slice(-600);
    apply(ev); saveLocal(); emit();
  }

  function state(id) {
    var e = v[id];
    if (!e) return { st: "none", pct: null, pos: 0, opened: false };
    var done = e.w === 1 || (e.d > 0 && e.m >= e.d * DONE_RATIO);
    var part = !done && (e.m >= PART_MIN_S || !!e.o);
    return { st: done ? "done" : part ? "part" : "none", pct: e.d ? Math.min(100, Math.round(e.m / e.d * 100)) : null, pos: e.p || 0, opened: !!e.o, manual: e.w === 1 };
  }

  // 「視聴履歴」の状態と合言葉の入力欄
  function bar(el) {
    function draw() {
      var msg = { nokey: "視聴履歴: 未設定（合言葉を入れると、見た配信に印が付きます）", loading: "視聴履歴: 読み込み中…", ok: "視聴履歴: 同期中（" + Object.keys(v).length + " 件）",
        offline: "視聴履歴: クラウドに接続できません（この端末の控えで表示中）", badkey: "視聴履歴: 合言葉が違います" }[status];
      el.innerHTML = '<span class="wb-msg">' + msg + "</span>" +
        (status === "nokey" || status === "badkey" ? '<form class="wb-form"><input type="password" name="k" placeholder="合言葉" autocomplete="off"><button>設定</button></form>'
          : '<button type="button" class="wb-clear">合言葉を消す</button>');
      var f = el.querySelector("form");
      if (f) f.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var k = f.k.value.trim(); if (!k) return;
        f.querySelector("button").disabled = true;
        post({ key: k, op: "get" }).then(function () {
          key = k; try { localStorage.setItem(KEY_LS, k); } catch (e) {}
          status = "loading"; emit(); return load();
        }).catch(function (e) { status = /bad key/.test(e.message) ? "badkey" : "offline"; emit(); });
      });
      var c = el.querySelector(".wb-clear");
      if (c) c.addEventListener("click", function () { key = ""; try { localStorage.removeItem(KEY_LS); } catch (e) {} v = {}; queue = []; saveLocal(); status = "nokey"; emit(); });
    }
    subs.push(draw); draw();
  }

  // YouTube へのリンクを普通に開いた（ミニプレーヤーで再生するリンクは除く）＝アプリ・別タブで見る → 「途中」として記録
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href*="youtube.com/watch?v="]'); if (!a) return;
    setTimeout(function () {
      if (e.defaultPrevented) return;
      var m = a.href.match(/[?&]v=([\w-]{11})/); if (m) { add({ id: m[1], k: "o" }); flush(true); }
    }, 0);
  });
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") flush(true); else load(); });
  window.addEventListener("pagehide", function () { flush(true); });
  setInterval(function () { flush(false); }, FLUSH_MS);

  window.NijiWatch = {
    state: state,
    has: function () { return !!key; },
    status: function () { return status; },
    progress: function (id, p, d) { if (isFinite(p) && p >= 1) add({ id: id, k: "p", p: p, d: isFinite(d) && d > 0 ? d : 0 }); },
    open: function (id) { add({ id: id, k: "o" }); },
    mark: function (id, done) { add({ id: id, k: "w", w: done ? 1 : 0 }); flush(false); },
    flush: flush,
    onChange: function (f) { subs.push(f); },
    bar: bar,
    load: load,
  };
  load();
})();
