/**
 * にじさんじ「最近の活動」の分類規則（activity.html・articles.html で共有。2026-12-21 に activity.html から切り出し）。
 *   classify(it, liver) … タイトルの【】などから {kind, series, tags, shown} を求める（ゲームはシリーズ名、それ以外は種類）
 *   applyCuration(c, it, cur) … 手で直した分（整理データ classify: {aliases, videos}）を上から当てる
 * 規則を直したら node scrape/test/classify_check.js で取得済みの全タイトルの分類結果を確認する。
 */
(function () {
  function norm(s) { return String(s || "").normalize("NFKC").toLowerCase().replace(/[\s・･:：\-_!！?？'"’.,、。~〜]/g, ""); }

  // ── 分類 ───────────────────────────────────────────
  // ゲーム名の表記ゆれ（norm した文字列 → 表示名）。イベントのハッシュタグ（#にじイカ祭り など）もゲームに寄せる
  var GAME_ALIASES = {
    "lol": "League of Legends", "leagueoflegends": "League of Legends", "ltk": "League of Legends", "ltk4": "League of Legends",
    "apex": "Apex Legends", "apexlegends": "Apex Legends",
    "スプラトゥーン3": "スプラトゥーン3", "スプラ3": "スプラトゥーン3", "スプラ": "スプラトゥーン3", "splatoon3": "スプラトゥーン3", "#にじイカ祭り2026": "スプラトゥーン3", "#nijiikafestival2026": "スプラトゥーン3",
    "時オカリメイク": "ゼルダの伝説 時のオカリナ", "ゼルダの伝説時のオカリナリメイク": "ゼルダの伝説 時のオカリナ", "ゼルダの伝説時のオカリナ": "ゼルダの伝説 時のオカリナ",
    "vcrstory": "VCR STORY（GTA）", "#vcrstory": "VCR STORY（GTA）", "gta": "VCR STORY（GTA）",
    "マイクラ": "Minecraft", "minecraft": "Minecraft",
    "ow2": "Overwatch", "overwatch2": "Overwatch", "overwatch": "Overwatch",
    "スト6": "STREET FIGHTER 6", "streetfighter6": "STREET FIGHTER 6", "sf6": "STREET FIGHTER 6",
    "valorant": "VALORANT", "ヴァロ": "VALORANT",
    "にじさんじdayzonelife": "DayZ（にじONELIFE）", "#にじonelife": "DayZ（にじONELIFE）", "dayz": "DayZ（にじONELIFE）",
    "onepiece海のごちそうレストラン": "ONE PIECE 海のごちそうレストラン",
    "雀魂": "雀魂", "じゃんたま": "雀魂", "mahjongsoul": "雀魂", "マスターデュエル": "遊戯王マスターデュエル", "遊戯王マスターデュエル": "遊戯王マスターデュエル",
    "恐怖診断": "恐応研式 恐怖診断", "恐応研式恐怖診断": "恐応研式 恐怖診断", "deathmomotaro": "デス桃太郎", "cursedshopping": "呪ショッピング",
    "インボキア": "インボキア-呪いのダイスゲーム-", "グラブル": "グランブルーファンタジー", "ミリしらスプラトゥーン": "スプラトゥーン3", "absoluteobedience": "絶対遵守", "これって浮気判定シート": "浮気判定シート"
  };
  // タイトル本文からゲームを拾う（【】に無いとき用）
  var GAME_WORDS = [[/スプラ|splatoon/i, "スプラトゥーン3"], [/マイクラ|minecraft/i, "Minecraft"], [/\bapex\b/i, "Apex Legends"], [/valorant|ヴァロ/i, "VALORANT"], [/\blol\b|league of legends/i, "League of Legends"]];
  // ゲーム以外の種類（上から優先）。kc はカードの種類ラベルの色
  var KINDS = [
    { k: "メン限", re: /メン限|メンバー限定|メンバーシップ|membership/i, kc: "#ffd479" },
    { k: "同時視聴", re: /同時視聴|watch[\s-]?along/i, kc: "#8fd3ff" },
    { k: "歌枠", re: /歌枠|カラオケ|karaoke|singing/i, kc: "#ff9ec4" },
    { k: "ASMR", re: /asmr/i, kc: "#c6a8ff" },
    { k: "歌ってみた・MV", re: /歌ってみた|cover|covered|\bmv\b|original song|オリジナル曲/i, kc: "#ff9ec4", videoOnly: true },
    { k: "切り抜き", re: /切り抜き/, kc: "#9ea2c2" },
    { k: "新衣装・お披露目", re: /新衣装|お披露目|outfit|reveal|3d配信/i, kc: "#7ee0c3" },
    { k: "記念・告知", re: /誕生日|生誕祭|記念|周年|お知らせ|告知|予定表|配信予定|schedule|グッズ|ボイス販売|販売開始/i, kc: "#7ee0c3" }
  ];
  var TALK = /雑談|ざつだん|chat|talk|ラジオ|おはろこ|ふりーちゃっと|フリーチャット|freechat|朝活|昼活|昼雑|休憩|おはよう|作業/i;
  var TALK_WORDS = /雑談|ざつだん|昼雑|朝活|昼活|休憩|おはろこ|ラジオ|朝|昼|夜|深夜|定期|突発|作業|フリー|ふりー|ちゃっと|チャット|\b(just |casual |free ?)?(chat(ting)?|talk(ing)?)\b|\bcasual\b|\bfree\b/gi;
  var KIND_COLOR = { "ゲーム": "#8fa2ff", "雑談": "#9ee6a8", "企画": "#ffb38a", "動画": "#9ea2c2", "その他": "#9ea2c2" };
  // 先頭・末尾の絵文字や飾り記号（🦑 ୨୧ ⊹˚₊ ✣ など）を落とす
  function trimDeco(s) {
    return String(s).replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/^[^\p{L}\p{N}#＃]+|[^\p{L}\p{N}!！?？)）」』\]]+$/gu, "").trim();
  }
  KINDS.forEach(function (x) { KIND_COLOR[x.k] = x.kc; });

  var BRACKET = /[【\[《𓊆〖]\s*([^】\]》𓊇〗]+?)\s*[】\]》𓊇〗]/g;
  function liverTag(seg, liver) {  // 【戌亥とこ/にじさんじ】のようなライバー名の【】か（#タグ・ゲーム名は違う）
    var n = norm(seg);
    if (/^[#＃]/.test(seg.trim()) || aliasOf(seg)) return false;
    return /にじさんじ|nijisanji/.test(n) || (liver && (n.indexOf(norm(liver.name)) >= 0 || (liver.enName && n.indexOf(norm(liver.enName)) >= 0)));
  }
  function aliasOf(s) {
    var n = norm(s);
    if (GAME_ALIASES[n] || GAME_ALIASES[n.replace(/^#/, "")]) return GAME_ALIASES[n] || GAME_ALIASES[n.replace(/^#/, "")];
    for (var k in GAME_ALIASES) if (k.length >= 4 && n.indexOf(k) === 0) return GAME_ALIASES[k];  // 前方一致（時オカリメイク.5 など）
    return null;
  }
  // 「完結！」「放送事故!?」のような感嘆だけの【】はゲーム名にしない
  function looksLikeShout(s) { return (/[!！?？]$/.test(s) && s.replace(/[!！?？]/g, "").length <= 5) || /^(live|late night|話題の|お知らせ)$/i.test(s); }

  /** @returns {kind, series, tags[], rest} rest = 表示用に整えたタイトル */
  function classify(it, liver) {
    var title = it.title, segs = [], tags = [], m;
    BRACKET.lastIndex = 0;
    while ((m = BRACKET.exec(title))) segs.push(m[1]);
    var parts = [];
    segs.forEach(function (sg) {
      if (liverTag(sg, liver) && !/メン限|歌枠|雑談/.test(sg)) return;
      sg.split(/[\/／|｜┊￤]/).forEach(function (p) {
        p = p.trim(); if (!p || liverTag(p, liver)) return;
        p.normalize("NFKC").split(/\s+(?=#)/).forEach(function (q) { q = trimDeco(q); if (!q) return; if (q.charAt(0) === "#") { if (!/^#(\d+|最終回|初見|切り抜き)$/.test(q)) tags.push(q); } else parts.push(q); });
      });
    });
    var head = "";
    if (!parts.length && !tags.length) {  // 【】を使わない「ゲーム名┊︎副題【ライバー名】」の書き方
      head = trimDeco(title.replace(BRACKET, "").split(/┊|｜|\|/)[0]);
      if (head && head.length <= 40 && head !== trimDeco(title.replace(BRACKET, ""))) parts.push(head); else head = "";
    }
    var hay = segs.join(" ") + " " + title, kind = null, series = null;
    // 種類の判定は全角を半角にそろえてから（【ＡＳＭＲ】などを拾う。2026-12-22）
    var segN = segs.join(" ").normalize("NFKC"), titleN = title.normalize("NFKC");
    for (var i = 0; i < KINDS.length; i++) {
      var K = KINDS[i];
      if (K.k === "メン限" ? (it.members || K.re.test(segN)) : K.re.test(K.videoOnly ? titleN : segN || titleN)) {
        if (K.videoOnly && it.kind !== "video") continue;
        kind = K.k; break;
      }
    }
    if (!kind) {
      for (var j = 0; j < parts.length && !series; j++) {
        var a = aliasOf(parts[j]);
        if (a) { series = a; break; }
        var rest = trimDeco(parts[j].replace(TALK_WORDS, "").replace(/(完全)?初見|#\d+|part ?\d+|その\d+|day ?\d+|\d+日目|最終回|ネタバレ(注意|あり)?|コラボ|参加型/gi, ""));
        if (rest.length >= 2 && /\p{L}.*\p{L}|\p{L}{1}\p{N}/u.test(rest) && !looksLikeShout(rest)) series = aliasOf(rest) || rest.replace(/\s+/g, " ");
      }
      if (!series) tags.forEach(function (t) { if (!series && aliasOf(t)) series = aliasOf(t); });
      if (series) kind = "ゲーム";
      else if (TALK.test(hay)) kind = "雑談";
      else if (tags.length) { kind = "企画"; series = tags[0].replace(/^#/, ""); }  // 【#にじクアドラ】など企画のタグだけのもの
      else {
        for (var g = 0; g < GAME_WORDS.length; g++) if (GAME_WORDS[g][0].test(title)) { kind = "ゲーム"; series = GAME_WORDS[g][1]; break; }
        if (!kind) kind = it.kind === "video" ? "動画" : "その他";
      }
    }
    // 表示用タイトル: ライバー名の【】とシリーズ名の【】を外す
    var shown = title.replace(BRACKET, function (all, inner) {
      if (liverTag(inner, liver)) return "";
      if (series && (aliasOf(inner) === series || norm(inner).indexOf(norm(series)) >= 0)) return "";
      return all;
    }).replace(/\s{2,}/g, " ").trim();
    if (head && series) { var cut = shown.split(/[┊｜|]\uFE0E?/); if (cut.length > 1 && trimDeco(cut[0]) === head) shown = cut.slice(1).join(" ").trim(); }
    return { kind: kind, series: (kind === "ゲーム" || kind === "企画") ? series : kind, tags: tags, shown: shown || title };
  }

  // ── 手直し（整理データ）を当てる ─────────────────────
  // cur = { aliases: {norm(シリーズ名): 統合先のシリーズ名}, prefixes: {norm(名前の先頭): 統合先}, videos: {動画ID: {series?, kind?, hidden?}} }
  // 戻り値は c を書き換えたもの（hidden は c.hidden=true。表示側で除く）
  var GROUPED = { "ゲーム": 1, "企画": 1 };
  function applyCuration(c, it, cur) {
    if (!cur) return c;
    var v = (cur.videos || {})[it.id];
    if (v) {
      if (v.kind) { c.kind = v.kind; if (!GROUPED[v.kind]) c.series = v.kind; }
      if (v.series && GROUPED[c.kind]) c.series = v.series;
      if (v.hidden) c.hidden = true;
      c.edited = true;
    }
    if (GROUPED[c.kind] && c.series) {
      var to = (cur.aliases || {})[norm(c.series)], guard = 0;
      if (!to && cur.prefixes) {  // 前方一致の規則（「FE 万紫千紅│22」→「FE 万紫千紅」。今後の回も同じシリーズに入る）
        var n0 = norm(c.series), best = "";
        for (var pk in cur.prefixes) if (pk.length >= 3 && pk.length > best.length && n0.indexOf(pk) === 0) best = pk;
        if (best) to = cur.prefixes[best];
      }
      while (to && guard++ < 5) { c.series = to; to = (cur.aliases || {})[norm(to)]; if (to === c.series) break; }
    }
    return c;
  }

  var root = typeof window !== "undefined" ? window : this;
  root.NijiClassify = { classify: classify, applyCuration: applyCuration, norm: norm, KINDS: KINDS, KIND_COLOR: KIND_COLOR, GROUPED: GROUPED };
})();
