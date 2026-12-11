# emby-tit

**Emby Missing TMDb & IMDb Finder (v1.5.9)**

- **Download Latest Release (ZIP):** https://github.com/Sohag-Dev12/emby-tit/releases/latest/download/emby-tit.zip
- **Releases Page:** https://github.com/Sohag-Dev12/emby-tit/releases
- **Live Web App (GitHub Pages):** https://sohag-dev12.github.io/emby-tit/ *(enable GitHub Pages -> Source: GitHub Actions in Repo Settings; local Python helper `start.bat` is required for IMDb/Wikipedia lookup & web image upload)*

A lightweight local web tool and Python helper for **Emby Media Server** to find Movies and TV Series missing **The Movie Database (TMDb)**, **IMDb**, or poster metadata, automatically match and update all metadata/images across multiple databases, and upload posters directly from web image search or local files.

## Files

- `index.html` — Web UI for scanning Emby libraries, filtering missing items, and opening Identify / Web Image modals.
- `styles.css` — Application and modal styling.
- `script.js` — Emby REST API integration, title/year parser (`parseTitleAndYear`), auto-matching, and UI logic.
- `server.py` — Local Python 3 helper server (`127.0.0.1:8765`) providing metadata lookup, web image search, Emby image upload, and `BaseItemDto` updates.
- `start.bat` — Windows launcher that clears any old listener on port `8765`, starts `server.py`, and opens the app in your browser.
- `upload.bat` — Interactive GitHub uploader for `https://github.com/Sohag-Dev12/emby-tit.git`.
- `.github/workflows/release.yml` — GitHub Actions workflow that automatically packages `emby-tit.zip` and publishes a GitHub Release on every push to `main` or `v*` tag.
- `.github/workflows/pages.yml` — GitHub Actions workflow that deploys the static web app (`index.html`, `styles.css`, `script.js`, `old/`) to GitHub Pages on push to `main`.
- `favicon.svg`, `robots.txt`, `sitemap.xml` — Vector favicon and SEO indexing configuration.
- `pc-local/` — PC Local launcher (`pc-local/start.bat`) and background helper (`pc-local/helper-only.bat`) for full Bing/IMDb/proxy upload support.
- `global/` — Global Web entry (`global/index.html`) for running directly from GitHub Pages (`https://sohag-dev12.github.io/emby-tit/global/`).
- `old/` — Archived earlier versions with an index page:
  - `old/index.html` — Archive index linking all old versions.
  - `old/indexv1.html` — v1.0.0 (TMDb & IMDb Updated Media Viewer).
  - `old/indexv2.html` — v1.1.0 (Missing Metadata Finder + Emby RemoteSearch Auto-Update).
  - `old/indexv3.html` — v1.2.0 (Missing Finder + Web Image Search & Upload).
- `CHANGELOG.md` — Version history and update notes.

## Features

- **Missing & Complete Metadata Filtering (All Options):**
  - `All Items (Show Everything)`
  - `Missing Both (No TMDb & No IMDb)` *(default)*
  - `Missing Either (No TMDb or No IMDb)`
  - `Missing Image + Title + All Info (No TMDb, IMDb, Overview & Poster)`
  - `Missing Any (TMDb, IMDb, Poster, Overview or Messy Title)`
  - `Missing Metadata OR Missing Poster` / `Messy / Uncleaned Title Only`
  - `Missing TMDb Only` / `Missing IMDb Only`
  - `Has IMDb, Missing TMDb` / `Has TMDb, Missing IMDb`
  - `Missing Poster Image Only` / `Missing Overview / Description`
  - `Has Both TMDb & IMDb` / `Has TMDb (Any IMDb)` / `Has IMDb (Any TMDb)` / `Has Poster Image`
- **All Libraries or Specific Library Target:** Scan all Movie & TV Series libraries at once, pick a library from the dropdown, or paste an Emby web URL (e.g. `http://localhost:8096/web/index.html#!/tv?serverId=...&parentId=3&tab=series`) to auto-fill Server URL, `ParentId`, and media type.
- **Quick Scan & Emby Server Library Scan:** Fast item scan (shows scan time) plus **Scan Emby** (`POST /emby/Library/Refresh` or library-scoped `POST /emby/Items/{ParentId}/Refresh`) and **Re-Scan List**.
- **Parallel Batch Engine (1x / 4x / 8x) + Live Progress Bar:** Run **Auto Find & Update All Visible** or **Refresh All Visible** concurrently with a live progress bar, elapsed timer, **Stop** button, and optional **Auto-hide fixed items**.
- **Refresh Mode Options:** Choose `Full Refresh (Metadata + Images)`, `Missing Metadata & Images Only`, `Replace Images Only`, or `Replace Metadata Only`.
- **Smart Title & Year Parsing:** Normalizes dot/underscore-separated filenames (e.g. `Charlie.Chopra.and.The.Mystery.Of.Solang.Valley.2023.Hindi`, `Numbers S01 1080p AMZN WEBRip DUAL DDP2.0 x264-1918`), extracts the release year, detects folder region hints (`Korean`, `Bangla`, `Hindi`, etc.), and retries Emby RemoteSearch with `and` ↔ `&` substitution.
- **Multi-Database Auto Match & Update:**
  - Checks Emby's built-in `RemoteSearch/Movie` & `RemoteSearch/Series` providers.
  - Falls back to `/api/lookup-metadata` (IMDb Suggest, TVMaze, Wikipedia, and Wikidata) for IMDb IDs, TMDb IDs, genres, year, overview, and posters.
  - Applies matches via `POST /emby/Items/RemoteSearch/Apply/{Id}?ReplaceAllImages=true`, triggers `POST /emby/Items/{Id}/Refresh` (`FullRefresh`), and fills remaining empty fields (`Overview`, `ProductionYear`, `Genres`, `ProviderIds`) on the item DTO.
- **Web Image Search & Upload (`Web Img`):**
  - Automatically searches web posters and uploads one via `POST /emby/Items/{Id}/Images/Primary` when an item still lacks a poster.
  - Includes a dedicated **Web Image Search & Upload** modal to search custom queries, paste a direct image URL, or upload a local image file as `Primary` poster or `Backdrop`.

## Requirements

- **Emby Server** (running locally or on your network) with an **API Key** (`Emby Dashboard -> Advanced -> Security -> API Keys`).
- **Python 3** (standard library only — no `pip install` needed).

## Quick Start

1. Double-click `start.bat` (or run `py server.py` / `python server.py` and open `http://127.0.0.1:8765/index.html`).
2. Enter your **Emby Server URL** (default: `http://localhost:8096`) and **API Key**.
3. Leave **Parent ID** empty to scan all Movie & TV Series libraries, or select a specific library.
4. Click **Find Missing Media**.
5. Use **Auto Find & Update** on individual items, **Auto Find & Update All Visible** for batch updates, **Find / Identify** for manual search/direct ID entry, or **Web Img** to pick and upload a poster image.
