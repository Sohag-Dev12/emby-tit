import base64
import html
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
PORT = 8765
APP_VERSION = "1.3.1"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)
WIKI_UA = "EmbyMetadataHelper/1.0 (local desktop tool)"


def http_get_bytes(url, headers=None, timeout=12):
    safe_url = url.strip().replace(" ", "%20")
    req_headers = {"User-Agent": USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(safe_url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read(), resp.headers.get("Content-Type", ""), resp.geturl()


def http_get_json(url, headers=None, timeout=12):
    data, _, _ = http_get_bytes(url, headers=headers, timeout=timeout)
    return json.loads(data.decode("utf-8", errors="replace"))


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


def search_wikipedia_wikidata(query, media_type="Series"):
    try:
        wiki_url = (
            "https://en.wikipedia.org/w/api.php?action=query&generator=search"
            f"&gsrsearch={urllib.parse.quote(query)}&gsrlimit=4"
            "&prop=pageimages|extracts|pageprops&exintro=1&explaintext=1"
            "&pithumbsize=900&format=json"
        )
        data = http_get_json(wiki_url, headers={"User-Agent": WIKI_UA}, timeout=8)
        pages = list((data.get("query") or {}).get("pages", {}).values())
        pages.sort(key=lambda p: p.get("index", 999))

        results = []
        for page in pages[:3]:
            extract = (page.get("extract") or "").strip()
            thumb = (page.get("thumbnail") or {}).get("source", "")
            qid = (page.get("pageprops") or {}).get("wikibase_item", "")
            imdb_id = ""
            tmdb_id = ""
            if qid:
                try:
                    wd = http_get_json(
                        f"https://www.wikidata.org/wiki/Special:EntityData/{qid}.json",
                        headers={"User-Agent": WIKI_UA},
                        timeout=8,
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
            results.append({
                "source": "Wikipedia/Wikidata",
                "title": page.get("title", ""),
                "overview": extract,
                "imdb_id": imdb_id,
                "tmdb_id": tmdb_id,
                "poster_url": thumb,
            })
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
        for match in re.findall(r"murl&quot;:&quot;(https?://[^&]+?)&quot;", text):
            clean = html.unescape(match).strip()
            if clean not in seen:
                seen.add(clean)
                urls.append({"url": clean, "source": "Web Image Search"})
    except Exception:
        pass
    return urls


def search_all_images(query):
    results = []
    seen = set()

    def add_item(url, source):
        if not url or url in seen:
            return
        seen.add(url)
        results.append({"url": url, "source": source})

    for item in search_imdb_suggest(query):
        add_item(item.get("poster_url"), "IMDb")

    for item in search_bing_images(query):
        add_item(item.get("url"), item.get("source"))

    for item in search_wikipedia_wikidata(query):
        add_item(item.get("poster_url"), "Wikipedia")

    return results[:30]


def lookup_metadata(name, year="", media_type="Series"):
    query_with_year = f"{name} {year}".strip() if year else name
    imdb_hits = search_imdb_suggest(name)
    tvmaze_hits = search_tvmaze(name) if media_type != "Movie" else []
    wiki_hits = search_wikipedia_wikidata(query_with_year, media_type=media_type)
    if not wiki_hits and year:
        wiki_hits = search_wikipedia_wikidata(name, media_type=media_type)

    target_lower = name.lower().strip()

    def pick_imdb():
        if not imdb_hits:
            return None
        scored = []
        for h in imdb_hits:
            score = 0
            title_l = (h.get("title") or "").lower()
            kind_l = (h.get("kind") or "").lower()
            if title_l == target_lower:
                score += 5
            elif target_lower in title_l or title_l in target_lower:
                score += 2
            if year and h.get("year") and str(h["year"]) == str(year):
                score += 4
            if media_type == "Series" and "series" in kind_l:
                score += 3
            elif media_type == "Movie" and "movie" in kind_l:
                score += 3
            if h.get("poster_url"):
                score += 1
            scored.append((score, h))
        scored.sort(key=lambda x: x[0], reverse=True)
        return scored[0][1]

    best_imdb = pick_imdb()
    best_tvmaze = tvmaze_hits[0] if tvmaze_hits else None
    best_wiki = wiki_hits[0] if wiki_hits else None

    imdb_id = (
        (best_imdb and best_imdb.get("imdb_id"))
        or (best_wiki and best_wiki.get("imdb_id"))
        or (best_tvmaze and best_tvmaze.get("imdb_id"))
        or ""
    )
    tmdb_id = (best_wiki and best_wiki.get("tmdb_id")) or ""
    overview = (
        (best_wiki and best_wiki.get("overview"))
        or (best_tvmaze and best_tvmaze.get("overview"))
        or ""
    )
    found_year = (
        (best_imdb and best_imdb.get("year"))
        or (best_tvmaze and best_tvmaze.get("year"))
        or None
    )
    genres = (best_tvmaze and best_tvmaze.get("genres")) or []

    posters = []
    seen = set()
    for src in [
        (best_imdb and best_imdb.get("poster_url"), "IMDb"),
        (best_tvmaze and best_tvmaze.get("poster_url"), "TVMaze"),
        (best_wiki and best_wiki.get("poster_url"), "Wikipedia"),
    ]:
        if src[0] and src[0] not in seen:
            seen.add(src[0])
            posters.append({"url": src[0], "source": src[1]})

    return {
        "imdb_id": imdb_id,
        "tmdb_id": tmdb_id,
        "year": found_year,
        "overview": overview,
        "genres": genres,
        "posters": posters,
        "imdb_candidates": imdb_hits[:5],
    }


def emby_request(url, method="GET", body=None, content_type=None, timeout=15):
    headers = {}
    data = None
    if content_type:
        headers["Content-Type"] = content_type
    if body is not None:
        data = body if isinstance(body, bytes) else body.encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read()


def get_emby_admin_user_id(server_url, api_key):
    _, raw = emby_request(f"{server_url}/emby/Users?api_key={urllib.parse.quote(api_key)}")
    users = json.loads(raw.decode("utf-8"))
    for u in users:
        if (u.get("Policy") or {}).get("IsAdministrator"):
            return u.get("Id")
    return users[0].get("Id") if users else None


class AppHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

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
            if not name:
                self.send_json(400, {"error": "Missing parameter name"})
                return
            result = lookup_metadata(name, year=year, media_type=media_type)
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
                    raw_bytes, resp_ct, _ = http_get_bytes(image_url, timeout=15)
                    mime = detect_image_mime(raw_bytes, resp_ct)
                else:
                    self.send_json(400, {"error": "Provide imageUrl or base64Data"})
                    return

                if not mime:
                    self.send_json(400, {"error": "Downloaded URL did not return a valid image (JPEG/PNG/WebP/GIF)"})
                    return

                b64_str = base64.b64encode(raw_bytes).decode("ascii")
                emby_url = (
                    f"{server_url}/emby/Items/{urllib.parse.quote(item_id)}/Images/"
                    f"{urllib.parse.quote(image_type)}?api_key={urllib.parse.quote(api_key)}"
                )
                status, _ = emby_request(emby_url, method="POST", body=b64_str, content_type=mime)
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
                    )

                self.send_json(200, {"ok": True, "changed": changed, "providerIds": existing_pids})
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
