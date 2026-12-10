# Global Web Edition (`global/` & GitHub Pages)

Live URL: https://sohag-dev12.github.io/emby-tit/ (or https://sohag-dev12.github.io/emby-tit/global/)

## How Global Mode Works
- **No Python installation required** for core scanning, Emby `RemoteSearch`, **Wikipedia + Wikidata + TVMaze** lookup, direct `RemoteImages/Download`, and local file poster uploads.
- **Auto-deployed by GitHub Actions:** Every push to `main` triggers `.github/workflows/pages.yml` and deploys automatically to GitHub Pages.
- **Connecting from HTTPS (`github.io`) to an HTTP Emby server:**
  - `http://localhost:8096` works directly in most desktop browsers.
  - For remote/LAN `http://...` Emby URLs, enable **Use CORS Proxy** in the UI and provide your HTTPS CORS proxy URL, or access Emby over HTTPS.
- **Optional PC Helper:** If you also run `pc-local/helper-only.bat` on your PC, the Global GitHub Pages app automatically detects `http://127.0.0.1:8765` and unlocks Bing Web Image Search & remote image proxy upload too.
