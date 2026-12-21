/**
 * にじさんじの整理データの読み書きと「今すぐ更新」（2026-12-21）。
 *
 * 整理データは3つに分けて保存する（別の画面の保存同士がぶつからないように）:
 *   classify … 活動の分類の手直し { aliases: {norm(シリーズ名): 統合先}, videos: {動画ID: {series?, kind?, hidden?}} }
 *   articles … 推しごとのまとめ記事 { list: [{id, scope:{type:"unit"|"liver", key}, title, body, items:[...], createdAt, updatedAt}] }
 *   wiki     … Wiki まとめの整理 { pages: {ページ名: {status:"keep"|"later"|"skip", cat?, memo?}} }
 * 保存先: クラウド（F:\anime\cloud-sync\worker.js の /nijisanji-curation）→ この端末の localStorage（クラウドが使えないとき）
 * 保存は「読んだときの版（rev）」を添えて送り、別の端末が先に保存していたら上書きせず conflict を返す。
 *
 * 「今すぐ更新」: Worker の /nijisanji-refresh が GitHub Actions（nijisanji-activity.yml）を起動する。
 *   GitHub のトークンは Worker 側にだけ置く（このファイルには無い）。
 */
(function () {
  var BASE = "https://anime-favorites-sync.kazitayoshiki.workers.dev";
  var LS = "nijisanji-curation-";

  function withTimeout(p, ms) {
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error("timeout")); }, ms); })]);
  }
  function readLocal(part) { try { return JSON.parse(localStorage.getItem(LS + part) || "null"); } catch (e) { return null; } }
  function writeLocal(part, v) { try { localStorage.setItem(LS + part, JSON.stringify(v)); } catch (e) { /* 容量などは無視 */ } }

  /** @returns Promise<{data, rev, source:"cloud"|"local", cloudOk}> */
  function load(part) {
    return withTimeout(fetch(BASE + "/nijisanji-curation?part=" + part, { cache: "no-store" }), 6000).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (v) {
      var local = readLocal(part);
      // クラウドが空で、この端末にだけ保存したものがあればそれを使う（次の保存でクラウドへ上がる）
      if (!v.rev && local && local.pending) return { data: local.data || {}, rev: "", source: "local", cloudOk: true };
      writeLocal(part, { data: v.data || {}, rev: v.rev || "" });
      return { data: v.data || {}, rev: v.rev || "", source: "cloud", cloudOk: true };
    }).catch(function () {
      var l = readLocal(part) || {};
      return { data: l.data || {}, rev: l.rev || "", source: "local", cloudOk: false };
    });
  }

  /** @returns Promise<{where:"cloud", rev} | {where:"local", error} | {conflict:true, data, rev}> */
  function save(part, data, baseRev) {
    writeLocal(part, { data: data, rev: baseRev || "", pending: true });
    return withTimeout(fetch(BASE + "/nijisanji-curation?part=" + part, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: data, baseRev: baseRev || "" })
    }), 8000).then(function (r) {
      return r.json().then(function (v) {
        if (r.status === 409) return { conflict: true, data: v.data || {}, rev: v.rev || "" };
        if (!r.ok) throw new Error(v.error || "HTTP " + r.status);
        writeLocal(part, { data: data, rev: v.rev });
        return { where: "cloud", rev: v.rev };
      });
    }).catch(function (e) { return { where: "local", error: String(e && e.message || e) }; });
  }

  /**
   * 読み込み・書き換え・保存をまとめたもの。競合したら最新を読み直して mutate をもう一度当てる（最大2回）。
   * mutate(data) は data を書き換える（戻り値は使わない）。
   * @returns Promise<{data, rev, where}>
   */
  function update(part, mutate, cur) {
    var tries = 0;
    function attempt(base) {
      var data = JSON.parse(JSON.stringify(base.data || {}));
      mutate(data);
      return save(part, data, base.rev).then(function (r) {
        if (r.conflict && tries++ < 2) return attempt({ data: r.data, rev: r.rev });
        if (r.conflict) throw new Error("別の端末と保存がぶつかりました。開き直してください");
        return { data: data, rev: r.rev || base.rev, where: r.where, error: r.error };
      });
    }
    return cur ? attempt(cur) : load(part).then(attempt);
  }

  // ── 今すぐ更新 ──
  function refreshStatus() {
    return withTimeout(fetch(BASE + "/nijisanji-refresh", { cache: "no-store" }), 8000).then(function (r) { return r.json().catch(function () { return { status: "error", error: "HTTP " + r.status }; }); });
  }
  function refreshStart() {
    return withTimeout(fetch(BASE + "/nijisanji-refresh", { method: "POST" }), 10000).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (v) { v.httpStatus = r.status; return v; });
    });
  }
  /**
   * 活動データ（../data/nijisanji-activity.js）の今の取得時刻を、キャッシュを避けて読む。
   * GitHub Actions の実行が終わってから GitHub Pages に反映されるまで1〜2分かかるので、変わるまで待つのに使う。
   */
  function activityFetchedAt() {
    return fetch("../data/nijisanji-activity.js?nc=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.text(); }).then(function (t) {
      var m = t.match(/"fetchedAt":"([^"]+)"/); return m ? m[1] : "";
    });
  }

  window.NijiCuration = {
    load: load, save: save, update: update,
    refresh: { status: refreshStatus, start: refreshStart, activityFetchedAt: activityFetchedAt }
  };
})();
