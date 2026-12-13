/* ぽこあポケモン ポータル共通スクリプト
   - 進捗・やることリストの保存（localStorage。ブラウザ・端末ごとに別。PC⇔スマホの移行は書き出し/読み込みで行う）
   - ストーリー進捗の計算（index.html と todo.html の両方で使う）
   使い方: data/story-data.js（必要なら data/todo-data.js）の後に読み込む */
(function () {
  "use strict";
  var KEY = "pokoa-pokemon-v1";
  var listeners = [];

  function blank() {
    return {
      version: 1,
      story: { checks: {}, counts: {}, settings: { dlc1: true, dlc2: true } },
      todo: { checks: {}, custom: {}, daily: { day: "", checks: {} }, memo: "" },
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
    s.version = 1;
    return s;
  }
  function load() {
    try { return normalize(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return blank(); }
  }

  var state = load();

  function save() {
    state.updatedAt = new Date().toISOString();
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 容量超過・プライベートモード等は黙って続行 */ }
  }
  // 別タブで更新されたら読み直す（ダッシュボードとやることリストを並べて開いた場合）
  window.addEventListener("storage", function (ev) {
    if (ev.key !== KEY) return;
    state = load();
    listeners.forEach(function (fn) { fn(); });
  });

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
    pad: pad, fmtPct: fmtPct, fmtDateTime: fmtDateTime, esc: esc, STATUS_LABEL: STATUS_LABEL
  };
})();
