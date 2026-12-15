# Changelog

All notable changes to **Emby Missing TMDb & IMDb Finder** are documented in this file.

## [1.7.1] - 2026-12-16

### Added
- **Hit Counter — Daily & Total (`index.html`, `styles.css`, `script.js`, `server.py`):**
  - Added live **👁️ Today • Total** visitor hit-counter badge (`#hitCounterBadge`) in the header.
  - Added `trackHitCounter()` to track Daily (`YYYY-MM-DD`) and All-Time Total hits via `abacus.jasoncameron.dev` with local persistent backend fallback (`GET`/`POST /api/hits` storing 30-day rolling daily stats + total in `hit_stats.json`, gitignored) and browser `localStorage` fallback.

## [1.7.0] - 2026-12-16

### Changed (UX & UI Upgrade)
- **Clean Two-Row Scan Panel (`index.html`, `styles.css`):** Separated the 4-column top form grid (`Emby Server URL`, `API Key`, `Media Type`, `Metadata Filter`) from a dedicated `.primary-scan-bar` (`⚡ Quick Scan`, `🔄 Refresh & Scan`, `🎬📺 All TV & Movies`, `🗄️ Scan Emby`) with wider `1340px` layout and custom dark scrollbars.
- **Interactive Summary Stats Strip (`script.js`, `index.html`, `styles.css`):** Added live clickable stat pills (`📦 Visible`, `❌ Missing Both`, `🎬 Missing TMDb`, `⭐ Missing IMDb`, `🖼️ Missing Poster`, `✅ Complete`) above the card grid (`renderStatsStrip()`, `quickSwitchFilter()`) to inspect counts and switch filters in one click.
- **Card & Visual Polish (`styles.css`, `script.js`):** Added subtle dark glass backdrop elevation, larger `84x126px` poster thumbnails, smooth card hover transitions, 2-line `.path` clamping with full-path hover tooltip, and color-coded mode badges (`PC Local` emerald vs `Global Web` indigo).
- **Keyboard Shortcuts & Navigation:** Added `Escape` to close any open modal (`identifyModal`, `imageModal`, `versionModal`), `Enter` to trigger scans/searches inside `parentIdInput` and Identify modal fields, floating **↑ Top** scroll button (`#scrollTopBtn`), and a **📜 Changelog & Index** header button jumping cleanly to the release history.

## [1.6.3] - 2026-12-11

### Fixed
- **Refresh Mode HTTP 400 Bad Request (`script.js`, `server.py`):** Emby 4.10.3.0 rejects `MetadataRefreshMode=None` / `ImageRefreshMode=None` (`Requested value 'None' was not found.`). Switched `images_only` and `metadata_only` to valid `Default` on the kept side, sanitized `"None"` -> `"Default"` inside `server.py` `/api/emby-refresh`, and updated `embyPost()` / `embyFetchJson()` to display exact Emby error bodies.

## [1.6.2] - 2026-12-11

### Fixed
- **Case-Insensitive `ProviderIds` (`script.js`, `server.py`):** Emby 4.10.3.0 returns `'IMDB'` (uppercase) on many items (e.g. `Rehana Maryam Noor`, `Sinpaat`, `Unoloukik`); added `getProviderValue()` and case-insensitive checks in `updateItemInfoHybrid`, `pickBestSearchMatch`, and `/api/update-item-info` so existing IMDb/TMDb/TVDb IDs are never misreported as `Missing IMDb`.
- **Emby 4.10 `DateCreated` Sorting:** Changed `/emby/Items` `SortBy` to `DateCreated,SortName` (`DateLastSaved` returns `null` on Emby 4.10 list queries).
- **Tighter Match & Title Cleaning (`server.py`, `script.js`):** Updated `has_title_overlap()` threshold for multi-word titles, enforced ±2 year check on TMDb web-bridge matches (prevents `Alif Layla 100% Halal (2025)` from matching `100% Halal (2020)`), and stripped `- S1 E5` / `II ...` / `concert|review|episode` headline noise in `extract_clean_original_title()` & `cleanOriginalTitleFromWeb()`.

## [1.6.1] - 2026-12-11

### Added
- Added **🔄 Refresh & Scan** (`refreshAndScanLibrary`) in the top scan bar to execute the selected **Refresh Mode** (`Full Refresh`, `Missing Only`, `Images Only`, `Metadata Only`, or `Scan Files`) on Emby and automatically reload the list.
- Added **🎯 Filter Missing Only** (`switchToMissingOnlyAndScan`) quick button and active `[Filter: ...]` readout in the status bar so it is immediately clear why items are shown.

### Fixed
- Prevented **🎬📺 All TV & Movies** (`scanAllMoviesAndSeries`) from showing already-complete items when `Metadata Filter` was left on `all` or `has_*` (auto-switches to `missing_any_or_img`).
- Fixed **`Saved: N/A`** on cards by requesting `DateCreated` alongside `DateLastSaved` and falling back to `DateLastSaved || DateCreated`.
- Tightened `isMessyTitle()` so standard title abbreviations like `Mr.` or `Dr.` are not falsely flagged as messy filenames.

## [1.6.0] - 2026-12-11

### Added
- **Expanded Web Image Search & Quick Search Links (`index.html`, `script.js`, `server.py`):**
  - Added live-synced **Open in Web Search** shortcuts in the **Web Img** modal (`updateImageSearchLinks()`) for **Google Images**, **Bing Images**, **DuckDuckGo Images**, **Yandex Images**, **IMDb**, **TMDb**, and **TheTVDB**.
  - Expanded `server.py` `search_all_images()` to also collect **TheTVDB Banners**, extra `Web / IMDb Index` image results (up to 50 images total), and folder region hints in `openImageModal()`.

## [1.5.9] - 2026-12-11

### Fixed
- **Refresh Mode (`script.js`, `server.py`, `index.html`):**
  - Fixed `missing_only` to pass `MetadataRefreshMode=FullRefresh&ImageRefreshMode=FullRefresh&ReplaceAllMetadata=false&ReplaceAllImages=false` (so Emby actually queries providers for missing fields instead of doing a basic file check).
  - Set skipped refresh side to `None` in `images_only` (`MetadataRefreshMode=None`) and `metadata_only` (`ImageRefreshMode=None`) so Emby never overwrites kept fields/artwork.
  - Added `scan_files` (**Scan for New & Updated Files Only**) option plus live mode description (`#refreshModeHint`) and validated `emby_refresh_mode` `localStorage` loading.
  - Made `autoFindAndUpdate`, `applyMatchAndRefresh`, `updateItemInfoHybrid`, and `/api/update-item-info` (`forceReplace`) strictly follow the active Refresh Mode (`images_only` preserves metadata, `metadata_only` preserves posters, `full` replaces outdated values, `missing_only` fills missing values only).
  - Added `POST /api/emby-refresh` backend fallback in `server.py`, post-refresh polling (`waitForRefreshResult`), and automatic web/DB poster fallback inside `refreshItemOnly` when `wantImages` is enabled and no poster exists.

## [1.5.8] - 2026-12-11

### Changed
- **2-Stage Search Pipeline (`server.py` & `script.js`)**:
  - **Stage 1 (Databases First):** Searches **IMDb**, **TMDb** (via Emby RemoteSearch + Wikidata + TheTVDB remote IDs + web DB bridge), and **TheTVDB** (`https://api4.thetvdb.com/web/search/queries` + Wikidata `P4835`/`P12196` + TVMaze) — and applies `Tmdb`, `Imdb`, and `Tvdb` IDs cleanly to Emby (`autoFindAndUpdate`, `runModalSearch`, `#idSearchTvdb`, and item badges).
  - **Stage 2 (Google/Web Search Fallback):** When Stage 1 DBs have no match or poster/title is missing, searches Google Suggest + Web Image Search + iTunes to extract a clean **Original Title**, Year, Overview & Poster image (`search_web_google_fallback`, `extract_clean_original_title`, `cleanOriginalTitleFromWeb`).
- Tightened `has_title_overlap` for short 2-word titles (prevents false 1-word matches like `36 Ghante` for `36 Ghanta`) and added `TheTVDB` poster support to `search_all_images` & Global Mode browser lookup.

### Removed
- Removed all **Cinefreak** links, UI button (`#cinefreakLink`), status prompts, and `cineimg.xyz` / `cinefreak.ch` special cases.

## [1.5.7] - 2026-12-11

### Added
- Added `Referer: https://cinefreak.ch/` + no-referer fallback when downloading direct image URLs in `server.py` `/api/upload-image` (supports pasted `https://cineimg.xyz/images/...` poster links when reachable).

## [1.5.6] - 2026-12-11

### Fixed
- Added an automatic **old `server.py` version-mismatch banner** in `script.js` (`checkBackendHealth`) so users immediately see when an older background `server.py` (like `v1.3.2`) is still running on port `8765` and needs `start.bat` restarted.
- Normalized `http://localhost` to `http://127.0.0.1` in `server.py` `emby_request` to prevent Windows IPv6 `::1` delays/failures.
- Added short-title Bing fallback (`searchImagesHybrid(desiredTitle)`) when long queries return zero results, and increased post-`RemoteSearch/Apply` wait before poster upload so Emby's background refresh does not overwrite newly uploaded posters.

## [1.5.5] - 2026-12-11

### Added
- Added one-click **🎬📺 All TV & Movies** scan button (`scanAllMoviesAndSeries`) to reset `ParentId` to All Libraries, set Media Type to `Movies & Series`, and run a Quick Scan.
- Added new **Metadata Filter** options:
  - `Missing Image + Title + All Info (No TMDb, IMDb, Overview & Poster)`
  - `Missing Any (TMDb, IMDb, Poster, Overview or Messy Title)`
  - `Messy / Uncleaned Title Only` (`isMessyTitle`)
- Updated the **🎬 Cinefreak** search shortcut in the **Web Img** modal to `https://cinefreak.ch/?s=...`.

## [1.5.4] - 2026-12-11

### Fixed
- **Dual/Hyphenated & Dubbed-Year Titles (e.g. `Mr. Queen-Jonab Rani (2023) S01`):**
  - Added `split_dual_titles` in `server.py` and `altNames` splitting in `script.js` so dual/translated titles joined by `-`, `/`, or `|` are searched individually across Emby `RemoteSearch`, IMDb, TVMaze, Wikipedia/Wikidata, and image search.
  - Added `has_title_overlap` word-overlap filtering across IMDb Suggest, Wikipedia/Wikidata, TVMaze, and iTunes/Apple search to eliminate unrelated false matches (e.g. `Queen Charlotte` or `Love on a Branch Line`).
  - `lookup_metadata` now searches IMDb Suggest both with and without dubbed release years and scores exact normalized titles highest—resolving `Mr. Queen-Jonab Rani (2023) S01` cleanly to **`Mr. Queen`** (`tt13400006`, TMDb `108261`, `2020`).
  - Updated `autoFindAndUpdate` to always clean/apply the title even when no image candidates exist.

## [1.5.3] - 2026-12-11

### Fixed & Added
- **Poster Display & Retry Fix (`img not show`):**
  - Wrapped card posters in a fixed `.poster-wrap` container with a `No Poster` placeholder instead of hiding broken images permanently; added 1 automatic retry after 900ms, `SeriesId` fallback for episodes, `tag=` cache-busting, and removed CORS proxy wrapping from `<img>` tags.
- **All-Source Image Search & 1-by-1 Auto Runner:**
  - `server.py` (`search_all_images`) and `script.js` (`searchImagesHybrid`) now query **Emby RemoteImages**, **IMDb**, **TVMaze**, **iTunes/Apple**, **Bing Web Images** (multi-query), and **Wikipedia** concurrently (up to 40 results).
  - Added `Referer` header support and `>= 800` byte validation on image downloads in `server.py`.
  - `autoFindAndUpdate` now walks through up to 25 found image candidates **1 by 1** until one uploads cleanly and `ImageTags.Primary` is confirmed.
  - Added **⚡ Try All Images 1-by-1 (Auto)** + **⏹ Stop** inside the **Web Img** modal (`tryAllModalImagesOneByOne`).

## [1.5.2] - 2026-12-11

### Fixed
- **Missing Image & Title Update Fixes:**
  - Automatically converts `.webp`/`.gif` poster downloads to standard `image/jpeg` in `server.py` (`normalize_image_for_emby` using Pillow) and prioritizes JPEG/PNG URLs ahead of `.webp` in `search_all_images`.
  - Added `/RemoteImages/Download` fallback inside `server.py` `/api/upload-image` and direct CORS fetch-to-Base64 inside `script.js` Global Mode `uploadImageUrlHybrid`.
  - `autoFindAndUpdate` now builds a combined candidate list (Emby RemoteSearch `ImageUrl` + IMDb/TVMaze/Wikipedia posters + Bing Web Image Search) instead of stopping if `webMeta.posters` fails, and displays actual upload error reasons if all candidates fail.
  - Title (`Name`) updates now run reliably even when `webMeta` is found, and update `SortName`/`ForcedSortName` while unlocking `"Name"` in `LockedFields` on Emby `BaseItemDto`.
- Added a direct **🎬 Cinefreak** search shortcut button alongside **🌐 Google Images** in the **Web Img** modal (`#cinefreakLink`).

## [1.5.1] - 2026-12-11

### Added
- **Web Search Fallback for Unlisted Titles:** When an item is not found in Emby, TMDb, IMDb, TVMaze, or Wikipedia/Wikidata, `autoFindAndUpdate` searches web image results, updates the Emby item's cleaned **Title (`Name`)**, **Year (`ProductionYear`)**, and **Overview** (from the web caption) via `/api/update-item-info` (or direct Emby DTO update in Global Mode), and uploads the poster image.
- Updated `search_bing_images` in `server.py` to return image result captions (`title`) alongside `url` and `source`, and added `name` update support to `/api/update-item-info`.
- Added a direct **🌐 Google Images** shortcut link in the **Web Img** modal.

## [1.5.0] - 2026-12-11

### Added
- **Hybrid PC Local + Global Web Architecture:**
  - Added `pc-local/` folder (`start.bat`, `helper-only.bat`, `README.md`) for running full Python helper features locally or alongside GitHub Pages.
  - Added `global/` folder (`index.html`, `README.md`) for direct GitHub Pages Global Web access (`https://sohag-dev12.github.io/emby-tit/global/`).
- Added browser-direct **Global Mode** fallbacks in `script.js`: CORS-enabled Wikipedia (`origin=*`), Wikidata (`origin=*`), and TVMaze lookup, direct `BaseItemDto` updates, direct Emby `RemoteImages/Download`, and direct Base64 local file image uploads.
- Added **Use CORS Proxy** toggle and URL setting for accessing HTTP Emby servers from HTTPS GitHub Pages.
- Added CORS and `Access-Control-Allow-Private-Network: true` headers + `OPTIONS` handling to `server.py` so `https://sohag-dev12.github.io/emby-tit/` can automatically connect to `http://127.0.0.1:8765` when `pc-local/helper-only.bat` is running.

## [1.4.0] - 2026-12-11

### Added
- Added a **Parallel Fast Batch Engine** (`1x Safe`, `4x Fast`, `8x Turbo`) for **Auto Find & Update All Visible** and **Refresh All Visible**, complete with a live progress bar, success/failure counters, elapsed timer, and **Stop** button.
- Added **Refresh Mode** selector (`Full Refresh`, `Missing Metadata & Images Only`, `Replace Images Only`, `Replace Metadata Only`) used by both single-item and batch operations.
- Expanded **Metadata Filter** with all filter modes: `All Items (Show Everything)`, `Has IMDb, Missing TMDb`, `Has TMDb, Missing IMDb`, `Missing Overview / Description`, `Has TMDb (Any IMDb)`, `Has IMDb (Any TMDb)`, and `Has Poster Image` (persisted in `localStorage`).
- Added **⚡ Quick Scan** (fast fields query with timing), **🗄️ Scan Emby** (`POST /emby/Library/Refresh` or `POST /emby/Items/{ParentId}/Refresh`), **🔁 Re-Scan List**, and **Auto-hide fixed items after update** toggle.
- Parallelized IMDb Suggest, TVMaze, and Wikipedia/Wikidata calls inside `server.py` using `ThreadPoolExecutor` with a thread-safe `_CACHE_LOCK`.
- Added `.github/workflows/pages.yml` for GitHub Pages deployment alongside `.github/workflows/release.yml` ZIP build & release publishing.
- Added SEO optimization (`favicon.svg`, `robots.txt`, `sitemap.xml`, Open Graph, Twitter Cards, canonical URL, and `SoftwareApplication` JSON-LD structured data in `index.html`).
- Added an eye-icon Show/Hide toggle button inside the **API Key** input field (`toggleApiKeyVisibility`).

## [1.3.2] - 2026-12-11

### Fixed
- Fixed `parseTitleAndYear` in `script.js` so codec+release-group tags (like `x264-1918`) and streaming/audio tags (`AMZN`, `DUAL`, `DDP2.0`, `NF`, `DSNP`, `HS`, etc.) are stripped before 4-digit year detection—preventing `-1918` from being misread as release year `1918`.
- Added folder region/language hint extraction (`extractRegionHint`, e.g., `Korean` from `G:\Korean TV Show\...`, `Bangla`, `Hindi`, `Japanese`, etc.) and passed `hint` to `/api/lookup-metadata`.
- Upgraded Wikipedia/Wikidata candidate scoring and IMDb ID lookup in `server.py` so generic titles like `Numbers` match the exact regional show (`Numbers: Watchdogs in the Building Forest`, `tt26689977`, TMDb `215320`, 2023) instead of unrelated older movies.

## [1.3.1] - 2026-12-11

### Added
- Added explicit `v1.3.1` version tags across `index.html`, `styles.css`, `script.js`, `server.py` (`/api/health`), `start.bat`, and `README.md`.
- Added numbered item index badges (`#1`, `#2`, `#3`, ...) on every result card.
- Added an in-app **Version & Index** modal (`📜 Version & Index` button) listing all project files, live frontend/backend version verification, and full version history.
- Added the `old/` archive folder containing `old/index.html`, `old/indexv1.html` (v1.0.0), `old/indexv2.html` (v1.1.0), and `old/indexv3.html` (v1.2.0) with navigation links in the header and Version & Index modal.
- Added `upload.bat`, `.gitignore`, and `.github/workflows/release.yml` for `https://github.com/Sohag-Dev12/emby-tit.git` to auto-package `emby-tit.zip` and publish GitHub Releases on updates.

## [1.3.0] - 2026-12-11

### Added
- Split inline styles and scripts out of `index.html` into dedicated `styles.css` and `script.js` files.
- Added `/api/health` endpoint in `server.py` and an in-app warning banner (`#backendBanner`) when `server.py` is not reachable on port `8765`.
- Added `Cache-Control: no-store, must-revalidate` headers in `server.py` so browser refreshes always load the latest `index.html`, `styles.css`, and `script.js`.
- Added automatic cleanup of stale listeners on port `8765` in `start.bat` before launching `server.py`.
- Added merged Emby + Web Lookup (`IMDb` / `Wikidata` / `TVMaze`) results inside the **Find / Identify** modal (`runModalSearch`).

### Fixed
- Fixed `cleanTitleForSearch` / `parseTitleAndYear` dot-replacement order where language tags (e.g., `Hindi` in `Charlie.Chopra.and.The.Mystery.Of.Solang.Valley.2023.Hindi`) introduced a space before `.` normalization, leaving dots and the year inside the search query.
- Added standalone 4-digit year extraction (`19xx`/`20xx`) from titles when `ProductionYear` is missing.
- Added automatic `and` ↔ `&` query fallback in `searchRemoteProviders` for Emby provider matching.
- Fixed silent swallowing of local backend errors during `autoFindAndUpdate`.

## [1.2.0] - 2026-12-11

### Added
- Added `server.py` Python helper backend with:
  - `/api/lookup-metadata` (IMDb Suggest, TVMaze, Wikipedia, and Wikidata lookup).
  - `/api/search-images` (IMDb, Bing Web Image Search, and Wikipedia image discovery).
  - `/api/upload-image` (downloads remote image URLs or decodes local base64 files and uploads to Emby `POST /emby/Items/{Id}/Images/{Type}`).
  - `/api/update-item-info` (safe full `BaseItemDto` update for `Overview`, `ProductionYear`, `Genres`, and `ProviderIds`).
- Added **Web Image Search & Upload** modal (`Web Img` button) supporting web image queries, direct image URLs, and local file uploads for `Primary` and `Backdrop` images.
- Added `Missing Metadata OR Missing Poster` and `Missing Poster Image Only` filter options.
- Changed default scope to scan **All Libraries** (`Movies & Series`).

## [1.1.0] - 2026-12-11

### Changed
- Switched default metadata filter to show only **missing** TMDb & IMDb items (`HasTmdbId=false&HasImdbId=false`) instead of already-updated items.
- Added **Auto Find & Update**, **Auto Find & Update All Visible**, **Find / Identify** modal (with direct TMDb/IMDb ID apply), and **Refresh** actions using Emby's `RemoteSearch` and `Items/{Id}/Refresh` endpoints.
- Added **Open in Emby** item links resolved via `/emby/System/Info/Public`.

## [1.0.0] - 2026-12-11

### Added
- Initial `index.html` and `start.bat` implementation connecting to the Emby REST API (`/emby/Library/VirtualFolders` and `/emby/Items`) with Emby Web URL / `parentId` parsing.
