"""推しユニット・推しライバーの最近の活動（YouTube の配信・動画）を集める（mobile-hub nijisanji/activity.html 用。2026-12-18）。

対象: 推し（ページの既定値 ＋ クラウド保存分）のユニットのメンバー全員と、推しライバー個人。
取得（APIキー不要）:
  - yt-dlp --flat-playlist で各チャンネルの /streams（配信。直近40件）と /videos（動画。直近15件）
    日付は youtubetab:approximate_date（「3日前」などから求めた日単位の概算）
  - チャンネルの RSS（直近15件）で、載っているものは正確な公開日時に置き換える
  - チャンネルID は公式サイトの個別ページ（/talents/l/<slug>）から取り、scrape/cache/ に保存して使い回す
分類（ゲームのシリーズ・歌枠・雑談など）はページ側の JS で行う（規則を直しても取り直し不要にするため）。

使い方: python scrape/04_fetch_nijisanji_activity.py [--max-age-hours 2] [--days 35]
出力: templates/data/nijisanji-activity.js（window.NIJISANJI_ACTIVITY = {...}）

GitHub Actions（公開リポジトリ ishi-private/mobile-hub の .github/workflows/nijisanji-activity.yml）でも
同じスクリプトを30分ごとに実行する（2026-12-21）。build.ps1 が deploy/_updater/ にコピーし、
Actions では --roster / --out / --cache で deploy 側のパスを渡す。
"""
import argparse
import html
import json
import re
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "templates" / "data" / "nijisanji-activity.js"
ROSTER = ROOT / "templates" / "data" / "nijisanji-roster.js"
CHANNEL_CACHE = ROOT / "scrape" / "cache" / "nijisanji-channels.json"
PREFIX = "window.NIJISANJI_ACTIVITY = "
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"
JST = timezone(timedelta(hours=9))
OFFICIAL = "https://www.nijisanji.jp"
OSHI_SYNC_URL = "https://anime-favorites-sync.kazitayoshiki.workers.dev/nijisanji-oshi"
# ページ側の既定の推し（templates/nijisanji/oshi-store.js の DEFAULTS と同じ）
DEFAULT_UNITS = ["Speciale", "Idios", "SMC組", "黒夢町", "RRR", "ぷぎゃりて", "Y4T4"]
DEFAULT_LIVERS = ["toko-inui", "furen-e-lustario", "mikoto-rindou", "ritsuki-sakura"]
YTDLP = ["yt-dlp", "--no-update", "--no-warnings", "--flat-playlist", "--extractor-args", "youtubetab:approximate_date", "-J"]


def get(url, as_json=False):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ja"}), timeout=60) as r:
        body = r.read().decode("utf-8")
    return json.loads(body) if as_json else body


def load_js(path, prefix):
    if not path.exists():
        return None
    t = path.read_text(encoding="utf-8").strip()
    return json.loads(t[len(prefix):].rstrip(";")) if t.startswith(prefix) else None


def original_titles(items, old=(), limit=200):
    """YouTube の一覧は題名を英語に自動翻訳し、長いと「...」で切って返すことがある（共演者の名前が消えてコラボと分からなくなる。2027-01-02）。
    日本語が無い・切れている題名だけ、oEmbed で配信者が付けた元の題名に直す。確かめたものには ot=1 を付け、次からは前回の結果を使う"""
    known = {x["id"]: x["title"] for x in old if x.get("ot")}
    todo = [x for x in items if x["title"].endswith("...") or not re.search(r"[ぁ-んァ-ヶ一-龥]", x["title"])]
    n = 0
    for x in todo:
        if x["id"] in known:
            x["title"], x["ot"] = known[x["id"]], 1
        elif n < limit and not x.get("members"):
            n += 1
            try:
                x["title"], x["ot"] = get(f"https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v={x['id']}", True)["title"], 1
            except Exception as e:  # noqa: BLE001  （限定公開・削除など。次回また試す）
                print(f"[warn] 元の題名 {x['id']}: {str(e)[:60]}", file=sys.stderr)
            time.sleep(0.2)
    return n


def targets(roster):
    units, livers = list(DEFAULT_UNITS), list(DEFAULT_LIVERS)
    try:
        st = get(OSHI_SYNC_URL, as_json=True)
        units += [u for u in st.get("units") or [] if u not in units]
        livers += [l for l in st.get("livers") or [] if l not in livers]
    except Exception as e:  # noqa: BLE001
        print(f"[info] クラウドの推しは読めない（既定値だけ）: {e}", file=sys.stderr)
    by_name = {}
    for l in roster["livers"]:
        by_name[l["name"]] = l
        if l.get("enName"):
            by_name[l["enName"]] = l
    slugs = list(livers)
    for u in roster["units"]:
        if u["name"] in units:
            for m in u["members"]:
                l = by_name.get(m.strip("()"))
                if l and l["slug"] not in slugs:
                    slugs.append(l["slug"])
    return slugs


def channel_id(slug, cache):
    """チャンネルID（UC...）。公式ページにハンドル（@...）しか無いときはハンドルを返し、取得時に yt-dlp の結果で ID に置き換える"""
    if cache.get(slug):
        return cache[slug]
    body = get(f"{OFFICIAL}/talents/l/{slug}")
    m = re.search(r"youtube\.com/channel/(UC[\w-]{22})", body) or re.search(r"youtube\.com/(@[\w.\-]+)", body)
    cache[slug] = m.group(1) if m else ""
    time.sleep(1.5)
    return cache[slug]


def ytdlp(url, n):
    r = subprocess.run(YTDLP + ["--playlist-end", str(n), url], capture_output=True, timeout=180)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "replace").strip().splitlines()[-1:])
    return json.loads(r.stdout.decode("utf-8"))


def rss_times(cid):
    """RSS の直近15件: {videoId: 公開日時(epoch秒)}"""
    ns = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015"}
    root = ET.fromstring(get(f"https://www.youtube.com/feeds/videos.xml?channel_id={cid}"))
    out = {}
    for e in root.findall("a:entry", ns):
        vid = e.findtext("yt:videoId", namespaces=ns)
        pub = e.findtext("a:published", namespaces=ns)
        if vid and pub:
            out[vid] = int(datetime.fromisoformat(pub).timestamp())
    return out


def fetch_channel(slug, cid, since):
    items, seen = [], set()
    base = f"https://www.youtube.com/{cid}" if cid.startswith("@") else f"https://www.youtube.com/channel/{cid}"
    for tab, n, kind in (("streams", 40, "live"), ("videos", 15, "video")):
        try:
            d = ytdlp(f"{base}/{tab}", n)
            if cid.startswith("@") and (d.get("channel_id") or "").startswith("UC"):
                cid = d["channel_id"]
        except Exception as e:  # noqa: BLE001  （動画タブが無いチャンネルもある）
            print(f"[warn] {slug} {tab}: {e}", file=sys.stderr)
            continue
        for x in d.get("entries") or []:
            vid = x.get("id")
            if not vid or vid in seen:
                continue
            seen.add(vid)
            st = x.get("live_status") or ""
            items.append({
                "id": vid, "title": html.unescape(x.get("title") or ""), "kind": kind,
                "status": {"is_live": "live", "is_upcoming": "upcoming"}.get(st, ""),
                "dur": int(x.get("duration") or 0), "ts": x.get("timestamp") or x.get("release_timestamp") or 0,
                "approx": True, "members": x.get("availability") == "subscriber_only",
            })
    try:
        exact = rss_times(cid)
        for it in items:
            if it["id"] in exact:
                it["ts"], it["approx"] = exact[it["id"]], False
    except Exception as e:  # noqa: BLE001
        print(f"[warn] {slug} RSS: {e}", file=sys.stderr)
    now = time.time()
    for it in items:  # 配信中・予定で日時が無いものは今の時刻
        if not it["ts"] and it["status"]:
            it["ts"], it["approx"] = int(now), True
    keep = [it for it in items if it["status"] or it["ts"] >= since]
    keep.sort(key=lambda it: -it["ts"])
    return keep, cid


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-age-hours", type=float, default=None)
    ap.add_argument("--days", type=int, default=35)
    ap.add_argument("--roster", type=Path, default=ROSTER)
    ap.add_argument("--out", type=Path, default=OUT)
    ap.add_argument("--cache", type=Path, default=CHANNEL_CACHE)
    args = ap.parse_args()
    out, roster_path, channel_cache = args.out, args.roster, args.cache
    old = load_js(out, PREFIX)
    if old and args.max_age_hours is not None:
        age = (datetime.now(JST) - datetime.fromisoformat(old["fetchedAt"])).total_seconds() / 3600
        if age < args.max_age_hours:
            print(f"[skip] {age:.1f} 時間前に取得済み")
            return 0
    roster = load_js(roster_path, "window.NIJISANJI_ROSTER = ")
    if not roster:
        print("[error] 名簿（scrape/03 の出力）がありません", file=sys.stderr)
        return 1
    slugs = targets(roster)
    cache = json.loads(channel_cache.read_text(encoding="utf-8")) if channel_cache.exists() else {}
    cids = {}
    for s in slugs:
        try:
            cids[s] = channel_id(s, cache)
        except Exception as e:  # noqa: BLE001
            print(f"[warn] チャンネルID {s}: {e}", file=sys.stderr)
    channel_cache.parent.mkdir(parents=True, exist_ok=True)
    channel_cache.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")

    since = int(time.time()) - args.days * 86400
    livers = dict((old or {}).get("livers", {}))  # 失敗したチャンネルは前回分を残す
    def job(s):
        return (s,) + fetch_channel(s, cids[s], since)
    ok = 0
    with ThreadPoolExecutor(max_workers=3) as ex:
        for s, items, cid in ex.map(job, [s for s in slugs if cids.get(s)]):
            if cid.startswith("UC"):
                cids[s] = cache[s] = cid
            if items or s not in livers:
                livers[s] = {"channelId": cids[s], "fetchedAt": datetime.now(JST).isoformat(timespec="seconds"), "items": items}
                ok += 1
            print(f"[ok] {s}: {len(items)} 件")
    n = original_titles([x for r in livers.values() for x in r["items"]], [x for r in ((old or {}).get("livers") or {}).values() for x in r["items"]])
    print(f"[title] 元の題名を {n} 件確かめた")
    data = {"fetchedAt": datetime.now(JST).isoformat(timespec="seconds"), "days": args.days, "targets": slugs, "livers": livers}
    out.write_text(PREFIX + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    channel_cache.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[write] {out} {ok}/{len(slugs)} チャンネル ({out.stat().st_size:,} bytes)")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
