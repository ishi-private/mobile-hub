/* にじさんじ「ASMR」「カラオケ」ページの共通部分（2026-12-22）。ページ側で SpecialList.start(cfg) を呼ぶ。
 *
 * 対象: 推しユニットのメンバー全員＋推しライバー（データ側＝scrape/07 が targets() で決めた人。最近の活動の対象と同じ）
 * データ: cfg.dataUrl（scrape/07。全期間・週1回）＋ ../data/nijisanji-activity.js（最近の活動。30分ごと。新しいものを先に拾う）
 * 判定: cfg.judge(it, c, t) が "yes"（一覧に出す）か "cand"（確認が必要な候補）を返す。拾う語は cfg.pick
 * 手直し: 整理データ classify（curation-store.js）の videos[動画ID][cfg.field] = true（入れる）／false（違う）
 * ライバー: 件数の多い順（ライバー以外の絞り込みを反映した件数）。複数選べる（何も選ばない＝全員）。cfg.hideUpTo 件以下の人は最初は隠す（0 なら隠さない）
 * 各ボタンの件数は、そのボタン以外の絞り込みを掛けた結果で数える（2026-12-22 ユーザー指示）
 * cfg.collab: ソロ／コラボ（自分の枠）／ゲスト出演（ほかの枠）の切り替え（カラオケ）。無ければ 自分の枠／ゲスト出演 だけ
 * ゲスト出演（it.guest。scrape/07 が wiki から足す）は、同じ配信に推しが何人いても一覧では1枚にまとめる（件数は配信の数）
 * cfg.setlists（カラオケ。2026-12-22）: セットリスト（../data/nijisanji-setlists.js、scrape/11）を読み、曲名・アーティストでも探せるようにする。
 *   「配信で見る」＝カードに曲の一覧（押すとその曲から再生）／「曲で探す」（?v=song）＝曲ごとに、誰がいつ歌ったか。再生は画面下の小さなプレーヤー
 * 歌った人（2027-01-02 ユーザー指示。setlists の who・cast＝scrape/17）: コラボの配信は曲ごとに誰が歌ったかを出す。ライバーを選ぶ・検索欄に名前を入れると、その人が歌った曲を目立たせ、
 *   ほかの人の曲は薄くする。読み取れない曲は「歌った人は不明」（推測で出さない）。who: 0=不明・1=全員・[slug か名前, ..., "?"=ほかにも]
 * セットリストの見せ方（2027-01-02 ユーザー指示）: 最初はどの配信も閉じておく（コラボだけ開かない）。開閉はそのタブの間だけ覚える（sessionStorage）。
 *   高さを固定して中でスクロールする。コラボは出演者の名前を上に固定し、曲は1行ずつ・歌った人は右に顔だけ。同じ人が続く曲はまとめて1回だけ出す
 * 画面下のプレーヤーの題名は、配信が次の曲に進むと、その曲と歌っている人に変わる（セットリストの時刻から。plNow）
 * 視聴履歴（2026-12-23、watch-store.js の NijiWatch）: カードに 視聴済み／途中 ○%（サムネイルの下に赤い線）を出し、「視聴」で 未視聴／途中／視聴済み に絞る。
 *   カードの「▶ 続きから」で画面下のプレーヤーを前回の位置から再生、「✓」で視聴済み⇔未視聴を手で切り替える。プレーヤーの再生位置は15秒ごとに記録する
 *   （YouTube の IFrame API。YouTube に未ログインでも、ここで見た分はこちらで覚える）。合言葉が未設定の端末では何も出さない
 * 曲DB（2027-01-02 ユーザー指示。../data/nijisanji-songdb.js＝scrape/18）: 曲名・歌手を正しい表記にそろえ、曲でない行を除き、確かめられない曲に「未確認」を付ける。
 *   「曲のジャンル」を選ぶと、そのジャンルが3曲以上か3割以上の配信（曲の一覧が無い配信は cfg.genreTitle で題名から。曲で探すでは、そのジャンルの曲）に絞り、割合が多い順に並べる
 * URL: ?v=song&l=slug1,slug2&all=1&g=ジャンル&tag=…&m=only|none&co=solo|collab|guest|own&y=2025&q=…&sort=new|old|long&w=none|part|done
 * 必要な要素の id は ASMR・カラオケ共通で sp-*（asmr.html・karaoke.html を参照）
 */
(function () {
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function th(id) { return "https://i.ytimg.com/vi/" + id + "/mqdefault.jpg"; }
  function yt(id) { return "https://www.youtube.com/watch?v=" + id; }
  // 概算の日付: 「◯日前」から出したもの（ここ45日）は日単位で合っているので月日まで、それより前は月まで
  function ymd(ts, approx) { var d = new Date(ts * 1000), ymd_ = d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate();
    return !approx ? ymd_ : Date.now() / 1000 - ts < 45 * 86400 ? ymd_ + "頃" : d.getFullYear() + "/" + (d.getMonth() + 1) + "頃"; }
  function dur(s) { if (!s) return ""; var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? h + ":" + ("0" + m).slice(-2) : m + "分"; }
  function loadScript(src) { return new Promise(function (ok) { var s = document.createElement("script"); s.src = src; s.onload = s.onerror = ok; document.head.appendChild(s); }); }

  function start(cfg) {
    var S = window.OshiStore, C = window.NijiCuration, NC = window.NijiClassify, $ = function (id) { return document.getElementById(id); };
    var cur = { data: {}, rev: "" }, all = [], D = null, A = null, slugsAll = [];
    var st = { ls: [], all: false, tag: "", g: "", m: "", y: "", q: "", co: "", sort: "new", v: "", w: "", qw: [], qp: [], who: [] }, curating = false, showOff = false;
    var W = window.NijiWatch || null;
    function wOn() { return !!(W && W.has()); }

    // ── セットリスト（cfg.setlists）──
    // 探すときの形: 全角半角・大文字小文字・記号・ひらがなカタカナの違いを無視する
    function fold(s) { return String(s || "").normalize("NFKC").toLowerCase().replace(/[\u30a1-\u30f6]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 96); }).replace(/[^\p{L}\p{N}]/gu, ""); }
    var SETS = {}, WHO = {}, CAST = {}, SDB = null, setCache = {};
    // 曲DB（nijisanji-songdb.js、scrape/18）: 曲名・歌手を正しい表記に直し、ジャンル（g）と確かめられたか（ok: 2=曲名と歌手・1=曲名だけ・0=見つからない）を付ける。曲ではない行は出さない
    function genreOf(s, g) { return !g || s.g.indexOf(g) >= 0; }
    function gCount(id, g) { return songs(id).filter(function (s) { return genreOf(s, g); }).length; }
    function gHit(id, g, title) { var n = gCount(id, g);
      if (!songs(id).length) return st.v !== "song" && !!(cfg.genreTitle && cfg.genreTitle[g] && cfg.genreTitle[g].test(title.normalize("NFKC")));  // 曲の一覧が無い配信は題名で
      return st.v === "song" ? n > 0 : n >= 3 || (n > 0 && n >= 0.3 * songs(id).length); }  // 配信: そのジャンルが3曲以上か3割以上
    function songs(id) {  // [{t, n: 曲名, a: アーティスト, k: 探す文字列, tk: 曲名だけ}]
      if (!setCache[id]) {
        var raw = SETS[id] || [], rows = SDB && SDB.rows[id]; if (rows && rows.length !== raw.length) rows = null;
        setCache[id] = raw.map(function (s, n) {
          var d = rows && rows[n] >= 0 ? SDB.songs[rows[n]] : null; if (rows && !d) return null;
          var nm = d ? d[0] : s[1], ar = d ? d[1] : s[2], tk = fold(nm) || nm;
          return { t: s[0], n: nm, a: ar, tk: d ? tk + "#" + rows[n] : tk, k: tk + "|" + fold(ar) + "|" + fold(s[1]) + "|" + fold(s[2]), w: (WHO[id] || [])[n] || 0, g: d ? d[2].map(function (i) { return SDB.genres[i]; }) : [], ok: d ? d[3] : 2 };
        }).filter(Boolean);
      }
      return setCache[id];
    }
    // 空白で区切った語をすべて含む曲（「ヨルシカ 花」など）
    // 語が人の名前（の一部）なら、その人が歌った曲にも当たる
    function songHit(id, s) { return st.qw.length > 0 && genreOf(s, st.v === "song" ? st.g : "") && st.qw.every(function (w, n) { return s.k.indexOf(w) >= 0 || st.qp[n].some(function (p) { return sung(id, s, p) === true; }); }); }

    // ── 歌った人 ──
    function pname(p) { var l = S.liver(p); return l ? l.name : p; }
    var people = null, hostsOf = {};
    function findPeople(w) {  // 検索の語 → 名前に含む人（2文字以上。「叶」だけは1文字）
      if (!people) {
        var seen = {}; slugsAll.forEach(function (p) { seen[p] = 1; }); Object.keys(CAST).forEach(function (v) { CAST[v].forEach(function (p) { seen[p] = 1; }); });
        people = Object.keys(seen).map(function (p) { var l = S.liver(p); return [p, fold(pname(p)), fold(l && l.enName)]; });
      }
      return people.filter(function (x) { return x[1] === w || (w.length >= 2 && x[1].indexOf(w) >= 0) || (w.length >= 3 && x[2].indexOf(w) >= 0); }).map(function (x) { return x[0]; });
    }
    function sung(id, s, p) {  // その人が歌ったか: true / false / null（分からない）
      if (!CAST[id]) return (hostsOf[id] || []).indexOf(p) >= 0;  // ひとりの枠
      if (s.w === 1) return CAST[id].indexOf(p) >= 0;
      if (!s.w) return CAST[id].indexOf(p) >= 0 ? null : false;
      return s.w.indexOf(p) >= 0 ? true : s.w.indexOf("?") >= 0 || s.w.indexOf("~") >= 0 ? null : false;
    }
    // 目立たせる曲か: "by"（選んだ人・検索した人が歌った）／"nb"（ほかの人だけ）／""（人を選んでいない・分からない・ひとりの枠）
    function mark(id, s) {
      if (!st.who.length || !WHO[id]) return "";
      var r = st.who.map(function (p) { return sung(id, s, p); });
      return r.indexOf(true) >= 0 ? "by" : r.indexOf(null) >= 0 ? "" : "nb";
    }
    function chip(p) {
      var l = S.liver(p);
      return '<span class="pc' + (st.who.indexOf(p) >= 0 ? " on" : "") + '">' + (l && l.face ? '<img loading="lazy" decoding="async" src="' + esc(S.img(l.face, 40)) + '" alt="">' : "") + esc(pname(p)) + "</span>";
    }
    function face(p) {
      var l = S.liver(p), n = esc(pname(p)), on = st.who.indexOf(p) >= 0 ? " on" : "";
      return l && l.face ? '<img class="fc' + on + '" loading="lazy" decoding="async" src="' + esc(S.img(l.face, 40)) + '" alt="' + n + '" title="' + n + '">' : '<span class="pc nm' + on + '">' + n + "</span>";
    }
    function singText(id, s) {  // 歌っている人（文字だけ。画面下のプレーヤー用）
      if (!CAST[id]) return (hostsOf[id] || []).map(pname).join("・");
      return s.w === 1 ? "全員（" + CAST[id].map(pname).join("・") + "）" : s.w ? s.w.map(function (p) { return p === "?" ? "ほか" : p === "~" ? "推定" : pname(p); }).join("・") : "歌った人は不明";
    }
    var EST = '<span class="pc un" title="コメントに記録が無いため、配信中のチャットの反応から推定しました。ほかの人も一緒に歌っているかもしれません">推定</span>';
    // セットリスト1つ分。歌った人が同じ曲が続くところは1つの枠にまとめ、右に1回だけ出す
    function setHtml(id, sl) {
      if (!WHO[id]) return '<div class="scr" data-scr="' + esc(id) + '"><ul class="set">' + sl.map(function (s) { return songLi(id, s, songHit(id, s), true); }).join("") + "</ul></div>";
      var runs = [], last = null;
      sl.forEach(function (s) { var k = JSON.stringify(s.w); if (k !== last) { runs.push([]); last = k; } runs[runs.length - 1].push(s); });
      return '<div class="cast"><small>出演</small>' + CAST[id].map(chip).join("") + "</div>" + '<div class="scr" data-scr="' + esc(id) + '">' + runs.map(function (r) {
        var w = r[0].w, m = mark(id, r[0]), t = singText(id, r[0]);
        return '<div class="run ' + m + '"><ul class="set">' + r.map(function (s) { return songLi(id, s, songHit(id, s), true); }).join("") + '</ul><div class="rw" title="' + esc(t) + '">' +
          (w === 1 ? '<span class="pc all' + (m === "by" ? " on" : "") + '">全員</span>' : !w ? '<span class="pc un">不明</span>' : w.map(function (p) { return p === "?" ? '<span class="pc un">ほか</span>' : p === "~" ? EST : face(p); }).join("")) + "</div></div>";
      }).join("") + "</div>";
    }
    // 開閉とスクロール位置。開閉はこのタブの間だけ覚える
    var OPEN_KEY = "sp-open:" + cfg.field, opened = { set: {}, song: {} }, scrolls = {};
    try { var o0 = JSON.parse(sessionStorage.getItem(OPEN_KEY)); if (o0 && o0.set && o0.song) opened = o0; } catch (e) { /* 無視 */ }
    function saveOpen() { try { sessionStorage.setItem(OPEN_KEY, JSON.stringify(opened)); } catch (e) { /* 無視 */ } }
    function singers(id, s) {  // コラボの配信だけ。歌った人が1曲も読み取れない配信では曲ごとには出さない
      if (!WHO[id]) return "";
      if (s.w === 1) return '<span class="who"><span class="pc all' + (mark(id, s) === "by" ? " on" : "") + '" title="' + esc(CAST[id].map(pname).join("・")) + '">全員</span></span>';
      if (!s.w) return '<span class="who"><span class="pc un">歌った人は不明</span></span>';
      return '<span class="who">' + s.w.map(function (p) { return p === "?" ? '<span class="pc un">ほか</span>' : p === "~" ? EST : chip(p); }).join("") + "</span>";
    }
    function hms(t) { var h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return (h ? h + ":" + ("0" + m).slice(-2) : m) + ":" + ("0" + s).slice(-2); }
    function unsure(s) { return s.ok === 0 ? '<span class="q0" title="曲のデータベースで確かめられていない曲名です（コメントの書き方のまま）">未確認</span>' : ""; }
    function songLi(id, s, hit, bare) {
      return '<li class="' + (hit ? "hit " : "") + (st.g && genreOf(s, st.g) ? "gh " : "") + (bare ? "" : mark(id, s)) + '"><a href="' + yt(id) + "&t=" + s.t + 's" data-play="' + esc(id) + '" data-t="' + s.t + '" data-n="' + esc(s.n + (s.a ? " / " + s.a : "")) + '" target="_blank" rel="noopener"><span class="tm">' + hms(s.t) + "</span>" +
        '<span class="sn">' + esc(s.n) + (s.a ? "<small>" + esc(s.a) + "</small>" : "") + unsure(s) + (bare ? "" : singers(id, s)) + "</span></a></li>";
    }

    function judge(x) {  // "yes" | "cand" | "off"（候補を「違う」にしたもの）| null（対象外）
      var it = x.it, v = (cur.data.videos || {})[it.id] || {}, t = it.title.normalize("NFKC");
      if (v[cfg.field] === true) return "yes";
      if (v[cfg.field] === false) return "off";
      if (!cfg.pick.test(t)) return null;
      return cfg.judge(it, x.c, t, v);
    }
    // コラボ判定（cfg.collab）: 自分以外のライバー名・ユニット名（3文字以上）がタイトルにある、または「コラボ」「デュエット」「A×B」などの語。「歌枠リレー」「アニソン＆ボカロ」はひとりの枠が多いので見ない（scrape/17 の CO_KW と同じ）。
    // 手直しは videos[id].collab = true / false
    var CO_KW = /コラボ|collab|合同|(?:^|[^でり])デュエット|duet|[^\s・×【]\s?×\s?[^\s・×】]/i, coNames = null;
    function collabOf(x) {
      if (x.it.guest) return "guest";
      return collabOwn(x) ? "collab" : "solo";
    }
    function collabOwn(x) {
      var v = (cur.data.videos || {})[x.it.id] || {};
      if (v.collab === true || v.collab === false) return v.collab;
      if ((CAST[x.it.id] || []).length > 1) return true;  // セットリストのコメントから2人以上と分かったもの
      if (!coNames) {
        coNames = []; var R = S.roster() || {};
        (R.livers || []).forEach(function (l) { [l.name, l.enName].forEach(function (n) { var k = n && NC.norm(n); if (k && k.length >= 3) coNames.push([k, l.slug]); }); });
        (R.units || []).forEach(function (u) { var k = NC.norm(u.name || ""); if ((u.members || []).length > 1 && k.length >= 3) coNames.push([k, ""]); });
      }
      var t = x.it.title.normalize("NFKC"), n = NC.norm(t);
      if (CO_KW.test(t)) return true;
      for (var i = 0; i < coNames.length; i++) if (coNames[i][1] !== x.slug && n.indexOf(coNames[i][0]) >= 0) return true;
      return false;
    }
    function tagsOf(t) { t = t.normalize("NFKC"); return cfg.tags.filter(function (x) { return x[1].test(t); }).map(function (x) { return x[0]; }); }

    function build() {
      var seen = {}, out = [];
      // 同じ配信でもライバーが違えば別に持つ（町田ちまの枠＝ちまの分と、ゲスト出演した戌亥とこの分）。一覧では1枚にまとめる
      function add(slug, it) { var key = slug + "|" + it.id; if (seen[key]) return; seen[key] = 1; out.push({ it: it, l: S.liver(slug), slug: slug }); }
      slugsAll.forEach(function (slug) {
        ((D.livers[slug] || {}).items || []).forEach(function (it) { add(slug, it); });
        ((A && A.livers[slug] || {}).items || []).forEach(function (it) {
          if (!it.status && cfg.tabs.indexOf(it.kind) >= 0 && cfg.pick.test(it.title.normalize("NFKC"))) add(slug, it);
        });
      });
      if (A) out.forEach(function (x) {  // 最近の活動の方が日時が正確なことがある
        var r = (A.livers[x.slug] || {}).items || [];
        for (var i = 0; i < r.length; i++) if (r[i].id === x.it.id && !r[i].approx && x.it.approx) { x.it = Object.assign({}, x.it, { ts: r[i].ts, approx: false }); break; }
      });
      all = out; hostsOf = {}; all.forEach(function (x) { (hostsOf[x.it.id] = hostsOf[x.it.id] || []).push(x.slug); });
    }
    function judged() {
      return all.map(function (x) {
        x.c = NC.applyCuration(NC.classify(x.it, x.l), x.it, cur.data);
        x.j = judge(x); x.tags = tagsOf(x.it.title); x.co = cfg.collab ? collabOf(x) : (x.it.guest ? "guest" : "solo"); return x;
      }).filter(function (x) { return x.j; });
    }

    // 絞り込みの条件。skip の条件だけは無視する（各ボタンの件数を「ほかの条件で絞った結果」で数えるため）
    function pass(x, skip, pool) {
      if (skip !== "l" && pool.indexOf(x.slug) < 0) return false;
      if (skip !== "m" && st.m === "only" && !x.it.members) return false;
      if (skip !== "m" && st.m === "none" && x.it.members) return false;
      if (skip !== "co" && st.co && (st.co === "own" ? x.co === "guest" : x.co !== st.co)) return false;
      if (skip !== "y" && st.y && String(new Date(x.it.ts * 1000).getFullYear()) !== st.y) return false;
      if (skip !== "tag" && st.tag && x.tags.indexOf(st.tag) < 0) return false;
      if (skip !== "g" && st.g && !gHit(x.it.id, st.g, x.it.title)) return false;
      if (skip !== "w" && st.w && wOn() && W.state(x.it.id).st !== st.w) return false;
      if (skip !== "q" && st.qn) {
        var inTitle = NC.norm(x.it.title).indexOf(st.qn) >= 0;
        if (st.v === "song" || !inTitle) { if (!cfg.setlists || !songs(x.it.id).some(function (s) { return songHit(x.it.id, s); })) return false; }
      }
      return true;
    }
    // ライバーの欄は2段までにして、残りは「すべて表示」で開く（iPad で欄だけで1画面が埋まるため。2027-01-02）
    var livAll = null;
    function fitLivers() {
      var box = $("sp-livers"), b = $("sp-livers-all");
      if (!b) {
        b = document.createElement("button"); b.type = "button"; b.id = "sp-livers-all"; b.className = "livers-all"; box.parentNode.insertBefore(b, box.nextSibling);
        try { livAll = sessionStorage.getItem(OPEN_KEY + ":livers") === "1"; } catch (e) { livAll = false; }
        b.addEventListener("click", function () { livAll = !livAll; try { sessionStorage.setItem(OPEN_KEY + ":livers", livAll ? "1" : ""); } catch (e) { /* 無視 */ } fitLivers(); });
        window.addEventListener("resize", fitLivers);
      }
      var c = [].slice.call(box.children), tops = []; c.forEach(function (e) { if (tops.indexOf(e.offsetTop) < 0) tops.push(e.offsetTop); });
      var more = tops.length > 2, hide = more && !livAll;
      box.style.maxHeight = hide ? tops[2] - tops[0] + "px" : ""; box.classList.toggle("fold", hide); b.hidden = !more;
      c.forEach(function (e) { e.tabIndex = hide && e.offsetTop >= tops[2] ? -1 : 0; });
      b.setAttribute("aria-expanded", String(!hide)); b.textContent = hide ? "ライバーをすべて表示（ほか " + c.filter(function (e) { return e.offsetTop >= tops[2]; }).length + " 人）▾" : "2段だけ表示 ▴";
    }
    function filtering() { return !!(st.m || st.co || st.y || st.tag || st.g || st.qn || (st.w && wOn())); }
    function render() {
      var xs = judged(), yes = xs.filter(function (x) { return x.j === "yes"; }), now = Date.now() / 1000;
      st.qn = NC.norm(st.q);
      st.qw = st.q.split(/[\s\u3000]+/).map(fold).filter(Boolean);
      st.qp = cfg.setlists ? st.qw.map(findPeople) : st.qw.map(function () { return []; });
      st.who = st.ls.concat.apply(st.ls.slice(), st.qp).filter(function (p, n, a) { return a.indexOf(p) === n; });  // 目立たせる人
      // ライバー: 隠すかどうかは全件数で、並びと表示の件数はライバー以外の条件で絞った件数（多い順。同数は全件数→名簿の順）
      var tot = {}, byL = {};
      slugsAll.forEach(function (s) { tot[s] = 0; byL[s] = 0; });
      yes.forEach(function (x) { tot[x.slug] = (tot[x.slug] || 0) + 1; if (pass(x, "l", slugsAll)) byL[x.slug] = (byL[x.slug] || 0) + 1; });
      var order = slugsAll.filter(function (s) { return S.liver(s); }).map(function (s, i) { return [s, i]; })
        .sort(function (a, b) { return byL[b[0]] - byL[a[0]] || tot[b[0]] - tot[a[0]] || a[1] - b[1]; }).map(function (a) { return a[0]; });
      var few = cfg.hideUpTo > 0 ? order.filter(function (s) { return tot[s] <= cfg.hideUpTo; }) : [];
      var shown = order.filter(function (s) { return st.all || few.indexOf(s) < 0 || st.ls.indexOf(s) >= 0; });
      if (cfg.setlists && st.qn) shown = shown.filter(function (s) { return byL[s] || st.ls.indexOf(s) >= 0; });  // 探しているときは 0 件の人を出さない（スマホで結果が画面の外に押し出されるため）
      var pool = st.ls.length ? st.ls : shown;  // 何も選んでいない＝表示中のライバー全員
      var allIds = {}; yes.forEach(function (x) { if (shown.indexOf(x.slug) >= 0 && pass(x, "l", slugsAll)) allIds[x.it.id] = 1; });
      var allN = Object.keys(allIds).length;  // 配信の数（同じ配信に推しが何人いても1）
      $("sp-livers").innerHTML = '<button class="all" data-l="" aria-pressed="' + (!st.ls.length) + '">すべて <span class="n">' + allN + "</span></button>" +
        shown.map(function (slug) {
          var l = S.liver(slug);
          return '<button data-l="' + esc(slug) + '" aria-pressed="' + (st.ls.indexOf(slug) >= 0) + '" class="' + (byL[slug] ? "" : "zero") + '" style="--c:' + esc(l.color || "#444") + '">' +
            (l.face ? '<img src="' + esc(S.img(l.face, 64)) + '" alt="">' : '<span class="ini">' + esc(l.name.charAt(0)) + "</span>") +
            esc(l.name) + ' <span class="n">' + byL[slug] + "</span></button>";
        }).join("") +
        (few.length ? '<button class="more" data-more="1">' + (st.all ? cfg.hideUpTo + " 件以下の人を隠す" : "ほか " + few.filter(function (s) { return shown.indexOf(s) < 0; }).length + " 人（全部で " + cfg.hideUpTo + " 件以下）を表示") + "</button>" : "");
      $("sp-livers-hint").textContent = "件数の多い順。押すと絞り込み（複数選べます）" + (st.ls.length ? "・選択中: " + st.ls.map(pname).join("・") : "") + (filtering() ? "・件数は今の絞り込みでの数" : "");
      fitLivers();
      // 年（年以外の条件で絞った件数つき）
      var yc = {}; yes.forEach(function (x) { if (pass(x, "y", pool)) { var y = new Date(x.it.ts * 1000).getFullYear(); yc[y] = (yc[y] || 0) + 1; } });
      var yAll = 0; Object.keys(yc).forEach(function (y) { yAll += yc[y]; });
      $("sp-year").innerHTML = '<option value="">すべての年（' + yAll + "）</option>" + Object.keys(yc).sort().reverse().map(function (y) { return '<option value="' + y + '"' + (y === st.y ? " selected" : "") + ">" + y + "年（" + yc[y] + "）</option>"; }).join("") +
        (st.y && !yc[st.y] ? '<option value="' + esc(st.y) + '" selected>' + esc(st.y) + "年（0）</option>" : "");
      // メン限・ソロ/コラボ（それぞれ自分以外の条件で絞った件数）
      function segCount(id, dim, tests) {
        Array.prototype.forEach.call($(id).querySelectorAll("button"), function (b) {
          var ids = {}, f = tests[b.dataset.v]; yes.forEach(function (x) { if (pass(x, dim, pool) && f(x)) ids[x.it.id] = 1; }); var n = Object.keys(ids).length;
          var e = b.querySelector(".n") || b.appendChild(document.createElement("span")); e.className = "n"; e.textContent = " " + n;
        });
      }
      segCount("sp-members", "m", { "": function () { return true; }, only: function (x) { return x.it.members; }, none: function (x) { return !x.it.members; } });
      if ($("sp-watch")) {
        $("sp-watch").hidden = !wOn();
        if (wOn()) segCount("sp-watch", "w", { "": function () { return true; }, none: function (x) { return W.state(x.it.id).st === "none"; },
          part: function (x) { return W.state(x.it.id).st === "part"; }, done: function (x) { return W.state(x.it.id).st === "done"; } });
      }
      segCount("sp-collab", "co", { "": function () { return true; }, solo: function (x) { return x.co === "solo"; }, collab: function (x) { return x.co === "collab"; },
        guest: function (x) { return x.co === "guest"; }, own: function (x) { return x.co !== "guest"; } });
      // 種類（種類以外の条件で絞った件数）
      var tc = {}; yes.forEach(function (x) { if (pass(x, "tag", pool)) x.tags.forEach(function (t) { tc[t] = (tc[t] || 0) + 1; }); });
      $("sp-tags").innerHTML = (SDB && cfg.setlists ? '<span class="gl">配信の種類</span>' : "") + cfg.tags.filter(function (t) { return tc[t[0]] || st.tag === t[0]; }).map(function (t) {
        return '<button data-t="' + esc(t[0]) + '" aria-pressed="' + (st.tag === t[0]) + '">' + esc(t[0]) + '<span class="n">' + (tc[t[0]] || 0) + "</span></button>";
      }).join("");
      // 曲のジャンル（ジャンル以外の条件で絞った件数）。「その日の気分に合う配信」を探すため（2027-01-02 ユーザー指示）
      if ($("sp-genres")) {
        $("sp-genres").hidden = !SDB;
        if (SDB) {
          var gpool = yes.filter(function (x) { return pass(x, "g", pool); });
          $("sp-genres").innerHTML = '<span class="gl">曲のジャンル</span>' + SDB.genres.map(function (g) {
            var ids = {}; gpool.forEach(function (x) { if (gHit(x.it.id, g, x.it.title)) ids[x.it.id] = 1; }); var n = Object.keys(ids).length;
            return n || st.g === g ? '<button data-g="' + esc(g) + '" aria-pressed="' + (st.g === g) + '">' + esc(g) + '<span class="n">' + n + "</span></button>" : "";
          }).join("");
        }
        var og = $("sp-sort").querySelector('[value="genre"]');
        if (st.g && !og) { og = document.createElement("option"); og.value = "genre"; $("sp-sort").insertBefore(og, $("sp-sort").firstChild); }
        if (st.g) og.textContent = st.g + "の割合が多い順"; else if (og) og.remove();
        if (!st.g && st.sort === "genre") st.sort = "new";
        $("sp-sort").value = st.sort;
      }
      // 一覧（並びは日付順のまま。ライバーで分けない）
      var hit = yes.filter(function (x) { return pass(x, "", pool); }), byId = {}, list = [];
      hit.forEach(function (x) {  // 自分の枠の分を表に、ほかの人はまとめて添える
        var g = byId[x.it.id];
        if (!g) { byId[x.it.id] = { x: x, with: [] }; list.push(byId[x.it.id]); return; }
        if (g.x.it.guest && !x.it.guest) { g.with.push(g.x); g.x = x; } else g.with.push(x);
      });
      list = list.map(function (g) { g.x.with = g.with; return g.x; });
      var gr = function (x) { return gCount(x.it.id, st.g) / (songs(x.it.id).length + 3); };  // +3: 曲数の少ない配信が割合だけで上に来すぎないように
      list.sort(st.sort === "genre" ? function (a, b) { return gr(b) - gr(a) || b.it.ts - a.it.ts; } : st.sort === "old" ? function (a, b) { return a.it.ts - b.it.ts; } : st.sort === "long" ? function (a, b) { return (b.it.dur || 0) - (a.it.dur || 0); } : function (a, b) { return b.it.ts - a.it.ts; });
      var sec = list.reduce(function (a, x) { return a + (x.it.dur || 0); }, 0);
      var people = {}; hit.forEach(function (x) { people[x.slug] = 1; });
      var uniq = {}; yes.forEach(function (x) { uniq[x.it.id] = 1; }); var nAll = Object.keys(uniq).length;  // 配信の数（同じ配信に推しが何人いても1）
      $("sp-count").textContent = (filtering() || st.ls.length ? list.length + " / " + nAll + " 件・" + Object.keys(people).length + " 人" : nAll + " 件・" + order.length + " 人");
      $("sp-sum").textContent = list.length + " 件・計 " + Math.round(sec / 3600) + " 時間";
      if (cfg.setlists) {
        var withSet = list.filter(function (x) { return songs(x.it.id).length; }).length;
        $("sp-setinfo").textContent = "表示中の " + list.length + " 件のうち " + withSet + " 件に曲の一覧があります";
        $("sp-list").hidden = st.v === "song"; $("sp-songs").hidden = st.v !== "song"; $("sp-cand-sec").hidden = st.v === "song";
        if (st.v === "song") { renderSongs(list); return; }
      }
      $("sp-list").innerHTML = list.length ? '<div class="grid" id="sp-grid">' + list.map(function (x) { return card(x, now); }).join("") + "</div>" : '<div class="empty">条件に合う' + esc(cfg.label) + "はありません。</div>";
      Object.keys(scrolls).forEach(function (id) { var e = $("sp-list").querySelector('[data-scr="' + id + '"]'); if (e) e.scrollTop = scrolls[id]; });
      renderCand(xs, pool);
    }
    // 曲ごとの一覧。同じ曲名は1つにまとめる（アーティストの書き方が人によって違うため。別の曲が同名のときは歌手名を並べて出す）
    var songMax = 100, songOpen = opened.song;
    function renderSongs(list) {
      var by = {}, arr = [], total = 0;
      list.forEach(function (x) {
        songs(x.it.id).forEach(function (s) {
          if (!genreOf(s, st.g) || (st.qw.length && !songHit(x.it.id, s))) return;
          var g = by[s.tk]; if (!g) { g = by[s.tk] = { k: s.tk, names: {}, arts: {}, rows: [], by: 0, g: s.g, ok: s.ok }; arr.push(g); }
          g.names[s.n] = (g.names[s.n] || 0) + 1;
          if (s.a) { var ak = fold(s.a), a = g.arts[ak] || (g.arts[ak] = { n: s.a, c: 0 }); a.c++; }
          if (mark(x.it.id, s) === "by" || (st.who.length && !WHO[x.it.id] && !CAST[x.it.id])) g.by++;
          g.rows.push({ x: x, s: s }); total++;
        });
      });
      function top(o) { return Object.keys(o).sort(function (a, b) { return o[b] - o[a]; })[0]; }
      arr.forEach(function (g) {
        g.name = top(g.names);
        g.art = Object.keys(g.arts).map(function (k) { return g.arts[k]; }).sort(function (a, b) { return b.c - a.c; });
      });
      arr.sort(function (a, b) { return b.by - a.by || b.rows.length - a.rows.length || a.name.localeCompare(b.name, "ja"); });
      $("sp-sum").textContent = arr.length + " 曲・のべ " + total + " 回";
      $("sp-songs").innerHTML = arr.length ? '<ul class="songs">' + arr.slice(0, songMax).map(function (g) {
        var open = g.k in songOpen ? songOpen[g.k] : arr.length <= 3, who = {};
        g.rows.forEach(function (r) { var id = r.x.it.id; (r.s.w === 1 ? CAST[id] : r.s.w ? r.s.w : CAST[id] ? [] : [r.x.slug]).forEach(function (p) { if (p !== "?" && p !== "~") who[p] = 1; }); });
        return '<li data-k="' + esc(g.k) + '" class="' + (st.who.length ? (g.by ? "by" : "nb") : "") + '"><button class="sg" aria-expanded="' + open + '"><span class="sn">' + esc(g.name) + "<small>" + esc(g.art.slice(0, 3).map(function (a) { return a.n; }).join("・")) + (g.art.length > 3 ? " ほか" : "") + "</small>" + g.g.map(function (n) { return '<span class="gt">' + esc(n) + "</span>"; }).join("") + unsure(g) + "</span>" +
          '<span class="faces">' + Object.keys(who).slice(0, 6).map(function (k) { var l = S.liver(k); return l && l.face ? '<img src="' + esc(S.img(l.face, 40)) + '" alt="' + esc(l.name) + '" title="' + esc(l.name) + '">' : ""; }).join("") + "</span>" +
          '<span class="cn">' + g.rows.length + " 回</span></button>" +
          (open ? '<ul class="perf">' + g.rows.map(function (r) {
            var x = r.x;
            return '<li class="' + mark(x.it.id, r.s) + '"><a href="' + yt(x.it.id) + "&t=" + r.s.t + 's" data-play="' + esc(x.it.id) + '" data-t="' + r.s.t + '" data-n="' + esc(r.s.n + (r.s.a ? " / " + r.s.a : "")) + '" target="_blank" rel="noopener"><img loading="lazy" decoding="async" src="' + th(x.it.id) + '" alt="">' +
              '<span class="pt"><b>' + esc(poster(x).name) + (x.co === "solo" ? "" : " <i>コラボ</i>") + "</b>" + (singers(x.it.id, r.s) || (CAST[x.it.id] ? '<span class="who"><span class="pc un">歌った人は不明</span></span>' : "")) + "<small>" + ymd(x.it.ts, x.it.approx) + "・" + hms(r.s.t) + (g.art.length > 1 && r.s.a ? "・" + esc(r.s.a) : "") + "</small><small>" + esc(x.it.title) + "</small></span></a></li>";
          }).join("") + "</ul>" : "") + "</li>";
      }).join("") + "</ul>" + (arr.length > songMax ? '<button class="more-songs" id="sp-more-songs">さらに表示（残り ' + (arr.length - songMax) + " 曲）</button>" : "")
        : '<div class="empty">条件に合う曲はありません。</div>';
    }
    // 画面下の小さなプレーヤー（YouTube の公式の埋め込み。元の配信の再生として数えられる）
    // 再生位置の記録（2026-12-23）: YouTube の IFrame API で、再生中は15秒ごと・一時停止・終了・閉じるときに NijiWatch へ記録する
    // 曲のミニプレイヤー（mini-player.js）がページを重ねて開いているときは、親ページに置く（My Blocker の広告スキップは最上位ページ直下の埋め込みだけが対象）
    var SL = window.SongLoop, PW = (SL && SL.host) || window, PD = PW.document;
    function $p(id) { return PD.getElementById(id); }
    function spClose() { plStop(); var p = $p("sp-player"); if (p) p.remove(); document.body.classList.remove("has-player"); if (window.SongLoop) window.SongLoop.hush(false); }
    var ytApiP = null, pl = null;  // pl = { id, player, timer, lastAt }
    function ytApi() {
      if (!ytApiP) ytApiP = new Promise(function (ok) {
        if (PW.YT && PW.YT.Player) return ok();
        var prev = PW.onYouTubeIframeAPIReady;
        PW.onYouTubeIframeAPIReady = function () { if (prev) try { prev(); } catch (e) {} ok(); };
        var sc = PD.createElement("script"); sc.src = "https://www.youtube.com/iframe_api"; PD.head.appendChild(sc);
      });
      return ytApiP;
    }
    // 今の曲と歌っている人を題名の所に出す。広告の間は時刻が広告のものなので、本編の再生中・一時停止中だけ見る
    function plTitle(id, t, name) {
      var a = songs(id).filter(function (s) { return s.t <= t + 1; }), s = a[a.length - 1];
      return s ? "<b>" + esc(s.n + (s.a ? " / " + s.a : "")) + "</b><small>🎤 " + esc(singText(id, s)) + "</small>" : "<b>" + esc(name) + "</b>";
    }
    function plNow() {
      var e = $p("sp-player-t"); if (!pl || !e || !pl.player || !pl.player.getPlayerState) return; var ps = pl.player.getPlayerState(); if (ps !== 1 && ps !== 2) return;
      var h = plTitle(pl.id, pl.player.getCurrentTime(), pl.name); if (h !== pl.html) { pl.html = h; e.innerHTML = h; e.title = e.textContent; }
    }
    function plRecord(force) {
      if (!wOn() || !pl || !pl.player || !W || typeof pl.player.getCurrentTime !== "function") return;
      var now = Date.now(); if (!force && now - pl.lastAt < 15000) return;
      // 広告の間は状態が -1（未開始）のまま getCurrentTime が広告の再生位置を返す（2026-12-23 実測）。本編の再生中・一時停止・終了のときだけ記録する
      var ps; try { ps = pl.player.getPlayerState(); } catch (e) { return; }
      if (ps !== 1 && ps !== 2 && ps !== 0) return;
      var pos = pl.player.getCurrentTime(), d = pl.player.getDuration(), known = durOf(pl.id);
      if (!(pos >= 1)) return;
      if (known && d && Math.abs(d - known) > Math.max(120, known * 0.1)) return;
      pl.lastAt = now;
      W.progress(pl.id, pos, d || known);
      wRefreshCard(pl.id);
    }
    function plStop() { if (!pl) return; plRecord(true); clearInterval(pl.timer); if (W) W.flush(false); pl = null; }
    // 音量（cfg.volume があるページ＝カラオケ。既定20。2027-01-02 ユーザー指示）。プレーヤーのつまみで変えたら次からその音量で始める。iOS はページから変えられない
    var VK = "sp-vol:" + cfg.field, noVol = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    function volGet() { var v = null; try { v = localStorage.getItem(VK); } catch (e) { /* 無視 */ } return v === null || isNaN(+v) ? cfg.volume : +v; }
    function volWatch(me) {  // 1秒ごと。広告の切り替わりなど一瞬の変化を拾わないよう、3秒続いた変化だけ覚える
      if (!cfg.volume || noVol || !me.volSet || me.player.getPlayerState() !== 1) return;
      var v = Math.round(me.player.getVolume()); if (v === volGet()) { me.vn = 0; return; }
      if (me.vn && me.vv === v) { if (++me.vn >= 3) { me.vn = 0; try { localStorage.setItem(VK, v); } catch (e) { /* 無視 */ } } } else { me.vn = 1; me.vv = v; }
    }
    function play(id, t, name) {
      plStop(); SL = window.SongLoop; PW = (SL && SL.host) || window; PD = PW.document; if (SL) SL.hush(true);
      var p = $p("sp-player");
      if (!p) { p = PD.createElement("div"); p.id = "sp-player"; PD.body.appendChild(p);
        if (PD !== document) {  // 見た目（このページの CSS の #sp-player の部分と色）を親へ写す
          var cs = getComputedStyle(document.documentElement), st2 = PD.createElement("style"), out = "";
          Array.prototype.forEach.call(document.styleSheets, function (h) { try { Array.prototype.forEach.call(h.cssRules, function (r) { if (r.selectorText && r.selectorText.indexOf("#sp-player") >= 0) out += r.cssText; }); } catch (e) { /* ほかのサイトの CSS */ } });
          st2.textContent = out + "#sp-player{z-index:960!important;font-family:sans-serif}"; p.stEl = st2; PD.head.appendChild(st2);
          ["--line", "--ink", "--accent2"].forEach(function (k) { p.style.setProperty(k, cs.getPropertyValue(k)); }); p.style.color = cs.getPropertyValue("--ink");
        }
        p.addEventListener("click", function (e) { if (e.target.closest("[data-close]")) spClose(); }); }
      var head = '<div class="ph"><span id="sp-player-t">' + plTitle(id, t, name) + '</span><a href="' + yt(id) + "&t=" + t + 's" target="_blank" rel="noopener">YouTube で開く ↗</a><button data-close="1" aria-label="閉じる">✕</button></div>';
      var plain = '<iframe src="https://www.youtube.com/embed/' + encodeURIComponent(id) + "?start=" + t + '&autoplay=1&playsinline=1" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" title="プレーヤー"></iframe>';
      document.body.classList.add("has-player");
      // file:// で開いたときは埋め込みだけ（曲の移り変わりは分からない）
      if (!/^https?:/.test(location.origin)) { p.innerHTML = head + plain; return; }
      // IFrame API にプレーヤーを作らせる（作り済みの iframe に後から繋ぐと、開始位置が効かず再生位置も取れなかった）
      p.innerHTML = head + '<div id="sp-player-frame" class="frame"></div>';
      var me = pl = { id: id, name: name, player: null, timer: 0, lastAt: Date.now(), start: t, seeked: false };
      var fallback = setTimeout(function () { if (pl === me && !me.player) { pl = null; var f = $p("sp-player-frame"); if (f) f.outerHTML = plain; } }, 6000);
      ytApi().then(function () {
        if (pl !== me || !$p("sp-player-frame")) return;
        clearTimeout(fallback);
        me.player = new PW.YT.Player("sp-player-frame", {
          videoId: id, host: "https://www.youtube.com",
          playerVars: { start: t, autoplay: 1, playsinline: 1, rel: 0 },
          events: {
            onReady: function () { if (cfg.volume && !noVol) try { me.player.setVolume(volGet()); me.volSet = true; } catch (x) {} },
            onStateChange: function (e) {
              // 動画の前の広告のあと開始位置が効かなかったら1回だけ合わせる
              if (e.data === 1 && !me.seeked) { me.seeked = true; try { if (me.start > 5 && me.player.getCurrentTime() < me.start - 10) me.player.seekTo(me.start, true); } catch (x) {} }
              if (e.data === 2 || e.data === 0) plRecord(true);
            },
          },
        });
        var fr = me.player.getIframe && me.player.getIframe();
        if (fr) { fr.setAttribute("allow", "autoplay; encrypted-media; fullscreen; picture-in-picture"); fr.setAttribute("referrerpolicy", "strict-origin-when-cross-origin"); fr.title = "プレーヤー"; }
        me.timer = setInterval(function () { try { plNow(); volWatch(me); if (me.player && me.player.getPlayerState && me.player.getPlayerState() === 1) plRecord(false); } catch (x) {} }, 1000);
      });
    }

    // ── 視聴履歴の表示（NijiWatch）──
    function ytAt(id) { var w = wOn() ? W.state(id) : null; return yt(id) + (w && w.st === "part" && w.pos >= 30 ? "&t=" + Math.floor(w.pos) + "s" : ""); }
    function wBadge(id) {
      if (!wOn()) return "";
      var w = W.state(id);
      if (w.st === "done") return '<span class="wst done">✓ 視聴済み</span><span class="wbar" style="width:100%"></span>';
      if (w.st === "part") return '<span class="wst part">' + (w.pct ? "途中 " + w.pct + "%" : "開いた") + "</span>" + (w.pct ? '<span class="wbar" style="width:' + w.pct + '%"></span>' : "");
      return "";
    }
    function wOps(it) {
      if (!wOn()) return "";
      var w = W.state(it.id), resume = w.st === "part" && w.pos >= 30;
      return '<div class="wops"><button type="button" data-act="wplay" data-t="' + (resume ? Math.floor(w.pos) : 0) + '">▶ ' + (resume ? "続きから " + hms(Math.floor(w.pos)) : "ここで再生") + "</button>" +
        '<button type="button" data-act="wmark" class="' + (w.st === "done" ? "on" : "") + '" title="' + (w.st === "done" ? "未視聴に戻す" : "視聴済みにする") + '">' + (w.st === "done" ? "✓ 視聴済み" : "✓ 見た") + "</button></div>";
    }
    // 再生中の記録では一覧を描き直さない（開いているセットリストが閉じるため）。そのカードの印だけ差し替える
    function wRefreshCard(id) {
      Array.prototype.forEach.call(document.querySelectorAll('#sp-list article.item[data-id="' + id + '"]'), function (el) {
        var t = el.querySelector(".thumb"); if (t) { Array.prototype.forEach.call(t.querySelectorAll(".wst,.wbar"), function (e) { e.remove(); }); t.insertAdjacentHTML("beforeend", wBadge(id)); }
        var o = el.querySelector(".wops"); var it = (all.filter(function (x) { return x.it.id === id; })[0] || {}).it;
        if (o && it) o.outerHTML = wOps(it);
        var a = el.querySelector("a.v"); if (a) a.href = ytAt(id);
      });
    }
    function durOf(id) { for (var i = 0; i < all.length; i++) if (all[i].it.id === id) return all[i].it.dur || 0; return 0; }

    // 投稿主（チャンネルの人）。ゲスト出演はほかの人の枠なので、その人を出す。枠主・コラボ相手は別に書かない（2027-01-02 ユーザー指示「サムネイルと投稿主を見れば分かる」）
    var byName = null;
    function poster(x) {
      if (!x.it.guest) return { name: x.l ? x.l.name : x.slug, face: x.l && x.l.face };
      if (!byName) { byName = {}; ((S.roster() || {}).livers || []).forEach(function (l) { byName[fold(l.name)] = l; }); }
      var h = byName[fold(x.it.host)]; return { name: x.it.host, face: h && h.face };
    }
    function genreLine(sl) {  // 「アニメ 8・ボカロ 4」。多い順に3つまで
      if (!SDB || !sl.length) return "";
      var c = {}; sl.forEach(function (s) { s.g.forEach(function (g) { c[g] = (c[g] || 0) + 1; }); });
      var ks = Object.keys(c).sort(function (a, b) { return (b === st.g) - (a === st.g) || c[b] - c[a]; }).slice(0, 3);
      return ks.length ? '<span class="gmix">' + ks.map(function (g) { return '<span class="gt' + (g === st.g ? " on" : "") + '">' + esc(g) + " " + c[g] + "</span>"; }).join("") + "</span>" : "";
    }
    function card(x, now) {
      var it = x.it, ps = poster(x), sl = cfg.setlists ? songs(it.id) : [], hits = sl.filter(function (s) { return songHit(it.id, s); }), by = sl.filter(function (s) { return mark(it.id, s) === "by"; }).length;
      // 人を選んでいて歌った人が分かる配信は、セットリストを開いて目立たせる。上に抜き出す曲は曲名・歌手名で当たったものだけ
      if (st.qp.some(function (p) { return p.length; })) hits = hits.filter(function (s) { return st.qw.some(function (w) { return s.k.indexOf(w) >= 0; }); });
      var nowho = sl.length && CAST[it.id] && !WHO[it.id];
      return '<article class="item" data-id="' + esc(it.id) + '"><a class="v" href="' + ytAt(it.id) + '" target="_blank" rel="noopener" title="' + esc(it.title) + '">' +
        '<div class="thumb"><img loading="lazy" decoding="async" src="' + th(it.id) + '" alt="">' + (it.members ? '<span class="lk">🔒 メン限</span>' : "") +
        (now - it.ts < 14 * 86400 ? '<span class="new">NEW</span>' : "") + (it.dur ? '<span class="du">' + dur(it.dur) + "</span>" : "") + wBadge(it.id) + "</div>" +
        '<div class="tx"><span class="t">' + esc(it.title) + "</span>" +
        '<span class="s">' + (ps.face ? '<img src="' + esc(S.img(ps.face, 40)) + '" alt="">' : "") + esc(ps.name) + "・" + ymd(it.ts, it.approx) +
        (x.co === "guest" ? '<span class="tg gu">ゲスト出演</span>' : x.co === "collab" ? '<span class="tg co">コラボ</span>' : "") +
        x.tags.slice(0, 3).map(function (t) { return '<span class="tg">' + esc(t) + "</span>"; }).join("") + "</span>" +
        genreLine(sl) +
        "</div></a>" + wOps(it) +
        (hits.length ? '<ul class="set hits">' + hits.map(function (s) { return songLi(it.id, s, true); }).join("") + "</ul>" : "") +
        (sl.length ? '<details class="setd"' + (opened.set[it.id] ? " open" : "") + "><summary>🎵 セットリスト " + sl.length + " 曲" + (by ? '<b class="byn">' + esc(st.who.length === 1 ? pname(st.who[0]) : "選んだ人") + " " + by + " 曲</b>" : "") + "</summary>" +
          (nowho ? '<p class="nowho">コラボの配信ですが、誰が歌ったかの記録が見つかっていません</p>' : "") +
          setHtml(it.id, sl) + "</details>" : "") +
        '<div class="ops"><button class="no" data-act="no">' + esc(cfg.label) + "ではない</button>" +
        (cfg.collab && !it.guest ? '<button data-act="co">' + (x.co === "collab" ? "ソロにする" : "コラボにする") + "</button>" : "") + "</div></article>";
    }
    function renderCand(xs, pool) {
      var mine = xs.filter(function (x) { return pass(x, "", pool); });
      var cand = mine.filter(function (x) { return x.j === "cand" || (showOff && x.j === "off"); }).sort(function (a, b) { return b.it.ts - a.it.ts; });
      $("sp-cand-n").textContent = mine.filter(function (x) { return x.j === "cand"; }).length + " 件";
      $("sp-cand-list").innerHTML = cand.map(function (x) {
        var why = x.c.kind === "ゲーム" ? "ゲーム配信（" + (x.c.series || "") + "）" : "「" + (x.it.title.normalize("NFKC").match(cfg.pick) || [""])[0] + "」を含む";
        return '<li data-id="' + esc(x.it.id) + '" class="' + (x.j === "off" ? "off" : "") + '"><img loading="lazy" decoding="async" src="' + th(x.it.id) + '" alt=""><span class="tt"><a href="' + yt(x.it.id) + '" target="_blank" rel="noopener">' +
          (x.it.members ? "🔒 " : "") + esc(x.it.title) + '</a><span class="why">' + esc(x.l ? x.l.name : x.slug) + "・" + ymd(x.it.ts, x.it.approx) + "・" + esc(why) + "</span></span>" +
          '<span class="ops" style="display:flex"><button class="yes" data-act="yes">入れる</button>' + (x.j === "off" ? '<button data-act="undo">戻す</button>' : '<button class="no" data-act="no">違う</button>') + "</span></li>";
      }).join("") || '<li style="color:var(--sub)">確認が必要な候補はありません。</li>';
    }

    // ── 保存（整理データ classify の videos[id][cfg.field]）──
    function saveMsg(t, ng) { var e = $("sp-save"); e.textContent = t; e.className = "save" + (ng ? " ng" : ""); }
    function setFlag(ids, v, field) {
      field = field || cfg.field;
      saveMsg("保存中…");
      return C.update("classify", function (d) {
        d.videos = d.videos || {};
        ids.forEach(function (id) {
          var e = d.videos[id] || {};
          if (v === null) delete e[field]; else e[field] = v;
          if (Object.keys(e).length) d.videos[id] = e; else delete d.videos[id];
        });
      }, cur).then(function (r) {
        cur = { data: r.data, rev: r.rev };
        saveMsg(r.where === "cloud" ? "保存しました（全端末に反映）" : "この端末だけに保存しました（クラウドに接続できません）", r.where !== "cloud");
        render();
      }).catch(function (e) { saveMsg(String(e.message || e), true); });
    }

    // ── 操作 ──
    function syncUrl() {
      var p = new URLSearchParams(); if (st.v) p.set("v", st.v);
      if (st.ls.length) p.set("l", st.ls.join(",")); if (st.all) p.set("all", "1"); if (st.tag) p.set("tag", st.tag); if (st.m) p.set("m", st.m); if (st.co) p.set("co", st.co); if (st.g) p.set("g", st.g);
      if (st.y) p.set("y", st.y); if (st.q) p.set("q", st.q); if (st.sort !== "new") p.set("sort", st.sort); if (st.w) p.set("w", st.w);
      history.replaceState(null, "", p.toString() ? "?" + p.toString() : location.pathname);
    }
    function setSeg(id, v) { Array.prototype.forEach.call($(id).querySelectorAll("button"), function (b) { b.setAttribute("aria-pressed", String(b.dataset.v === v)); }); }
    function upd() { render(); syncUrl(); }
    $("sp-livers").addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.dataset.more) { st.all = !st.all; return upd(); }  // 隠していても選択中の人は出したまま
      var s = b.dataset.l;
      if (!s) st.ls = []; else { var i = st.ls.indexOf(s); if (i >= 0) st.ls.splice(i, 1); else st.ls.push(s); }
      upd();
    });
    $("sp-tags").addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return; st.tag = st.tag === b.dataset.t ? "" : b.dataset.t; upd(); });
    if ($("sp-genres")) $("sp-genres").addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return; st.g = st.g === b.dataset.g ? "" : b.dataset.g; st.sort = st.g ? "genre" : st.sort === "genre" ? "new" : st.sort; songMax = 100; upd(); });
    $("sp-collab").addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return; st.co = b.dataset.v; setSeg("sp-collab", st.co); upd(); });
    $("sp-members").addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return; st.m = b.dataset.v; setSeg("sp-members", st.m); upd(); });
    $("sp-year").addEventListener("change", function () { st.y = this.value; upd(); });
    $("sp-sort").addEventListener("change", function () { st.sort = this.value; upd(); });
    $("sp-q").addEventListener("input", function () { st.q = this.value; songMax = 100; upd(); });
    if (cfg.setlists) {
      $("sp-list").addEventListener("toggle", function (e) {
        if (!e.target.classList.contains("setd")) return; var id = e.target.closest("[data-id]").dataset.id;
        if (e.target.open === !!opened.set[id]) return; if (e.target.open) opened.set[id] = 1; else { delete opened.set[id]; delete scrolls[id]; } saveOpen();
      }, true);
      $("sp-list").addEventListener("scroll", function (e) { if (e.target.dataset && e.target.dataset.scr) scrolls[e.target.dataset.scr] = e.target.scrollTop; }, true);
      $("sp-view").addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return; st.v = b.dataset.v; setSeg("sp-view", st.v); upd(); });
      $("sp-songs").addEventListener("click", function (e) {
        if (e.target.closest("#sp-more-songs")) { songMax += 200; render(); return; }
        var b = e.target.closest("button.sg"); if (!b) return;
        var k = b.parentNode.dataset.k; songOpen[k] = b.getAttribute("aria-expanded") !== "true"; saveOpen(); render();
      });
    }
    document.addEventListener("click", function (e) {  // Ctrl・中クリックなどは普通のリンクとして YouTube を開く
      var a = e.target.closest("a[data-play]"); if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault(); play(a.dataset.play, +a.dataset.t, a.dataset.n);
    });
    if ($("sp-watch")) $("sp-watch").addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return; st.w = b.dataset.v; setSeg("sp-watch", st.w); upd(); });
    window.addEventListener("pagehide", spClose); window.addEventListener("sd-leave", spClose);
    $("sp-curate").addEventListener("click", function () { curating = !curating; this.setAttribute("aria-pressed", String(curating)); document.body.classList.toggle("is-curating", curating); });
    $("sp-list").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-act]"); if (!b) return; e.preventDefault();
      var id = b.closest("[data-id]").dataset.id;
      if (b.dataset.act === "wplay") { var xi = all.filter(function (y) { return y.it.id === id; })[0]; play(id, +b.dataset.t || 0, xi ? xi.it.title : ""); return; }
      if (b.dataset.act === "wmark") { W.mark(id, W.state(id).st !== "done"); render(); return; }
      if (b.dataset.act === "co") { var x = all.filter(function (y) { return y.it.id === id && !y.it.guest; })[0]; setFlag([id], !(x && x.co === "collab"), "collab"); return; }
      setFlag([id], false);
    });
    $("sp-cand-toggle").addEventListener("click", function () { var c = $("sp-cand"); c.hidden = !c.hidden; this.textContent = c.hidden ? "表示する" : "隠す"; });
    $("sp-cand-list").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-act]"); if (!b) return;
      setFlag([b.closest("[data-id]").dataset.id], b.dataset.act === "yes" ? true : b.dataset.act === "no" ? false : null);
    });
    $("sp-show-off").addEventListener("click", function () { showOff = !showOff; this.setAttribute("aria-pressed", String(showOff)); this.textContent = showOff ? "「違う」にしたものを隠す" : "「違う」にしたものも表示"; render(); });
    $("sp-auto-game").addEventListener("click", function () {
      var ids = judged().filter(function (x) { return x.j === "cand" && x.c.kind === "ゲーム"; }).map(function (x) { return x.it.id; });
      if (!ids.length) { saveMsg("ゲーム配信の候補はありません"); return; }
      setFlag(ids, false).then(function () { saveMsg("ゲーム配信の候補 " + ids.length + " 件を「違う」にしました（「違う」にしたものも表示 → 戻す で取り消せます）"); });
    });

    // ── 起動 ──
    var q = new URLSearchParams(location.search);
    st.ls = (q.get("l") || "").split(",").filter(Boolean); st.all = q.get("all") === "1"; st.tag = q.get("tag") || ""; st.g = cfg.setlists ? q.get("g") || "" : "";
    st.m = ["only", "none"].indexOf(q.get("m")) >= 0 ? q.get("m") : ""; st.y = q.get("y") || ""; st.q = q.get("q") || "";
    st.sort = ["old", "long", "genre"].indexOf(q.get("sort")) >= 0 ? q.get("sort") : "new";
    st.co = ["solo", "collab", "guest", "own"].indexOf(q.get("co")) >= 0 ? q.get("co") : "";
    st.v = cfg.setlists && q.get("v") === "song" ? "song" : ""; if (cfg.setlists) setSeg("sp-view", st.v);
    st.w = ["none", "part", "done"].indexOf(q.get("w")) >= 0 ? q.get("w") : ""; if ($("sp-watch")) setSeg("sp-watch", st.w);
    if (W && $("sp-watchbar")) W.bar($("sp-watchbar"));
    var wLast = "";  // 記録・読み込みで状態が変わったら描き直す（再生中の15秒ごとの記録は wRefreshCard だけ）
    if (W) W.onChange(function () { var k = W.status() + "|" + W.has(); if (D && (k !== wLast || !pl)) { wLast = k; render(); } });
    $("sp-q").value = st.q; $("sp-sort").value = st.sort; setSeg("sp-members", st.m); setSeg("sp-collab", st.co);
    var v = Math.floor(Date.now() / 300000);
    S.loadRoster(function () {
      Promise.all([loadScript(cfg.dataUrl + "?v=" + v), loadScript("../data/nijisanji-activity.js?v=" + v), cfg.setlists ? loadScript("../data/nijisanji-setlists.js?v=" + v) : null, cfg.setlists ? loadScript("../data/nijisanji-songdb.js?v=" + v) : null]).then(function () {
        var NS = window.NIJISANJI_SETLISTS || {}; SETS = NS.sets || {}; WHO = NS.who || {}; CAST = NS.cast || {}; SDB = window.NIJISANJI_SONGDB || null;
        if (st.g && !(SDB && SDB.genres.indexOf(st.g) >= 0)) st.g = "";
        D = window[cfg.dataVar]; A = window.NIJISANJI_ACTIVITY || null;
        if (!D) { $("sp-list").innerHTML = '<div class="empty">' + esc(cfg.label) + "のデータを読み込めませんでした。</div>"; return; }
        var f = new Date(D.fetchedAt); $("sp-updated").textContent = "全期間の見直し " + (f.getMonth() + 1) + "/" + f.getDate();
        slugsAll = (D.targets || Object.keys(D.livers)).slice();
        if (A) Object.keys(A.livers).forEach(function (s) { if (slugsAll.indexOf(s) < 0) slugsAll.push(s); });
        return C.load("classify").then(function (r) { cur = r; build(); render(); });
      });
    });
    window.SpecialPage = { judged: judged, state: st, player: function () { return pl; } };  // 確認用
  }
  window.SpecialList = { start: start };
})();
