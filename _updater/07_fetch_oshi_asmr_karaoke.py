"""推し（推しユニットのメンバー全員＋推しライバー）の ASMR とカラオケ（歌枠）の候補を、チャンネルの全期間から集める。
mobile-hub nijisanji/asmr.html・karaoke.html 用（2026-12-22。当初は推しライバーの ASMR だけの 07_fetch_oshi_asmr.py）。

- 対象: scrape/04 の targets()（既定の推し＋クラウド保存分。ユニットは名簿でメンバーに展開）
- 取得（APIキー不要）: yt-dlp --flat-playlist でチャンネルの /streams・/videos を全件（日付は youtubetab:approximate_date の概算）。
  1回の全件取得から ASMR とカラオケの両方を作る（YouTube への問い合わせを増やさないため）
- 抜き出し: タイトルに ASMR らしい語／歌枠らしい語があるもの（広めに拾う。本当にそうか・候補かはページ側で判定し、手直しは整理データ）。
  カラオケは配信（/streams）だけ（動画タブの歌ってみたは別物）
- 正確な公開日時: 抜き出したものだけ1件ずつ yt-dlp で取り cache（video-times.json）に保存。1回 --max-exact 件まで、残りは次回
  （メン限は取れないので概算のまま）。**GitHub Actions のサーバーからは1件ずつの取得が拒否される**（2026-12-22、300件すべて失敗）ので
  Actions では --max-exact 0。過去分は PC で取る。新しいものは「◯日前」からの日単位の概算で足りる
- ゲスト出演・日付: scrape/08 が wiki の「動画一覧/年」から集めた wiki-videos.json を読み、「(〇〇のチャンネル)」と書かれた配信のうち
  ASMR・歌枠らしいものを guest: true（host＝枠の持ち主）で足す。自分の配信にも wiki の日付（日単位、day: true）を付け、
  それでも日付が無いものだけ YouTube に1本ずつ問い合わせる。--times-only でチャンネルの全件取得を省ける
- GitHub Actions（deploy/.github/workflows/nijisanji-asmr-karaoke.yml、正本 templates/updater/）が週に1回実行する
  （2026-12-22 ユーザー指示: 対象が増えたときの YouTube 側の制限を避けるため週1回。チャンネルごとに --wait 秒空ける）。
  build.ps1 が deploy/_updater/ にコピーする（04 と同じフォルダに置くこと: targets() などを 04 から読み込む）

使い方: python scrape/07_fetch_oshi_asmr_karaoke.py [--max-age-hours 100] [--roster ...] [--out-dir ...] [--cache ...]
出力: <out-dir>/nijisanji-asmr.js（window.NIJISANJI_ASMR）・nijisanji-karaoke.js（window.NIJISANJI_KARAOKE）
"""
import argparse
import importlib
import json
import re
import subprocess
import sys
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
A04 = importlib.import_module("04_fetch_nijisanji_activity")  # targets()・channel_id()・load_js() を使う

ROOT = HERE.parent
JST = timezone(timedelta(hours=9))
YTDLP = ["yt-dlp", "--no-update", "--no-warnings"]
THEMES = {
    "asmr": {"prefix": "window.NIJISANJI_ASMR = ", "file": "nijisanji-asmr.js", "tabs": ("live", "video"),
             "pick": re.compile(r"asmr|耳かき|耳掃除|囁き|ささやき|添い寝|吐息|バイノーラル|binaural|ku100|3dio|whisper|咀嚼|睡眠導入|寝かしつけ|マッサージ|耳ふー|オノマトペ|イヤホン推奨|ヘッドホン推奨", re.I)},
    "karaoke": {"prefix": "window.NIJISANJI_KARAOKE = ", "file": "nijisanji-karaoke.js", "tabs": ("live",),
                "pick": re.compile(r"歌枠|うた枠|うたわく|カラオケ|karaoke|singing|\bsing\b|歌配信|お歌|【歌】|歌雑談|歌謡曲|歌リレー|歌うよ|歌います|歌う配信|歌ってく|歌っていく|弾き語り|アカペラ|uta ?waku", re.I)},
}


def tab_entries(cid, tab):
    base = f"https://www.youtube.com/{cid}" if cid.startswith("@") else f"https://www.youtube.com/channel/{cid}"
    r = subprocess.run(YTDLP + ["--flat-playlist", "--extractor-args", "youtubetab:approximate_date", "-J", f"{base}/{tab}"],
                       capture_output=True, timeout=1200)
    if r.returncode != 0:
        msg = r.stderr.decode("utf-8", "replace").strip().splitlines()[-1:]
        if tab == "videos" and "does not have a videos tab" in " ".join(msg):
            return []
        raise RuntimeError(msg)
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
    ap.add_argument("--roster", type=Path, default=ROOT / "templates" / "data" / "nijisanji-roster.js")
    ap.add_argument("--out-dir", type=Path, default=ROOT / "templates" / "data")
    ap.add_argument("--cache", type=Path, default=ROOT / "scrape" / "cache", help="nijisanji-channels.json と video-times.json を置くフォルダ")
    ap.add_argument("--max-exact", type=int, default=300, help="1回で正確な日時を取りに行く最大件数（残りは次回）")
    ap.add_argument("--wait", type=float, default=5, help="チャンネルごとに空ける秒数（YouTube 側の制限よけ）")
    ap.add_argument("--only", nargs="*", help="確認用: このライバー（slug）だけ取り直す")
    ap.add_argument("--times-only", action="store_true", help="チャンネルの全件取得をせず、前回のデータに wiki（ゲスト出演・日付）と正確な日時だけ足す")
    args = ap.parse_args()
    olds = {k: A04.load_js(args.out_dir / t["file"], t["prefix"]) for k, t in THEMES.items()}
    if args.max_age_hours is not None and all(olds.values()):
        age = (datetime.now(JST) - datetime.fromisoformat(olds["asmr"]["fetchedAt"])).total_seconds() / 3600
        if age < args.max_age_hours:
            print(f"[skip] {age:.1f} 時間前に取得済み")
            return 0
    roster = A04.load_js(args.roster, "window.NIJISANJI_ROSTER = ")
    if not roster:
        print(f"[error] 名簿がありません: {args.roster}", file=sys.stderr)
        return 1
    ch_path = args.cache / "nijisanji-channels.json"
    channels = json.loads(ch_path.read_text(encoding="utf-8")) if ch_path.exists() else {}
    times_path = args.cache / "video-times.json"
    times = json.loads(times_path.read_text(encoding="utf-8")) if times_path.exists() else {}
    old_times = args.cache / "asmr-times.json"  # 旧名（ASMR だけのころ）
    if old_times.exists():
        times = {**json.loads(old_times.read_text(encoding="utf-8")), **times}
    slugs = A04.targets(roster)
    print(f"[info] 対象 {len(slugs)} 人")
    # 失敗したチャンネル・今回取らないチャンネルは前回分を残す
    res = {k: dict((olds[k] or {}).get("livers", {})) for k in THEMES}
    for i, slug in enumerate(slugs):
        if (args.only and slug not in args.only) or args.times_only:
            continue
        try:
            cid = A04.channel_id(slug, channels)
        except Exception as e:  # noqa: BLE001
            print(f"[warn] {slug}: チャンネルIDが取れない: {e}", file=sys.stderr)
            continue
        if not cid:
            print(f"[warn] {slug}: 公式ページに YouTube が無い", file=sys.stderr)
            continue
        got, total, ok = {k: [] for k in THEMES}, 0, True
        for tab, kind in (("streams", "live"), ("videos", "video")):
            try:
                es = tab_entries(cid, tab)
            except Exception as e:  # noqa: BLE001
                print(f"[warn] {slug} {tab}: {e}", file=sys.stderr)
                ok = False
                continue
            total += len(es)
            for x in es:
                title = x.get("title") or ""
                if not x.get("id") or x.get("live_status") in ("is_upcoming", "is_live"):
                    continue
                t = unicodedata.normalize("NFKC", title)
                for k, th in THEMES.items():
                    if kind in th["tabs"] and th["pick"].search(t):
                        got[k].append({"id": x["id"], "title": title, "kind": kind, "dur": int(x.get("duration") or 0),
                                       "ts": x.get("timestamp") or 0, "approx": True, "members": x.get("availability") == "subscriber_only"})
        if not ok and all(slug in res[k] for k in THEMES):
            print(f"[keep] {slug}: 取得に失敗したので前回分を残す")
        else:
            for k in THEMES:
                res[k][slug] = {"channelId": cid, "scanned": total, "items": got[k]}
            print(f"[ok] {i + 1}/{len(slugs)} {slug}: 全 {total} 件から ASMR {len(got['asmr'])}・カラオケ {len(got['karaoke'])}", flush=True)
        time.sleep(args.wait)
    ch_path.write_text(json.dumps(channels, ensure_ascii=False, indent=1), encoding="utf-8")

    # wiki（scrape/08 の wiki-videos.json）: ほかの枠への参加（ゲスト出演）を足し、日付（日単位）を付ける。2026-12-22
    wpath = args.cache / "wiki-videos.json"
    wiki = json.loads(wpath.read_text(encoding="utf-8")) if wpath.exists() else {"pages": {}, "livers": {}}
    wdate = {}
    for pg in wiki["pages"].values():
        for w in pg.get("items", []):
            wdate.setdefault(w["id"], w["date"])
    def day_ts(d):  # 日付だけ分かるもの: その日の 20:00（日本時間）として並べる
        return int(datetime.fromisoformat(d + "T20:00:00+09:00").timestamp())
    nguest = {k: 0 for k in THEMES}
    for slug in slugs:
        witems = [w for p in wiki["livers"].get(slug, []) for w in wiki["pages"].get(p, {}).get("items", [])]
        for k, th in THEMES.items():
            rec = res[k].setdefault(slug, {"channelId": channels.get(slug, ""), "scanned": 0, "items": []})
            rec["items"] = [it for it in rec["items"] if not it.get("guest")]  # ゲスト出演は毎回作り直す
            own = {it["id"] for it in rec["items"]}
            if "live" not in th["tabs"]:
                continue
            for w in witems:
                # wiki に「(〇〇のチャンネル)」と書かれたもの＝ほかの枠
                if w["host"] and w["id"] not in own and th["pick"].search(unicodedata.normalize("NFKC", w["title"])):
                    own.add(w["id"])
                    rec["items"].append({"id": w["id"], "title": w["title"], "kind": "live", "dur": 0, "ts": day_ts(w["date"]), "approx": False,
                                         "members": False, "guest": True, "host": w["host"], "note": w["note"]})
                    nguest[k] += 1
    print(f"[wiki] ゲスト出演 ASMR {nguest['asmr']}・カラオケ {nguest['karaoke']}（wiki の動画 {len(wdate)} 件）")

    # 正確な日時（キャッシュに無い・wiki の日付も無い・メン限でないものだけ。新しいものから）
    todo, seen = [], set()
    for k in THEMES:
        for rec in res[k].values():
            for it in rec["items"]:
                if not times.get(it["id"]) and it["id"] not in wdate and not it["members"] and not it.get("guest") and it["id"] not in seen:
                    seen.add(it["id"]); todo.append(it)
    todo.sort(key=lambda it: -it["ts"])
    fails = 0
    for n, it in enumerate(todo[:args.max_exact]):
        ts = exact_time(it["id"])
        if ts:
            times[it["id"]], fails = ts, 0
        else:  # 失敗は記録しない（次回また試す）。続けて失敗するなら拒否されているので止める
            fails += 1
            if fails >= 5:
                print("[warn] 正確な日時の取得が5回続けて失敗したので止める（YouTube に拒否されている可能性）", file=sys.stderr)
                break
        if n % 50 == 49:
            times_path.write_text(json.dumps(times, ensure_ascii=False, indent=0), encoding="utf-8")
            print(f"[time] {n + 1}/{min(len(todo), args.max_exact)}", flush=True)
        time.sleep(2)
    times_path.write_text(json.dumps(times, ensure_ascii=False, indent=0), encoding="utf-8")
    if old_times.exists():
        old_times.unlink()
    now = datetime.now(JST).isoformat(timespec="seconds")
    for k, th in THEMES.items():
        livers = {s: r for s, r in res[k].items() if s in slugs}  # 推しから外れた人は除く
        for rec in livers.values():
            for it in rec["items"]:
                if times.get(it["id"]):
                    it["ts"], it["approx"] = times[it["id"]], False
                elif it["id"] in wdate and not it.get("guest"):
                    it["ts"], it["approx"], it["day"] = day_ts(wdate[it["id"]]), False, True
            rec["items"].sort(key=lambda it: -it["ts"])
        A04.original_titles([x for r in livers.values() for x in r["items"]], [x for r in ((olds[k] or {}).get("livers") or {}).values() for x in r["items"]], 400)
        data = {"fetchedAt": now, "targets": slugs, "livers": livers}
        out = args.out_dir / th["file"]
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(th["prefix"] + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
        n = sum(len(r["items"]) for r in livers.values())
        ex = sum(1 for r in livers.values() for it in r["items"] if not it["approx"])
        print(f"[write] {out} {n} 件（正確な日時 {ex} 件）")
    print(f"[time] 正確な日時の残り {max(0, len(todo) - args.max_exact)} 件は次回")
    return 0


if __name__ == "__main__":
    sys.exit(main())
