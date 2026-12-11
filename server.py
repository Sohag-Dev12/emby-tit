import base64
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
APP_VERSION = "1.5.7"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)
WIKI_UA = "EmbyTitFinder/1.5.7 (https://github.com/Sohag-Dev12/emby-tit)"
_JSON_CACHE = {}
_CACHE_LOCK = threading.Lock()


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
                except Exception:
                    pass
            year_match = re.search(r"\b((?:19|20)\d{2})\b", extract[:250])
            results.append({
                "source": "Wikipedia/Wikidata",
                "title": page.get("title", ""),
                "overview": extract,
                "year": int(year_match.group(1)) if year_match else None,
                "imdb_id": imdb_id,
                "tmdb_id": tmdb_id,
                "poster_url": thumb,
                "score": pre_score(page) + (4 if imdb_id else 0) + (4 if tmdb_id else 0),
            })
        results.sort(key=lambda r: r.get("score", 0), reverse=True)
        return results
    except Exception:
        return []


def search_bing_images(query, limit=24):
    urls = []
    seen = set()
    try:
        q = urllib.parse.quote(query)
        url = f"https://www.bing.com/images/async?q={q}&first=1&count={limit}&adlt=off"
        raw, _, _ = http_get_bytes(url, headers={"Accept-Language": "en-US,en;q=0.9"}, timeout=10)
        text = raw.decode("utf-8", errors="ignore")
        for meta_raw in re.findall(r'm="(\{[^}]+\})"', text):
            meta_str = html.unescape(meta_raw)
            murl_m = re.search(r'"murl":"([^"]+)"', meta_str)
            if not murl_m:
                continue
            clean = murl_m.group(1).strip()
            if clean and clean not in seen:
                seen.add(clean)
                t_m = re.search(r'"t":"([^"]+)"', meta_str)
                title_txt = t_m.group(1).strip() if t_m else ""
                urls.append({"url": clean, "title": title_txt, "source": "Web Image Search"})
        if not urls:
            for match in re.findall(r"murl&quot;:&quot;(https?://[^&]+?)&quot;", text):
                clean = html.unescape(match).strip()
                if clean not in seen:
                    seen.add(clean)
                    urls.append({"url": clean, "title": "", "source": "Web Image Search"})
    except Exception:
        pass
    return urls


def norm_text(s):
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", (s or "").lower())).strip()


def has_title_overlap(query_name, candidate_title):
    q_words = [w for w in norm_text(query_name).split() if len(w) > 1]
    c_words = set(norm_text(candidate_title).split())
    if not q_words or not c_words:
        return False
    matches = sum(1 for w in q_words if w in c_words)
    if len(q_words) == 1:
        return matches == 1
    return matches >= max(1, (len(q_words) + 1) // 2)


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

    with ThreadPoolExecutor(max_workers=6) as pool:
        f_imdb = pool.submit(search_imdb_suggest, primary_q)
        f_bing1 = pool.submit(search_bing_images, query, 28)
        f_bing2 = pool.submit(search_bing_images, f"{primary_q} poster", 18) if primary_q.lower() != query.lower() else None
        f_tvmaze = pool.submit(search_tvmaze, primary_q)
        f_itunes = pool.submit(search_itunes_images, primary_q)
        f_wiki = pool.submit(search_wikipedia_wikidata, primary_q, "Series", primary_q)

        for item in f_imdb.result():
            if has_title_overlap(primary_q, item.get("title", "")):
                add_item(item.get("poster_url"), "IMDb", item.get("title", ""))
        for item in f_tvmaze.result():
            if has_title_overlap(primary_q, item.get("title", "")):
                add_item(item.get("poster_url"), "TVMaze", item.get("title", ""))
        for item in f_itunes.result():
            add_item(item.get("url"), item.get("source"), item.get("title", ""))
        for item in f_bing1.result():
            add_item(item.get("url"), item.get("source"), item.get("title", ""))
        if f_bing2:
            for item in f_bing2.result():
                add_item(item.get("url"), item.get("source"), item.get("title", ""))
        if len(results) < 5:
            for item in search_bing_images(primary_q, 18):
                add_item(item.get("url"), item.get("source"), item.get("title", ""))
        for item in f_wiki.result():
            if has_title_overlap(primary_q, item.get("title", "")):
                add_item(item.get("poster_url"), "Wikipedia", item.get("title", ""))

    # Prioritize JPEG/PNG images ahead of WebP/SVG URLs
    results.sort(key=lambda r: 1 if ".webp" in r["url"].lower() else 0)
    return results[:40]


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
            if any(w.get("score", 0) >= 14 and (w.get("imdb_id") or w.get("tmdb_id")) for w in hits):
                break
        if not hits or max((w.get("score", 0) for w in hits), default=0) < 10:
            if name not in wiki_queries[:2]:
                for wh in search_wikipedia_wikidata(name, media_type=media_type, match_name=name, hint=hint):
                    if wh["title"] not in seen_titles:
                        seen_titles.add(wh["title"])
                        hits.append(wh)
        return hits

    with ThreadPoolExecutor(max_workers=3) as pool:
        f_imdb = pool.submit(fetch_imdb)
        f_tvmaze = pool.submit(fetch_tvmaze)
        f_wiki = pool.submit(fetch_wiki)
        imdb_hits = f_imdb.result()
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
        if media_type == "Series" and "series" in kind_l:
            score += 4
        elif media_type == "Movie" and "movie" in kind_l:
            score += 4
        elif media_type == "Series" and "movie" in kind_l:
            score -= 3
        if h.get("poster_url"):
            score += 1
        return score

    best_imdb = None
    best_imdb_score = -999
    valid_imdb_hits = [h for h in imdb_hits if has_title_overlap(name, h.get("title", ""))]
    if valid_imdb_hits:
        scored_imdb = sorted(((score_imdb(h), h) for h in valid_imdb_hits), key=lambda x: x[0], reverse=True)
        best_imdb_score, best_imdb = scored_imdb[0]

    best_tvmaze = None
    for tm in tvmaze_hits:
        tm_norm = norm_text(tm.get("title") or "")
        if tm_norm == target_norm or tm_norm.startswith(f"{target_norm} "):
            best_tvmaze = tm
            break
    best_wiki = wiki_hits[0] if wiki_hits else None

    wiki_strong = bool(best_wiki and best_wiki.get("score", 0) >= 12 and (best_wiki.get("imdb_id") or best_wiki.get("tmdb_id")))
    if wiki_strong and best_imdb_score < 14:
        imdb_id = best_wiki.get("imdb_id") or (best_imdb and best_imdb.get("imdb_id")) or ""
    else:
        imdb_id = (
            (best_imdb and best_imdb.get("imdb_id") if best_imdb_score >= 8 else "")
            or (best_wiki and best_wiki.get("imdb_id"))
            or (best_tvmaze and best_tvmaze.get("imdb_id"))
            or (best_imdb and best_imdb.get("imdb_id"))
            or ""
        )

    imdb_exact = None
    if imdb_id and (not best_imdb or best_imdb.get("imdb_id") != imdb_id):
        exact_hits = search_imdb_suggest(imdb_id)
        imdb_exact = exact_hits[0] if exact_hits else None
    elif best_imdb and best_imdb.get("imdb_id") == imdb_id:
        imdb_exact = best_imdb

    tmdb_id = (best_wiki and best_wiki.get("tmdb_id")) or ""
    overview = (
        (best_wiki and best_wiki.get("overview"))
        or (best_tvmaze and best_tvmaze.get("overview"))
        or ""
    )
    found_year = (
        (imdb_exact and imdb_exact.get("year"))
        or (best_wiki and best_wiki.get("year"))
        or (best_tvmaze and best_tvmaze.get("year"))
        or None
    )
    canonical_title = (imdb_exact and imdb_exact.get("title")) or (best_wiki and re.sub(r"\s*\([^)]+\)\s*$", "", best_wiki.get("title", ""))) or ""
    genres = (best_tvmaze and best_tvmaze.get("genres")) or []

    posters = []
    seen = set()
    for src in [
        (imdb_exact and imdb_exact.get("poster_url"), "IMDb"),
        (best_tvmaze and best_tvmaze.get("poster_url"), "TVMaze"),
        (best_wiki and best_wiki.get("poster_url"), "Wikipedia"),
    ]:
        if src[0] and src[0] not in seen:
            seen.add(src[0])
            posters.append({"url": src[0], "source": src[1]})

    match_quality = max(best_imdb_score if best_imdb else 0, best_wiki.get("score", 0) if best_wiki else 0)
    return {
        "imdb_id": imdb_id,
        "tmdb_id": tmdb_id,
        "title": canonical_title,
        "year": found_year,
        "overview": overview,
        "genres": genres,
        "posters": posters,
        "imdb_candidates": ([imdb_exact] if imdb_exact else []) + [h for h in valid_imdb_hits[:4] if not imdb_exact or h.get("imdb_id") != imdb_id],
        "_score": match_quality + (6 if (imdb_id and tmdb_id) else (3 if imdb_id else 0)),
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
    return best_res or {"imdb_id": "", "tmdb_id": "", "title": "", "year": None, "overview": "", "genres": [], "posters": [], "imdb_candidates": []}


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
                        extra_hdrs = {"Referer": "https://cinefreak.ch/"} if "cineimg.xyz" in image_url.lower() else None
                        raw_bytes, resp_ct, _ = http_get_bytes(image_url, headers=extra_hdrs, timeout=18, send_referer=(extra_hdrs is None))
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

                if overview and not (item_dto.get("Overview") or "").strip():
                    item_dto["Overview"] = overview
                    changed = True

                if year and not item_dto.get("ProductionYear"):
                    try:
                        item_dto["ProductionYear"] = int(year)
                        changed = True
                    except ValueError:
                        pass

                existing_pids = item_dto.get("ProviderIds") or {}
                for k, v in provider_ids.items():
                    if v and not existing_pids.get(k):
                        existing_pids[k] = str(v)
                        changed = True
                item_dto["ProviderIds"] = existing_pids

                if genres and not item_dto.get("Genres"):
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
