"""にじさんじ Wiki（wikiwiki.jp/nijisanji）の各ライバーの「動画一覧/<年>」から、出演した配信・動画を集める（2026-12-22）。

用途（scrape/07 が読む）:
  - ほかのチャンネルの配信への参加（ゲスト出演）を知る。wiki では「(町田ちまのチャンネル)」のように枠の持ち主が書かれている
  - 自分の配信も日付つきで載っているので、YouTube に1本ずつ問い合わせずに正確な日付（日単位）を付ける
対象: 07 と同じ（scrape/04 の targets()）。ページ名は wikiwiki のページ名一覧（templates/data/wikiwiki-pages.js、scrape/01）から
  「<名前>/動画一覧…/<年を含む名前>」を選ぶ（切り抜き・公式番組のページは除く）
取得: 1ページずつ間を空けて（--wait 秒）。過去の年のページは一度取ったら取り直さない（今年と去年だけ毎回取り直す）
出力: <cache>/wiki-videos.json = {"fetchedAt", "pages": {ページ名: {"fetchedAt", "items": [...]}}, "livers": {slug: [ページ名…]}}
  item = {"id", "title", "date": "YYYY-MM-DD", "host": "町田ちま" または ""（自分の枠・不明）, "note": 補足の文}

使い方: python scrape/08_fetch_wiki_video_lists.py [--roster ...] [--pages ...] [--cache ...] [--wait 8] [--only slug ...]
"""
import argparse
import html
import importlib
import json
import re
import sys
import time
import urllib.parse
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
A04 = importlib.import_module("04_fetch_nijisanji_activity")  # targets()・load_js() を使う

ROOT = HERE.parent
JST = timezone(timedelta(hours=9))
BASE = "https://wikiwiki.jp/nijisanji/"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"
YT = re.compile(r'<a class="ext" href="https?://(?:www\.)?(?:youtube\.com/(?:watch\?v=|live/)|youtu\.be/)([\w-]{11})[^"]*"[^>]*>(.*?)</a>', re.S)


def get(page):
    """429（アクセスが多すぎる）は1分・2分・3分待って取り直す（2026-12-22、2秒間隔だと5ページ目で429になった）"""
    url = BASE + urllib.parse.quote(page)
    for k in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ja"}), timeout=60) as r:
                return r.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            if e.code != 429 or k == 3:
                raise
            print(f"[wait] 429 なので {60 * (k + 1)} 秒待つ: {page}", file=sys.stderr, flush=True)
            time.sleep(60 * (k + 1))


def text(s):
    s = re.sub(r'<span class="system-icon[^"]*"[^>]*></span>', "", s)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", s))).strip()


def parse(page, body):
    """<li>MM/DD ■<a 動画>タイトル</a>(〇〇のチャンネル) 補足</li> を読む"""
    y = re.search(r"(20\d\d)", page.split("/")[-1]) or re.search(r"(20\d\d)", page)
    year = int(y.group(1))
    out, seen = [], set()
    for li in re.findall(r"<li>(.*?)</li>", body, re.S):
        m = re.match(r"\s*(\d{1,2})/(\d{1,2})", li)
        if not m:
            continue
        mo, d = int(m.group(1)), int(m.group(2))
        if not (1 <= mo <= 12 and 1 <= d <= 31):
            continue
        links = list(YT.finditer(li))
        for k, a in enumerate(links):
            vid = a.group(1)
            if vid in seen:
                continue
            seen.add(vid)
            rest = li[a.end(): links[k + 1].start() if k + 1 < len(links) else len(li)]
            rest_t = text(rest)
            h = re.match(r"\(([^()]*?)のチャンネル\)", rest_t) or re.match(r"\(([^()]*?)\)", rest_t)
            host = h.group(1).strip() if h and "のチャンネル" in rest_t[: h.end()] else ""
            note = (rest_t[h.end():] if h else rest_t).strip(" ※")
            out.append({"id": vid, "title": text(a.group(2)), "date": f"{year:04d}-{mo:02d}-{d:02d}", "host": host, "note": note[:120]})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--roster", type=Path, default=ROOT / "templates" / "data" / "nijisanji-roster.js")
    ap.add_argument("--pages", type=Path, default=ROOT / "templates" / "data" / "wikiwiki-pages.js", help="scrape/01 の wikiwiki ページ名一覧")
    ap.add_argument("--cache", type=Path, default=ROOT / "scrape" / "cache")
    ap.add_argument("--wait", type=float, default=8.0, help="ページごとに空ける秒数（wikiwiki は2秒間隔だと429になる）")
    ap.add_argument("--only", nargs="*")
    args = ap.parse_args()
    roster = A04.load_js(args.roster, "window.NIJISANJI_ROSTER = ")
    wp = A04.load_js(args.pages, "window.WIKIWIKI_PAGES = ")
    if not roster or not wp:
        print("[error] 名簿か wiki のページ名一覧がありません", file=sys.stderr)
        return 1
    names = next(w for w in wp["wikis"] if w["key"] == "nijisanji")["pages"]
    by_slug = {l["slug"]: l for l in roster["livers"]}
    out_path = args.cache / "wiki-videos.json"
    data = json.loads(out_path.read_text(encoding="utf-8")) if out_path.exists() else {"pages": {}, "livers": {}}
    this_year = datetime.now(JST).year
    slugs = A04.targets(roster)
    fetched = failed = 0
    for slug in slugs:
        if args.only and slug not in args.only:
            continue
        l = by_slug.get(slug)
        if not l:
            continue
        pre = l["name"] + "/動画一覧"
        pages = [p for p in names if p.startswith(pre) and re.search(r"20\d\d", p[len(pre):]) and not re.search(r"切り抜き|公式番組|おすすめ", p)]
        data["livers"][slug] = pages
        n = 0
        for p in pages:
            yr = int(re.findall(r"20\d\d", p[len(pre):])[-1])
            old = data["pages"].get(p)
            if old and yr < this_year - 1:
                continue  # 過去の年は取り直さない
            try:
                h = get(p)
                body = h[h.find('id="body"'):] if 'id="body"' in h else h
                items = parse(p, body)
                data["pages"][p] = {"fetchedAt": datetime.now(JST).isoformat(timespec="seconds"), "items": items}
                fetched += 1
                n += len(items)
            except Exception as e:  # noqa: BLE001
                failed += 1
                print(f"[warn] {p}: {e}", file=sys.stderr)
                if failed >= 5 and fetched == 0:
                    print("[error] wiki に続けて繋がらないので止める", file=sys.stderr)
                    return 1
            time.sleep(args.wait)
        total = sum(len(data["pages"].get(p, {}).get("items", [])) for p in pages)
        guest = sum(1 for p in pages for it in data["pages"].get(p, {}).get("items", []) if it["host"])
        print(f"[ok] {l['name']}: ページ {len(pages)}（今回取得 {n} 件）・計 {total} 件・ほかの枠 {guest} 件", flush=True)
    data["fetchedAt"] = datetime.now(JST).isoformat(timespec="seconds")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[write] {out_path}（取得 {fetched} ページ・失敗 {failed}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
