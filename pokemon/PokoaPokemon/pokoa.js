/* ぽこあポケモン ポータル共通スクリプト
   - 進捗・やることリストの保存。localStorage（端末内）＋サーバー（Cloudflare Worker＋KV、cloud-sync/worker.js）
     2026-12-14: 公開版で0%に戻る（端末の保存が消える）との報告を受け、サーバー同期を追加。
     読み込み時にサーバーから取得 → 新しい方を採用。変更は少し待ってまとめてサーバーへ保存。
     タブに戻ったとき・オンラインに戻ったときも取り直す。サーバーに届かない間は端末内だけに保存し、次の機会に送る。
   - ストーリー進捗の計算（index.html と todo.html の両方で使う）
   使い方: data/story-data.js（必要なら data/todo-data.js）の後に読み込む。
   ページ内に id="pko-sync" の要素があれば同期状態を表示する（押すと今すぐ同期）。 */
(function () {
  "use strict";
  var KEY = "pokoa-pokemon-v1";
  var SYNC_URL = window.POKOA_SYNC_URL || "https://pokoa-progress-sync.kazitayoshiki.workers.dev";
  var listeners = [];

  function blank() {
    return {
      version: 1,
      story: { checks: {}, counts: {}, settings: { dlc1: true, dlc2: true } },
      todo: { checks: {}, custom: {}, daily: { day: "", checks: {} }, memo: "" },
      factory: { plan: {}, checks: {} },   // 自動化施設プラン（factory.html）: plan[施設id][島id] = plan|build|run
      updatedAt: null
    };
  }
  function normalize(s) {
    var b = blank();
    if (!s || typeof s !== "object") return b;
    s.story = Object.assign(b.story, s.story || {});
    s.story.settings = Object.assign(blank().story.settings, s.story.settings || {});
    s.todo = Object.assign(b.todo, s.todo || {});
    s.todo.daily = Object.assign({ day: "", checks: {} }, s.todo.daily || {});
    s.factory = Object.assign({ plan: {}, checks: {} }, s.factory || {});
    s.version = 1;
    return s;
  }
  function load() {
    try { return normalize(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return blank(); }
  }

  var state = load();

  function writeLocal() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 容量超過・プライベートモード等は黙って続行 */ }
  }
  function notify() { listeners.forEach(function (fn) { fn(); }); }

  function save() {
    state.updatedAt = new Date().toISOString();
    writeLocal();
    schedulePush();
  }
  // 別タブで更新されたら読み直す（ダッシュボードとやることリストを並べて開いた場合）
  window.addEventListener("storage", function (ev) {
    if (ev.key !== KEY) return;
    state = load();
    notify();
  });

  /* ── サーバー同期 ── */
  var sync = { status: "idle", lastAt: null, error: "" };
  var pushTimer = null, pulling = false, pushing = false, dirty = false;

  function setStatus(st, err) {
    sync.status = st; sync.error = err || "";
    if (st === "synced") sync.lastAt = new Date();
    renderSync();
  }
  function renderSync() {
    var el = document.getElementById("pko-sync");
    if (!el) return;
    var t = { idle: "☁ 同期の準備中…", pulling: "☁ 読み込み中…", pushing: "☁ 保存中…",
      synced: "☁ サーバーに保存済み" + (sync.lastAt ? " " + pad(sync.lastAt.getHours()) + ":" + pad(sync.lastAt.getMinutes()) : ""),
      empty: "☁ サーバー接続OK（記録はまだありません）",
      error: "⚠ サーバー未保存（この端末には保存済み）" }[sync.status];
    el.textContent = t;
    el.className = "pko-sync is-" + (sync.status === "empty" ? "synced" : sync.status);
    el.title = sync.status === "error" ? "サーバーに届きませんでした: " + sync.error + "。押すと再送します" : "押すと今すぐサーバーと同期します";
  }

  function request(method, path, body) {
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 8000) : null;
    return fetch(SYNC_URL + path, {
      method: method, cache: "no-store", body: body, keepalive: method === "PUT" && body && body.length < 60000,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }, function (e) { if (timer) clearTimeout(timer); throw e; });
  }

  // 中身があるか（チェック・数値・追加項目・メモ・工場プランのどれか）
  function hasData(s) {
    function n(o) { return o ? Object.keys(o).length : 0; }
    var custom = 0; Object.keys(s.todo.custom || {}).forEach(function (k) { custom += (s.todo.custom[k] || []).length; });
    return !!(n(s.story.checks) || n(s.story.counts) || n(s.todo.checks) || custom || n(s.todo.daily.checks) ||
      (s.todo.memo || "").trim() || n(s.factory.plan) || n(s.factory.checks));
  }
  // サーバーにデータがあると分かっているか。分からない間は、空の状態（新しい端末で日付だけ更新した等）を送らない。
  // 送ると「空・時刻だけ新しい」状態が、別の端末に残っている進捗を上書きしてしまうため
  var remoteKnown = false;

  // サーバーの内容を取得し、新しい方を採用する
  function pull() {
    if (pulling || pushing || pushTimer) return Promise.resolve();
    pulling = true; setStatus("pulling");
    var base = state.updatedAt;   // 取得開始時点の端末の更新時刻
    return request("GET", "/state").then(function (remote) {
      pulling = false;
      if (remote && remote.empty) {
        remoteKnown = false;
        if (state.updatedAt && hasData(state)) return push();   // サーバーが空で端末にデータあり → 送る
        setStatus("empty"); return;
      }
      remoteKnown = true;
      var r = remote && remote.updatedAt, l = state.updatedAt;
      var savedAtR = remote.savedAt; delete remote.savedAt;
      var remoteState = normalize(remote);
      if (!hasData(remoteState) && hasData(state)) {
        return push();                          // サーバー側が空っぽ（中身なし）なら、時刻が新しくても端末の進捗を優先して送る
      }
      remote.savedAt = savedAtR;
      if (!l || (r && r > (base || ""))) {
        // サーバーの方が新しい（端末の保存が消えた／別の端末で更新された）→ サーバーを採用
        var savedAt = remote.savedAt; delete remote.savedAt;
        if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }   // 読み込み前の自動更新（日付の切り替え等）は送らない
        dirty = false;
        state = normalize(remote); writeLocal();
        setStatus("synced"); notify();
        if (savedAt) sync.lastAt = new Date(savedAt);
      } else if (r && l > r) {
        return push();                          // 端末の方が新しい → 送る
      } else {
        setStatus("synced");
      }
    }).catch(function (e) { pulling = false; setStatus("error", e.message || String(e)); });
  }

  function schedulePush() {
    dirty = true;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { pushTimer = null; push(); }, 800);
  }
  function push() {
    if (pushing) { dirty = true; return Promise.resolve(); }
    if (!state.updatedAt) return Promise.resolve();
    if (!remoteKnown && !hasData(state)) { dirty = false; setStatus("empty"); return Promise.resolve(); }
    pushing = true; dirty = false; setStatus("pushing");
    return request("PUT", "/state", JSON.stringify(state)).then(function () {
      pushing = false; remoteKnown = true; setStatus("synced");
      if (dirty) return push();
    }).catch(function (e) { pushing = false; dirty = true; setStatus("error", e.message || String(e)); });
  }
  function flush() {
    if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
    if (dirty) push();
  }

  // 他の端末での更新を拾う: タブに戻った時・オンライン復帰時
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") { if (dirty) flush(); else pull(); }
    else flush();   // 閉じる・切り替える前に送っておく
  });
  window.addEventListener("pagehide", flush);
  window.addEventListener("online", function () { if (dirty) flush(); else pull(); });
  document.addEventListener("click", function (ev) {
    if (ev.target.closest && ev.target.closest("#pko-sync")) { if (dirty) flush(); else pull(); }
  });

  function listBackups() { return request("GET", "/backups"); }
  function restoreBackup(date) {
    return request("GET", "/backups/" + date).then(function (data) {
      delete data.savedAt;
      state = normalize(data); save(); notify();
    });
  }

  /* ── ストーリー進捗 ── */
  var STORY = window.POKOA_STORY_DATA || { sections: [] };

  function stepObj(step) { return typeof step === "string" ? { t: step } : step; }
  function stepKey(sec, ci, si) { return sec.id + "." + ci + "." + si; }

  // 1手順=1単位。数値項目は「値/上限」の割合を1単位として数える
  function stepValue(sec, ci, si) {
    var st = stepObj(sec.chapters[ci].steps[si]);
    var k = stepKey(sec, ci, si);
    if (st.max) {
      var v = Number(state.story.counts[k]) || 0;
      return Math.max(0, Math.min(v, st.max)) / st.max;
    }
    return state.story.checks[k] ? 1 : 0;
  }

  function sectionProgress(sec) {
    var done = 0, units = 0, complete = 0, next = null, chapters = [];
    sec.chapters.forEach(function (ch, ci) {
      var cDone = 0;
      ch.steps.forEach(function (_, si) {
        var v = stepValue(sec, ci, si);
        done += v; units += 1; cDone += v;
        if (v >= 1) complete += 1;
        else if (!next) next = { ci: ci, si: si, step: stepObj(ch.steps[si]), chapter: ch.title };
      });
      chapters.push({ done: cDone, units: ch.steps.length, complete: cDone >= ch.steps.length });
    });
    var pct = units ? (done / units) * 100 : 0;
    return {
      pct: pct, done: done, units: units, complete: complete, next: next, chapters: chapters,
      chaptersDone: chapters.filter(function (c) { return c.complete; }).length,
      status: pct >= 100 ? "clear" : (done > 0 ? "active" : "todo")
    };
  }

  function included(sec) {
    if (sec.id === "dlc1") return !!state.story.settings.dlc1;
    if (sec.id === "dlc2") return !!state.story.settings.dlc2;
    return true;
  }

  // セクションごとの%を平均（各セクション同じ重み）。groups で絞り込み可
  function average(filterFn) {
    var list = STORY.sections.filter(function (s) { return included(s) && (!filterFn || filterFn(s)); });
    if (!list.length) return null;
    var sum = list.reduce(function (a, s) { return a + sectionProgress(s).pct; }, 0);
    return { pct: sum / list.length, count: list.length };
  }

  // 本編の流れで「次にやること」を1つ選ぶ: 進行中のセクションを優先し、なければ最初の未完了セクション
  function nextOverall() {
    var secs = STORY.sections.filter(included);
    var cand = null;
    secs.forEach(function (s) {
      var p = sectionProgress(s);
      if (!p.next) return;
      if (!cand) cand = { sec: s, p: p };
      else if (cand.p.status === "todo" && p.status === "active") cand = { sec: s, p: p };
    });
    return cand;
  }

  /* ── 書き出し・読み込み ── */
  function exportJson() {
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    var d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = "pokoa-progress-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function importJson(file, done) {
    var r = new FileReader();
    r.onload = function () {
      try {
        var obj = JSON.parse(r.result);
        if (!obj || !obj.story || !obj.todo) throw new Error("形式が違います");
        state = normalize(obj); save();
        listeners.forEach(function (fn) { fn(); });
        done(null);
      } catch (e) { done(e); }
    };
    r.readAsText(file);
  }
  function resetAll() { state = blank(); save(); listeners.forEach(function (fn) { fn(); }); }

  /* ── 小物 ── */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function fmtPct(p) {
    if (p == null) return "—";
    if (p >= 100) return "100%";
    if (p > 0 && p < 1) return "<1%";
    return Math.floor(p) + "%";
  }
  function fmtDateTime(iso) {
    if (!iso) return "未保存";
    var d = new Date(iso);
    return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  var STATUS_LABEL = { todo: "○ 未着手", active: "▶ 進行中", clear: "✔ クリア" };

  window.Pokoa = {
    get state() { return state; },
    save: save,
    onChange: function (fn) { listeners.push(fn); },
    STORY: STORY,
    stepObj: stepObj, stepKey: stepKey, stepValue: stepValue,
    sectionProgress: sectionProgress, included: included, average: average, nextOverall: nextOverall,
    exportJson: exportJson, importJson: importJson, resetAll: resetAll,
    sync: sync, pull: pull, listBackups: listBackups, restoreBackup: restoreBackup,
    pad: pad, fmtPct: fmtPct, fmtDateTime: fmtDateTime, esc: esc, STATUS_LABEL: STATUS_LABEL
  };

  // 読み込み直後にサーバーから取得（ページ側の描画は先に端末の内容で行い、取得後に onChange で描き直す）
  renderSync();
  pull();
})();
