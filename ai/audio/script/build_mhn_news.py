#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fetch current news and official data, build an MHN dialogue, and synthesize WAV.

No generative-AI API key is assumed. Headlines and weather/opening facts are
taken from their source feeds; unverified details are not added.
"""
from __future__ import annotations

import argparse
import email.utils
import html
from html.parser import HTMLParser
import json
import re
import sys
import urllib.parse
import urllib.request
import wave
import io
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

JST = ZoneInfo("Asia/Tokyo")
ROOT = Path.cwd()
OUTPUT = ROOT / "output"
LOG_DIR = ROOT / "ai" / "logs"
NUMBER_FILE = ROOT / "ai" / "number.txt"

SPEAKER_A = 14
SPEAKER_B = 8

FEEDS = [
    ("総合", "https://www.nhk.or.jp/rss/news/cat0.xml"),
    ("社会", "https://www.nhk.or.jp/rss/news/cat1.xml"),
    ("経済", "https://www.nhk.or.jp/rss/news/cat5.xml"),
    ("国際", "https://www.nhk.or.jp/rss/news/cat6.xml"),
]
JMA_AREAS = [
    ("北海道", "016000", "石狩"),
    ("東京", "130000", "東京地方"),
    ("大阪", "270000", "大阪府"),
    ("福岡", "400000", "福岡地方"),
    ("沖縄", "471000", "本島中南部"),
]
JMA_URL = "https://www.jma.go.jp/bosai/forecast/data/forecast/{code}.json"
OPENINGS_URL = (
    "https://raw.githubusercontent.com/marimutukisinnmu-rgb/"
    "japan-store-openings-json/main/json/latest.json"
)
OPENINGS_PAGE = (
    "https://github.com/marimutukisinnmu-rgb/"
    "japan-store-openings-json/blob/main/json/latest.json"
)
USER_AGENT = "MHN-News-Automation/1.0"


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)

    def text(self):
        return " ".join(" ".join(self.parts).split())


def fetch_bytes(url: str, timeout: int = 30) -> bytes:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/rss+xml, application/atom+xml, application/xml, application/json, */*",
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def fetch_json(url: str, timeout: int = 30):
    return json.loads(fetch_bytes(url, timeout=timeout).decode("utf-8-sig"))


def clean_text(value: str | None) -> str:
    if not value:
        return ""
    parser = PlainText()
    parser.feed(html.unescape(value))
    return parser.text().replace("\r", " ").replace("\n", " ").strip()


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def child_value(node, allowed_names: set[str]) -> str:
    for child in list(node):
        if local_name(child.tag) in allowed_names:
            value = (child.text or "").strip()
            if local_name(child.tag) == "link" and not value:
                value = child.attrib.get("href", "")
            if value:
                return value
    return ""


def parse_datetime(value: str | None) -> datetime | None:
    if not value:
        return None
    value = value.strip()
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        try:
            parsed = email.utils.parsedate_to_datetime(value)
        except (TypeError, ValueError, OverflowError):
            return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(JST)


def parse_feed(xml_bytes: bytes, category: str, feed_url: str, now: datetime):
    root = ET.fromstring(xml_bytes)
    entries = [node for node in root.iter() if local_name(node.tag) in {"item", "entry"}]
    results = []
    for entry in entries:
        title = clean_text(child_value(entry, {"title"}))
        link = child_value(entry, {"link"})
        published_text = child_value(entry, {"pubdate", "published", "updated", "date"})
        published = parse_datetime(published_text)
        if not title or not link:
            continue
        if published and (published < now - timedelta(hours=72) or published > now + timedelta(hours=6)):
            continue
        results.append({
            "category": category,
            "title": title,
            "url": link,
            "published_at": published.isoformat() if published else None,
            "feed_url": feed_url,
            "_published": published,
        })
    results.sort(
        key=lambda item: item["_published"] or datetime.min.replace(tzinfo=JST),
        reverse=True,
    )
    return results


def fetch_news(now: datetime):
    by_category = {}
    all_candidates = []
    warnings = []
    for category, url in FEEDS:
        try:
            entries = parse_feed(fetch_bytes(url), category, url, now)
            by_category[category] = entries
            all_candidates.extend(entries)
            print(f"RSS {category}: {len(entries)} fresh entries")
        except Exception as exc:
            warnings.append(f"NHK RSS（{category}）取得失敗: {type(exc).__name__}: {exc}")
            by_category[category] = []

    selected = []
    seen = set()

    def add_unique(item):
        key = item["url"].split("#", 1)[0].rstrip("/") or item["title"]
        if key in seen:
            return False
        seen.add(key)
        selected.append(item)
        return True

    for category, _ in FEEDS:
        for item in by_category.get(category, []):
            if add_unique(item):
                break

    all_candidates.sort(
        key=lambda item: item["_published"] or datetime.min.replace(tzinfo=JST),
        reverse=True,
    )
    for item in all_candidates:
        if len(selected) >= 6:
            break
        add_unique(item)

    selected = selected[:6]
    for item in selected:
        item.pop("_published", None)

    if not selected:
        details = "; ".join(warnings) if warnings else "RSSに直近72時間の記事がありません"
        raise RuntimeError("新しいニュース見出しを確認できませんでした。既存ログは変更しません。 " + details)
    return selected, warnings


def fetch_one_forecast(region_name: str, code: str, preferred_area: str, target: date):
    url = JMA_URL.format(code=code)
    data = fetch_json(url, timeout=35)
    if not isinstance(data, list) or not data:
        raise ValueError("気象庁の予報データ形式が想定と異なります")
    report = data[0]
    for series in report.get("timeSeries", []):
        time_defines = series.get("timeDefines", [])
        areas = series.get("areas", [])
        if not time_defines or not areas:
            continue
        weather_index = None
        for idx, time_value in enumerate(time_defines):
            parsed = parse_datetime(time_value)
            if parsed and parsed.date() == target:
                weather_index = idx
                break
        if weather_index is None:
            continue
        matching = [
            area for area in areas
            if preferred_area in area.get("area", {}).get("name", "")
        ]
        area = matching[0] if matching else areas[0]
        weathers = area.get("weathers")
        if not weathers or weather_index >= len(weathers):
            continue
        return {
            "region": region_name,
            "area": area.get("area", {}).get("name", region_name),
            "weather": clean_text(weathers[weather_index]),
            "published_at": report.get("reportDatetime"),
            "source_url": url,
        }
    raise ValueError(f"{target.isoformat()} の天気情報が見つかりません")


def fetch_forecasts(now: datetime):
    tomorrow = now.date() + timedelta(days=1)
    forecasts = []
    warnings = []
    with ThreadPoolExecutor(max_workers=5) as pool:
        futures = {
            pool.submit(fetch_one_forecast, region, code, area, tomorrow): region
            for region, code, area in JMA_AREAS
        }
        for future in as_completed(futures):
            region = futures[future]
            try:
                forecasts.append(future.result())
            except Exception as exc:
                warnings.append(f"気象庁（{region}）取得失敗: {type(exc).__name__}: {exc}")
    order = {name: idx for idx, (name, _, _) in enumerate(JMA_AREAS)}
    forecasts.sort(key=lambda item: order.get(item["region"], 99))
    return forecasts, warnings


def fetch_openings(now: datetime):
    try:
        data = fetch_json(OPENINGS_URL, timeout=35)
        updated = parse_datetime(data.get("updatetime"))
        if not updated:
            raise ValueError("開店情報の更新日時を確認できません")
        if updated < now - timedelta(hours=36):
            raise ValueError(f"開店情報が古いため使用しません（最終更新 {updated.isoformat()}）")
        today = now.date().isoformat()
        items = [
            item for item in data.get("items", [])
            if item.get("opening_date") == today and item.get("name")
        ]
        items.sort(key=lambda item: (
            item.get("prefecture", ""),
            item.get("city", ""),
            item.get("name", ""),
        ))
        return {
            "updated_at": updated.isoformat(),
            "today": today,
            "count": len(items),
            "items": items[:6],
            "source_url": OPENINGS_PAGE,
        }, []
    except Exception as exc:
        return None, [f"開店予定データ取得失敗: {type(exc).__name__}: {exc}"]


def current_number():
    values = []
    try:
        match = re.search(r"#\s*(\d+)", NUMBER_FILE.read_text(encoding="utf-8"))
        if match:
            values.append(int(match.group(1)))
    except OSError:
        pass
    pattern = re.compile(r"^#(\d+)\s+\d{4}-\d{2}-\d{2}-\d{2}:\d{2}\.txt$")
    if LOG_DIR.exists():
        for path in LOG_DIR.glob("*.txt"):
            match = pattern.match(path.name)
            if match:
                values.append(int(match.group(1)))
    return max(values, default=0) + 1


def is_milestone(number: int) -> bool:
    digits = str(number)
    return number % 100 == 0 or (len(digits) >= 3 and len(set(digits)) == 1)


def milestone_already_mentioned(number: int) -> bool:
    if not LOG_DIR.exists():
        return True
    markers = (f"{number}回目", f"#{number}")
    for path in LOG_DIR.glob("*.txt"):
        try:
            content = path.read_text(encoding="utf-8")
        except (OSError, UnicodeError):
            continue
        if any(marker in content for marker in markers):
            return True
    return False


def update_indexes():
    """Regenerate the same website indexes as increment-mhn-number.yml."""
    name_re = re.compile(r'^#(\\d+) (\\d{4}-\\d{2}-\\d{2}-\\d{2}:\\d{2})\\.txt
    cleaned = " ".join(text.split()).strip()
    if cleaned:
        segments.append({"speaker_id": speaker_id, "text": cleaned})


def build():
    now = datetime.now(JST)
    today_label = f"{now.month}月{now.day}日"
    tomorrow = now.date() + timedelta(days=1)
    tomorrow_label = f"{tomorrow.month}月{tomorrow.day}日"
    number = current_number()

    OUTPUT.mkdir(parents=True, exist_ok=True)
    LOG_DIR.mkdir(parents=True, exist_ok=True)

    news, news_warnings = fetch_news(now)
    forecasts, weather_warnings = fetch_forecasts(now)
    openings, opening_warnings = fetch_openings(now)
    warnings = news_warnings + weather_warnings + opening_warnings

    milestone = is_milestone(number) and not milestone_already_mentioned(number)
    segments = []
    add_segment(segments, SPEAKER_A, "やっほー！みほはくんだよー！")
    add_segment(segments, SPEAKER_A,
                f"{number}回目、{now.hour}時のニュースをお届けするよ。")
    add_segment(segments, SPEAKER_B, "やっほー！みあなちゃんだよー！")
    add_segment(segments, SPEAKER_B,
                f"今日は{today_label}。確認できた最新情報を、出典と一緒に紹介するね。")

    if milestone:
        add_segment(segments, SPEAKER_A,
                    f"わあ、今回は{number}回目の節目だよ。ここまで続けてこられたね。")
        add_segment(segments, SPEAKER_B,
                    "節目も大切にしながら、ニュースはいつもどおり正確に伝えていこうね。")

    add_segment(segments, SPEAKER_A,
                f"まずはNHKの最新RSSから、分野ごとのニュースを{len(news)}本紹介するよ。")
    for idx, item in enumerate(news):
        speaker = SPEAKER_A if idx % 2 == 0 else SPEAKER_B
        published = parse_datetime(item.get("published_at"))
        published_label = (
            f"{published.month}月{published.day}日{published.hour}時{published.minute:02d}分ごろ配信"
            if published else "配信日時はRSSで確認できなかった"
        )
        add_segment(
            segments,
            speaker,
            f"{item['category']}のニュース。{item['title']}。{published_label}。詳しい内容は元記事で確認してね。",
        )

    if forecasts:
        add_segment(segments, SPEAKER_B,
                    f"続いて、気象庁が発表した{tomorrow_label}の各地の天気予報だよ。")
        for idx, item in enumerate(forecasts):
            speaker = SPEAKER_A if idx % 2 == 0 else SPEAKER_B
            add_segment(
                segments,
                speaker,
                f"{item['region']}の{item['area']}は、{tomorrow_label}、{item['weather']}の予報だよ。",
            )
    else:
        add_segment(segments, SPEAKER_A,
                    "今回は気象庁の地域別予報を取得できなかったため、天気の内容は省略するね。最新情報は気象庁のページで確認してね。")

    if openings is not None:
        add_segment(
            segments,
            SPEAKER_B,
            f"今日の新規開店情報だよ。開店予定データでは、{today_label}開店として{openings['count']}件が掲載されているよ。",
        )
        if openings["items"]:
            names = "。".join(
                f"{item.get('prefecture', '')}{item.get('city', '')}の{item.get('name', '')}"
                for item in openings["items"]
            )
            add_segment(segments, SPEAKER_A, f"掲載例を紹介するね。{names}。")
            add_segment(
                segments,
                SPEAKER_B,
                "開店予定データの掲載内容だよ。営業開始や営業時間は、各店舗の公式案内でも確認してね。",
            )
        else:
            add_segment(segments, SPEAKER_A, "今日開店として掲載された項目は見つからなかったよ。")
    else:
        add_segment(segments, SPEAKER_B,
                    "開店予定データは今回取得できなかったため、この項目は省略するね。")

    add_segment(segments, SPEAKER_A,
                "ニュースや予報は更新されることがあるよ。出典の最新情報も確認してね。")
    add_segment(segments, SPEAKER_B,
                "以上、みほはくんとみあなちゃんのニュースタイムでした。また次回ね！")

    filename = f"#{number} {now.strftime('%Y-%m-%d-%H:%M')}.txt"
    log_path = LOG_DIR / filename

    lines = [
        f"みほはくん&みあなちゃん『{number}回目の{now.hour}時のニュースをお伝えするよ～！』",
        "",
        f"# {today_label}のニュースタイム（{now.strftime('%H:%M')} JST）",
        "",
        "## 📰 最新ニュース",
        "",
    ]
    for item in news:
        published = parse_datetime(item.get("published_at"))
        time_text = f"（{published.strftime('%Y-%m-%d %H:%M JST')}配信）" if published else ""
        lines.append(f"- **{item['category']}：** [{item['title']}]({item['url']}) {time_text}")
    lines.extend(["", "見出しはNHKニュースRSSの掲載内容に基づくよ。詳細や続報はリンク先の記事で確認してね。", ""])

    lines.extend(["## ☁️ 明日の天気（気象庁）", ""])
    if forecasts:
        lines.append(f"{tomorrow_label}の地域別予報。発表時刻は取得した地域ごとに異なる場合があるよ。")
        for item in forecasts:
            lines.append(f"- **{item['region']}・{item['area']}：** {item['weather']}")
    else:
        lines.append("今回は地域別予報を取得できなかったため、天気の内容は掲載していないよ。")
    lines.append("")

    lines.extend(["## 🏬 きょうの新規開店予定", ""])
    if openings is not None:
        lines.append(
            f"全国の開店予定データ（最終更新：{openings['updated_at']}）では、"
            f"{today_label}開店として**{openings['count']}件**が掲載されていたよ。"
        )
        if openings["items"]:
            for item in openings["items"]:
                place = " ".join(filter(None, [item.get("prefecture"), item.get("city")]))
                category = f"（{item['category']}）" if item.get("category") else ""
                lines.append(f"- {item['name']} — {place}{category}")
        lines.append("掲載データは予定を含むため、営業開始や営業時間は各店舗の公式案内で確認してね。")
    else:
        lines.append("開店予定データは取得できなかったため、この項目は未掲載だよ。")
    lines.append("")

    lines.extend(["## 🔎 きょうの確認先", ""])
    for item in news:
        lines.append(f"- [NHKニュース（{item['category']}）：{item['title']}]({item['url']})")
    lines.append("- [NHKニュース 総合RSS](https://www.nhk.or.jp/rss/news/cat0.xml)")
    lines.append("- [気象庁・天気予報](https://www.jma.go.jp/bosai/forecast/)")
    for item in forecasts:
        lines.append(f"- [気象庁：{item['region']}の予報データ]({item['source_url']})")
    if openings is not None:
        lines.append(f"- [全国の開店予定情報（最終更新：{openings['updated_at']}）]({OPENINGS_PAGE})")
    lines.append("")

    if warnings:
        lines.extend(["## ⚠️ 取得時の注意", ""])
        lines.extend(f"- {warning}" for warning in warnings)
        lines.append("")

    lines.extend([
        f"**みほはくん：** 以上、{today_label} {now.hour}時のニュースでした！",
        "",
        "**みあなちゃん：** 出典の更新時刻も確認しながら、今日も安全に過ごしてね。",
        "",
    ])

    log_text = "\n".join(lines)
    log_path.write_text(log_text, encoding="utf-8")
    (OUTPUT / "mhn-news.txt").write_text(log_text, encoding="utf-8")
    (OUTPUT / "log-path.txt").write_text(log_path.as_posix(), encoding="utf-8")

    report = {
        "number": number,
        "generated_at": now.isoformat(),
        "date": today_label,
        "hour": now.hour,
        "news": news,
        "forecasts": forecasts,
        "openings": openings,
        "warnings": warnings,
        "speaker_a": SPEAKER_A,
        "speaker_b": SPEAKER_B,
    }
    (OUTPUT / "news-data.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    speech = {
        "number": number,
        "generated_at": now.isoformat(),
        "speaker_a": SPEAKER_A,
        "speaker_b": SPEAKER_B,
        "segments": segments,
    }
    (OUTPUT / "mhn-script.json").write_text(
        json.dumps(speech, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    summary = [
        f"# MHN {number}回目の自動生成",
        "",
        f"- 生成時刻：{now.isoformat()}",
        f"- ニュース見出し：{len(news)}件",
        f"- 気象庁の地域予報：{len(forecasts)}地域",
        f"- 今日の開店予定：{openings['count'] if openings is not None else '取得失敗'}件",
        f"- 音声話者：A={SPEAKER_A} / B={SPEAKER_B}",
        f"- ログ：{log_path.as_posix()}",
        "",
        "WAV生成に成功すると mhn-news.wav が同じ成果物に含まれます。",
    ]
    if warnings:
        summary.extend(["", "## 取得時の注意"] + [f"- {warning}" for warning in warnings])
    (OUTPUT / "summary.md").write_text("\n".join(summary) + "\n", encoding="utf-8")

    print(f"Generated {log_path}")
    print(f"News: {len(news)}, weather regions: {len(forecasts)}, openings: {openings['count'] if openings is not None else 'unavailable'}")
    print(f"Speech segments: {len(segments)}")


def post_json(base: str, path: str, body=None, timeout: int = 300) -> bytes:
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        base.rstrip("/") + path,
        data=data,
        headers={"Content-Type": "application/json"} if data is not None else {},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def synthesize():
    base = "http://127.0.0.1:50021"
    script_path = OUTPUT / "mhn-script.json"
    if not script_path.is_file():
        raise FileNotFoundError("mhn-script.json がありません。先に build を実行してください。")
    script_data = json.loads(script_path.read_text(encoding="utf-8"))
    segments = script_data.get("segments", [])
    if not segments:
        raise RuntimeError("読み上げるセリフがありません。")

    speakers = json.loads(fetch_bytes(base + "/speakers", timeout=30).decode("utf-8"))
    available = {
        style.get("id")
        for character in speakers
        for style in character.get("styles", [])
    }
    for required in (SPEAKER_A, SPEAKER_B):
        if required not in available:
            raise RuntimeError(f"VOICEVOXに話者ID {required} がありません。")

    wav_parts = []
    common_format = None
    for index, segment in enumerate(segments, start=1):
        speaker = int(segment["speaker_id"])
        text = segment["text"].strip()
        if speaker not in (SPEAKER_A, SPEAKER_B):
            raise ValueError(f"Unexpected speaker ID: {speaker}")
        if not text:
            continue

        query_url = "/audio_query?" + urllib.parse.urlencode({
            "text": text,
            "speaker": str(speaker),
        })
        query_bytes = post_json(base, query_url, timeout=120)
        query = json.loads(query_bytes.decode("utf-8"))
        query["speedScale"] = 1.0
        query["pitchScale"] = 0.0
        query["intonationScale"] = 1.0
        query["volumeScale"] = 1.0

        wav_bytes = post_json(
            base,
            "/synthesis?" + urllib.parse.urlencode({"speaker": str(speaker)}),
            query,
            timeout=300,
        )
        with wave.open(io.BytesIO(wav_bytes), "rb") as wav:
            params = wav.getparams()
            frames = wav.readframes(wav.getnframes())
        current_format = (params.nchannels, params.sampwidth, params.framerate, params.comptype)
        if common_format is None:
            common_format = current_format
            common_params = params
        elif current_format != common_format:
            raise RuntimeError("生成されたWAVの音声形式が一致しません。")
        if not frames:
            raise RuntimeError(f"{index}番目のセリフの音声が空です。")
        wav_parts.append(frames)
        print(f"[{index}/{len(segments)}] speaker={speaker}, chars={len(text)}, wav={len(wav_bytes)} bytes")

    if not wav_parts or common_format is None:
        raise RuntimeError("有効なWAVデータがありません。")

    silence_frames = int(common_params.framerate * 0.25)
    silence = b"\x00" * silence_frames * common_params.nchannels * common_params.sampwidth
    combined_frames = silence.join(wav_parts)

    OUTPUT.mkdir(parents=True, exist_ok=True)
    output_path = OUTPUT / "mhn-news.wav"
    with wave.open(str(output_path), "wb") as output:
        output.setparams((
            common_params.nchannels,
            common_params.sampwidth,
            common_params.framerate,
            0,
            common_params.comptype,
            common_params.compname,
        ))
        output.writeframes(combined_frames)

    metadata = {
        "number": script_data.get("number"),
        "generated_at": script_data.get("generated_at"),
        "file": output_path.name,
        "size_bytes": output_path.stat().st_size,
        "speaker_a": SPEAKER_A,
        "speaker_b": SPEAKER_B,
        "segments": len(wav_parts),
    }
    (OUTPUT / "voice-metadata.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Created {output_path} ({output_path.stat().st_size} bytes)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("build", "synthesize", "index"))
    args = parser.parse_args()
    if args.command == "build":
        build()
    elif args.command == "synthesize":
        synthesize()
    else:
        update_indexes()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        raise
)
    records = []
    for path in LOG_DIR.glob("*.txt"):
        match = name_re.fullmatch(path.name)
        if not match:
            continue
        text = path.read_text(encoding="utf-8")
        records.append({
            "name": path.name,
            "number": int(match.group(1)),
            "date": match.group(2),
            "text": text,
        })

    records.sort(key=lambda item: (item["date"], item["number"]), reverse=True)
    latest_number = max((item["number"] for item in records), default=0)
    if latest_number:
        NUMBER_FILE.write_text(f"#{latest_number}\\n", encoding="utf-8")

    metadata = {
        "logs": [
            {"name": item["name"], "number": item["number"], "date": item["date"]}
            for item in records
        ]
    }
    search = {
        "logs": [
            {"name": item["name"], "text": item["text"]}
            for item in records
        ]
    }
    Path("ai/log-index.json").write_text(
        json.dumps(metadata, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    Path("ai/log-search-index.json").write_text(
        json.dumps(search, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Updated number.txt and indexes for {len(records)} logs; latest is #{latest_number}.")


def add_segment(segments, speaker_id: int, text: str):
    cleaned = " ".join(text.split()).strip()
    if cleaned:
        segments.append({"speaker_id": speaker_id, "text": cleaned})


def build():
    now = datetime.now(JST)
    today_label = f"{now.month}月{now.day}日"
    tomorrow = now.date() + timedelta(days=1)
    tomorrow_label = f"{tomorrow.month}月{tomorrow.day}日"
    number = current_number()

    OUTPUT.mkdir(parents=True, exist_ok=True)
    LOG_DIR.mkdir(parents=True, exist_ok=True)

    news, news_warnings = fetch_news(now)
    forecasts, weather_warnings = fetch_forecasts(now)
    openings, opening_warnings = fetch_openings(now)
    warnings = news_warnings + weather_warnings + opening_warnings

    milestone = is_milestone(number) and not milestone_already_mentioned(number)
    segments = []
    add_segment(segments, SPEAKER_A, "やっほー！みほはくんだよー！")
    add_segment(segments, SPEAKER_A,
                f"{number}回目、{now.hour}時のニュースをお届けするよ。")
    add_segment(segments, SPEAKER_B, "やっほー！みあなちゃんだよー！")
    add_segment(segments, SPEAKER_B,
                f"今日は{today_label}。確認できた最新情報を、出典と一緒に紹介するね。")

    if milestone:
        add_segment(segments, SPEAKER_A,
                    f"わあ、今回は{number}回目の節目だよ。ここまで続けてこられたね。")
        add_segment(segments, SPEAKER_B,
                    "節目も大切にしながら、ニュースはいつもどおり正確に伝えていこうね。")

    add_segment(segments, SPEAKER_A,
                f"まずはNHKの最新RSSから、分野ごとのニュースを{len(news)}本紹介するよ。")
    for idx, item in enumerate(news):
        speaker = SPEAKER_A if idx % 2 == 0 else SPEAKER_B
        published = parse_datetime(item.get("published_at"))
        published_label = (
            f"{published.month}月{published.day}日{published.hour}時{published.minute:02d}分ごろ配信"
            if published else "配信日時はRSSで確認できなかった"
        )
        add_segment(
            segments,
            speaker,
            f"{item['category']}のニュース。{item['title']}。{published_label}。詳しい内容は元記事で確認してね。",
        )

    if forecasts:
        add_segment(segments, SPEAKER_B,
                    f"続いて、気象庁が発表した{tomorrow_label}の各地の天気予報だよ。")
        for idx, item in enumerate(forecasts):
            speaker = SPEAKER_A if idx % 2 == 0 else SPEAKER_B
            add_segment(
                segments,
                speaker,
                f"{item['region']}の{item['area']}は、{tomorrow_label}、{item['weather']}の予報だよ。",
            )
    else:
        add_segment(segments, SPEAKER_A,
                    "今回は気象庁の地域別予報を取得できなかったため、天気の内容は省略するね。最新情報は気象庁のページで確認してね。")

    if openings is not None:
        add_segment(
            segments,
            SPEAKER_B,
            f"今日の新規開店情報だよ。開店予定データでは、{today_label}開店として{openings['count']}件が掲載されているよ。",
        )
        if openings["items"]:
            names = "。".join(
                f"{item.get('prefecture', '')}{item.get('city', '')}の{item.get('name', '')}"
                for item in openings["items"]
            )
            add_segment(segments, SPEAKER_A, f"掲載例を紹介するね。{names}。")
            add_segment(
                segments,
                SPEAKER_B,
                "開店予定データの掲載内容だよ。営業開始や営業時間は、各店舗の公式案内でも確認してね。",
            )
        else:
            add_segment(segments, SPEAKER_A, "今日開店として掲載された項目は見つからなかったよ。")
    else:
        add_segment(segments, SPEAKER_B,
                    "開店予定データは今回取得できなかったため、この項目は省略するね。")

    add_segment(segments, SPEAKER_A,
                "ニュースや予報は更新されることがあるよ。出典の最新情報も確認してね。")
    add_segment(segments, SPEAKER_B,
                "以上、みほはくんとみあなちゃんのニュースタイムでした。また次回ね！")

    filename = f"#{number} {now.strftime('%Y-%m-%d-%H:%M')}.txt"
    log_path = LOG_DIR / filename

    lines = [
        f"みほはくん&みあなちゃん『{number}回目の{now.hour}時のニュースをお伝えするよ～！』",
        "",
        f"# {today_label}のニュースタイム（{now.strftime('%H:%M')} JST）",
        "",
        "## 📰 最新ニュース",
        "",
    ]
    for item in news:
        published = parse_datetime(item.get("published_at"))
        time_text = f"（{published.strftime('%Y-%m-%d %H:%M JST')}配信）" if published else ""
        lines.append(f"- **{item['category']}：** [{item['title']}]({item['url']}) {time_text}")
    lines.extend(["", "見出しはNHKニュースRSSの掲載内容に基づくよ。詳細や続報はリンク先の記事で確認してね。", ""])

    lines.extend(["## ☁️ 明日の天気（気象庁）", ""])
    if forecasts:
        lines.append(f"{tomorrow_label}の地域別予報。発表時刻は取得した地域ごとに異なる場合があるよ。")
        for item in forecasts:
            lines.append(f"- **{item['region']}・{item['area']}：** {item['weather']}")
    else:
        lines.append("今回は地域別予報を取得できなかったため、天気の内容は掲載していないよ。")
    lines.append("")

    lines.extend(["## 🏬 きょうの新規開店予定", ""])
    if openings is not None:
        lines.append(
            f"全国の開店予定データ（最終更新：{openings['updated_at']}）では、"
            f"{today_label}開店として**{openings['count']}件**が掲載されていたよ。"
        )
        if openings["items"]:
            for item in openings["items"]:
                place = " ".join(filter(None, [item.get("prefecture"), item.get("city")]))
                category = f"（{item['category']}）" if item.get("category") else ""
                lines.append(f"- {item['name']} — {place}{category}")
        lines.append("掲載データは予定を含むため、営業開始や営業時間は各店舗の公式案内で確認してね。")
    else:
        lines.append("開店予定データは取得できなかったため、この項目は未掲載だよ。")
    lines.append("")

    lines.extend(["## 🔎 きょうの確認先", ""])
    for item in news:
        lines.append(f"- [NHKニュース（{item['category']}）：{item['title']}]({item['url']})")
    lines.append("- [NHKニュース 総合RSS](https://www.nhk.or.jp/rss/news/cat0.xml)")
    lines.append("- [気象庁・天気予報](https://www.jma.go.jp/bosai/forecast/)")
    for item in forecasts:
        lines.append(f"- [気象庁：{item['region']}の予報データ]({item['source_url']})")
    if openings is not None:
        lines.append(f"- [全国の開店予定情報（最終更新：{openings['updated_at']}）]({OPENINGS_PAGE})")
    lines.append("")

    if warnings:
        lines.extend(["## ⚠️ 取得時の注意", ""])
        lines.extend(f"- {warning}" for warning in warnings)
        lines.append("")

    lines.extend([
        f"**みほはくん：** 以上、{today_label} {now.hour}時のニュースでした！",
        "",
        "**みあなちゃん：** 出典の更新時刻も確認しながら、今日も安全に過ごしてね。",
        "",
    ])

    log_text = "\n".join(lines)
    log_path.write_text(log_text, encoding="utf-8")
    (OUTPUT / "mhn-news.txt").write_text(log_text, encoding="utf-8")
    (OUTPUT / "log-path.txt").write_text(log_path.as_posix(), encoding="utf-8")

    report = {
        "number": number,
        "generated_at": now.isoformat(),
        "date": today_label,
        "hour": now.hour,
        "news": news,
        "forecasts": forecasts,
        "openings": openings,
        "warnings": warnings,
        "speaker_a": SPEAKER_A,
        "speaker_b": SPEAKER_B,
    }
    (OUTPUT / "news-data.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    speech = {
        "number": number,
        "generated_at": now.isoformat(),
        "speaker_a": SPEAKER_A,
        "speaker_b": SPEAKER_B,
        "segments": segments,
    }
    (OUTPUT / "mhn-script.json").write_text(
        json.dumps(speech, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    summary = [
        f"# MHN {number}回目の自動生成",
        "",
        f"- 生成時刻：{now.isoformat()}",
        f"- ニュース見出し：{len(news)}件",
        f"- 気象庁の地域予報：{len(forecasts)}地域",
        f"- 今日の開店予定：{openings['count'] if openings is not None else '取得失敗'}件",
        f"- 音声話者：A={SPEAKER_A} / B={SPEAKER_B}",
        f"- ログ：{log_path.as_posix()}",
        "",
        "WAV生成に成功すると mhn-news.wav が同じ成果物に含まれます。",
    ]
    if warnings:
        summary.extend(["", "## 取得時の注意"] + [f"- {warning}" for warning in warnings])
    (OUTPUT / "summary.md").write_text("\n".join(summary) + "\n", encoding="utf-8")

    print(f"Generated {log_path}")
    print(f"News: {len(news)}, weather regions: {len(forecasts)}, openings: {openings['count'] if openings is not None else 'unavailable'}")
    print(f"Speech segments: {len(segments)}")


def post_json(base: str, path: str, body=None, timeout: int = 300) -> bytes:
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        base.rstrip("/") + path,
        data=data,
        headers={"Content-Type": "application/json"} if data is not None else {},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def synthesize():
    base = "http://127.0.0.1:50021"
    script_path = OUTPUT / "mhn-script.json"
    if not script_path.is_file():
        raise FileNotFoundError("mhn-script.json がありません。先に build を実行してください。")
    script_data = json.loads(script_path.read_text(encoding="utf-8"))
    segments = script_data.get("segments", [])
    if not segments:
        raise RuntimeError("読み上げるセリフがありません。")

    speakers = json.loads(fetch_bytes(base + "/speakers", timeout=30).decode("utf-8"))
    available = {
        style.get("id")
        for character in speakers
        for style in character.get("styles", [])
    }
    for required in (SPEAKER_A, SPEAKER_B):
        if required not in available:
            raise RuntimeError(f"VOICEVOXに話者ID {required} がありません。")

    wav_parts = []
    common_format = None
    for index, segment in enumerate(segments, start=1):
        speaker = int(segment["speaker_id"])
        text = segment["text"].strip()
        if speaker not in (SPEAKER_A, SPEAKER_B):
            raise ValueError(f"Unexpected speaker ID: {speaker}")
        if not text:
            continue

        query_url = "/audio_query?" + urllib.parse.urlencode({
            "text": text,
            "speaker": str(speaker),
        })
        query_bytes = post_json(base, query_url, timeout=120)
        query = json.loads(query_bytes.decode("utf-8"))
        query["speedScale"] = 1.0
        query["pitchScale"] = 0.0
        query["intonationScale"] = 1.0
        query["volumeScale"] = 1.0

        wav_bytes = post_json(
            base,
            "/synthesis?" + urllib.parse.urlencode({"speaker": str(speaker)}),
            query,
            timeout=300,
        )
        with wave.open(io.BytesIO(wav_bytes), "rb") as wav:
            params = wav.getparams()
            frames = wav.readframes(wav.getnframes())
        current_format = (params.nchannels, params.sampwidth, params.framerate, params.comptype)
        if common_format is None:
            common_format = current_format
            common_params = params
        elif current_format != common_format:
            raise RuntimeError("生成されたWAVの音声形式が一致しません。")
        if not frames:
            raise RuntimeError(f"{index}番目のセリフの音声が空です。")
        wav_parts.append(frames)
        print(f"[{index}/{len(segments)}] speaker={speaker}, chars={len(text)}, wav={len(wav_bytes)} bytes")

    if not wav_parts or common_format is None:
        raise RuntimeError("有効なWAVデータがありません。")

    silence_frames = int(common_params.framerate * 0.25)
    silence = b"\x00" * silence_frames * common_params.nchannels * common_params.sampwidth
    combined_frames = silence.join(wav_parts)

    OUTPUT.mkdir(parents=True, exist_ok=True)
    output_path = OUTPUT / "mhn-news.wav"
    with wave.open(str(output_path), "wb") as output:
        output.setparams((
            common_params.nchannels,
            common_params.sampwidth,
            common_params.framerate,
            0,
            common_params.comptype,
            common_params.compname,
        ))
        output.writeframes(combined_frames)

    metadata = {
        "number": script_data.get("number"),
        "generated_at": script_data.get("generated_at"),
        "file": output_path.name,
        "size_bytes": output_path.stat().st_size,
        "speaker_a": SPEAKER_A,
        "speaker_b": SPEAKER_B,
        "segments": len(wav_parts),
    }
    (OUTPUT / "voice-metadata.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Created {output_path} ({output_path.stat().st_size} bytes)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("build", "synthesize"))
    args = parser.parse_args()
    if args.command == "build":
        build()
    else:
        synthesize()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        raise
