#!/usr/bin/env python3
"""Refresh the public Blue Thread episode catalog from canonical RSS metadata."""
import json
import pathlib
import re
import urllib.request
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEST = ROOT / "content/podcast-episodes.json"
FEED = "https://media.rss.com/the-blue-thread/feed.xml"
ITUNES = "{http://www.itunes.com/dtds/podcast-1.0.dtd}"
APPLE_ID = "6821008829"
AGENT = {"User-Agent": "CTI-Website-Podcast-Catalog/2.0"}


def positive(value):
    value = str(value or "").strip()
    return int(value) if re.fullmatch(r"[0-9]+", value) and int(value) > 0 else None


def parse_feed(xml):
    root = ET.fromstring(xml)
    episodes = []
    for item in root.findall("./channel/item"):
        title = (item.findtext("title") or "").strip()
        url = (item.findtext("link") or "").strip()
        if not title or not url.startswith("https://"):
            continue
        ep = {
            "title": title,
            "url": url,
            "description": (item.findtext("description") or "").strip(),
            "published": (item.findtext("pubDate") or "").strip(),
            "season": positive(item.findtext(ITUNES + "season")),
            "episode": positive(item.findtext(ITUNES + "episode")),
            "episodeType": (item.findtext(ITUNES + "episodeType") or "full").strip().lower(),
        }
        guid = (item.findtext("guid") or "").strip()
        enclosure = item.find("enclosure")
        episodes.append((ep, guid, enclosure.get("url", "") if enclosure is not None else ""))
    if not episodes:
        raise RuntimeError("RSS feed contained no usable episodes; keeping previous catalog")
    return episodes


def apple_link(a):
    url = a.get("trackViewUrl", "")
    if (
        a.get("kind") == "podcast-episode"
        and str(a.get("collectionId")) == APPLE_ID
        and re.match(r"^https://podcasts\.apple\.com/.*[?&]i=\d+(?:&|$)", url)
    ):
        return url
    return None


def apple_identity(ep, guid, enclosure, apple):
    """Exact GUID/enclosure first, then a unique regular season/episode pair.
    No title matching. If Apple doesn't expose identifiers, use the RSS link.
    """
    verified = [a for a in apple if apple_link(a)]
    def unique(matches):
        links = {apple_link(a) for a in matches}
        return next(iter(links)) if len(links) == 1 else None
    exact = [
        a for a in verified
        if (guid and a.get("episodeGuid") == guid)
        or (enclosure and a.get("episodeUrl") == enclosure)
    ]
    if exact:
        return unique(exact)
    if ep["episodeType"] != "full" or not ep["season"] or not ep["episode"]:
        return None
    return unique([
        a for a in verified
        if positive(a.get("seasonNumber")) == ep["season"]
        and positive(a.get("episodeNumber")) == ep["episode"]
        and str(a.get("episodeType") or "full").lower() == "full"
    ])


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=35) as response:
        return response.read()


def main():
    rows = parse_feed(fetch(FEED))
    previous = {}
    if DEST.exists():
        previous = {e["url"]: e.get("appleUrl") for e in json.loads(DEST.read_text(encoding="utf-8")).get("episodes", [])}
    try:
        apple = json.loads(fetch(f"https://itunes.apple.com/lookup?id={APPLE_ID}&entity=podcastEpisode&limit=200&country=us")).get("results", [])
    except Exception as exc:
        print(f"Apple lookup unavailable; retaining verified links: {exc}")
        apple = []
    episodes = []
    for ep, guid, enclosure in rows:
        link = previous.get(ep["url"]) or apple_identity(ep, guid, enclosure, apple)
        if link:
            ep["appleUrl"] = link
        episodes.append(ep)
        if ep["season"] and ep["episode"]:
            print(f"S{ep['season']:02d}E{ep['episode']:02d} ({ep['episodeType']}) {ep['title']}")
    data = {"source": FEED, "episodes": episodes}
    rendered = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if not DEST.exists() or DEST.read_text(encoding="utf-8") != rendered:
        DEST.write_text(rendered, encoding="utf-8")
        print(f"Updated podcast catalog with {len(episodes)} episodes")
    else:
        print(f"Podcast catalog unchanged ({len(episodes)} episodes)")


if __name__ == "__main__":
    main()
