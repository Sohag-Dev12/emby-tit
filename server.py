import base64
import datetime
import html
import io
import json
import os
import re
import threading
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
PORT = 8765
APP_VERSION = "1.7.1"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)
WIKI_UA = "EmbyTitFinder/1.7.1 (https://github.com/Sohag-Dev12/emby-tit)"
_JSON_CACHE = {}
_CACHE_LOCK = threading.Lock()
_HITS_LOCK = threading.Lock()
_HITS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hit_stats.json")


def update_local_hit_stats(increment=False):
    today = datetime.date.today().isoformat()
    with _HITS_LOCK:
        data = {"total": 0, "daily": {}}
        if os.path.exists(_HITS_FILE):
            try:
                with open(_HITS_FILE, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                if isinstance(loaded, dict):
                    data["total"] = int(loaded.get("total") or 0)
                    if isinstance(loaded.get("daily"), dict):
                        data["daily"] = {str(k): int(v) for k, v in loaded["daily"].items()}
            except Exception:
                pass
        if increment:
            data["total"] += 1
            data["daily"][today] = int(data["daily"].get(today, 0)) + 1
            # Keep only the most recent 30 days
            recent_keys = sorted(data["daily"].keys())[-30:]
            data["daily"] = {k: data["daily"][k] for k in recent_keys}
            try:
                with open(_HITS_FILE, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2)
            except Exception:
                pass
        return {
            "ok": True,
            "date": today,
            "daily": int(data["daily"].get(today, 0)),
            "total": int(data["total"]),
        }


def http_get_bytes(url, headers=None, timeout=12, send_referer=False):
    safe_url = url.strip().replace(" ", "%20")
    req_headers = {"User-Agent": USER_AGENT}
    if send_referer:
        parsed = urllib.parse.urlparse(safe_url)
        if parsed.scheme and parsed.netloc:
            req_headers["Referer"] = f"{parsed.scheme}://{parsed.netloc}/"
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(safe_url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read(), resp.headers.get("Content-Type", ""), resp.geturl()


def http_get_json(url, headers=None, timeout=12, use_cache=False):
    if use_cache:
        with _CACHE_LOCK:
            if url in _JSON_CACHE:
                return _JSON_CACHE[url]
    data, _, _ = http_get_bytes(url, headers=headers, timeout=timeout)
    parsed = json.loads(data.decode("utf-8", errors="replace"))
    if use_cache:
        with _CACHE_LOCK:
            _JSON_CACHE[url] = parsed
    return parsed


def http_post_json(url, payload, headers=None, timeout=12):
    req_headers = {"User-Agent": USER_AGENT, "Content-Type": "application/json"}
    if headers:
        req_headers.update(headers)
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=req_headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def detect_image_mime(data, header_ct=""):
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    ct = (header_ct or "").split(";")[0].strip().lower()
    if ct in ("image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"):
        return "image/jpeg" if ct == "image/jpg" else ct
    return None


def normalize_image_for_emby(raw_bytes, mime):
    if mime in ("image/jpeg", "image/png"):
        return raw_bytes, mime
    try:
        from PIL import Image
        img = Image.open(io.BytesIO(raw_bytes))
        if img.mode in ("RGBA", "LA", "P"):
            bg = Image.new("RGB", img.size, (15, 23, 42))
            if img.mode == "P":
                img = img.convert("RGBA")
            bg.paste(img, mask=img.split()[-1] if img.mode in ("RGBA", "LA") else None)
            img = bg
        elif img.mode != "RGB":
            img = img.convert("RGB")
        out = io.BytesIO()
        img.save(out, format="JPEG", quality=92)
        return out.getvalue(), "image/jpeg"
    except Exception:
        return raw_bytes, mime


def search_imdb_suggest(query):
    clean_q = re.sub(r"[^a-zA-Z0-9\s]", " ", query).strip()
    if not clean_q:
        return []
    encoded = urllib.parse.quote(clean_q)
    url = f"https://v3.sg.media-imdb.com/suggestion/x/{encoded}.json"
    try:
        data = http_get_json(url, timeout=8)
        items = []
        for d in data.get("d", []):
            item_id = d.get("id", "")
            if not item_id.startswith("tt"):
                continue
            img_info = d.get("i") or {}
            items.append({
                "source": "IMDb",
                "imdb_id": item_id,
                "title": d.get("l", ""),
                "year": d.get("y"),
                "kind": d.get("qid", "") or d.get("q", ""),
                "cast": d.get("s", ""),
                "poster_url": img_info.get("imageUrl", ""),
            })
        return items
    except Exception:
        return []


def search_tvmaze(query):
    try:
        url = f"https://api.tvmaze.com/search/shows?q={urllib.parse.quote(query)}"
        data = http_get_json(url, headers={"User-Agent": WIKI_UA}, timeout=8)
        results = []
        for entry in data[:5]:
            show = entry.get("show") or {}
            externals = show.get("externals") or {}
            img = show.get("image") or {}
            summary = re.sub(r"<[^>]+>", "", show.get("summary") or "").strip()
            premiered = show.get("premiered") or ""
            year = int(premiered[:4]) if len(premiered) >= 4 and premiered[:4].isdigit() else None
            results.append({
                "source": "TVMaze",
                "title": show.get("name", ""),
                "year": year,
                "imdb_id": externals.get("imdb") or "",
                "tvdb_id": str(externals.get("thetvdb") or "") if externals.get("thetvdb") else "",
                "overview": summary,
                "genres": show.get("genres") or [],
                "poster_url": img.get("original") or img.get("medium") or "",
            })
        return results
    except Exception:
        return []


def search_wikipedia_wikidata(query, media_type="Series", match_name="", hint=""):
    try:
        wiki_url = (
            "https://en.wikipedia.org/w/api.php?action=query&generator=search"
            f"&gsrsearch={urllib.parse.quote(query)}&gsrlimit=5"
            "&prop=pageimages|extracts|pageprops&exintro=1&explaintext=1&exlimit=max"
            "&pithumbsize=900&format=json"
        )
        data = http_get_json(wiki_url, headers={"User-Agent": WIKI_UA}, timeout=10, use_cache=True)
        pages = list((data.get("query") or {}).get("pages", {}).values())
        pages.sort(key=lambda p: p.get("index", 999))

        match_l = (match_name or "").lower().strip()
        hint_l = (hint or "").lower().strip()

        def pre_score(p):
            title_l = (p.get("title") or "").lower()
            extract_l = (p.get("extract") or "").lower()
            s = 0
            if match_l:
                if title_l == match_l or title_l.startswith(f"{match_l} (") or title_l.startswith(f"{match_l}:"):
                    s += 10
                elif match_l in title_l:
                    s += 4
            if hint_l and (hint_l in title_l or hint_l in extract_l):
                s += 6
            if media_type == "Series" and ("television series" in title_l or "tv series" in title_l or "television series" in extract_l or "web series" in extract_l):
                s += 4
            elif media_type == "Movie" and ("film" in title_l or "film" in extract_l):
                s += 4
            return s

        if match_l:
            pages.sort(key=pre_score, reverse=True)

        results = []
        # Fetch Wikidata claims only for the top matching candidate (avoids rate limits)
        for idx, page in enumerate(pages[:3]):
            extract = (page.get("extract") or "").strip()
            thumb = (page.get("thumbnail") or {}).get("source", "")
            qid = (page.get("pageprops") or {}).get("wikibase_item", "")
            imdb_id = ""
            tmdb_id = ""
            if qid and idx == 0:
                try:
                    wd = http_get_json(
                        f"https://www.wikidata.org/w/api.php?action=wbgetentities&ids={urllib.parse.quote(qid)}&props=claims&format=json",
                        headers={"User-Agent": WIKI_UA},
                        timeout=10,
                        use_cache=True,
                    )
                    claims = (wd.get("entities") or {}).get(qid, {}).get("claims", {})
                    if "P345" in claims:
                        imdb_id = claims["P345"][0]["mainsnak"]["datavalue"]["value"]
                    tmdb_prop = "P4947" if media_type == "Movie" else "P4983"
                    alt_prop = "P4983" if media_type == "Movie" else "P4947"
                    if tmdb_prop in claims:
                        tmdb_id = str(claims[tmdb_prop][0]["mainsnak"]["datavalue"]["value"])
                    elif alt_prop in claims:
                        tmdb_id = str(claims[alt_prop][0]["mainsnak"]["datavalue"]["value"])
                    tvdb_prop = "P12196" if media_type == "Movie" else "P4835"
                    tvdb_alt = "P4835" if media_type == "Movie" else "P12196"
                    if tvdb_prop in claims:
                        tvdb_id = str(claims[tvdb_prop][0]["mainsnak"]["datavalue"]["value"])
                    elif tvdb_alt in claims:
                        tvdb_id = str(claims[tvdb_alt][0]["mainsnak"]["datavalue"]["value"])
                except Exception:
                    pass
            else:
                tvdb_id = ""
            year_match = re.search(r"\b((?:19|20)\d{2})\b", extract[:250])
            results.append({
                "source": "Wikipedia/Wikidata",
                "title": page.get("title", ""),
                "overview": extract,
                "year": int(year_match.group(1)) if year_match else None,
                "imdb_id": imdb_id,
                "tmdb_id": tmdb_id,
                "tvdb_id": tvdb_id if idx == 0 else "",
                "poster_url": thumb,
                "score": pre_score(page) + (4 if imdb_id else 0) + (4 if tmdb_id else 0) + (3 if (idx == 0 and tvdb_id) else 0),
            })
        results.sort(key=lambda r: r.get("score", 0), reverse=True)
        return results
    except Exception:
        return []


def search_thetvdb(query, hits_per_page=15):
    """Search TheTVDB public search index for series & movies along with IMDb/TMDb remote IDs."""
    clean_q = (query or "").strip()
    if not clean_q:
        return []
    try:
        data = http_post_json(
            "https://api4.thetvdb.com/web/search/queries",
            {"requests": [{"indexName": "TVDB", "params": {"query": clean_q, "hitsPerPage": hits_per_page}}]},
            headers={"Origin": "https://www.thetvdb.com", "Referer": "https://www.thetvdb.com/"},
            timeout=10,
        )
        hits = ((data.get("results") or [{}])[0]).get("hits") or []
        results = []
        for h in hits:
            kind = (h.get("type") or h.get("primary_type") or "").lower()
            if kind and kind not in ("series", "movie"):
                continue
            raw_title = (h.get("name") or "").strip()
            trans = h.get("translations") or {}
            eng_title = (trans.get("eng") or "").strip() if isinstance(trans, dict) else ""
            title = eng_title or raw_title
            if not title:
                continue
            tvdb_id = str(h.get("id") or h.get("tvdb_id") or "").strip()
            imdb_id = ""
            tmdb_id = ""
            for rid in (h.get("remote_ids") or []):
                src = (rid.get("sourceName") or "").lower()
                val = str(rid.get("id") or "").strip()
                if "imdb" in src and val.startswith("tt") and not imdb_id:
                    imdb_id = val
                elif "themoviedb" in src and val.isdigit() and not tmdb_id:
                    tmdb_id = val
            year_raw = str(h.get("year") or h.get("release_year") or (h.get("first_air_date") or "")[:4]).strip()
            year_val = int(year_raw) if len(year_raw) == 4 and year_raw.isdigit() else None
            poster = (h.get("poster") or h.get("image_url") or h.get("image") or "").strip()
            if "/missing/" in poster.lower():
                poster = ""
            banner = (h.get("banner") or "").strip()
            if "/missing/" in banner.lower() or banner == poster:
                banner = ""
            aliases = [t for t in ([eng_title, raw_title] + (h.get("aliases") or [])) if isinstance(t, str) and t.strip()]
            results.append({
                "source": "TheTVDB",
                "title": title,
                "all_titles": aliases,
                "year": year_val,
                "kind": kind,
                "country": (h.get("country") or "").lower(),
                "tvdb_id": tvdb_id,
                "imdb_id": imdb_id,
                "tmdb_id": tmdb_id,
                "overview": (h.get("overview") or "").strip(),
                "poster_url": poster,
                "banner_url": banner,
            })
        return results
    except Exception:
        return []


def parse_bing_async_results(query, limit=20):
    items = []
    seen = set()
    try:
        q = urllib.parse.quote(query)
        url = f"https://www.bing.com/images/async?q={q}&first=1&count={limit}&adlt=off"
        raw, _, _ = http_get_bytes(url, headers={"Accept-Language": "en-US,en;q=0.9"}, timeout=10)
        text = raw.decode("utf-8", errors="ignore")
        for meta_raw in re.findall(r'm="(\{[^}]+\})"', text):
            meta_str = html.unescape(meta_raw)
            murl_m = re.search(r'"murl":"([^"]+)"', meta_str)
            purl_m = re.search(r'"purl":"([^"]+)"', meta_str)
            t_m = re.search(r'"t":"([^"]+)"', meta_str)
            clean = murl_m.group(1).strip() if murl_m else ""
            if not clean or clean in seen:
                continue
            seen.add(clean)
            items.append({
                "url": clean,
                "title": html.unescape(t_m.group(1)).strip() if t_m else "",
                "page_url": html.unescape(purl_m.group(1)).strip() if purl_m else "",
                "source": "Web Image Search",
            })
        if not items:
            for match in re.findall(r"murl&quot;:&quot;(https?://[^&]+?)&quot;", text):
                clean = html.unescape(match).strip()
                if clean not in seen:
                    seen.add(clean)
                    items.append({"url": clean, "title": "", "page_url": "", "source": "Web Image Search"})
    except Exception:
        pass
    return items


def search_bing_images(query, limit=24):
    return [{"url": r["url"], "title": r["title"], "source": r["source"]} for r in parse_bing_async_results(query, limit=limit)]


def norm_text(s):
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", (s or "").lower())).strip()


def has_title_overlap(query_name, candidate_title):
    q_words = [w for w in norm_text(query_name).split() if len(w) > 1]
    if not q_words:
        q_words = norm_text(query_name).split()
    c_words = set(norm_text(candidate_title).split())
    if not q_words or not c_words:
        return False
    matches = sum(1 for w in q_words if w in c_words)
    if len(q_words) <= 2:
        return matches == len(q_words)
    return matches >= max(2, (len(q_words) * 2 + 2) // 3)


def split_dual_titles(name):
    raw = (name or "").strip()
    parts = [raw]
    for sep in (" - ", "-", "/", "|"):
        if sep in raw:
            for p in raw.split(sep):
                clean_p = p.strip()
                if len(clean_p) >= 2 and clean_p not in parts:
                    parts.append(clean_p)
    return parts


def search_itunes_images(query):
    clean_q = re.sub(r"\b(?:movie|web series|tv series|poster)\b", "", query, flags=re.I).strip() or query
    results = []
    try:
        url = f"https://itunes.apple.com/search?term={urllib.parse.quote(clean_q)}&limit=8"
        data = http_get_json(url, headers={"User-Agent": WIKI_UA}, timeout=8)
        for r in data.get("results", []):
            title = r.get("trackName") or r.get("collectionName") or ""
            if not has_title_overlap(clean_q, title):
                continue
            art = r.get("artworkUrl100") or r.get("artworkUrl60") or ""
            if art:
                hi_res = re.sub(r"\d+x\d+bb", "600x600bb", art)
                results.append({"url": hi_res, "title": title, "source": "iTunes/Apple"})
    except Exception:
        pass
    return results


def search_all_images(query):
    results = []
    seen = set()
    clean_q = re.sub(r"\b(?:movie|web series|tv series|poster)\b", "", query, flags=re.I).strip() or query
    alt_parts = split_dual_titles(clean_q)
    primary_q = alt_parts[1] if len(alt_parts) > 1 else clean_q

    def add_item(url, source, title=""):
        if not url or url in seen:
            return
        seen.add(url)
        results.append({"url": url, "source": source, "title": title})

    with ThreadPoolExecutor(max_workers=8) as pool:
        f_imdb = pool.submit(search_imdb_suggest, primary_q)
        f_tvdb = pool.submit(search_thetvdb, primary_q, 12)
        f_bing1 = pool.submit(search_bing_images, query, 28)
        f_bing2 = pool.submit(search_bing_images, f"{primary_q} poster", 20) if primary_q.lower() != query.lower() else None
        f_bing_imdb = pool.submit(search_bing_images, f"{primary_q} imdb", 12)
        f_tvmaze = pool.submit(search_tvmaze, primary_q)
        f_itunes = pool.submit(search_itunes_images, primary_q)
        f_wiki = pool.submit(search_wikipedia_wikidata, primary_q, "Series", primary_q)

        for item in f_imdb.result():
            if has_title_overlap(primary_q, item.get("title", "")):
                add_item(item.get("poster_url"), "IMDb", item.get("title", ""))
        for item in f_tvdb.result():
            titles = item.get("all_titles") or [item.get("title", "")]
            if any(has_title_overlap(primary_q, t) for t in titles):
                add_item(item.get("poster_url"), "TheTVDB", item.get("title", ""))
                if item.get("banner_url"):
                    add_item(item.get("banner_url"), "TheTVDB Banner", f"{item.get('title', '')} (Banner)")
        for item in f_tvmaze.result():
            if has_title_overlap(primary_q, item.get("title", "")):
                add_item(item.get("poster_url"), "TVMaze", item.get("title", ""))
        for item in f_itunes.result():
            add_item(item.get("url"), item.get("source"), item.get("title", ""))
        for item in f_bing_imdb.result():
            add_item(item.get("url"), "Web / IMDb Index", item.get("title", ""))
        for item in f_bing1.result():
            add_item(item.get("url"), item.get("source"), item.get("title", ""))
        if f_bing2:
            for item in f_bing2.result():
                add_item(item.get("url"), item.get("source"), item.get("title", ""))
        if len(results) < 8:
            for item in search_bing_images(primary_q, 18):
                add_item(item.get("url"), item.get("source"), item.get("title", ""))
        for item in f_wiki.result():
            if has_title_overlap(primary_q, item.get("title", "")):
                add_item(item.get("poster_url"), "Wikipedia", item.get("title", ""))

    # Prioritize JPEG/PNG images ahead of WebP/SVG URLs
    results.sort(key=lambda r: 1 if ".webp" in r["url"].lower() else 0)
    return results[:50]


def extract_clean_original_title(raw_title, target_name=""):
    t = html.unescape(raw_title or "").strip()
    if not t:
        return ""
    # Strip common site prefixes/brackets
    t = re.sub(r"^\s*(?:\[[^\]]+\]\s*)+", "", t)
    t = re.sub(r"^\s*(?:watch|stream|new poster(?: added)? for|teasers?(?: released)? for)\s+", "", t, flags=re.I)
    t = re.sub(r"\s*\.\.\.\s*$", "", t)
    t = re.sub(r"\s*[-—|]\s*(?:S\d+\s*E\d+|Season\s*\d+|Episode\s*\d+|Watch\s+TV\s+Series).*$", "", t, flags=re.I)
    # Strip trailing site names, parenthetical media tags, and subtitles after pipes/colons/dashes
    t = re.sub(r"\s*[-—|]\s*(?:IMDb|Wikipedia|The Movie Database|TMDB|TheTVDB|Airtel Xstream.*|YouTube|KORB|HanCinema|Hoichoi|Chorki|Bongo|Klikk.*)$", "", t, flags=re.I)
    t = re.sub(r"\s*\((?:TV Series|TV Mini Series|Movie|Film|Bangla|Hindi|Korean|Web Series)[^)]*\)\s*$", "", t, flags=re.I)
    t = re.split(r"\s+[|—]\s+", t)[0]
    t = re.sub(r"\s+II\s+.*$", "", t, flags=re.I).strip()
    if ":" in t and target_name and len(t) > len(target_name) + 18:
        left = t.split(":", 1)[0].strip()
        if has_title_overlap(target_name, left):
            t = left
    t = re.sub(r"\s*\((?:19|20)\d{2}(?:\s*[–-]\s*(?:(?:19|20)\d{2})?)?\)\s*$", "", t).strip()
    t = re.sub(r"\s+(?:Full Web Series|Bangla Web Series|Web Series|Korean Drama|K-Drama|Hindi Dubbed|TV Show)\s*$", "", t, flags=re.I).strip()
    t = t.strip(" '\"“”‘’-|:")
    if len(t) < 2 or len(t) > 90:
        return ""
    if target_name:
        if re.search(r"\b(?:concert|news|review|trailer|teaser|episode|explained|release date|joy bangla|live)\b", t, re.I) and not re.search(r"\b(?:concert|news|review|trailer|teaser|episode|explained|release date|joy bangla|live)\b", target_name, re.I):
            return ""
        if not has_title_overlap(target_name, t):
            return ""
    return t


def search_google_suggest(query):
    try:
        url = f"https://suggestqueries.google.com/complete/search?client=firefox&q={urllib.parse.quote(query)}"
        raw, _, _ = http_get_bytes(url, timeout=6)
        data = json.loads(raw.decode("utf-8", errors="replace"))
        if isinstance(data, list) and len(data) > 1 and isinstance(data[1], list):
            return [str(x).strip() for x in data[1] if x]
    except Exception:
        pass
    return []


def search_web_db_links(name, year="", media_type="Series", hint=""):
    """Bridge queries for IMDb/TMDb/TheTVDB IDs when direct DB search endpoints miss newer/regional titles."""
    queries = []
    base = f"{name} {year} {hint}".strip() if (year or hint) else name
    queries.append(f"{base} imdb")
    if year or hint:
        queries.append(f"{name} imdb")
    seen_hits = []
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(parse_bing_async_results, q, 8) for q in queries[:2]]
        for f in futures:
            seen_hits.extend(f.result())

    for r in seen_hits:
        purl = r.get("page_url") or ""
        title_txt = r.get("title") or ""
        m_imdb = re.search(r"imdb\.com/title/(tt\d+)", purl, re.I)
        if m_imdb and has_title_overlap(name, title_txt):
            clean_t = extract_clean_original_title(title_txt, name)
            ym = re.search(r"\b((?:19|20)\d{2})\b", title_txt)
            found_y = int(ym.group(1)) if ym else None
            if year and found_y and abs(found_y - int(year)) > 2:
                continue
            return {
                "source": "IMDb (Web Index)",
                "imdb_id": m_imdb.group(1),
                "tmdb_id": "",
                "tvdb_id": "",
                "title": clean_t or name,
                "year": found_y,
                "poster_url": r.get("url") or "",
            }
        m_tmdb = re.search(r"themoviedb\.org/(movie|tv)/(\d+)", purl, re.I)
        if m_tmdb and has_title_overlap(name, title_txt):
            clean_t = extract_clean_original_title(title_txt, name)
            ym = re.search(r"\b((?:19|20)\d{2})\b", title_txt)
            found_y = int(ym.group(1)) if ym else None
            if year and found_y and abs(found_y - int(year)) > 2:
                continue
            return {
                "source": "TMDb (Web Index)",
                "imdb_id": "",
                "tmdb_id": m_tmdb.group(2),
                "tvdb_id": "",
                "title": clean_t or name,
                "year": found_y,
                "poster_url": r.get("url") or "",
            }
    return None


def search_web_google_fallback(name, year="", media_type="Series", hint=""):
    """Stage 2 fallback: collect clean Original Title, Year, Overview & Posters from Google/Web Search."""
    kind_word = "movie" if media_type == "Movie" else "web series"
    q_full = " ".join(p for p in [name, str(year) if year else "", hint, kind_word] if p).strip()
    q_poster = f"{name} {year} poster".strip() if year else f"{name} poster"

    with ThreadPoolExecutor(max_workers=4) as pool:
        f_sug = pool.submit(search_google_suggest, f"{name} {hint}".strip() if hint else name)
        f_web1 = pool.submit(parse_bing_async_results, q_full, 12)
        f_web2 = pool.submit(parse_bing_async_results, q_poster, 10)
        f_itunes = pool.submit(search_itunes_images, name)
        suggestions = f_sug.result()
        web_items = f_web1.result() + f_web2.result()
        itunes_items = f_itunes.result()

    best_title = ""
    found_year = int(year) if year and str(year).isdigit() else None
    overview = ""
    posters = []
    seen_urls = set()

    for r in web_items:
        t_raw = (r.get("title") or "").strip()
        clean_t = extract_clean_original_title(t_raw, name)
        if clean_t and not best_title:
            best_title = clean_t
        if not found_year and t_raw:
            ym = re.search(r"\b((?:19|20)\d{2})\b", t_raw)
            if ym:
                found_year = int(ym.group(1))
        if t_raw and not overview and has_title_overlap(name, t_raw):
            overview = t_raw
        u = (r.get("url") or "").strip()
        if u and u not in seen_urls:
            seen_urls.add(u)
            posters.append({"url": u, "source": "Google/Web Search"})

    for it in itunes_items:
        u = (it.get("url") or "").strip()
        if u and u not in seen_urls:
            seen_urls.add(u)
            posters.append({"url": u, "source": it.get("source") or "iTunes/Apple"})
        if not best_title:
            ct = extract_clean_original_title(it.get("title") or "", name)
            if ct:
                best_title = ct

    if not best_title and suggestions:
        for s in suggestions:
            ct = extract_clean_original_title(s, name)
            if ct and len(ct) >= len(name):
                best_title = ct
                break

    posters.sort(key=lambda r: 1 if ".webp" in r["url"].lower() else 0)
    return {
        "title": best_title or name,
        "year": found_year,
        "overview": overview,
        "posters": posters[:20],
    }


def _lookup_single_title(name, year="", media_type="Series", hint=""):
    query_with_year = f"{name} {year}".strip() if year else name

    def fetch_imdb():
        with ThreadPoolExecutor(max_workers=2) as sub:
            f_plain = sub.submit(search_imdb_suggest, name)
            f_year = sub.submit(search_imdb_suggest, query_with_year) if year else None
            seen_ids = set()
            merged = []
            for h in (f_plain.result() + (f_year.result() if f_year else [])):
                iid = h.get("imdb_id")
                if iid and iid not in seen_ids:
                    seen_ids.add(iid)
                    merged.append(h)
            return merged

    def fetch_tvdb():
        return search_thetvdb(name, hits_per_page=15)

    def fetch_tvmaze():
        return search_tvmaze(name) if media_type != "Movie" else []

    def fetch_wiki():
        wiki_queries = []
        if hint:
            wiki_queries.append(f"{name} {hint}".strip())
        if year:
            wiki_queries.append(f"{name} {year}".strip())
        if not wiki_queries or name not in wiki_queries:
            wiki_queries.append(name)

        hits = []
        seen_titles = set()
        for wq in wiki_queries[:2]:
            for wh in search_wikipedia_wikidata(wq, media_type=media_type, match_name=name, hint=hint):
                if wh["title"] not in seen_titles:
                    seen_titles.add(wh["title"])
                    hits.append(wh)
            if any(w.get("score", 0) >= 14 and (w.get("imdb_id") or w.get("tmdb_id") or w.get("tvdb_id")) for w in hits):
                break
        if not hits or max((w.get("score", 0) for w in hits), default=0) < 10:
            if name not in wiki_queries[:2]:
                for wh in search_wikipedia_wikidata(name, media_type=media_type, match_name=name, hint=hint):
                    if wh["title"] not in seen_titles:
                        seen_titles.add(wh["title"])
                        hits.append(wh)
        return hits

    # STAGE 1: Search IMDb, TMDb (via Wikidata/TheTVDB), TheTVDB (thetvdb.com), TVMaze & Wikipedia
    with ThreadPoolExecutor(max_workers=4) as pool:
        f_imdb = pool.submit(fetch_imdb)
        f_tvdb = pool.submit(fetch_tvdb)
        f_tvmaze = pool.submit(fetch_tvmaze)
        f_wiki = pool.submit(fetch_wiki)
        imdb_hits = f_imdb.result()
        tvdb_hits = f_tvdb.result()
        tvmaze_hits = f_tvmaze.result()
        wiki_hits = f_wiki.result()

    wiki_hits = [w for w in wiki_hits if has_title_overlap(name, w.get("title", ""))]
    wiki_hits.sort(key=lambda w: w.get("score", 0), reverse=True)
    target_norm = norm_text(name)

    def score_imdb(h):
        title_raw = h.get("title") or ""
        title_norm = norm_text(title_raw)
        kind_l = (h.get("kind") or "").lower()
        if not has_title_overlap(name, title_raw):
            return -50
        score = 0
        if title_norm == target_norm:
            score += 14
        elif title_norm.startswith(f"{target_norm} "):
            score += 9
        elif target_norm in title_norm or title_norm in target_norm:
            score += 4
        if year and h.get("year") and str(h["year"]) == str(year):
            score += 4
        elif year and h.get("year") and abs(int(h["year"]) - int(year)) >= 4:
            score -= 6
        if media_type == "Series" and "series" in kind_l:
            score += 4
        elif media_type == "Movie" and "movie" in kind_l:
            score += 4
        elif media_type == "Series" and "movie" in kind_l:
            score -= 4
        if h.get("poster_url"):
            score += 1
        return score

    def score_tvdb(h):
        titles = h.get("all_titles") or [h.get("title") or ""]
        if not any(has_title_overlap(name, t) for t in titles):
            return -50
        kind_l = (h.get("kind") or "").lower()
        score = 0
        for t in titles:
            tn = norm_text(t)
            if tn == target_norm:
                score = max(score, 14)
            elif tn.startswith(f"{target_norm} "):
                score = max(score, 9)
            elif target_norm in tn or tn in target_norm:
                score = max(score, 4)
        if year and h.get("year"):
            if str(h["year"]) == str(year):
                score += 5
            elif abs(int(h["year"]) - int(year)) >= 4:
                score -= 7
        if media_type == "Series" and kind_l == "series":
            score += 4
        elif media_type == "Movie" and kind_l == "movie":
            score += 4
        elif media_type == "Series" and kind_l == "movie":
            score -= 4
        if hint and hint.lower() == "korean" and h.get("country") == "kor":
            score += 5
        elif hint and hint.lower() in ("bangla", "indian", "hindi") and h.get("country") in ("ind", "bgd"):
            score += 4
        if h.get("imdb_id"):
            score += 2
        if h.get("tmdb_id"):
            score += 2
        if h.get("poster_url"):
            score += 1
        return score

    best_imdb = None
    best_imdb_score = -999
    valid_imdb_hits = [h for h in imdb_hits if has_title_overlap(name, h.get("title", ""))]
    if valid_imdb_hits:
        scored_imdb = sorted(((score_imdb(h), h) for h in valid_imdb_hits), key=lambda x: x[0], reverse=True)
        if scored_imdb[0][0] >= 4:
            best_imdb_score, best_imdb = scored_imdb[0]

    best_tvdb = None
    best_tvdb_score = -999
    valid_tvdb_hits = [h for h in tvdb_hits if any(has_title_overlap(name, t) for t in (h.get("all_titles") or [h.get("title") or ""]))]
    if valid_tvdb_hits:
        scored_tvdb = sorted(((score_tvdb(h), h) for h in valid_tvdb_hits), key=lambda x: x[0], reverse=True)
        if scored_tvdb[0][0] >= 4:
            best_tvdb_score, best_tvdb = scored_tvdb[0]

    best_tvmaze = None
    for tm in tvmaze_hits:
        tm_norm = norm_text(tm.get("title") or "")
        if tm_norm == target_norm or tm_norm.startswith(f"{target_norm} "):
            if year and tm.get("year") and abs(int(tm["year"]) - int(year)) >= 4:
                continue
            best_tvmaze = tm
            break
    best_wiki = wiki_hits[0] if wiki_hits else None

    wiki_strong = bool(best_wiki and best_wiki.get("score", 0) >= 12 and (best_wiki.get("imdb_id") or best_wiki.get("tmdb_id") or best_wiki.get("tvdb_id")))
    tvdb_strong = bool(best_tvdb and best_tvdb_score >= 12)

    if wiki_strong and best_imdb_score < 14:
        imdb_id = best_wiki.get("imdb_id") or (best_tvdb and best_tvdb.get("imdb_id")) or (best_imdb and best_imdb.get("imdb_id")) or ""
    elif tvdb_strong and best_tvdb.get("imdb_id") and best_imdb_score < 14:
        imdb_id = best_tvdb.get("imdb_id")
    else:
        imdb_id = (
            (best_imdb and best_imdb.get("imdb_id") if best_imdb_score >= 8 else "")
            or (best_tvdb and best_tvdb.get("imdb_id"))
            or (best_wiki and best_wiki.get("imdb_id"))
            or (best_tvmaze and best_tvmaze.get("imdb_id"))
            or (best_imdb and best_imdb.get("imdb_id"))
            or ""
        )

    # Keep only DB sources whose IMDb ID doesn't conflict with the resolved imdb_id
    active_wiki = best_wiki if (best_wiki and (not imdb_id or not best_wiki.get("imdb_id") or best_wiki.get("imdb_id") == imdb_id)) else None
    active_tvdb = best_tvdb if (best_tvdb and (not imdb_id or not best_tvdb.get("imdb_id") or best_tvdb.get("imdb_id") == imdb_id)) else None
    active_tvmaze = best_tvmaze if (best_tvmaze and (not imdb_id or not best_tvmaze.get("imdb_id") or best_tvmaze.get("imdb_id") == imdb_id)) else None

    tmdb_id = (
        (active_wiki and active_wiki.get("tmdb_id"))
        or (active_tvdb and active_tvdb.get("tmdb_id"))
        or ""
    )
    tvdb_id = (
        (active_tvdb and active_tvdb.get("tvdb_id"))
        or (active_wiki and active_wiki.get("tvdb_id"))
        or (active_tvmaze and active_tvmaze.get("tvdb_id"))
        or ""
    )

    web_db_bridge = None
    if not imdb_id and not tmdb_id and not tvdb_id:
        web_db_bridge = search_web_db_links(name, year=year, media_type=media_type, hint=hint)
        if web_db_bridge:
            imdb_id = web_db_bridge.get("imdb_id") or ""
            tmdb_id = web_db_bridge.get("tmdb_id") or ""

    imdb_exact = None
    if imdb_id and (not best_imdb or best_imdb.get("imdb_id") != imdb_id):
        exact_hits = search_imdb_suggest(imdb_id)
        imdb_exact = exact_hits[0] if exact_hits else None
    elif best_imdb and best_imdb.get("imdb_id") == imdb_id:
        imdb_exact = best_imdb

    overview = (
        (active_tvdb and active_tvdb.get("overview"))
        or (active_wiki and active_wiki.get("overview"))
        or (active_tvmaze and active_tvmaze.get("overview"))
        or ""
    )
    found_year = (
        (imdb_exact and imdb_exact.get("year"))
        or (active_tvdb and active_tvdb.get("year"))
        or (active_wiki and active_wiki.get("year"))
        or (active_tvmaze and active_tvmaze.get("year"))
        or (web_db_bridge and web_db_bridge.get("year"))
        or None
    )
    canonical_title = (
        (imdb_exact and imdb_exact.get("title"))
        or (active_tvdb and active_tvdb.get("title"))
        or (active_wiki and re.sub(r"\s*\([^)]+\)\s*$", "", active_wiki.get("title", "")))
        or (web_db_bridge and web_db_bridge.get("title"))
        or ""
    )
    genres = (active_tvmaze and active_tvmaze.get("genres")) or []

    posters = []
    seen = set()
    for src in [
        (imdb_exact and imdb_exact.get("poster_url"), "IMDb"),
        (active_tvdb and active_tvdb.get("poster_url"), "TheTVDB"),
        (active_tvmaze and active_tvmaze.get("poster_url"), "TVMaze"),
        (active_wiki and active_wiki.get("poster_url"), "Wikipedia"),
        (web_db_bridge and web_db_bridge.get("poster_url"), web_db_bridge.get("source") if web_db_bridge else "Web"),
    ]:
        if src[0] and src[0] not in seen:
            seen.add(src[0])
            posters.append({"url": src[0], "source": src[1]})

    has_db_hit = bool(imdb_id or tmdb_id or tvdb_id or overview or posters)
    stage = "db" if (imdb_id or tmdb_id or tvdb_id) else "web"

    # STAGE 2: If Stage 1 (IMDb, TMDb, TheTVDB) missed or has no poster/title, collect from Google/Web Search
    if not (imdb_id or tmdb_id or tvdb_id) or not posters or not canonical_title:
        web_fb = search_web_google_fallback(canonical_title or name, year=found_year or year, media_type=media_type, hint=hint)
        if not canonical_title and web_fb.get("title"):
            canonical_title = web_fb["title"]
        if not found_year and web_fb.get("year"):
            found_year = web_fb["year"]
        if not overview and web_fb.get("overview"):
            overview = web_fb["overview"]
        for p in (web_fb.get("posters") or []):
            if p.get("url") and p["url"] not in seen:
                seen.add(p["url"])
                posters.append(p)
        if not (imdb_id or tmdb_id or tvdb_id) and (web_fb.get("posters") or web_fb.get("title")):
            stage = "google_web"

    match_quality = max(
        best_imdb_score if best_imdb else 0,
        best_tvdb_score if best_tvdb else 0,
        best_wiki.get("score", 0) if best_wiki else 0,
    )
    return {
        "imdb_id": imdb_id,
        "tmdb_id": tmdb_id,
        "tvdb_id": tvdb_id,
        "title": canonical_title,
        "year": found_year,
        "overview": overview,
        "genres": genres,
        "posters": posters,
        "stage": stage,
        "imdb_candidates": ([imdb_exact] if imdb_exact else []) + [h for h in valid_imdb_hits[:4] if not imdb_exact or h.get("imdb_id") != imdb_id],
        "_score": match_quality + (8 if (imdb_id and tmdb_id and tvdb_id) else (6 if (imdb_id and (tmdb_id or tvdb_id)) else (4 if (imdb_id or tvdb_id or tmdb_id) else 0))),
    }


def lookup_metadata(name, year="", media_type="Series", hint=""):
    candidates = split_dual_titles(name)
    best_res = None
    for cand in candidates:
        res = _lookup_single_title(cand, year=year, media_type=media_type, hint=hint)
        if best_res is None or res["_score"] > best_res["_score"]:
            best_res = res
        if best_res["_score"] >= 18 and best_res.get("imdb_id"):
            break
    if best_res:
        best_res.pop("_score", None)
    return best_res or {"imdb_id": "", "tmdb_id": "", "tvdb_id": "", "title": "", "year": None, "overview": "", "genres": [], "posters": [], "stage": "none", "imdb_candidates": []}


def emby_request(url, method="GET", body=None, content_type=None, timeout=15, api_key=None):
    # Avoid Windows IPv6 ::1 resolution stalls for localhost Emby servers
    safe_url = re.sub(r"^http://localhost(?=[/:])", "http://127.0.0.1", url, flags=re.I)
    headers = {}
    data = None
    if api_key:
        headers["X-Emby-Token"] = api_key
    if content_type:
        headers["Content-Type"] = content_type
    if body is not None:
        data = body if isinstance(body, bytes) else body.encode("utf-8")
    req = urllib.request.Request(safe_url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read()


def get_emby_admin_user_id(server_url, api_key):
    _, raw = emby_request(f"{server_url}/emby/Users?api_key={urllib.parse.quote(api_key)}", api_key=api_key)
    users = json.loads(raw.decode("utf-8"))
    for u in users:
        if (u.get("Policy") or {}).get("IsAdministrator"):
            return u.get("Id")
    return users[0].get("Id") if users else None


class AppHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            self.send_json(200, {"ok": True, "service": "emby-helper", "version": APP_VERSION})
            return

        if parsed.path == "/api/hits":
            self.send_json(200, update_local_hit_stats(increment=False))
            return

        if parsed.path == "/api/search-images":
            qs = urllib.parse.parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0].strip()
            if not q:
                self.send_json(400, {"error": "Missing query parameter q"})
                return
            images = search_all_images(q)
            self.send_json(200, {"images": images})
            return

        if parsed.path == "/api/lookup-metadata":
            qs = urllib.parse.parse_qs(parsed.query)
            name = (qs.get("name") or [""])[0].strip()
            year = (qs.get("year") or [""])[0].strip()
            media_type = (qs.get("type") or ["Series"])[0].strip()
            hint = (qs.get("hint") or [""])[0].strip()
            if not name:
                self.send_json(400, {"error": "Missing parameter name"})
                return
            result = lookup_metadata(name, year=year, media_type=media_type, hint=hint)
            self.send_json(200, result)
            return

        if parsed.path == "/":
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)

        if parsed.path == "/api/hits":
            self.send_json(200, update_local_hit_stats(increment=True))
            return

        if parsed.path == "/api/upload-image":
            try:
                payload = self.read_json_body()
                server_url = (payload.get("serverUrl") or "").rstrip("/")
                api_key = (payload.get("apiKey") or "").strip()
                item_id = (payload.get("itemId") or "").strip()
                image_type = (payload.get("imageType") or "Primary").strip()
                image_url = (payload.get("imageUrl") or "").strip()
                base64_input = (payload.get("base64Data") or "").strip()
                mime_input = (payload.get("mimeType") or "").strip()

                if not server_url or not api_key or not item_id:
                    self.send_json(400, {"error": "Missing serverUrl, apiKey, or itemId"})
                    return

                if base64_input:
                    if "," in base64_input and base64_input.startswith("data:"):
                        header, base64_input = base64_input.split(",", 1)
                        if not mime_input and ";" in header:
                            mime_input = header[5:].split(";")[0]
                    raw_bytes = base64.b64decode(base64_input)
                    mime = detect_image_mime(raw_bytes, mime_input)
                elif image_url:
                    try:
                        raw_bytes, resp_ct, _ = http_get_bytes(image_url, timeout=18, send_referer=True)
                    except Exception:
                        raw_bytes, resp_ct, _ = http_get_bytes(image_url, timeout=18, send_referer=False)
                    mime = detect_image_mime(raw_bytes, resp_ct)
                else:
                    self.send_json(400, {"error": "Provide imageUrl or base64Data"})
                    return

                if not mime or len(raw_bytes) < 800:
                    self.send_json(400, {"error": "Downloaded URL did not return a valid image (JPEG/PNG/WebP/GIF)"})
                    return

                raw_bytes, mime = normalize_image_for_emby(raw_bytes, mime)
                b64_str = base64.b64encode(raw_bytes).decode("ascii")
                emby_url = (
                    f"{server_url}/emby/Items/{urllib.parse.quote(item_id)}/Images/"
                    f"{urllib.parse.quote(image_type)}?api_key={urllib.parse.quote(api_key)}"
                )
                try:
                    status, _ = emby_request(emby_url, method="POST", body=b64_str, content_type=mime, api_key=api_key)
                except urllib.error.HTTPError as upload_err:
                    if image_url:
                        dl_url = (
                            f"{server_url}/emby/Items/{urllib.parse.quote(item_id)}/RemoteImages/Download"
                            f"?type={urllib.parse.quote(image_type)}&imageUrl={urllib.parse.quote(image_url)}&api_key={urllib.parse.quote(api_key)}"
                        )
                        status, _ = emby_request(dl_url, method="POST", api_key=api_key)
                    else:
                        raise upload_err
                self.send_json(200, {"ok": True, "status": status, "mime": mime, "bytes": len(raw_bytes)})
            except urllib.error.HTTPError as e:
                self.send_json(502, {"error": f"Remote or Emby HTTP {e.code}: {e.reason}"})
            except Exception as e:
                self.send_json(500, {"error": str(e)})
            return

        if parsed.path == "/api/emby-refresh":
            try:
                payload = self.read_json_body()
                server_url = (payload.get("serverUrl") or "").rstrip("/")
                api_key = (payload.get("apiKey") or "").strip()
                item_id = (payload.get("itemId") or "").strip()
                meta_mode = (payload.get("metaMode") or "FullRefresh").strip()
                img_mode = (payload.get("imgMode") or "FullRefresh").strip()
                if meta_mode.lower() in ("", "none"):
                    meta_mode = "Default"
                if img_mode.lower() in ("", "none"):
                    img_mode = "Default"
                replace_meta = str(payload.get("replaceMeta") or "true").lower()
                replace_images = str(payload.get("replaceImages") or "true").lower()

                if not server_url or not api_key or not item_id:
                    self.send_json(400, {"error": "Missing serverUrl, apiKey, or itemId"})
                    return

                refresh_url = (
                    f"{server_url}/emby/Items/{urllib.parse.quote(item_id)}/Refresh"
                    f"?Recursive=true&MetadataRefreshMode={urllib.parse.quote(meta_mode)}"
                    f"&ImageRefreshMode={urllib.parse.quote(img_mode)}"
                    f"&ReplaceAllMetadata={urllib.parse.quote(replace_meta)}"
                    f"&ReplaceAllImages={urllib.parse.quote(replace_images)}"
                    f"&api_key={urllib.parse.quote(api_key)}"
                )
                status, _ = emby_request(refresh_url, method="POST", api_key=api_key)
                self.send_json(200, {"ok": True, "status": status})
            except urllib.error.HTTPError as e:
                err_body = e.read().decode("utf-8", errors="ignore")
                self.send_json(502, {"error": f"Emby HTTP {e.code}: {err_body or e.reason}"})
            except Exception as e:
                self.send_json(500, {"error": str(e)})
            return

        if parsed.path == "/api/update-item-info":
            try:
                payload = self.read_json_body()
                server_url = (payload.get("serverUrl") or "").rstrip("/")
                api_key = (payload.get("apiKey") or "").strip()
                item_id = (payload.get("itemId") or "").strip()
                new_name = (payload.get("name") or "").strip()
                overview = (payload.get("overview") or "").strip()
                year = payload.get("year")
                provider_ids = payload.get("providerIds") or {}
                genres = payload.get("genres") or []
                force_replace = bool(payload.get("forceReplace", False))

                if not server_url or not api_key or not item_id:
                    self.send_json(400, {"error": "Missing serverUrl, apiKey, or itemId"})
                    return

                user_id = get_emby_admin_user_id(server_url, api_key)
                if not user_id:
                    self.send_json(400, {"error": "Could not resolve an Emby user ID"})
                    return

                get_url = (
                    f"{server_url}/emby/Users/{urllib.parse.quote(user_id)}/Items/"
                    f"{urllib.parse.quote(item_id)}?api_key={urllib.parse.quote(api_key)}"
                )
                _, raw_item = emby_request(get_url)
                item_dto = json.loads(raw_item.decode("utf-8"))

                changed = False
                if new_name and (item_dto.get("Name") or "").strip() != new_name:
                    item_dto["Name"] = new_name
                    if "SortName" in item_dto:
                        item_dto["SortName"] = new_name
                    if "ForcedSortName" in item_dto and item_dto.get("ForcedSortName"):
                        item_dto["ForcedSortName"] = new_name
                    if isinstance(item_dto.get("LockedFields"), list) and "Name" in item_dto["LockedFields"]:
                        item_dto["LockedFields"] = [f for f in item_dto["LockedFields"] if f != "Name"]
                    changed = True

                if overview and (force_replace or not (item_dto.get("Overview") or "").strip()):
                    if (item_dto.get("Overview") or "").strip() != overview:
                        item_dto["Overview"] = overview
                        changed = True

                if year and (force_replace or not item_dto.get("ProductionYear")):
                    try:
                        y_int = int(year)
                        if item_dto.get("ProductionYear") != y_int:
                            item_dto["ProductionYear"] = y_int
                            changed = True
                    except ValueError:
                        pass

                existing_pids = item_dto.get("ProviderIds") or {}
                for k, v in provider_ids.items():
                    if not v:
                        continue
                    existing_key = next((ek for ek in existing_pids if ek.lower() == k.lower()), None)
                    if force_replace or not existing_key or not existing_pids.get(existing_key):
                        write_key = existing_key or k
                        if existing_pids.get(write_key) != str(v):
                            existing_pids[write_key] = str(v)
                            changed = True
                item_dto["ProviderIds"] = existing_pids

                if genres and (force_replace or not item_dto.get("Genres")):
                    if list(item_dto.get("Genres") or []) != list(genres):
                        item_dto["Genres"] = list(genres)
                        changed = True

                if changed:
                    post_url = f"{server_url}/emby/Items/{urllib.parse.quote(item_id)}?api_key={urllib.parse.quote(api_key)}"
                    emby_request(
                        post_url,
                        method="POST",
                        body=json.dumps(item_dto),
                        content_type="application/json",
                        api_key=api_key,
                    )

                self.send_json(200, {"ok": True, "changed": changed, "name": item_dto.get("Name"), "providerIds": existing_pids})
            except urllib.error.HTTPError as e:
                err_body = e.read().decode("utf-8", errors="ignore")
                self.send_json(502, {"error": f"Emby HTTP {e.code}: {err_body or e.reason}"})
            except Exception as e:
                self.send_json(500, {"error": str(e)})
            return

        self.send_json(404, {"error": "Not found"})


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer((HOST, PORT), AppHandler)
    print(f"Emby Metadata & Image Helper v{APP_VERSION} running at http://{HOST}:{PORT}/index.html")
    server.serve_forever()
