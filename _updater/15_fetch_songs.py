"""推し（推しユニットのメンバー全員＋推しライバー）の歌動画（歌ってみた・オリジナル曲）の一覧を作る（2026-12-23 ユーザー指示。歌枠は scrape/07）。

集め方（対象は 04 の targets()）:
  1. 本人のチャンネルの「動画」タブ全件（yt-dlp --flat-playlist、日本語の題名）から、題名が歌らしい 1〜10 分のもの
  2. にじさんじ Wiki の本人のページ・歌動画のページにある動画のリンク。ほかのチャンネルで公開されたコラボ（例: 五十嵐梨花の「カトラリー」= 杏戸ゆげのチャンネル）はこれで入る
     歌枠・ライブ・コーラス参加・Shorts・原曲の欄は除く。本人のチャンネル以外の動画は、題名が歌らしく、題名か説明欄に本人の名前があるものだけ（原曲の動画を入れないため）
  日付・チャンネル名: Wiki の動画一覧（scrape/08 の wiki-videos.json）→ RSS（直近15件）→ 1本ずつ動画のページ（--max-meta 件まで。
    GitHub Actions のサーバーからは拒否されるので Actions では 0。残りは PC で取る）。取ったものは song-meta.json に残す。どれも無ければチャンネル一覧の「1年前」などからのおおよそ（about: true）
手直し: 歌動画でないものは画面の「✎ 整理」で外す（整理データ part=gallery の songOff）。★は songFav。最初から★の曲は下の DEFAULT_FAV
使うところ: nijisanji/songs.html、mobile-hub トップの再生（hub-player.js）
出力: <out-dir>/nijisanji-songs.js = window.NIJISANJI_SONGS = {fetchedAt, targets, defaultFav, songs: [{id, title, ch, livers:[slug], other, collab, kind, date, dur}]}
使い方: python scrape/15_fetch_songs.py [--max-age-hours 100] [--max-meta 300] [--reuse]（--reuse = 前に取った一覧だけで作り直す）
"""
import argparse
import importlib
import json
import re
import subprocess
import sys
import time
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
A04 = importlib.import_module("04_fetch_nijisanji_activity")
W08 = importlib.import_module("08_fetch_wiki_video_lists")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = HERE.parent
JST = timezone(timedelta(hours=9))
PREFIX = "window.NIJISANJI_SONGS = "
DEFAULT_FAV = ["eCo_cnuNOm8"]  # カトラリー（杏戸ゆげ / 五十嵐梨花）。2026-12-23 ユーザーが例に挙げた曲
YTDLP = ["yt-dlp", "--no-update", "--no-warnings", "--extractor-args", "youtube:lang=ja"]
SONG = re.compile(r"歌ってみ|うたってみ|歌ってもらった|cover|カバー|歌って踊って|歌いました|\bMV\b|(?<![A-Za-z])MV(?![A-Za-z])|music video|オリジナル(楽|ソング)?曲?[】\])]|オリジナル(楽)?曲|オリジナルソング|"
                  r"original (song|rap|mv)|弾き?語り|歌わせて|lyric video|official (audio|video)|feat\.", re.I)
NOT = re.compile(r"クロスフェード|cross ?fade|xfd|試聴|切り抜き|告知|メイキング|making|お知らせ|予告|teaser|trailer|オフボーカル|off ?vocal|instrumental|まとめ|歌枠|人力|監督へ", re.I)
ORIG = re.compile(r"オリジナル|original|(?<![A-Za-z])MV(?![A-Za-z])|music video|official (audio|video)|1st|2nd|3rd", re.I)
COVER = re.compile(r"歌ってみ|うたってみ|cover|カバー|歌って踊って|歌わせて|歌いました", re.I)
H_NG = re.compile(r"歌枠|コーラス|shorts|ショート|踊って|切り抜き|配信|ライブ|live|原曲|本家|関連|公式番組|ゲーム|3D", re.I)
H_OK = re.compile(r"歌ってみた|歌動画|オリジナル(楽)?曲|カバー|歌唱まとめ|歌まとめ|MV", re.I)
VID = re.compile(r"(?:watch\?v=|youtu\.be/|/embed/|/vi/)([\w-]{11})")


def norm(s):
    return unicodedata.normalize("NFKC", s or "")


def wiki_pages(name, pages):
    """本人のページ＋歌動画のページ（無ければ歌唱まとめ）"""
    sub = [p for p in pages if p.startswith(name + "/") and not re.search(r"ランダム|歌枠|ギャラリー|装飾|おすすめ", p)]
    lst = [p for p in sub if re.search(r"(歌動画|過去歌動画埋め込み|過去の歌動画|歌ってみた|曲動画一覧|歌唱まとめ/(ソロ|コラボ)(カバー)?|歌まとめ/カバー曲)$", p)]
    return [name] + (lst or [p for p in sub if re.search(r"(歌唱まとめ|歌まとめ)$", p)])


def parse_wiki(page, body):
    """[動画ID]。見出しで歌の欄だけに絞る（歌動画だけのページは、除く見出し以外すべて）"""
    m = re.search(r'id="content"', body)
    body = body[m.start():] if m else body
    whole, path, out = "/" in page, {}, []
    for t in re.finditer(r"<h([2-5])\b[^>]*>(.*?)</h\1>|<(?:a|img|iframe)\b[^>]*>", body, re.S):
        if t[1]:
            lv = int(t[1]); path = {k: v for k, v in path.items() if k < lv}; path[lv] = norm(W08.text(t[2])); continue
        v = VID.search(W08.html.unescape(W08.urllib.parse.unquote(t[0])))
        hs = " > ".join(path.values())
        if v and not H_NG.search(hs) and (whole or H_OK.search(hs)) and v[1] not in out:
            out.append(v[1])
    return out


def meta(vid):
    """動画のページを1回読んで題名・チャンネル・日付を取る（1本1秒弱。yt-dlp だと1本15秒ほどかかる）"""
    try:
        q = urllib.request.Request(f"https://www.youtube.com/watch?v={vid}&hl=ja", headers={"User-Agent": W08.UA, "Accept-Language": "ja"})
        h = urllib.request.urlopen(q, timeout=30).read().decode("utf-8")
        j = json.JSONDecoder().raw_decode(h[re.search(r"ytInitialPlayerResponse\s*=\s*", h).end():])[0]
    except Exception:  # noqa: BLE001
        return None
    st, d = j["playabilityStatus"].get("status"), j.get("videoDetails") or {}
    f = (j.get("microformat") or {}).get("playerMicroformatRenderer") or {}
    if st == "LOGIN_REQUIRED" and "bot" in json.dumps(j["playabilityStatus"]).lower():
        return None  # 機械からの取得を断られている
    if not d.get("title"):
        return {"gone": True} if st in ("ERROR", "UNPLAYABLE", "LOGIN_REQUIRED") else None
    ts = (f.get("liveBroadcastDetails") or {}).get("startTimestamp") or f.get("publishDate") or ""
    return {"title": d["title"], "ch": d.get("author") or "", "dur": int(d.get("lengthSeconds") or 0), "desc": norm(d.get("shortDescription"))[:3000],
            "date": datetime.fromisoformat(ts).astimezone(JST).strftime("%Y-%m-%d") if ts else "", "members": st == "UNPLAYABLE"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-age-hours", type=float)
    ap.add_argument("--roster", type=Path, default=ROOT / "templates/data/nijisanji-roster.js")
    ap.add_argument("--pages", type=Path, default=ROOT / "templates/data/wikiwiki-pages.js")
    ap.add_argument("--out-dir", type=Path, default=ROOT / "templates/data")
    ap.add_argument("--cache", type=Path, default=ROOT / "scrape/cache")
    ap.add_argument("--max-meta", type=int, default=300)
    ap.add_argument("--reuse", action="store_true")
    a = ap.parse_args()
    out = a.out_dir / "nijisanji-songs.js"
    old = A04.load_js(out, PREFIX)
    if a.max_age_hours and old and (datetime.now(JST) - datetime.fromisoformat(old["fetchedAt"])).total_seconds() < a.max_age_hours * 3600:
        print("[skip] 歌動画は新しい"); return 0
    roster = A04.load_js(a.roster, "window.NIJISANJI_ROSTER = ")
    names = next(w for w in A04.load_js(a.pages, "window.WIKIWIKI_PAGES = ")["wikis"] if w["key"] == "nijisanji")["pages"]
    L = {x["slug"]: x for x in roster["livers"]}
    slugs = [s for s in A04.targets(roster) if s in L]

    def load(n, d):
        p = a.cache / n
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else d

    def save(n, d):
        (a.cache / n).write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    chans, wiki, metas = load("song-channels.json", {}), load("wiki-songs.json", {}), load("song-meta.json", {})
    approx = load("song-approx.json", {})
    cids, times, wlist = load("nijisanji-channels.json", {}), {}, {}
    for p in load("wiki-videos.json", {"pages": {}})["pages"].values():
        for w in p.get("items", []):
            times.setdefault(w["id"], w["date"]); wlist.setdefault(w["id"], w)

    if not a.reuse:
        def job_channels():
            for s in slugs:
                try:
                    cid = A04.channel_id(s, cids)
                    if not cid: continue
                    r = subprocess.run(YTDLP + ["--flat-playlist", "-J", "https://www.youtube.com/" + (cid if cid[0] == "@" else "channel/" + cid) + "/videos"], capture_output=True, timeout=600)
                    if r.returncode: raise RuntimeError(r.stderr.decode("utf-8", "replace")[-160:])
                    es = json.loads(r.stdout.decode("utf-8")).get("entries") or []
                    # 日付のおおよそ（「1年前」などから。日本語の一覧では取れないので、もう1回読む）
                    ap_ = subprocess.run(["yt-dlp", "--no-update", "--no-warnings", "--flat-playlist", "--extractor-args", "youtubetab:approximate_date", "--print", "%(id)s %(timestamp)s",
                                          "https://www.youtube.com/" + (cid if cid[0] == "@" else "channel/" + cid) + "/videos"], capture_output=True, timeout=600)
                    for ln in ap_.stdout.decode("utf-8", "replace").splitlines():
                        v, _, ts = ln.partition(" ")
                        if ts.isdigit(): approx[v] = datetime.fromtimestamp(int(ts), JST).strftime("%Y-%m-%d")
                    chans[s] = [{"id": x["id"], "title": x["title"], "dur": int(x.get("duration") or 0), "members": x.get("availability") == "subscriber_only"} for x in es if x.get("title")]
                    if cid[0] == "U":
                        for v, ts in A04.rss_times(cid).items():
                            times.setdefault(v, datetime.fromtimestamp(ts, JST).strftime("%Y-%m-%d"))
                except Exception as e:  # noqa: BLE001  取れなければ前回の分を使う
                    print(f"[warn] {s}: {e}", file=sys.stderr)
                time.sleep(3)

        def job_wiki():
            for s in slugs:
                for p in wiki_pages(L[s].get("wiki") or L[s]["name"], names):
                    try:
                        wiki[p] = parse_wiki(p, W08.get(p))
                    except Exception as e:  # noqa: BLE001
                        print(f"[warn] wiki {p}: {e}", file=sys.stderr)
                    time.sleep(10)  # 8秒間隔でも約10ページごとに 429 になる
        with ThreadPoolExecutor(2) as ex:
            for f in [ex.submit(job_channels), ex.submit(job_wiki)]: f.result()
        save("song-channels.json", chans); save("song-approx.json", approx); save("wiki-songs.json", wiki); save("nijisanji-channels.json", cids)

    songs = {}  # id -> 曲
    def is_song(t, d):
        t = norm(t)
        return bool(SONG.search(t)) and not NOT.search(t) and (not d or 60 <= d <= 600)
    own = {}
    for s in slugs:
        for x in chans.get(s, []):
            own[x["id"]] = (s, x)
            if not x["members"] and is_song(x["title"], x["dur"]):
                songs[x["id"]] = {"id": x["id"], "title": x["title"], "ch": L[s]["name"], "livers": [s], "own": True, "dur": x["dur"]}
    wl = {}  # wiki にあった動画 -> 載っていたライバー
    for s in slugs:
        for p in wiki_pages(L[s].get("wiki") or L[s]["name"], names):
            for v in wiki.get(p, []):
                wl.setdefault(v, [])
                if s not in wl[v]: wl[v].append(s)
    need = [v for v in wl if v not in own and v not in metas and v not in wlist]
    need += [v for v in wl if v not in own and v not in metas and v in wlist and is_song(wlist[v]["title"], 0)]
    need += [v for v in songs if v not in times and v not in metas]
    # 新しい曲から（wiki・チャンネルの並びのまま）。続けて失敗したら止める
    todo, bad = need[:a.max_meta], 0
    for i in range(0, len(todo), 10):
        rs = []
        for v in todo[i:i + 10]:  # 1本ずつ間を空ける（2026-12-23、3本同時・約270本で 429 になった）
            rs.append(meta(v)); time.sleep(3)
            if len(rs) >= 3 and not any(rs): break
        for v, r in zip(todo[i:i + 10], rs):
            if r: metas[v] = r
        print(f"[meta] {min(i + 10, len(todo))}/{len(need)} 失敗 {sum(1 for r in rs if not r)}", flush=True)
        if not any(rs): bad += 1
        if bad: print("[warn] YouTube に断られているようなので止める（残りは次回）", file=sys.stderr); break

    def names_of(s):
        l = L[s]; n = [l["name"], l.get("enName") or ""] + [w for w in (l.get("enName") or "").split() if len(w) >= 5]
        return [norm(x).lower().replace(" ", "").replace("・", "") for x in n if x]
    # 説明欄の文章は残さず、名前が出ていた推しだけを控えに残す（控えは公開リポジトリに置くため）
    allow = {s: names_of(s) for s in L}
    for m in metas.values():
        if "desc" in m:
            hay = norm(m["title"] + " " + m["ch"] + " " + m.pop("desc")).lower().replace(" ", "").replace("・", "")
            m["who"] = [s for s, ns in allow.items() if any(n in hay for n in ns)]
    save("song-meta.json", metas)
    units = {u["name"]: u["members"] for u in roster["units"]}
    for v, ss in wl.items():
        if v in songs: continue
        if v in own:
            s, x = own[v]; t = norm(x["title"])  # wiki の歌の欄にある本人の動画は、題名に「歌ってみた」などが無くても入れる
            if not x["members"] and not NOT.search(t) and 60 <= x["dur"] <= 600:
                songs[v] = {"id": v, "title": x["title"], "ch": L[s]["name"], "livers": [s], "own": True, "dur": x["dur"]}
            continue
        m = metas.get(v)
        if not m and v in wlist and is_song(wlist[v]["title"], 0):  # Wiki の動画一覧（出演した動画）に載っているもの。長さは分からない
            w = wlist[v]
            songs[v] = {"id": v, "title": w["title"], "ch": w["host"], "livers": list(ss), "own": False, "dur": 0}; continue
        if not m or m.get("gone") or m.get("members") or not is_song(m["title"], m["dur"]): continue
        ok = [s for s in ss if s in m.get("who", [])]
        if ok: songs[v] = {"id": v, "title": m["title"], "ch": m["ch"], "livers": ok, "own": False, "dur": m["dur"]}
    # 照合の準備は1回だけ（曲ごとに作ると 曲×ユニット数 で数分かかる）
    by = {l["name"]: s for s, l in L.items()} | {l["enName"]: s for s, l in L.items() if l.get("enName")}
    um = [(norm(u), re.compile(r"(?<![A-Za-z])" + re.escape(norm(u)) + r"(?![A-Za-z])"), {by.get(m.strip("()")) for m in ms}) for u, ms in units.items() if len(u) >= 3 and len(ms) > 1]
    flat = {l["slug"]: norm(l["name"]).lower().replace(" ", "").replace("・", "") for l in roster["livers"]}
    res = []
    for v, x in songs.items():
        t = norm(x["title"]); tl = t.lower().replace(" ", "").replace("・", "")
        for s in slugs:  # 題名に名前がある推し・wiki に載っていた推しも歌っている人に入れる
            if s not in x["livers"] and (flat[s] in tl or (x["own"] and s in wl.get(v, []))):
                x["livers"].append(s)
        # 題名かチャンネル名がユニット名なら、そのユニットの推しも入れる（すでに1人は入っているユニットだけ）
        tc = t + " / " + norm(x["ch"])
        for u, rx, mem in um:
            if u in tc and mem & set(x["livers"]) and rx.search(tc):
                x["livers"] += [s for s in slugs if s in mem and s not in x["livers"]]
        date = (metas.get(v) or {}).get("date") or times.get(v, "")
        about = not date and v in approx  # 日付がおおよそ（年だけ正しい程度）
        date = date or approx.get(v, "")
        rest = [l["name"] for l in roster["livers"] if l["slug"] not in x["livers"] and len(l["name"]) >= 3 and flat[l["slug"]] in tl]
        unit = any(u in t for u, _, _ in um)
        res.append({"id": v, "title": x["title"], "ch": x["ch"], "livers": x["livers"], "other": not x["own"], "collab": bool(len(x["livers"]) > 1 or rest or unit or re.search(r"[×✕]", t) or not x["own"]),
                    "kind": "cover" if COVER.search(t) or not ORIG.search(t) else "original", "date": date, "about": about, "dur": x["dur"]})
    res.sort(key=lambda x: x["date"] or "0", reverse=True)
    if old and len(res) < len(old["songs"]) * 0.7:
        print(f"[error] 曲が {len(old['songs'])} → {len(res)} に減ったので書き出さない", file=sys.stderr); return 1
    data = {"fetchedAt": datetime.now(JST).isoformat(timespec="seconds"), "targets": slugs, "defaultFav": DEFAULT_FAV, "songs": res}
    out.write_text(PREFIX + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(f"[write] {out.name} {len(res)} 曲（ほかのチャンネル {sum(x['other'] for x in res)}・オリジナル {sum(x['kind'] == 'original' for x in res)}・日付がおおよそ {sum(x['about'] for x in res)}・不明 {sum(not x['date'] for x in res)}）、情報待ち {max(0, len(need) - a.max_meta)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
