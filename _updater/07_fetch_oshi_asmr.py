"""推しライバーの ASMR 配信・動画の候補を、チャンネルの全期間から集める（mobile-hub nijisanji/asmr.html 用。2026-12-22）。

- 対象: 推しライバー（ページの既定値 ＋ クラウド保存分の livers）
- 取得（APIキー不要）: yt-dlp --flat-playlist でチャンネルの /streams・/videos を全件（日付は youtubetab:approximate_date の概算）
- 抜き出し: タイトルに ASMR らしい語があるもの（広めに拾う。ASMR か候補かの判定と手直しはページ側＝classify の整理データ）
- 正確な公開日時: 抜き出したものだけ1件ずつ yt-dlp で取り、cache に保存して2回目以降は取らない（メン限は取れないので概算のまま）
- GitHub Actions（deploy/.github/workflows/nijisanji-asmr.yml、正本 templates/updater/）が週に1回実行する（約8分。2026-12-22 ユーザー指示で毎日→週1回。対象が増えても YouTube 側の制限にかからないよう、チャンネルごとに間を空ける）。build.ps1 が deploy/_updater/ にコピーする

使い方: python scrape/07_fetch_oshi_asmr.py [--max-age-hours 20] [--out ...] [--cache ...]
出力: templates/data/nijisanji-asmr.js（window.NIJISANJI_ASMR = {...}）
"""
import argparse
import json
import re
import subprocess
import sys
import time
import unicodedata
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "templates" / "data" / "nijisanji-asmr.js"
CACHE = ROOT / "scrape" / "cache"
PREFIX = "window.NIJISANJI_ASMR = "
JST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"
OSHI_SYNC_URL = "https://anime-favorites-sync.kazitayoshiki.workers.dev/nijisanji-oshi"
# ページ側の既定の推しライバー（templates/nijisanji/oshi-store.js の DEFAULTS.livers と同じ）
DEFAULT_LIVERS = ["toko-inui", "furen-e-lustario", "mikoto-rindou", "ritsuki-sakura"]
# 広めに拾う語（ページ側で「ASMR」と「候補」に分ける）
PICK = re.compile(r"asmr|耳かき|耳掃除|囁き|ささやき|添い寝|吐息|バイノーラル|binaural|ku100|3dio|whisper|咀嚼|睡眠導入|寝かしつけ|マッサージ|耳ふー|オノマトペ|イヤホン推奨|ヘッドホン推奨", re.I)
YTDLP = ["yt-dlp", "--no-update", "--no-warnings"]


def load_js(path, prefix):
    if not path.exists():
        return None
    t = path.read_text(encoding="utf-8").strip()
    return json.loads(t[len(prefix):].rstrip(";")) if t.startswith(prefix) else None


def oshi_livers():
    try:
        with urllib.request.urlopen(urllib.request.Request(OSHI_SYNC_URL, headers={"User-Agent": UA}), timeout=30) as r:
            st = json.loads(r.read().decode("utf-8"))
        if isinstance(st.get("livers"), list) and st["livers"]:
            return list(dict.fromkeys(DEFAULT_LIVERS + st["livers"]))
    except Exception as e:  # noqa: BLE001
        print(f"[info] クラウドの推しは読めない（既定値だけ）: {e}", file=sys.stderr)
    return list(DEFAULT_LIVERS)


def tab_entries(cid, tab):
    base = f"https://www.youtube.com/{cid}" if cid.startswith("@") else f"https://www.youtube.com/channel/{cid}"
    r = subprocess.run(YTDLP + ["--flat-playlist", "--extractor-args", "youtubetab:approximate_date", "-J", f"{base}/{tab}"],
                       capture_output=True, timeout=900)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "replace").strip().splitlines()[-1:])
    return json.loads(r.stdout.decode("utf-8")).get("entries") or []


def exact_time(vid):
    """公開日時（epoch秒）。メン限・取れないものは None"""
    r = subprocess.run(YTDLP + ["--skip-download", "--print", "%(release_timestamp)s %(timestamp)s", f"https://www.youtube.com/watch?v={vid}"],
                       capture_output=True, timeout=120)
    if r.returncode != 0:
        return None
    for tok in r.stdout.decode("utf-8", "replace").split():
        if tok.isdigit():
            return int(tok)
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-age-hours", type=float, default=None)
    ap.add_argument("--out", type=Path, default=OUT)
    ap.add_argument("--cache", type=Path, default=CACHE, help="nijisanji-channels.json と asmr-times.json を置くフォルダ")
    ap.add_argument("--max-exact", type=int, default=60, help="1回で正確な日時を取りに行く最大件数（残りは次回）")
    ap.add_argument("--wait", type=float, default=5, help="チャンネルごとに空ける秒数（YouTube 側の制限よけ）")
    args = ap.parse_args()
    out = args.out
    old = load_js(out, PREFIX)
    if old and args.max_age_hours is not None:
        age = (datetime.now(JST) - datetime.fromisoformat(old["fetchedAt"])).total_seconds() / 3600
        if age < args.max_age_hours:
            print(f"[skip] {age:.1f} 時間前に取得済み")
            return 0
    channels = json.loads((args.cache / "nijisanji-channels.json").read_text(encoding="utf-8"))
    times_path = args.cache / "asmr-times.json"
    times = json.loads(times_path.read_text(encoding="utf-8")) if times_path.exists() else {}
    slugs = oshi_livers()
    livers = dict((old or {}).get("livers", {}))  # 失敗したチャンネルは前回分を残す
    for slug in slugs:
        cid = channels.get(slug)
        if not cid:
            print(f"[warn] {slug}: チャンネルIDが無い（scrape/04 の cache に無い）", file=sys.stderr)
            continue
        items, total, ok = [], 0, True
        for tab, kind in (("streams", "live"), ("videos", "video")):
            try:
                es = tab_entries(cid, tab)
            except Exception as e:  # noqa: BLE001
                print(f"[warn] {slug} {tab}: {e}", file=sys.stderr)
                ok = ok and tab == "videos"  # 動画タブが無いチャンネルはある
                continue
            total += len(es)
            for x in es:
                title = x.get("title") or ""
                if not x.get("id") or not PICK.search(unicodedata.normalize("NFKC", title)) or x.get("live_status") in ("is_upcoming", "is_live"):
                    continue
                items.append({"id": x["id"], "title": title, "kind": kind, "dur": int(x.get("duration") or 0),
                              "ts": x.get("timestamp") or 0, "approx": True, "members": x.get("availability") == "subscriber_only"})
        if not ok and slug in livers:
            print(f"[keep] {slug}: 取得に失敗したので前回分を残す")
            continue
        livers[slug] = {"channelId": cid, "scanned": total, "items": items}
        print(f"[ok] {slug}: 全 {total} 件から {len(items)} 件")
        time.sleep(args.wait)

    # 正確な日時（キャッシュに無い・メン限でないものだけ。取れなかったものも0で記録して毎回は取りに行かない）
    todo = [it for rec in livers.values() for it in rec["items"] if it["id"] not in times and not it["members"]]
    for it in todo[:args.max_exact]:
        times[it["id"]] = exact_time(it["id"]) or 0
        time.sleep(2)
    for rec in livers.values():
        for it in rec["items"]:
            if times.get(it["id"]):
                it["ts"], it["approx"] = times[it["id"]], False
        rec["items"].sort(key=lambda it: -it["ts"])
    times_path.write_text(json.dumps(times, ensure_ascii=False, indent=0), encoding="utf-8")
    data = {"fetchedAt": datetime.now(JST).isoformat(timespec="seconds"), "targets": slugs, "livers": livers}
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(PREFIX + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    n = sum(len(r["items"]) for r in livers.values())
    print(f"[write] {out} {n} 件（正確な日時 {sum(1 for r in livers.values() for it in r['items'] if not it['approx'])} 件・残り {max(0, len(todo) - args.max_exact)} 件は次回）")
    return 0 if livers else 1


if __name__ == "__main__":
    sys.exit(main())
