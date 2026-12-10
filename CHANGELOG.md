# Changelog

All notable changes to **Emby Missing TMDb & IMDb Finder** are documented in this file.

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
