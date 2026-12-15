/* Emby Missing TMDb & IMDb Finder - Script (v1.7.1) */
const APP_VERSION = '1.7.1';
const DEFAULT_LOCAL_HELPER = 'http://127.0.0.1:8765';

let loadedItems = [];
let currentServerUrl = '';
let currentApiKey = '';
let currentServerId = '';
let currentModalItem = null;
let currentSearchMatches = [];
let lastFilteredItems = [];
let currentImageModalItem = null;
let modalImageList = [];
let modalImageBatchAbort = false;
let modalImageBatchRunning = false;
let backendAvailable = false;
let backendVersion = '';
let apiBaseUrl = '';
let batchRunning = false;
let batchAbortRequested = false;

const urlModeParam = new URLSearchParams(window.location.search).get('mode') || '';
const forceGlobalMode = urlModeParam.toLowerCase() === 'global';

document.getElementById('serverUrl').value = localStorage.getItem('emby_server_url') || 'http://localhost:8096';
document.getElementById('apiKey').value = localStorage.getItem('emby_api_key') || '';
const savedParentId = localStorage.getItem('emby_parent_id');
document.getElementById('parentIdInput').value = savedParentId !== null ? savedParentId : '';
if (localStorage.getItem('emby_item_types')) {
  document.getElementById('itemTypes').value = localStorage.getItem('emby_item_types');
}
const savedFilter = localStorage.getItem('emby_provider_filter');
if (savedFilter && [...document.getElementById('providerFilter').options].some(o => o.value === savedFilter)) {
  document.getElementById('providerFilter').value = savedFilter;
}
const savedRefreshMode = localStorage.getItem('emby_refresh_mode');
if (savedRefreshMode && [...document.getElementById('refreshMode').options].some(o => o.value === savedRefreshMode)) {
  document.getElementById('refreshMode').value = savedRefreshMode;
}
if (localStorage.getItem('emby_concurrency')) {
  document.getElementById('concurrencySelect').value = localStorage.getItem('emby_concurrency');
}
document.getElementById('autoHideUpdated').checked = localStorage.getItem('emby_auto_hide') === 'true';
document.getElementById('useCorsProxy').checked = localStorage.getItem('emby_use_cors_proxy') === 'true';
document.getElementById('corsProxyUrl').value = localStorage.getItem('emby_cors_proxy_url') || 'https://corsproxy.io/?';

function updateRefreshModeHint() {
  const el = document.getElementById('refreshModeHint');
  const mode = (document.getElementById('refreshMode') && document.getElementById('refreshMode').value) || 'full';
  if (!el) return;
  const hints = {
    full: 'Replaces all metadata & posters (FullRefresh + ReplaceAllMetadata + ReplaceAllImages).',
    missing_only: 'Searches providers for missing metadata & images without overwriting existing fields.',
    images_only: 'Keeps existing title/overview and replaces/fetches posters only.',
    metadata_only: 'Keeps existing posters and updates title, IDs, year & overview only.',
    scan_files: 'Quick Emby file scan (Default mode) for new/updated media files without replacing data.'
  };
  el.textContent = hints[mode] || hints.full;
}

function onRefreshModeChange() {
  savePreferences();
  updateRefreshModeHint();
}

updateRefreshModeHint();

function savePreferences() {
  localStorage.setItem('emby_refresh_mode', document.getElementById('refreshMode').value);
  localStorage.setItem('emby_concurrency', document.getElementById('concurrencySelect').value);
  localStorage.setItem('emby_auto_hide', String(document.getElementById('autoHideUpdated').checked));
  localStorage.setItem('emby_use_cors_proxy', String(document.getElementById('useCorsProxy').checked));
  localStorage.setItem('emby_cors_proxy_url', document.getElementById('corsProxyUrl').value.trim());
}

function toggleApiKeyVisibility() {
  const input = document.getElementById('apiKey');
  const btn = document.getElementById('toggleApiKeyBtn');
  const showIcon = document.getElementById('eyeIconShow');
  const hideIcon = document.getElementById('eyeIconHide');
  const isHidden = input.type === 'password';

  input.type = isHidden ? 'text' : 'password';
  showIcon.style.display = isHidden ? 'none' : 'block';
  hideIcon.style.display = isHidden ? 'block' : 'none';
  btn.setAttribute('aria-pressed', String(isHidden));
  btn.setAttribute('aria-label', isHidden ? 'Hide API Key' : 'Show API Key');
  btn.title = isHidden ? 'Hide API Key' : 'Show API Key';
}

['serverUrl', 'apiKey', 'parentIdInput'].forEach(id => {
  const el = document.getElementById(id);
  if (el) {
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter') loadUpdatedItems();
    });
  }
});

async function probeHelperBase(baseUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const res = await fetch(`${baseUrl}/api/health`, { cache: 'no-store', signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ok ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function checkBackendHealth() {
  const banner = document.getElementById('backendBanner');
  const modeBadge = document.getElementById('modeBadge');
  backendAvailable = false;
  backendVersion = '';
  apiBaseUrl = '';

  if (!forceGlobalMode && window.location.protocol !== 'file:') {
    const isLocalOrigin = ['127.0.0.1', 'localhost'].includes(window.location.hostname);
    if (isLocalOrigin) {
      const localData = await probeHelperBase('');
      if (localData) {
        backendAvailable = true;
        backendVersion = String(localData.version || '');
        apiBaseUrl = '';
      }
    } else {
      const remoteLocalData = await probeHelperBase(DEFAULT_LOCAL_HELPER);
      if (remoteLocalData) {
        backendAvailable = true;
        backendVersion = String(remoteLocalData.version || '');
        apiBaseUrl = DEFAULT_LOCAL_HELPER;
      }
    }
  }

  if (backendAvailable) {
    modeBadge.className = 'version-badge mode-local';
    modeBadge.textContent = `💻 PC Local${backendVersion ? ` v${backendVersion}` : ''}`;
    if (backendVersion && backendVersion !== APP_VERSION) {
      banner.className = 'mode-info-banner show warn';
      banner.innerHTML = `⚠️ <strong>Old helper running (server.py v${escapeHtml(backendVersion)} vs UI v${APP_VERSION})!</strong> Image upload &amp; title fixes require restarting <code>start.bat</code> (close old CMD window and run <code>start.bat</code>).`;
    } else {
      banner.className = 'mode-info-banner';
      banner.innerHTML = '';
    }
  } else {
    modeBadge.className = 'version-badge mode-global';
    modeBadge.textContent = '🌐 Global Web Mode';
    banner.className = 'mode-info-banner show';
    banner.innerHTML = '🌐 <strong>Global Web Mode Active:</strong> Works directly from GitHub Pages using Emby API + Wikipedia/Wikidata/TVMaze (no Python needed). For Bing Web Image Search &amp; remote URL image proxy, run <code>pc-local/helper-only.bat</code> or <code>start.bat</code> on your PC.';
  }
  return backendAvailable;
}

async function openVersionModal(scrollToChangelog = false) {
  document.getElementById('versionModal').classList.add('open');
  if (scrollToChangelog) {
    const chEl = document.getElementById('versionHistoryHeading');
    if (chEl) chEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const infoEl = document.getElementById('versionBackendInfo');
  const ok = await checkBackendHealth();
  if (ok) {
    infoEl.className = 'status';
    infoEl.textContent = `Frontend: v${APP_VERSION} • Mode: PC Local Helper (${apiBaseUrl || 'same-origin'}, v${backendVersion || APP_VERSION})`;
  } else {
    infoEl.className = 'status';
    infoEl.textContent = `Frontend: v${APP_VERSION} • Mode: Global Web (Browser-direct Emby, Wikipedia, Wikidata & TVMaze)`;
  }
}

function closeVersionModal() {
  document.getElementById('versionModal').classList.remove('open');
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeIdentifyModal();
    closeImageModal();
    closeVersionModal();
  }
});

window.addEventListener('scroll', () => {
  const btn = document.getElementById('scrollTopBtn');
  if (btn) btn.classList.toggle('show', window.scrollY > 360);
});

async function trackHitCounter() {
  const badge = document.getElementById('hitCounterBadge');
  if (!badge) return;

  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  // Update browser localStorage fallback immediately
  let localStats = { total: 0, date: today, daily: 0 };
  try {
    const parsed = JSON.parse(localStorage.getItem('emby_hit_stats') || '{}');
    if (parsed && typeof parsed === 'object') {
      localStats.total = Number(parsed.total || 0);
      localStats.daily = parsed.date === today ? Number(parsed.daily || 0) : 0;
    }
  } catch {}
  localStats.total += 1;
  localStats.daily += 1;
  localStats.date = today;
  try {
    localStorage.setItem('emby_hit_stats', JSON.stringify(localStats));
  } catch {}

  const renderBadge = (dailyVal, totalVal, sourceLabel) => {
    badge.textContent = `👁️ Today: ${Number(dailyVal).toLocaleString()} • Total: ${Number(totalVal).toLocaleString()}`;
    badge.title = `Hits (${today}) — Today: ${Number(dailyVal).toLocaleString()}, Total: ${Number(totalVal).toLocaleString()} [${sourceLabel}]`;
  };

  renderBadge(localStats.daily, localStats.total, 'Browser Cache');

  const fetchAbacus = async (keyName) => {
    const res = await fetch(`https://abacus.jasoncameron.dev/hit/sohag-dev12-emby-tit/${encodeURIComponent(keyName)}`);
    if (!res.ok) return null;
    const d = await res.json();
    return typeof d.value === 'number' ? d.value : null;
  };

  const [globalTotal, globalDaily, backendHits] = await Promise.all([
    fetchAbacus('total').catch(() => null),
    fetchAbacus(`daily-${today}`).catch(() => null),
    backendAvailable ? localApiJson('/api/hits', { method: 'POST' }).catch(() => null) : Promise.resolve(null)
  ]);

  if (globalTotal !== null && globalDaily !== null) {
    renderBadge(globalDaily, globalTotal, backendHits ? 'Global + PC Local' : 'Global Live');
  } else if (backendHits && typeof backendHits.daily === 'number' && typeof backendHits.total === 'number') {
    renderBadge(backendHits.daily, backendHits.total, 'PC Local DB');
  }
}

checkBackendHealth().then(() => trackHitCounter());

function parseEmbyUrl(raw) {
  const value = (raw || '').trim();
  if (!value.includes('://')) return null;
  try {
    const parsed = new URL(value);
    const result = { origin: parsed.origin, parentId: '', tab: '' };
    const hashQueryIndex = value.indexOf('?');
    if (hashQueryIndex !== -1) {
      const qs = new URLSearchParams(value.slice(hashQueryIndex + 1));
      result.parentId = qs.get('parentId') || '';
      result.tab = (qs.get('tab') || '').toLowerCase();
    }
    return result;
  } catch {
    return null;
  }
}

function applyParsedEmbyUrl(parsed) {
  if (!parsed) return;
  if (parsed.origin) {
    document.getElementById('serverUrl').value = parsed.origin;
  }
  if (parsed.parentId) {
    document.getElementById('parentIdInput').value = parsed.parentId;
    const libSelect = document.getElementById('librarySelect');
    if ([...libSelect.options].some(o => o.value === parsed.parentId)) {
      libSelect.value = parsed.parentId;
    }
  }
  if (parsed.tab === 'series' || parsed.tab === 'tv') {
    document.getElementById('itemTypes').value = 'Series';
  } else if (parsed.tab === 'movies') {
    document.getElementById('itemTypes').value = 'Movie';
  }
}

function onParentIdInput() {
  const el = document.getElementById('parentIdInput');
  const parsed = parseEmbyUrl(el.value);
  if (parsed) {
    applyParsedEmbyUrl(parsed);
  } else {
    const libSelect = document.getElementById('librarySelect');
    const trimmed = el.value.trim();
    libSelect.value = [...libSelect.options].some(o => o.value === trimmed) ? trimmed : '';
  }
}

document.getElementById('serverUrl').addEventListener('change', () => {
  const el = document.getElementById('serverUrl');
  const parsed = parseEmbyUrl(el.value);
  if (parsed && (el.value.includes('/web/') || parsed.parentId)) {
    applyParsedEmbyUrl(parsed);
  }
});

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, s => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[s]));
}

function getProviderValue(pids, targetKey) {
  const lower = targetKey.toLowerCase();
  for (const [k, v] of Object.entries(pids || {})) {
    if (k.toLowerCase() === lower && v) return String(v);
  }
  return '';
}

function getProviders(item) {
  const p = item.ProviderIds || {};
  return {
    tmdb: getProviderValue(p, 'tmdb'),
    imdb: getProviderValue(p, 'imdb'),
    tvdb: getProviderValue(p, 'tvdb')
  };
}

function extractRegionHint(rawTitle, itemPath = '') {
  const combined = `${rawTitle || ''} ${itemPath || ''}`;
  const hints = ['Korean', 'Bangla', 'Bengali', 'Hindi', 'Japanese', 'Anime', 'Turkish', 'Tamil', 'Telugu', 'Chinese', 'Thai', 'Indonesian', 'Malayalam'];
  for (const h of hints) {
    if (new RegExp(`\\b${h}\\b`, 'i').test(combined)) {
      return h === 'Bengali' ? 'Bangla' : h;
    }
  }
  return '';
}

function parseTitleAndYear(rawTitle, productionYear = '', itemPath = '') {
  let text = String(rawTitle || '').trim();
  const hint = extractRegionHint(text, itemPath);

  // Strip codec+release-group suffixes first (e.g., x264-1918, x265-RARBG) so -1918 is never mistaken for a year
  text = text.replace(/\b(?:x264|x265|h264|h265|hevc|avc|xvid|divx)-[a-z0-9]+\b/gi, ' ');
  // Strip audio channel tags (DDP2.0, DDP5.1, AAC2.0, 5.1, 7.1) before normalizing dots
  text = text.replace(/\b(?:ddp?|aac|ac3|eac3|dts)?\s*[257]\.[01]\b/gi, ' ');
  // Normalize dots and underscores to spaces
  text = text.replace(/[._]+/g, ' ');
  text = text.replace(/\[[^\]]*\]/g, ' ');

  // Remove streaming, resolution, audio, and season/episode tags BEFORE year detection
  text = text.replace(
    /\b(?:1080p|720p|2160p|480p|4k|uhd|hdr|sdr|web-dl|webdl|webrip|hdrip|bluray|brrip|dvdrip|hdtv|amzn|amazon|nf|netflix|dsnp|hotstar|hs|hmax|atvp|zee5|sonyliv|hoichoi|chorki|binge|x264|x265|h264|h265|hevc|aac|ac3|eac3|atmos|dts|10bit|8bit|dual(?:\s*audio)?|multi(?:\s*audio)?|esubs?|msubs?|subbed|s\d{1,2}(?:e\d{1,2})?|season\s*\d+|bangla|hindi|bengali|english|tamil|telugu|malayalam|korean|japanese|turkish|dubbed|complete|proper|repack|remastered|extended|unrated)\b/gi,
    ' '
  );
  // Strip trailing numeric/scene release group tags like "-1918" or "-YTS" without stripping dual-language titles
  text = text.replace(/-(?:\d{3,5}|rarbg|yts|yify|ntb|flux|galaxytv|ethel|cakes|tepes|evo|sparks|tigole|qxr|psa|pahe|cmrg|syncopy)\s*$/i, ' ');

  let detectedYear = productionYear ? String(productionYear) : '';
  const yearMatch = text.match(/(?:^|\s|\()((?:19|20)\d{2})(?:\)|\s|$)/);
  if (yearMatch) {
    if (!detectedYear) detectedYear = yearMatch[1];
    text = text.replace(/\((?:19|20)\d{2}\)/g, ' ');
    text = text.replace(/(?:^|\s)(?:19|20)\d{2}(?=\s|$)/g, ' ');
  }

  text = text.replace(/\s+-\s*$/, '').replace(/\s+/g, ' ').trim();
  const finalName = text || String(rawTitle || '').trim();
  const altNames = [];
  for (const sep of [' - ', '-', '/', '|']) {
    if (finalName.includes(sep)) {
      for (const part of finalName.split(sep)) {
        const cleanPart = part.trim();
        if (cleanPart.length >= 2 && cleanPart !== finalName && !altNames.includes(cleanPart)) {
          altNames.push(cleanPart);
        }
      }
    }
  }
  return {
    name: finalName,
    altNames,
    year: detectedYear,
    hint
  };
}

function cleanTitleForSearch(rawTitle) {
  return parseTitleAndYear(rawTitle).name;
}

function buildEmbyTargetUrl(rawUrl) {
  const useProxy = document.getElementById('useCorsProxy') && document.getElementById('useCorsProxy').checked;
  const proxyBase = (document.getElementById('corsProxyUrl') && document.getElementById('corsProxyUrl').value.trim()) || '';
  if (useProxy && proxyBase) {
    return `${proxyBase}${encodeURIComponent(rawUrl)}`;
  }
  return rawUrl;
}

async function embyFetchJson(serverUrl, apiKey, pathAndQuery) {
  const separator = pathAndQuery.includes('?') ? '&' : '?';
  const rawUrl = `${serverUrl}${pathAndQuery}${separator}api_key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(buildEmbyTargetUrl(rawUrl));
  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).trim();
    throw new Error(`HTTP ${res.status} (${errText || res.statusText || 'Request failed'})`);
  }
  return res.json();
}

async function embyPost(serverUrl, apiKey, pathAndQuery, bodyObj = null) {
  const separator = pathAndQuery.includes('?') ? '&' : '?';
  const rawUrl = `${serverUrl}${pathAndQuery}${separator}api_key=${encodeURIComponent(apiKey)}`;
  const options = { method: 'POST' };
  if (bodyObj !== null) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(bodyObj);
  }
  const res = await fetch(buildEmbyTargetUrl(rawUrl), options);
  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).trim();
    throw new Error(`HTTP ${res.status} (${errText || res.statusText || 'Request failed'})`);
  }
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function localApiJson(path, options = {}) {
  const target = `${apiBaseUrl}${path}`;
  const res = await fetch(target, options);
  const contentType = res.headers.get('Content-Type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('Local helper server.py is not reachable.');
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function searchTheTvdbBrowser(name, year = '', mediaType = 'Series', hint = '') {
  const cleanQ = (name || '').trim();
  if (!cleanQ) return null;
  try {
    const res = await fetch('https://api4.thetvdb.com/web/search/queries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [{ indexName: 'TVDB', params: { query: cleanQ, hitsPerPage: 12 } }] })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const hits = (data && data.results && data.results[0] && data.results[0].hits) || [];
    const targetL = cleanQ.toLowerCase();
    const targetType = mediaType === 'Movie' ? 'movie' : 'series';
    let best = null;
    let bestScore = -99;
    for (const h of hits) {
      const kind = (h.type || h.primary_type || '').toLowerCase();
      if (kind && kind !== 'series' && kind !== 'movie') continue;
      const eng = (h.translations && h.translations.eng) || '';
      const rawName = h.name || '';
      const title = eng || rawName;
      if (!title) continue;
      const tL = title.toLowerCase();
      const rL = rawName.toLowerCase();
      let s = 0;
      if (tL === targetL || rL === targetL) s += 14;
      else if (tL.startsWith(`${targetL} `) || tL.startsWith(`${targetL}:`)) s += 9;
      else if (tL.includes(targetL)) s += 4;
      else continue;
      const yStr = String(h.year || h.release_year || (h.first_air_date || '').slice(0, 4) || '');
      const yVal = /^\d{4}$/.test(yStr) ? Number(yStr) : null;
      if (year && yVal) {
        if (Number(year) === yVal) s += 5;
        else if (Math.abs(Number(year) - yVal) >= 4) s -= 6;
      }
      if (kind === targetType) s += 4;
      else if (kind) s -= 3;
      if (hint && hint.toLowerCase() === 'korean' && (h.country || '').toLowerCase() === 'kor') s += 4;
      if (s > bestScore) {
        bestScore = s;
        best = { h, title, yVal };
      }
    }
    if (!best || bestScore < 4) return null;
    const h = best.h;
    let imdbId = '';
    let tmdbId = '';
    for (const rid of (h.remote_ids || [])) {
      const src = (rid.sourceName || '').toLowerCase();
      const val = String(rid.id || '').trim();
      if (src.includes('imdb') && val.startsWith('tt') && !imdbId) imdbId = val;
      if (src.includes('themoviedb') && /^\d+$/.test(val) && !tmdbId) tmdbId = val;
    }
    const poster = (h.poster || h.image_url || h.image || '').trim();
    const banner = (h.banner || '').trim();
    return {
      title: best.title,
      year: best.yVal,
      overview: (h.overview || '').trim(),
      tvdb_id: String(h.id || h.tvdb_id || ''),
      imdb_id: imdbId,
      tmdb_id: tmdbId,
      poster_url: /\/missing\//i.test(poster) ? '' : poster,
      banner_url: (/\/missing\//i.test(banner) || banner === poster) ? '' : banner
    };
  } catch {
    return null;
  }
}

async function globalLookupMetadata(name, year = '', mediaType = 'Series', hint = '') {
  const wikiQueries = [];
  if (hint) wikiQueries.push(`${name} ${hint}`.trim());
  if (year) wikiQueries.push(`${name} ${year}`.trim());
  if (!wikiQueries.includes(name)) wikiQueries.push(name);

  const fetchWiki = async () => {
    const matchL = name.toLowerCase().trim();
    const hintL = (hint || '').toLowerCase().trim();
    const preScore = (p) => {
      const tL = (p.title || '').toLowerCase();
      const eL = (p.extract || '').toLowerCase();
      let s = 0;
      if (tL === matchL || tL.startsWith(`${matchL} (`) || tL.startsWith(`${matchL}:`)) s += 10;
      else if (tL.includes(matchL)) s += 4;
      if (hintL && (tL.includes(hintL) || eL.includes(hintL))) s += 6;
      if (mediaType === 'Series' && /television series|tv series|web series/.test(tL + ' ' + eL)) s += 4;
      if (mediaType === 'Movie' && /film/.test(tL + ' ' + eL)) s += 4;
      return s;
    };

    for (const wq of wikiQueries.slice(0, 2)) {
      try {
        const wUrl = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(wq)}&gsrlimit=5&prop=pageimages|extracts|pageprops&exintro=1&explaintext=1&exlimit=max&pithumbsize=900&format=json&origin=*`;
        const wRes = await fetch(wUrl);
        if (!wRes.ok) continue;
        const wData = await wRes.json();
        const pages = Object.values((wData.query && wData.query.pages) || {});
        if (!pages.length) continue;
        pages.sort((a, b) => preScore(b) - preScore(a));
        const top = pages[0];
        if (preScore(top) < 4) continue;
        const qid = (top.pageprops && top.pageprops.wikibase_item) || '';
        let imdbId = '';
        let tmdbId = '';
        let tvdbId = '';
        if (qid) {
          try {
            const wdRes = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(qid)}&props=claims&format=json&origin=*`);
            const wdData = await wdRes.json();
            const claims = ((wdData.entities && wdData.entities[qid]) || {}).claims || {};
            if (claims.P345 && claims.P345[0]) imdbId = claims.P345[0].mainsnak.datavalue.value;
            const tmdbProp = mediaType === 'Movie' ? 'P4947' : 'P4983';
            const altProp = mediaType === 'Movie' ? 'P4983' : 'P4947';
            if (claims[tmdbProp] && claims[tmdbProp][0]) tmdbId = String(claims[tmdbProp][0].mainsnak.datavalue.value);
            else if (claims[altProp] && claims[altProp][0]) tmdbId = String(claims[altProp][0].mainsnak.datavalue.value);
            const tvdbProp = mediaType === 'Movie' ? 'P12196' : 'P4835';
            const tvdbAlt = mediaType === 'Movie' ? 'P4835' : 'P12196';
            if (claims[tvdbProp] && claims[tvdbProp][0]) tvdbId = String(claims[tvdbProp][0].mainsnak.datavalue.value);
            else if (claims[tvdbAlt] && claims[tvdbAlt][0]) tvdbId = String(claims[tvdbAlt][0].mainsnak.datavalue.value);
          } catch {}
        }
        const ym = (top.extract || '').slice(0, 250).match(/\b((?:19|20)\d{2})\b/);
        return {
          title: top.title || name,
          overview: (top.extract || '').trim(),
          year: ym ? Number(ym[1]) : null,
          imdb_id: imdbId,
          tmdb_id: tmdbId,
          tvdb_id: tvdbId,
          poster_url: (top.thumbnail && top.thumbnail.source) || ''
        };
      } catch {}
    }
    return null;
  };

  const fetchTvMaze = async () => {
    if (mediaType === 'Movie') return null;
    try {
      const res = await fetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(name)}`);
      if (!res.ok) return null;
      const list = await res.json();
      const targetL = name.toLowerCase().trim();
      for (const entry of (list || []).slice(0, 5)) {
        const show = entry.show || {};
        const sName = (show.name || '').toLowerCase();
        if (sName === targetL || sName.startsWith(`${targetL}:`) || sName.startsWith(`${targetL} (`)) {
          const ext = show.externals || {};
          const prem = show.premiered || '';
          return {
            title: show.name || '',
            imdb_id: ext.imdb || '',
            tvdb_id: ext.thetvdb ? String(ext.thetvdb) : '',
            overview: String(show.summary || '').replace(/<[^>]+>/g, '').trim(),
            year: /^\d{4}/.test(prem) ? Number(prem.slice(0, 4)) : null,
            genres: show.genres || [],
            poster_url: (show.image && (show.image.original || show.image.medium)) || ''
          };
        }
      }
    } catch {}
    return null;
  };

  // Stage 1 (Browser Global Mode): IMDb / TMDb / TheTVDB / TVMaze / Wikipedia
  const [tvdb, wiki, tv] = await Promise.all([
    searchTheTvdbBrowser(name, year, mediaType, hint),
    fetchWiki(),
    fetchTvMaze()
  ]);
  if (!tvdb && !wiki && !tv) return null;
  const posters = [];
  if (tvdb && tvdb.poster_url) posters.push({ url: tvdb.poster_url, source: 'TheTVDB' });
  if (tv && tv.poster_url) posters.push({ url: tv.poster_url, source: 'TVMaze' });
  if (wiki && wiki.poster_url) posters.push({ url: wiki.poster_url, source: 'Wikipedia' });
  return {
    imdb_id: (tvdb && tvdb.imdb_id) || (wiki && wiki.imdb_id) || (tv && tv.imdb_id) || '',
    tmdb_id: (wiki && wiki.tmdb_id) || (tvdb && tvdb.tmdb_id) || '',
    tvdb_id: (tvdb && tvdb.tvdb_id) || (wiki && wiki.tvdb_id) || (tv && tv.tvdb_id) || '',
    title: (tvdb && tvdb.title) || (tv && tv.title) || (wiki && wiki.title) || name,
    year: (tvdb && tvdb.year) || (wiki && wiki.year) || (tv && tv.year) || null,
    overview: (tvdb && tvdb.overview) || (wiki && wiki.overview) || (tv && tv.overview) || '',
    genres: (tv && tv.genres) || [],
    stage: (tvdb || (wiki && (wiki.imdb_id || wiki.tmdb_id || wiki.tvdb_id)) || (tv && (tv.imdb_id || tv.tvdb_id))) ? 'db' : 'web',
    posters
  };
}

async function lookupMetadataHybrid(name, year, mediaType, hint) {
  if (backendAvailable) {
    try {
      return await localApiJson(`/api/lookup-metadata?name=${encodeURIComponent(name)}&year=${encodeURIComponent(year)}&type=${encodeURIComponent(mediaType)}&hint=${encodeURIComponent(hint)}`);
    } catch {}
  }
  return globalLookupMetadata(name, year, mediaType, hint);
}

async function updateItemInfoHybrid(itemId, { name = '', overview = '', year = null, genres = [], providerIds = {}, forceReplace = false }) {
  if (backendAvailable) {
    try {
      return await localApiJson('/api/update-item-info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverUrl: currentServerUrl,
          apiKey: currentApiKey,
          itemId,
          name,
          overview,
          year,
          genres,
          providerIds,
          forceReplace
        })
      });
    } catch {}
  }
  // Global direct BaseItemDto update via Emby API
  const users = await embyFetchJson(currentServerUrl, currentApiKey, '/emby/Users');
  const admin = (Array.isArray(users) && (users.find(u => u.Policy && u.Policy.IsAdministrator) || users[0])) || null;
  if (!admin || !admin.Id) return null;
  const dto = await embyFetchJson(currentServerUrl, currentApiKey, `/emby/Users/${encodeURIComponent(admin.Id)}/Items/${encodeURIComponent(itemId)}`);
  let changed = false;
  if (name && (dto.Name || '').trim() !== name.trim()) {
    const clean = name.trim();
    dto.Name = clean;
    if ('SortName' in dto) dto.SortName = clean;
    if (dto.ForcedSortName) dto.ForcedSortName = clean;
    if (Array.isArray(dto.LockedFields)) {
      dto.LockedFields = dto.LockedFields.filter(f => f !== 'Name');
    }
    changed = true;
  }
  if (overview && (forceReplace || !(dto.Overview || '').trim()) && (dto.Overview || '').trim() !== overview.trim()) {
    dto.Overview = overview;
    changed = true;
  }
  if (year && (forceReplace || !dto.ProductionYear) && dto.ProductionYear !== Number(year)) {
    dto.ProductionYear = Number(year);
    changed = true;
  }
  const pids = dto.ProviderIds || {};
  for (const [k, v] of Object.entries(providerIds || {})) {
    if (!v) continue;
    const existingKey = Object.keys(pids).find(ek => ek.toLowerCase() === k.toLowerCase());
    if (forceReplace || !existingKey || !pids[existingKey]) {
      const writeKey = existingKey || k;
      if (pids[writeKey] !== String(v)) {
        pids[writeKey] = String(v);
        changed = true;
      }
    }
  }
  dto.ProviderIds = pids;
  if (genres && genres.length && (forceReplace || !dto.Genres || !dto.Genres.length)) {
    dto.Genres = genres;
    changed = true;
  }
  if (changed) {
    await embyPost(currentServerUrl, currentApiKey, `/emby/Items/${encodeURIComponent(itemId)}`, dto);
  }
  return { ok: true, changed };
}

async function uploadImageUrlHybrid(itemId, imageType, imageUrl) {
  if (backendAvailable) {
    return localApiJson('/api/upload-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverUrl: currentServerUrl,
        apiKey: currentApiKey,
        itemId,
        imageType,
        imageUrl
      })
    });
  }
  // Global Mode: try direct fetch -> Base64 upload if CORS allows, then fallback to Emby RemoteImages/Download
  try {
    const imgRes = await fetch(imageUrl);
    if (imgRes.ok) {
      const blob = await imgRes.blob();
      if (blob.type && blob.type.startsWith('image/') && blob.type !== 'image/webp') {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        return await uploadLocalFileHybrid(itemId, imageType, dataUrl, blob.type);
      }
    }
  } catch {
    // Fallback to Emby RemoteImages/Download
  }
  const q = new URLSearchParams({ type: imageType, imageUrl });
  await embyPost(currentServerUrl, currentApiKey, `/emby/Items/${encodeURIComponent(itemId)}/RemoteImages/Download?${q.toString()}`);
  return { ok: true };
}

async function uploadLocalFileHybrid(itemId, imageType, dataUrl, mimeType) {
  if (backendAvailable) {
    return localApiJson('/api/upload-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverUrl: currentServerUrl,
        apiKey: currentApiKey,
        itemId,
        imageType,
        base64Data: dataUrl,
        mimeType
      })
    });
  }
  // Global direct Base64 upload to Emby /Images/{Type}
  const parts = String(dataUrl || '').split(',');
  const b64 = parts.length > 1 ? parts[1] : parts[0];
  let mime = mimeType || 'image/jpeg';
  if (!mimeType && parts[0] && parts[0].startsWith('data:') && parts[0].includes(';')) {
    mime = parts[0].slice(5).split(';')[0];
  }
  const rawUrl = `${currentServerUrl}/emby/Items/${encodeURIComponent(itemId)}/Images/${encodeURIComponent(imageType)}?api_key=${encodeURIComponent(currentApiKey)}`;
  const res = await fetch(buildEmbyTargetUrl(rawUrl), {
    method: 'POST',
    headers: { 'Content-Type': mime },
    body: b64
  });
  if (!res.ok) throw new Error(`Emby HTTP ${res.status}`);
  return { ok: true };
}

async function fetchEmbyRemoteImages(itemId) {
  try {
    const data = await embyFetchJson(
      currentServerUrl,
      currentApiKey,
      `/emby/Items/${encodeURIComponent(itemId)}/RemoteImages?IncludeAllLanguages=true`
    );
    const list = [];
    for (const img of (data && data.Images) || []) {
      if (img && img.Url && (!img.Type || img.Type === 'Primary')) {
        list.push({
          url: img.Url,
          source: `Emby (${img.ProviderName || 'Provider'})`,
          title: img.Language ? `Emby ${img.ProviderName || ''} [${img.Language}]` : (img.ProviderName || '')
        });
      }
    }
    return list;
  } catch {
    return [];
  }
}

async function searchImagesHybrid(query, itemId = '') {
  const remotePromise = itemId ? fetchEmbyRemoteImages(itemId) : Promise.resolve([]);
  if (backendAvailable) {
    const [embyImgs, webData] = await Promise.all([
      remotePromise,
      localApiJson(`/api/search-images?q=${encodeURIComponent(query)}`).catch(() => ({ images: [] }))
    ]);
    const combined = [];
    const seen = new Set();
    for (const img of [...embyImgs, ...(webData.images || [])]) {
      if (img && img.url && !seen.has(img.url)) {
        seen.add(img.url);
        combined.push(img);
      }
    }
    return { images: combined };
  }
  const cleanQ = query.replace(/\b(?:movie|web series|poster)\b/gi, '').trim() || query;
  const images = [];
  const seen = new Set();
  const add = (url, source, title = '') => {
    if (url && !seen.has(url)) {
      seen.add(url);
      images.push({ url, source, title });
    }
  };
  const [embyImgs] = await Promise.all([
    remotePromise,
    searchTheTvdbBrowser(cleanQ, '', 'Series', '')
      .then(t => {
        if (t && t.poster_url) add(t.poster_url, 'TheTVDB', t.title);
        if (t && t.banner_url) add(t.banner_url, 'TheTVDB Banner', `${t.title} (Banner)`);
      })
      .catch(() => {}),
    fetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(cleanQ)}`)
      .then(r => r.json())
      .then(list => (list || []).slice(0, 6).forEach(x => add(x.show && x.show.image && (x.show.image.original || x.show.image.medium), 'TVMaze', x.show && x.show.name)))
      .catch(() => {}),
    fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(cleanQ)}&limit=6`)
      .then(r => r.json())
      .then(d => (d.results || []).forEach(r => add(r.artworkUrl100 ? r.artworkUrl100.replace(/\d+x\d+bb/, '600x600bb') : '', 'iTunes/Apple', r.trackName || r.collectionName)))
      .catch(() => {}),
    fetch(`https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(cleanQ)}&gsrlimit=6&prop=pageimages&pithumbsize=900&format=json&origin=*`)
      .then(r => r.json())
      .then(d => Object.values((d.query && d.query.pages) || {}).forEach(p => add(p.thumbnail && p.thumbnail.source, 'Wikipedia', p.title)))
      .catch(() => {})
  ]);
  for (const img of embyImgs.reverse()) {
    if (!seen.has(img.url)) {
      seen.add(img.url);
      images.unshift(img);
    }
  }
  return { images };
}

async function loadServerId(serverUrl) {
  try {
    const res = await fetch(buildEmbyTargetUrl(`${serverUrl}/emby/System/Info/Public`));
    if (!res.ok) return '';
    const info = await res.json();
    return info.Id || '';
  } catch {
    return '';
  }
}

async function loadLibraries(serverUrl, apiKey) {
  const select = document.getElementById('librarySelect');
  const desired = document.getElementById('parentIdInput').value.trim() || select.value;
  select.innerHTML = '<option value="">All Libraries</option>';

  try {
    const folders = await embyFetchJson(serverUrl, apiKey, '/emby/Library/VirtualFolders');
    if (Array.isArray(folders)) {
      for (const lib of folders) {
        if (!lib.ItemId) continue;
        const opt = document.createElement('option');
        opt.value = lib.ItemId;
        opt.textContent = lib.Name || lib.ItemId;
        select.appendChild(opt);
      }
      if (desired && [...select.options].some(o => o.value === desired)) {
        select.value = desired;
      }
    }
  } catch (err) {
    console.warn('Could not load VirtualFolders:', err);
  }
}

async function loadUpdatedItems() {
  await checkBackendHealth();

  const rawServerInput = document.getElementById('serverUrl').value.trim();
  const parsedFromServer = parseEmbyUrl(rawServerInput);
  if (parsedFromServer && (rawServerInput.includes('/web/') || parsedFromServer.parentId)) {
    applyParsedEmbyUrl(parsedFromServer);
  }

  const rawParentInput = document.getElementById('parentIdInput').value.trim();
  const parsedFromParent = parseEmbyUrl(rawParentInput);
  if (parsedFromParent) {
    applyParsedEmbyUrl(parsedFromParent);
  }

  const serverUrl = document.getElementById('serverUrl').value.trim().replace(/\/+$/, '');
  const apiKey = document.getElementById('apiKey').value.trim();
  const itemTypes = document.getElementById('itemTypes').value;
  const providerFilter = document.getElementById('providerFilter').value;
  const parentId = document.getElementById('parentIdInput').value.trim() || document.getElementById('librarySelect').value;
  const statusEl = document.getElementById('status');
  const resultsEl = document.getElementById('results');
  const btn = document.getElementById('scanBtn');

  statusEl.className = 'status';

  if (!serverUrl || !apiKey) {
    statusEl.className = 'status error';
    statusEl.textContent = 'Please enter both your Emby Server URL and API Key.';
    return;
  }

  localStorage.setItem('emby_server_url', serverUrl);
  localStorage.setItem('emby_api_key', apiKey);
  localStorage.setItem('emby_parent_id', parentId);
  localStorage.setItem('emby_item_types', itemTypes);
  localStorage.setItem('emby_provider_filter', providerFilter);
  currentServerUrl = serverUrl;
  currentApiKey = apiKey;

  const startedAt = performance.now();
  btn.disabled = true;
  statusEl.textContent = 'Quick scanning Emby API for missing metadata...';
  resultsEl.innerHTML = '';

  try {
    const [, serverId] = await Promise.all([
      loadLibraries(serverUrl, apiKey),
      loadServerId(serverUrl)
    ]);
    currentServerId = serverId;

    const needsOverview = ['missing_overview', 'missing_all_info', 'missing_any_all'].includes(providerFilter);
    const fieldsList = needsOverview
      ? 'ProviderIds,Path,ProductionYear,DateLastSaved,DateCreated,CommunityRating,ParentId,SeriesId,ImageTags,Overview'
      : 'ProviderIds,Path,ProductionYear,DateLastSaved,DateCreated,CommunityRating,ParentId,SeriesId,ImageTags';

    const params = new URLSearchParams({
      Recursive: 'true',
      IncludeItemTypes: itemTypes,
      Fields: fieldsList,
      SortBy: 'DateCreated,SortName',
      SortOrder: 'Descending'
    });

    if (providerFilter === 'missing_both') {
      params.set('HasTmdbId', 'false');
      params.set('HasImdbId', 'false');
    } else if (providerFilter === 'missing_tmdb') {
      params.set('HasTmdbId', 'false');
    } else if (providerFilter === 'missing_imdb') {
      params.set('HasImdbId', 'false');
    } else if (providerFilter === 'missing_tmdb_has_imdb') {
      params.set('HasTmdbId', 'false');
      params.set('HasImdbId', 'true');
    } else if (providerFilter === 'missing_imdb_has_tmdb') {
      params.set('HasTmdbId', 'true');
      params.set('HasImdbId', 'false');
    } else if (providerFilter === 'has_both') {
      params.set('HasTmdbId', 'true');
      params.set('HasImdbId', 'true');
    } else if (providerFilter === 'has_tmdb') {
      params.set('HasTmdbId', 'true');
    } else if (providerFilter === 'has_imdb') {
      params.set('HasImdbId', 'true');
    }

    if (parentId) {
      params.set('ParentId', parentId);
    }

    const data = await embyFetchJson(serverUrl, apiKey, `/emby/Items?${params.toString()}`);
    loadedItems = (data.Items || []).filter(item => {
      const { tmdb, imdb } = getProviders(item);
      const hasPrimary = Boolean(item.ImageTags && item.ImageTags.Primary);
      const hasOverview = Boolean((item.Overview || '').trim());
      const messyTitle = isMessyTitle(item);
      if (providerFilter === 'all') return true;
      if (providerFilter === 'missing_both') return !tmdb && !imdb;
      if (providerFilter === 'missing_either') return !tmdb || !imdb;
      if (providerFilter === 'missing_all_info') return !tmdb && !imdb && !hasPrimary && !hasOverview;
      if (providerFilter === 'missing_any_all') return !tmdb || !imdb || !hasPrimary || !hasOverview || messyTitle;
      if (providerFilter === 'missing_any_or_img') return !tmdb || !imdb || !hasPrimary;
      if (providerFilter === 'missing_messy_title') return messyTitle;
      if (providerFilter === 'missing_tmdb') return !tmdb;
      if (providerFilter === 'missing_imdb') return !imdb;
      if (providerFilter === 'missing_tmdb_has_imdb') return !tmdb && Boolean(imdb);
      if (providerFilter === 'missing_imdb_has_tmdb') return Boolean(tmdb) && !imdb;
      if (providerFilter === 'missing_image') return !hasPrimary;
      if (providerFilter === 'missing_overview') return !hasOverview;
      if (providerFilter === 'has_both') return Boolean(tmdb && imdb);
      if (providerFilter === 'has_tmdb') return Boolean(tmdb);
      if (providerFilter === 'has_imdb') return Boolean(imdb);
      if (providerFilter === 'has_image') return hasPrimary;
      return true;
    });

    const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(2);
    renderFiltered(elapsedSec);
  } catch (err) {
    loadedItems = [];
    statusEl.className = 'status error';
    statusEl.textContent = `Error: ${err.message}. Check your Emby Server URL, API Key, and CORS settings.`;
  } finally {
    btn.disabled = false;
  }
}

function isMessyTitle(item) {
  const raw = (item.Name || '').trim();
  if (!raw) return true;
  if (/[_[\]]/.test(raw) || /\b[a-z0-9]+\.[a-z0-9]+\.[a-z0-9]+\b/i.test(raw)) {
    return true;
  }
  if (/\b(?:1080p|720p|2160p|480p|4k|web-dl|webdl|webrip|hdrip|bluray|brrip|x264|x265|hevc|amzn|ddp?\d|s\d{1,2})\b/i.test(raw)) {
    return true;
  }
  const withoutAbbrev = raw.replace(/\b(Mr|Mrs|Ms|Dr|St|Jr|Sr|No|Vol)\.\s+/gi, '$1 ');
  const parsed = parseTitleAndYear(withoutAbbrev, item.ProductionYear, item.Path);
  return parsed.name !== withoutAbbrev;
}

function scanAllMoviesAndSeries() {
  document.getElementById('librarySelect').value = '';
  document.getElementById('parentIdInput').value = '';
  document.getElementById('itemTypes').value = 'Movie,Series';
  const filterEl = document.getElementById('providerFilter');
  if (filterEl && (filterEl.value === 'all' || filterEl.value.startsWith('has_'))) {
    filterEl.value = 'missing_any_or_img';
    localStorage.setItem('emby_provider_filter', filterEl.value);
  }
  localStorage.setItem('emby_parent_id', '');
  localStorage.setItem('emby_item_types', 'Movie,Series');
  loadUpdatedItems();
}

function switchToMissingOnlyAndScan() {
  const filterEl = document.getElementById('providerFilter');
  if (filterEl) {
    filterEl.value = 'missing_any_or_img';
    localStorage.setItem('emby_provider_filter', 'missing_any_or_img');
  }
  loadUpdatedItems();
}

async function refreshAndScanLibrary() {
  const serverUrl = document.getElementById('serverUrl').value.trim().replace(/\/+$/, '');
  const apiKey = document.getElementById('apiKey').value.trim();
  const parentId = document.getElementById('parentIdInput').value.trim() || document.getElementById('librarySelect').value;
  const statusEl = document.getElementById('status');
  const btn = document.getElementById('refreshScanBtn');
  const cfg = getRefreshConfig();

  if (!serverUrl || !apiKey) {
    statusEl.className = 'status error';
    statusEl.textContent = 'Please enter both your Emby Server URL and API Key.';
    return;
  }

  currentServerUrl = serverUrl;
  currentApiKey = apiKey;
  if (btn) btn.disabled = true;
  statusEl.className = 'status';
  statusEl.textContent = parentId
    ? `Running Emby ${cfg.label} on library ${parentId}...`
    : `Running Emby ${cfg.label} + library refresh across all libraries...`;

  try {
    if (parentId) {
      await forceRefreshMetadataAndImages(parentId, cfg);
    } else {
      await embyPost(serverUrl, apiKey, '/emby/Library/Refresh?Recursive=true');
      const folders = await embyFetchJson(serverUrl, apiKey, '/emby/Library/VirtualFolders').catch(() => []);
      if (Array.isArray(folders)) {
        await Promise.all(
          folders.filter(f => f && f.ItemId).map(f => forceRefreshMetadataAndImages(f.ItemId, cfg).catch(() => null))
        );
      }
    }
    statusEl.textContent = `Emby ${cfg.label} triggered! Waiting 2s then re-scanning list...`;
    await new Promise(r => setTimeout(r, 2000));
    await loadUpdatedItems();
  } catch (err) {
    statusEl.className = 'status error';
    statusEl.textContent = `Refresh & Scan failed: ${err.message}`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function scanEmbyServerLibrary() {
  const serverUrl = document.getElementById('serverUrl').value.trim().replace(/\/+$/, '');
  const apiKey = document.getElementById('apiKey').value.trim();
  const parentId = document.getElementById('parentIdInput').value.trim() || document.getElementById('librarySelect').value;
  const statusEl = document.getElementById('status');
  const libBtn = document.getElementById('libScanBtn');
  const cfg = getRefreshConfig();

  if (!serverUrl || !apiKey) {
    statusEl.className = 'status error';
    statusEl.textContent = 'Please enter both your Emby Server URL and API Key.';
    return;
  }

  libBtn.disabled = true;
  statusEl.className = 'status';
  statusEl.textContent = parentId
    ? `Triggering Emby server scan (${cfg.label}) for library ID ${parentId}...`
    : 'Triggering full Emby server library scan...';

  try {
    const endpoint = parentId
      ? `/emby/Items/${encodeURIComponent(parentId)}/Refresh?Recursive=true&MetadataRefreshMode=${cfg.metaMode}&ImageRefreshMode=${cfg.imgMode}&ReplaceAllMetadata=${cfg.replaceMeta}&ReplaceAllImages=${cfg.replaceImages}`
      : '/emby/Library/Refresh?Recursive=true';
    await embyPost(serverUrl, apiKey, endpoint);
    statusEl.textContent = 'Emby library scan started! Waiting 1.5s then quick-scanning items...';
    await new Promise(r => setTimeout(r, 1500));
    await loadUpdatedItems();
  } catch (err) {
    statusEl.className = 'status error';
    statusEl.textContent = `Library scan failed: ${err.message}`;
  } finally {
    libBtn.disabled = false;
  }
}

function onFilterReload() {
  if (currentServerUrl && currentApiKey) {
    loadUpdatedItems();
  }
}

function onLibraryChange() {
  const selected = document.getElementById('librarySelect').value;
  document.getElementById('parentIdInput').value = selected;
  localStorage.setItem('emby_parent_id', selected);
  if (currentServerUrl && currentApiKey) {
    loadUpdatedItems();
  }
}

function getItemPosterSrc(item) {
  const tag = (item.ImageTags && item.ImageTags.Primary) ? `&tag=${encodeURIComponent(item.ImageTags.Primary)}` : `&t=${Date.now()}`;
  const targetId = (item.ImageTags && item.ImageTags.Primary) ? item.Id : (item.SeriesId || item.Id);
  return `${currentServerUrl}/emby/Items/${encodeURIComponent(targetId)}/Images/Primary?maxWidth=180&api_key=${encodeURIComponent(currentApiKey)}${tag}`;
}

function handlePosterLoad(imgEl) {
  imgEl.style.display = 'block';
  const ph = imgEl.nextElementSibling;
  if (ph) ph.style.display = 'none';
}

function handlePosterError(imgEl, itemId, seriesId = '') {
  if (imgEl.dataset.retried !== '1') {
    imgEl.dataset.retried = '1';
    setTimeout(() => {
      const targetId = seriesId || itemId;
      imgEl.src = `${currentServerUrl}/emby/Items/${encodeURIComponent(targetId)}/Images/Primary?maxWidth=180&api_key=${encodeURIComponent(currentApiKey)}&t=${Date.now()}`;
    }, 900);
    return;
  }
  imgEl.style.display = 'none';
  const ph = imgEl.nextElementSibling;
  if (ph) ph.style.display = 'block';
}

function quickSwitchFilter(filterVal) {
  const filterEl = document.getElementById('providerFilter');
  if (filterEl && [...filterEl.options].some(o => o.value === filterVal)) {
    filterEl.value = filterVal;
    localStorage.setItem('emby_provider_filter', filterVal);
    loadUpdatedItems();
  }
}

function renderStatsStrip(filtered) {
  const strip = document.getElementById('statsStrip');
  if (!strip) return;
  if (!loadedItems.length && !filtered.length) {
    strip.className = 'stats-strip';
    strip.innerHTML = '';
    return;
  }
  let missBoth = 0;
  let missTmdb = 0;
  let missImdb = 0;
  let missPoster = 0;
  let completeCount = 0;
  for (const it of filtered) {
    const { tmdb, imdb } = getProviders(it);
    const hasImg = Boolean(it.ImageTags && it.ImageTags.Primary);
    if (!tmdb && !imdb) missBoth++;
    if (!tmdb) missTmdb++;
    if (!imdb) missImdb++;
    if (!hasImg) missPoster++;
    if (tmdb && imdb && hasImg) completeCount++;
  }
  strip.className = 'stats-strip show';
  strip.innerHTML = `
    <span class="stat-pill" onclick="quickSwitchFilter('all')" title="Click to show all items">📦 Visible: <strong>${filtered.length}</strong></span>
    <span class="stat-pill warn" onclick="quickSwitchFilter('missing_both')" title="Filter: Missing Both TMDb & IMDb">❌ Missing Both: <strong>${missBoth}</strong></span>
    <span class="stat-pill amber" onclick="quickSwitchFilter('missing_tmdb')" title="Filter: Missing TMDb Only">🎬 Missing TMDb: <strong>${missTmdb}</strong></span>
    <span class="stat-pill amber" onclick="quickSwitchFilter('missing_imdb')" title="Filter: Missing IMDb Only">⭐ Missing IMDb: <strong>${missImdb}</strong></span>
    <span class="stat-pill warn" onclick="quickSwitchFilter('missing_image')" title="Filter: Missing Poster Only">🖼️ Missing Poster: <strong>${missPoster}</strong></span>
    <span class="stat-pill good" onclick="quickSwitchFilter('has_both')" title="Filter: Has Both TMDb & IMDb">✅ Complete: <strong>${completeCount}</strong></span>
  `;
}

function renderFiltered(elapsedSec = '') {
  const statusEl = document.getElementById('status');
  const resultsEl = document.getElementById('results');
  const query = document.getElementById('searchInput').value.trim().toLowerCase();
  const sortOrder = document.getElementById('sortOrder').value;

  let filtered = loadedItems.filter(item => {
    if (!query) return true;
    const { tmdb, imdb, tvdb } = getProviders(item);
    const haystack = [
      item.Name,
      item.ProductionYear,
      tmdb,
      imdb,
      tvdb,
      item.Path
    ].join(' ').toLowerCase();
    return haystack.includes(query);
  });

  filtered = [...filtered].sort((a, b) => {
    if (sortOrder === 'name_asc') {
      return (a.Name || '').localeCompare(b.Name || '');
    }
    if (sortOrder === 'year_desc') {
      return (b.ProductionYear || 0) - (a.ProductionYear || 0);
    }
    return new Date(b.DateLastSaved || b.DateCreated || 0) - new Date(a.DateLastSaved || a.DateCreated || 0);
  });

  lastFilteredItems = filtered;
  renderStatsStrip(filtered);
  const hasVisible = filtered.length > 0;
  const filterSelect = document.getElementById('providerFilter');
  const activeFilterVal = filterSelect ? filterSelect.value : '';
  const activeFilterText = (filterSelect && filterSelect.options[filterSelect.selectedIndex])
    ? filterSelect.options[filterSelect.selectedIndex].text
    : activeFilterVal;
  const showMissingQuickBtn = hasVisible && (activeFilterVal === 'all' || activeFilterVal === 'missing_any_all' || activeFilterVal.startsWith('has_'));

  document.getElementById('autoAllBtn').style.display = hasVisible ? 'inline-block' : 'none';
  document.getElementById('refreshAllBtn').style.display = hasVisible ? 'inline-block' : 'none';
  if (document.getElementById('missingOnlyQuickBtn')) {
    document.getElementById('missingOnlyQuickBtn').style.display = showMissingQuickBtn ? 'inline-block' : 'none';
  }
  document.getElementById('rescanBtn').style.display = currentServerUrl ? 'inline-block' : 'none';

  statusEl.className = 'status';
  statusEl.textContent = `Showing ${filtered.length} matching item(s) [Filter: ${activeFilterText}]${elapsedSec ? ` in ${elapsedSec}s` : ''}.`;

  if (filtered.length === 0) {
    resultsEl.innerHTML = '<div class="card">No matching items found. Everything in this selection has TMDb &amp; IMDb metadata!</div>';
    return;
  }

  resultsEl.innerHTML = filtered.map((item, idx) => {
    const { tmdb, imdb, tvdb } = getProviders(item);
    const tmdbType = item.Type === 'Series' ? 'tv' : 'movie';
    const tvdbType = item.Type === 'Series' ? 'series' : 'movies';
    const savedRaw = item.DateLastSaved || item.DateCreated;
    const updatedAt = savedRaw
      ? new Date(savedRaw).toLocaleString()
      : 'N/A';
    const posterUrl = getItemPosterSrc(item);
    const seriesIdEsc = escapeHtml(item.SeriesId || '');
    const embyItemUrl = `${currentServerUrl}/web/index.html#!/item?id=${encodeURIComponent(item.Id)}${currentServerId ? `&serverId=${encodeURIComponent(currentServerId)}` : ''}`;
    const ratingHtml = item.CommunityRating
      ? `<span class="badge rating">★ ${Number(item.CommunityRating).toFixed(1)}</span>`
      : '';
    const tmdbHtml = tmdb
      ? `<a class="badge tmdb" href="https://www.themoviedb.org/${tmdbType}/${encodeURIComponent(tmdb)}" target="_blank" rel="noopener">TMDb: ${escapeHtml(tmdb)}</a>`
      : `<span class="badge missing">Missing TMDb</span>`;
    const imdbHtml = imdb
      ? `<a class="badge imdb" href="https://www.imdb.com/title/${encodeURIComponent(imdb)}/" target="_blank" rel="noopener">IMDb: ${escapeHtml(imdb)}</a>`
      : `<span class="badge missing">Missing IMDb</span>`;
    const tvdbHtml = tvdb
      ? `<a class="badge emby-link" href="https://www.thetvdb.com/?tab=${tvdbType}&id=${encodeURIComponent(tvdb)}" target="_blank" rel="noopener">TVDb: ${escapeHtml(tvdb)}</a>`
      : '';
    const safeId = escapeHtml(item.Id);

    return `
      <div class="item" id="card-${safeId}">
        <div class="poster-wrap">
          <img class="poster" id="poster-${safeId}" src="${posterUrl}" alt="" onload="handlePosterLoad(this)" onerror="handlePosterError(this, '${safeId}', '${seriesIdEsc}')" />
          <div class="poster-placeholder" style="display:none;">No Poster</div>
        </div>
        <div class="info">
          <div class="title" id="title-${safeId}"><span class="item-index">#${idx + 1}</span>${escapeHtml(item.Name)} (${escapeHtml(item.ProductionYear || 'N/A')})</div>
          <div class="meta">${escapeHtml(item.Type)} • ID: ${safeId} • Saved: ${escapeHtml(updatedAt)}</div>
          <div class="badges" id="badges-${safeId}">
            ${tmdbHtml}
            ${imdbHtml}
            ${tvdbHtml}
            ${ratingHtml}
            <a class="badge emby-link" href="${embyItemUrl}" target="_blank" rel="noopener">Open in Emby</a>
          </div>
          <div class="path-row">
            <div class="path" title="${escapeHtml(item.Path || '')}">${escapeHtml(item.Path || '')}</div>
            ${item.Path ? `<button class="copy-btn" onclick="copyText('${encodeURIComponent(item.Path)}', this)">Copy</button>` : ''}
          </div>
          <div class="actions">
            <button class="btn-sm btn-auto" onclick="autoFindAndUpdate('${safeId}')">⚡ Auto Find &amp; Update</button>
            <button class="btn-sm btn-identify" onclick="openIdentifyModal('${safeId}')">🔍 Find / Identify</button>
            <button class="btn-sm btn-img" onclick="openImageModal('${safeId}')">🖼️ Web Img</button>
            <button class="btn-sm btn-refresh" onclick="refreshItemOnly('${safeId}')">🔄 Refresh</button>
          </div>
          <div class="item-status" id="item-status-${safeId}"></div>
        </div>
      </div>
    `;
  }).join('');
}

function setItemStatus(itemId, msg, type = '') {
  const el = document.getElementById(`item-status-${itemId}`);
  if (!el) return;
  el.className = `item-status ${type}`.trim();
  el.textContent = msg;
}

function getRemoteSearchPath(itemType) {
  return itemType === 'Movie' ? '/emby/Items/RemoteSearch/Movie' : '/emby/Items/RemoteSearch/Series';
}

async function searchRemoteProviders(item, name, year, tmdbId = '', imdbId = '', altNames = [], tvdbId = '') {
  const endpoint = getRemoteSearchPath(item.Type);
  const queryOnce = async (searchName, useYear) => {
    const searchInfo = { Name: searchName };
    if (useYear && year) searchInfo.ProductionYear = Number(year);
    const providerIds = {};
    if (tmdbId) providerIds.Tmdb = tmdbId;
    if (imdbId) providerIds.Imdb = imdbId;
    if (tvdbId) providerIds.Tvdb = tvdbId;
    if (Object.keys(providerIds).length > 0) searchInfo.ProviderIds = providerIds;
    const res = await embyPost(currentServerUrl, currentApiKey, endpoint, {
      SearchInfo: searchInfo,
      ItemId: item.Id,
      IncludeDisabledProviders: false
    });
    return Array.isArray(res) ? res : [];
  };

  let results = await queryOnce(name, true);
  if (!results.length && year) {
    results = await queryOnce(name, false);
  }
  if (!results.length && /\band\b/i.test(name)) {
    const ampName = name.replace(/\band\b/gi, '&');
    results = await queryOnce(ampName, true);
    if (!results.length && year) {
      results = await queryOnce(ampName, false);
    }
  }
  if (!results.length && Array.isArray(altNames)) {
    for (const alt of altNames) {
      results = await queryOnce(alt, true);
      if (!results.length && year) results = await queryOnce(alt, false);
      if (results.length) break;
    }
  }
  return results;
}

function pickBestSearchMatch(results, cleanName, year) {
  if (!results.length) return null;
  const targetName = cleanName.toLowerCase().replace(/\band\b/g, '&');
  const scored = results.map(r => {
    const p = r.ProviderIds || {};
    const hasTmdb = Boolean(getProviderValue(p, 'tmdb'));
    const hasImdb = Boolean(getProviderValue(p, 'imdb'));
    const hasTvdb = Boolean(getProviderValue(p, 'tvdb'));
    const rName = (r.Name || '').toLowerCase().replace(/\band\b/g, '&');
    let score = 0;
    if (hasTmdb) score += 4;
    if (hasImdb) score += 4;
    if (hasTvdb) score += 3;
    if (rName === targetName) score += 6;
    else if (rName.includes(targetName) || targetName.includes(rName)) score += 2;
    if (year && r.ProductionYear) {
      if (Number(r.ProductionYear) === Number(year)) score += 4;
      else if (Math.abs(Number(r.ProductionYear) - Number(year)) >= 4) score -= 5;
    }
    if (r.ImageUrl) score += 1;
    return { r, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0].r;
}

function getRefreshConfig() {
  const mode = (document.getElementById('refreshMode') && document.getElementById('refreshMode').value) || 'full';
  if (mode === 'missing_only') {
    return {
      mode,
      label: 'Missing Metadata & Images Only',
      metaMode: 'FullRefresh',
      imgMode: 'FullRefresh',
      replaceMeta: 'false',
      replaceImages: 'false',
      wantMeta: true,
      wantImages: true,
      forceReplaceMeta: false,
      forceReplaceImages: false
    };
  }
  if (mode === 'images_only') {
    return {
      mode,
      label: 'Replace Images Only',
      metaMode: 'Default',
      imgMode: 'FullRefresh',
      replaceMeta: 'false',
      replaceImages: 'true',
      wantMeta: false,
      wantImages: true,
      forceReplaceMeta: false,
      forceReplaceImages: true
    };
  }
  if (mode === 'metadata_only') {
    return {
      mode,
      label: 'Replace Metadata Only',
      metaMode: 'FullRefresh',
      imgMode: 'Default',
      replaceMeta: 'true',
      replaceImages: 'false',
      wantMeta: true,
      wantImages: false,
      forceReplaceMeta: true,
      forceReplaceImages: false
    };
  }
  if (mode === 'scan_files') {
    return {
      mode,
      label: 'Scan for New & Updated Files',
      metaMode: 'Default',
      imgMode: 'Default',
      replaceMeta: 'false',
      replaceImages: 'false',
      wantMeta: true,
      wantImages: true,
      forceReplaceMeta: false,
      forceReplaceImages: false
    };
  }
  return {
    mode: 'full',
    label: 'Full Refresh (Metadata + Images)',
    metaMode: 'FullRefresh',
    imgMode: 'FullRefresh',
    replaceMeta: 'true',
    replaceImages: 'true',
    wantMeta: true,
    wantImages: true,
    forceReplaceMeta: true,
    forceReplaceImages: true
  };
}

async function applyMatchAndRefresh(item, matchObj) {
  const cfg = getRefreshConfig();
  if (cfg.mode === 'images_only') {
    // Keep existing metadata untouched; only attach missing provider IDs if needed, then refresh images
    const pids = matchObj && matchObj.ProviderIds ? matchObj.ProviderIds : {};
    if (Object.keys(pids).length > 0) {
      await updateItemInfoHybrid(item.Id, { providerIds: pids, forceReplace: false }).catch(() => null);
    }
    await forceRefreshMetadataAndImages(item.Id, cfg);
    return;
  }
  await embyPost(
    currentServerUrl,
    currentApiKey,
    `/emby/Items/RemoteSearch/Apply/${encodeURIComponent(item.Id)}?ReplaceAllImages=${cfg.replaceImages}&ReplaceAllMetadata=${cfg.replaceMeta}`,
    matchObj
  );
  await new Promise(r => setTimeout(r, 250));
  await forceRefreshMetadataAndImages(item.Id, cfg);
}

async function forceRefreshMetadataAndImages(itemId, overrideCfg = null) {
  const cfg = overrideCfg || getRefreshConfig();
  const path = `/emby/Items/${encodeURIComponent(itemId)}/Refresh?Recursive=true&MetadataRefreshMode=${cfg.metaMode}&ImageRefreshMode=${cfg.imgMode}&ReplaceAllMetadata=${cfg.replaceMeta}&ReplaceAllImages=${cfg.replaceImages}`;
  try {
    await embyPost(currentServerUrl, currentApiKey, path);
  } catch (err) {
    if (backendAvailable) {
      await localApiJson('/api/emby-refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverUrl: currentServerUrl,
          apiKey: currentApiKey,
          itemId,
          metaMode: cfg.metaMode,
          imgMode: cfg.imgMode,
          replaceMeta: cfg.replaceMeta,
          replaceImages: cfg.replaceImages
        })
      });
    } else {
      throw err;
    }
  }
}

async function waitForRefreshResult(itemId, prevSaved = '', batchMode = false) {
  const delays = batchMode ? [700, 1100] : [900, 1400, 1800];
  let latest = null;
  for (const ms of delays) {
    latest = await reloadSingleItemCard(itemId, ms);
    if (latest && (latest.DateLastSaved !== prevSaved || (latest.ImageTags && latest.ImageTags.Primary))) {
      break;
    }
  }
  return latest;
}

async function reloadSingleItemCard(itemId, waitMs = 1500) {
  if (waitMs > 0) {
    await new Promise(r => setTimeout(r, waitMs));
  }
  try {
    const data = await embyFetchJson(
      currentServerUrl,
      currentApiKey,
      `/emby/Items?Ids=${encodeURIComponent(itemId)}&Fields=ProviderIds,Path,ProductionYear,DateLastSaved,DateCreated,CommunityRating,SeriesId,ImageTags`
    );
    const updated = (data.Items || [])[0];
    if (!updated) return null;

    const idx = loadedItems.findIndex(x => x.Id === itemId);
    if (idx !== -1) loadedItems[idx] = updated;

    const { tmdb, imdb, tvdb } = getProviders(updated);
    const tmdbType = updated.Type === 'Series' ? 'tv' : 'movie';
    const tvdbType = updated.Type === 'Series' ? 'series' : 'movies';
    const badgesEl = document.getElementById(`badges-${itemId}`);
    const titleEl = document.getElementById(`title-${itemId}`);
    const posterEl = document.getElementById(`poster-${itemId}`);

    if (titleEl) {
      const idxSpan = titleEl.querySelector('.item-index');
      const idxHtml = idxSpan ? idxSpan.outerHTML : '';
      titleEl.innerHTML = `${idxHtml}${escapeHtml(updated.Name)} (${escapeHtml(updated.ProductionYear || 'N/A')})`;
    }
    if (posterEl) {
      posterEl.dataset.retried = '0';
      posterEl.style.display = 'block';
      const ph = posterEl.nextElementSibling;
      if (ph) ph.style.display = 'none';
      posterEl.src = getItemPosterSrc(updated);
    }
    if (badgesEl) {
      const embyItemUrl = `${currentServerUrl}/web/index.html#!/item?id=${encodeURIComponent(updated.Id)}${currentServerId ? `&serverId=${encodeURIComponent(currentServerId)}` : ''}`;
      const tmdbHtml = tmdb
        ? `<a class="badge tmdb" href="https://www.themoviedb.org/${tmdbType}/${encodeURIComponent(tmdb)}" target="_blank" rel="noopener">TMDb: ${escapeHtml(tmdb)}</a>`
        : `<span class="badge missing">Missing TMDb</span>`;
      const imdbHtml = imdb
        ? `<a class="badge imdb" href="https://www.imdb.com/title/${encodeURIComponent(imdb)}/" target="_blank" rel="noopener">IMDb: ${escapeHtml(imdb)}</a>`
        : `<span class="badge missing">Missing IMDb</span>`;
      const tvdbHtml = tvdb
        ? `<a class="badge emby-link" href="https://www.thetvdb.com/?tab=${tvdbType}&id=${encodeURIComponent(tvdb)}" target="_blank" rel="noopener">TVDb: ${escapeHtml(tvdb)}</a>`
        : '';
      const ratingHtml = updated.CommunityRating
        ? `<span class="badge rating">★ ${Number(updated.CommunityRating).toFixed(1)}</span>`
        : '';
      badgesEl.innerHTML = `${tmdbHtml}${imdbHtml}${tvdbHtml}${ratingHtml}<a class="badge emby-link" href="${embyItemUrl}" target="_blank" rel="noopener">Open in Emby</a>`;
    }
    return updated;
  } catch {
    return null;
  }
}

function cleanOriginalTitleFromWeb(rawText, fallbackName = '') {
  let t = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!t) return fallbackName;
  t = t.replace(/^\s*(?:\[[^\]]+\]\s*)+/g, '');
  t = t.replace(/^\s*(?:watch|stream|new poster(?: added)? for|teasers?(?: released)? for)\s+/i, '');
  t = t.replace(/\s*\.\.\.\s*$/, '');
  t = t.replace(/\s*[-—|]\s*(?:S\d+\s*E\d+|Season\s*\d+|Episode\s*\d+|Watch\s+TV\s+Series).*$/i, '');
  t = t.replace(/\s*[-—|]\s*(?:IMDb|Wikipedia|The Movie Database|TMDB|TheTVDB|Airtel Xstream.*|YouTube|KORB|HanCinema|Hoichoi|Chorki|Bongo|Klikk.*)$/i, '');
  t = t.replace(/\s*\((?:TV Series|TV Mini Series|Movie|Film|Bangla|Hindi|Korean|Web Series)[^)]*\)\s*$/i, '');
  t = t.split(/\s+[|—]\s+/)[0].replace(/\s+II\s+.*$/i, '').trim();
  t = t.replace(/\s*\((?:19|20)\d{2}(?:\s*[–-]\s*(?:(?:19|20)\d{2})?)?\)\s*$/, '').trim();
  t = t.replace(/\s+(?:Full Web Series|Bangla Web Series|Web Series|Korean Drama|K-Drama|Hindi Dubbed|TV Show)\s*$/i, '').trim();
  t = t.replace(/^['"“”‘’\-|:]+|['"“”‘’\-|:]+$/g, '').trim();
  if (!t || t.length < 2 || t.length > 90) return fallbackName;
  if (fallbackName) {
    const fLow = fallbackName.toLowerCase();
    if (/\b(?:concert|news|review|trailer|teaser|episode|explained|release date|joy bangla|live)\b/i.test(t) && !/\b(?:concert|news|review|trailer|teaser|episode|explained|release date|joy bangla|live)\b/i.test(fLow)) {
      return fallbackName;
    }
    const fWords = fLow.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 1);
    const tLow = t.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
    const matched = fWords.filter(w => tLow.includes(w)).length;
    if (fWords.length && matched < Math.min(fWords.length, 2)) return fallbackName;
  }
  return t;
}

async function autoFindAndUpdate(itemId, batchMode = false) {
  const item = loadedItems.find(x => x.Id === itemId);
  if (!item) return false;
  const cfg = getRefreshConfig();
  const parsed = parseTitleAndYear(item.Name, item.ProductionYear, item.Path);
  const cleanName = parsed.name;
  const altNames = parsed.altNames || [];
  const searchYear = parsed.year;
  const searchHint = parsed.hint;

  // STAGE 1: Search IMDb, TMDb, and TheTVDB (Emby DB + External Lookup)
  setItemStatus(itemId, `[${cfg.label}] Stage 1: Searching IMDb, TMDb & TheTVDB for "${cleanName}"${searchYear ? ` (${searchYear})` : ''}${searchHint ? ` [${searchHint}]` : ''}...`);
  try {
    const [embyResults, webMeta] = await Promise.all([
      searchRemoteProviders(item, cleanName, searchYear, '', '', altNames).catch(() => []),
      lookupMetadataHybrid(cleanName, searchYear, item.Type, searchHint).catch(() => null)
    ]);

    let appliedDb = false;
    let bestEmby = embyResults.length > 0 ? pickBestSearchMatch(embyResults, cleanName, searchYear) : null;
    const bestEmbyYearMismatch = Boolean(
      bestEmby && searchYear && bestEmby.ProductionYear &&
      Math.abs(Number(bestEmby.ProductionYear) - Number(searchYear)) >= 4
    );
    const webHasDbIds = Boolean(webMeta && (webMeta.tmdb_id || webMeta.imdb_id || webMeta.tvdb_id));

    if (bestEmby && !bestEmbyYearMismatch && !(searchHint && !searchYear && !item.ProductionYear && webHasDbIds)) {
      const mergedPids = { ...(bestEmby.ProviderIds || {}) };
      if (webMeta) {
        if (webMeta.tmdb_id && !mergedPids.Tmdb && !mergedPids.tmdb) mergedPids.Tmdb = webMeta.tmdb_id;
        if (webMeta.imdb_id && !mergedPids.Imdb && !mergedPids.imdb) mergedPids.Imdb = webMeta.imdb_id;
        if (webMeta.tvdb_id && !mergedPids.Tvdb && !mergedPids.tvdb) mergedPids.Tvdb = webMeta.tvdb_id;
      }
      bestEmby.ProviderIds = mergedPids;
      setItemStatus(itemId, `[${cfg.label}] Applying IMDb/TMDb/TheTVDB match "${bestEmby.Name || cleanName}"...`);
      await applyMatchAndRefresh(item, bestEmby);
      appliedDb = true;
    } else if (webHasDbIds) {
      const providerIds = {};
      if (webMeta.tmdb_id) providerIds.Tmdb = webMeta.tmdb_id;
      if (webMeta.imdb_id) providerIds.Imdb = webMeta.imdb_id;
      if (webMeta.tvdb_id) providerIds.Tvdb = webMeta.tvdb_id;
      const resolvedName = webMeta.title || cleanName;
      // Check if Emby remote providers recognize these verified external IDs
      const idResults = await searchRemoteProviders(item, resolvedName, webMeta.year || searchYear, webMeta.tmdb_id, webMeta.imdb_id, altNames, webMeta.tvdb_id).catch(() => []);
      if (idResults.length > 0) {
        bestEmby = pickBestSearchMatch(idResults, resolvedName, webMeta.year || searchYear);
        bestEmby.ProviderIds = { ...providerIds, ...(bestEmby.ProviderIds || {}) };
        setItemStatus(itemId, `[${cfg.label}] Found DB match "${bestEmby.Name || resolvedName}" (${webMeta.imdb_id || webMeta.tmdb_id || webMeta.tvdb_id}). Applying...`);
        await applyMatchAndRefresh(item, bestEmby);
      } else {
        setItemStatus(itemId, `[${cfg.label}] Found DB match "${resolvedName}" (${webMeta.imdb_id || webMeta.tmdb_id || webMeta.tvdb_id}). Applying to Emby...`);
        await applyMatchAndRefresh(item, {
          Name: resolvedName,
          ProductionYear: webMeta.year || (searchYear ? Number(searchYear) : undefined),
          ProviderIds: providerIds
        });
      }
      appliedDb = true;
    } else if (bestEmby) {
      setItemStatus(itemId, `[${cfg.label}] Applying Emby DB match "${bestEmby.Name || cleanName}"...`);
      await applyMatchAndRefresh(item, bestEmby);
      appliedDb = true;
    }

    const desiredTitle = (webMeta && webMeta.title) || (bestEmby && bestEmby.Name) || (altNames[0] || cleanName);
    const rawLooksMessy = (item.Name || '').trim() !== cleanName;
    let updatedDirectInfo = false;

    if (cfg.wantMeta && (webMeta || rawLooksMessy)) {
      const extraPids = {};
      if (webMeta && webMeta.imdb_id) extraPids.Imdb = webMeta.imdb_id;
      if (webMeta && webMeta.tmdb_id) extraPids.Tmdb = webMeta.tmdb_id;
      if (webMeta && webMeta.tvdb_id) extraPids.Tvdb = webMeta.tvdb_id;
      const shouldUpdateName = cfg.forceReplaceMeta
        ? Boolean(desiredTitle && ((item.Name || '').trim() !== desiredTitle || rawLooksMessy))
        : Boolean(desiredTitle && rawLooksMessy);
      const infoRes = await updateItemInfoHybrid(item.Id, {
        name: shouldUpdateName ? desiredTitle : '',
        overview: (webMeta && webMeta.overview) || '',
        year: (webMeta && webMeta.year) || (searchYear ? Number(searchYear) : null),
        genres: (webMeta && webMeta.genres) || [],
        providerIds: extraPids,
        forceReplace: cfg.forceReplaceMeta
      }).catch(() => null);
      if (infoRes && infoRes.changed) updatedDirectInfo = true;
    }

    let updated = await reloadSingleItemCard(itemId, appliedDb ? (batchMode ? 1100 : 1500) : (batchMode ? 300 : 600));
    let hasPrimary = Boolean(updated && updated.ImageTags && updated.ImageTags.Primary);
    let uploadedWebImg = false;
    let updatedWebTitleInfo = updatedDirectInfo;
    let lastUploadErr = '';

    const noMovieDbMatch = !appliedDb && !webHasDbIds;
    const needPosterUpload = cfg.wantImages && (!hasPrimary || (cfg.mode === 'images_only' && !appliedDb));
    const needWebMetaFallback = cfg.wantMeta && noMovieDbMatch;

    // STAGE 2: Google / Web Search fallback to collect Original Title & Poster Image
    if (needPosterUpload || needWebMetaFallback) {
      setItemStatus(itemId, needWebMetaFallback
        ? `Stage 2: Not in IMDb/TMDb/TheTVDB — searching Google/Web for Original Title & poster for "${cleanName}"...`
        : `Stage 2: Searching Google/Web & all image sources for "${desiredTitle}"...`);

      const candidates = [];
      const seenUrls = new Set();
      const addCandidate = (url, title = '') => {
        if (url && !seenUrls.has(url)) {
          seenUrls.add(url);
          candidates.push({ url, title });
        }
      };

      if (bestEmby && bestEmby.ImageUrl) addCandidate(bestEmby.ImageUrl, bestEmby.Name || '');
      if (webMeta && Array.isArray(webMeta.posters)) {
        for (const p of webMeta.posters) addCandidate(p.url, webMeta.title || '');
      }

      const imgQuery = `${desiredTitle} ${searchYear || ''} ${searchHint || ''} ${item.Type === 'Movie' ? 'movie' : 'web series'} poster`.replace(/\s+/g, ' ').trim();
      const imgData = await searchImagesHybrid(imgQuery, item.Id).catch(() => ({ images: [] }));
      for (const img of (imgData.images || [])) {
        addCandidate(img.url, img.title || '');
      }
      if (candidates.length === 0 && desiredTitle !== imgQuery) {
        const shortData = await searchImagesHybrid(desiredTitle, '').catch(() => ({ images: [] }));
        for (const img of (shortData.images || [])) {
          addCandidate(img.url, img.title || '');
        }
      }

      if (needWebMetaFallback) {
        const topCaption = (candidates[0] && candidates[0].title) ? candidates[0].title.trim() : '';
        const webOriginalTitle = (webMeta && webMeta.title && webMeta.title !== cleanName)
          ? webMeta.title
          : cleanOriginalTitleFromWeb(topCaption, (altNames && altNames[0]) || desiredTitle);
        const capYearMatch = topCaption.match(/\b((?:19|20)\d{2})\b/);
        const fallbackYear = (webMeta && webMeta.year) || (searchYear ? Number(searchYear) : (capYearMatch ? Number(capYearMatch[1]) : null));
        const fallbackOverview = (webMeta && webMeta.overview) || topCaption || '';
        const titleChanged = (item.Name || '').trim() !== webOriginalTitle;
        if (titleChanged || fallbackOverview || fallbackYear) {
          const infoRes = await updateItemInfoHybrid(item.Id, {
            name: webOriginalTitle,
            overview: fallbackOverview,
            year: fallbackYear,
            forceReplace: cfg.forceReplaceMeta
          }).catch(() => null);
          if (infoRes && infoRes.changed) updatedWebTitleInfo = true;
        }
      }

      if (needPosterUpload && candidates.length > 0) {
        const maxTry = Math.min(candidates.length, 25);
        for (let i = 0; i < maxTry; i++) {
          const img = candidates[i];
          setItemStatus(itemId, `Stage 2: Trying image ${i + 1}/${maxTry} 1-by-1...`);
          try {
            await uploadImageUrlHybrid(item.Id, 'Primary', img.url);
            uploadedWebImg = true;
            break;
          } catch (upErr) {
            lastUploadErr = upErr.message;
          }
        }
      }

      if (uploadedWebImg || updatedWebTitleInfo) {
        updated = await reloadSingleItemCard(itemId, 600);
        hasPrimary = Boolean(updated && updated.ImageTags && updated.ImageTags.Primary);
      }
    }

    const { tmdb, imdb, tvdb } = getProviders(updated || {});
    if (appliedDb || uploadedWebImg || updatedWebTitleInfo || tmdb || imdb || tvdb || (webMeta && webMeta.overview)) {
      const parts = [];
      if (tmdb) parts.push(`TMDb:${tmdb}`);
      if (imdb) parts.push(`IMDb:${imdb}`);
      if (tvdb) parts.push(`TVDb:${tvdb}`);
      if (updatedWebTitleInfo) parts.push('Original Title & Info Updated');
      if (uploadedWebImg) parts.push('Poster Uploaded');
      else if (appliedDb && hasPrimary) parts.push('DB Info & Img Updated');
      else if (!hasPrimary && lastUploadErr) parts.push(`Poster failed: ${lastUploadErr}`);
      else if (!updatedWebTitleInfo) parts.push('Info Updated');
      setItemStatus(itemId, `Updated! ${parts.join(' • ')}`, (!hasPrimary && lastUploadErr) ? 'err' : 'ok');
      const cardEl = document.getElementById(`card-${itemId}`);
      if (cardEl) {
        cardEl.classList.add('card-updated');
        if (document.getElementById('autoHideUpdated').checked && (!lastUploadErr || hasPrimary)) {
          setTimeout(() => { cardEl.style.display = 'none'; }, 500);
        }
      }
      return true;
    }

    setItemStatus(
      itemId,
      lastUploadErr
        ? `Update failed: ${lastUploadErr}`
        : 'No metadata or poster found automatically. Try "Find / Identify" or "Web Img".',
      'err'
    );
    return false;
  } catch (err) {
    setItemStatus(itemId, `Failed: ${err.message}`, 'err');
    return false;
  }
}

function stopBatch() {
  if (!batchRunning) return;
  batchAbortRequested = true;
  document.getElementById('stopBatchBtn').disabled = true;
  document.getElementById('status').textContent = 'Stopping batch after current active items finish...';
}

async function runBatchPool(targets, actionLabel, workerFn) {
  if (!targets.length || batchRunning) return;
  const autoAllBtn = document.getElementById('autoAllBtn');
  const refreshAllBtn = document.getElementById('refreshAllBtn');
  const rescanBtn = document.getElementById('rescanBtn');
  const stopBtn = document.getElementById('stopBatchBtn');
  const statusEl = document.getElementById('status');
  const progWrap = document.getElementById('batchProgressWrap');
  const progBar = document.getElementById('batchProgressBar');
  const progText = document.getElementById('batchProgressText');

  const concurrency = Math.max(1, Number(document.getElementById('concurrencySelect').value || 4));
  batchRunning = true;
  batchAbortRequested = false;
  autoAllBtn.disabled = true;
  refreshAllBtn.disabled = true;
  rescanBtn.disabled = true;
  stopBtn.style.display = 'inline-block';
  stopBtn.disabled = false;
  progWrap.style.display = 'block';
  progBar.style.width = '0%';

  let cursor = 0;
  let completed = 0;
  let okCount = 0;
  let failCount = 0;
  const startedAt = performance.now();

  const updateProgress = (activeName = '') => {
    const pct = Math.round((completed / targets.length) * 100);
    const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);
    progBar.style.width = `${pct}%`;
    progText.textContent = `${completed} / ${targets.length} (${pct}%) • Success: ${okCount} • Failed/Skipped: ${failCount} • Elapsed: ${elapsed}s${activeName ? ` • ${activeName}` : ''}`;
  };

  updateProgress();

  const worker = async () => {
    while (!batchAbortRequested) {
      const idx = cursor++;
      if (idx >= targets.length) break;
      const item = targets[idx];
      statusEl.textContent = `${actionLabel} (${completed + 1}/${targets.length}, ${concurrency}x): ${item.Name}...`;
      const ok = await workerFn(item);
      completed++;
      if (ok) okCount++;
      else failCount++;
      updateProgress(item.Name);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));

  const totalTime = ((performance.now() - startedAt) / 1000).toFixed(1);
  batchRunning = false;
  autoAllBtn.disabled = false;
  refreshAllBtn.disabled = false;
  rescanBtn.disabled = false;
  stopBtn.style.display = 'none';
  updateProgress('');

  statusEl.textContent = batchAbortRequested
    ? `Stopped at ${completed}/${targets.length} (${totalTime}s). Updated: ${okCount}, Failed/Skipped: ${failCount}.`
    : `Done in ${totalTime}s! ${actionLabel}: ${okCount} succeeded, ${failCount} failed/skipped out of ${targets.length}.`;
}

async function autoUpdateAllVisible() {
  const targets = [...lastFilteredItems];
  await runBatchPool(targets, 'Auto Find & Update', item => autoFindAndUpdate(item.Id, true));
}

async function refreshAllVisible() {
  const cfg = getRefreshConfig();
  const targets = [...lastFilteredItems];
  await runBatchPool(targets, `Refresh (${cfg.label})`, item => refreshItemOnly(item.Id, true));
}

async function refreshItemOnly(itemId, batchMode = false) {
  const cfg = getRefreshConfig();
  const item = loadedItems.find(x => x.Id === itemId);
  const prevSaved = (item && item.DateLastSaved) || '';
  setItemStatus(itemId, `Running ${cfg.label} in Emby...`);
  try {
    await forceRefreshMetadataAndImages(itemId, cfg);
    let updated = await waitForRefreshResult(itemId, prevSaved, batchMode);
    let hasPrimary = Boolean(updated && updated.ImageTags && updated.ImageTags.Primary);
    let uploadedPoster = false;

    if (cfg.wantImages && (!hasPrimary || cfg.mode === 'images_only') && item) {
      const { tmdb, imdb, tvdb } = getProviders(updated || item);
      const shouldWebFallback = !hasPrimary || (!tmdb && !imdb && !tvdb && cfg.forceReplaceImages);
      if (shouldWebFallback) {
        const parsed = parseTitleAndYear(item.Name, item.ProductionYear, item.Path);
        const imgQuery = `${parsed.name} ${parsed.year || ''} ${parsed.hint || ''} ${item.Type === 'Movie' ? 'movie' : 'web series'} poster`.replace(/\s+/g, ' ').trim();
        setItemStatus(itemId, `${cfg.label}: Searching poster sources for "${parsed.name}"...`);
        const [webMeta, imgData] = await Promise.all([
          lookupMetadataHybrid(parsed.name, parsed.year, item.Type, parsed.hint).catch(() => null),
          searchImagesHybrid(imgQuery, item.Id).catch(() => ({ images: [] }))
        ]);
        const candidates = [];
        const seenUrls = new Set();
        for (const p of [...((webMeta && webMeta.posters) || []), ...((imgData && imgData.images) || [])]) {
          if (p && p.url && !seenUrls.has(p.url)) {
            seenUrls.add(p.url);
            candidates.push(p.url);
          }
        }
        for (let i = 0; i < Math.min(candidates.length, 15); i++) {
          try {
            await uploadImageUrlHybrid(itemId, 'Primary', candidates[i]);
            uploadedPoster = true;
            break;
          } catch {}
        }
        if (uploadedPoster) {
          updated = await reloadSingleItemCard(itemId, 500);
          hasPrimary = Boolean(updated && updated.ImageTags && updated.ImageTags.Primary);
        }
      }
    }

    setItemStatus(
      itemId,
      uploadedPoster
        ? `${cfg.label} done + Poster Uploaded!`
        : `${cfg.label} completed in Emby!`,
      'ok'
    );
    return true;
  } catch (err) {
    setItemStatus(itemId, `Refresh failed: ${err.message}`, 'err');
    return false;
  }
}

function openIdentifyModal(itemId) {
  const item = loadedItems.find(x => x.Id === itemId);
  if (!item) return;
  currentModalItem = item;
  currentSearchMatches = [];

  const parsed = parseTitleAndYear(item.Name, item.ProductionYear, item.Path);
  const { tmdb, imdb, tvdb } = getProviders(item);
  document.getElementById('identifyTitle').textContent = `Identify & Update: ${item.Name}`;
  document.getElementById('idSearchName').value = parsed.name;
  document.getElementById('idSearchYear').value = parsed.year;
  document.getElementById('idSearchTmdb').value = tmdb || '';
  document.getElementById('idSearchImdb').value = imdb || '';
  if (document.getElementById('idSearchTvdb')) {
    document.getElementById('idSearchTvdb').value = tvdb || '';
  }
  document.getElementById('identifyStatus').className = 'status';
  document.getElementById('identifyStatus').textContent = 'Searching IMDb, TMDb & TheTVDB providers...';
  document.getElementById('identifyResults').innerHTML = '';
  document.getElementById('identifyModal').classList.add('open');

  runModalSearch();
}

function closeIdentifyModal() {
  document.getElementById('identifyModal').classList.remove('open');
  currentModalItem = null;
  currentSearchMatches = [];
}

async function runModalSearch() {
  if (!currentModalItem) return;
  const name = document.getElementById('idSearchName').value.trim();
  const year = document.getElementById('idSearchYear').value.trim();
  const tmdbId = document.getElementById('idSearchTmdb').value.trim();
  const imdbId = document.getElementById('idSearchImdb').value.trim();
  const tvdbId = (document.getElementById('idSearchTvdb') && document.getElementById('idSearchTvdb').value.trim()) || '';
  const statusEl = document.getElementById('identifyStatus');
  const resultsEl = document.getElementById('identifyResults');

  if (!name && !tmdbId && !imdbId && !tvdbId) {
    statusEl.className = 'status error';
    statusEl.textContent = 'Enter a Title or TMDb/IMDb/TVDb ID to search.';
    return;
  }

  statusEl.className = 'status';
  statusEl.textContent = 'Searching IMDb, TMDb, TheTVDB, TVMaze, Wikipedia & Google/Web...';
  resultsEl.innerHTML = '';

  try {
    const queryName = name || currentModalItem.Name;
    const modalAlt = parseTitleAndYear(queryName, year, currentModalItem.Path).altNames || [];
    const hint = extractRegionHint(currentModalItem.Name, currentModalItem.Path);
    const [embyResults, webMeta] = await Promise.all([
      searchRemoteProviders(currentModalItem, queryName, year, tmdbId, imdbId, modalAlt, tvdbId).catch(() => []),
      lookupMetadataHybrid(queryName, year, currentModalItem.Type, hint).catch(() => null)
    ]);

    const combined = [...embyResults];
    if (webMeta && (webMeta.imdb_id || webMeta.tmdb_id || webMeta.tvdb_id || webMeta.overview)) {
      const pids = {};
      if (webMeta.tmdb_id) pids.Tmdb = webMeta.tmdb_id;
      if (webMeta.imdb_id) pids.Imdb = webMeta.imdb_id;
      if (webMeta.tvdb_id) pids.Tvdb = webMeta.tvdb_id;
      const alreadyHasImdb = webMeta.imdb_id && combined.some(c => {
        const p = c.ProviderIds || {};
        return (p.Imdb || p.imdb) === webMeta.imdb_id;
      });
      if (!alreadyHasImdb) {
        combined.unshift({
          Name: webMeta.title || queryName,
          ProductionYear: webMeta.year || (year ? Number(year) : undefined),
          ProviderIds: pids,
          Overview: webMeta.overview || '',
          ImageUrl: webMeta.posters && webMeta.posters[0] ? webMeta.posters[0].url : '',
          SearchProviderName: webMeta.stage === 'google_web' ? 'Google/Web Lookup' : 'IMDb / TheTVDB / Wikidata',
          _extraWebMeta: webMeta
        });
      }
    }

    currentSearchMatches = combined;

    if (!combined.length) {
      statusEl.textContent = 'No provider matches found. Try editing the title/year, or paste a TMDb/IMDb ID and click "Apply Entered TMDb/IMDb ID & Update All".';
      return;
    }

    statusEl.textContent = `Found ${combined.length} candidate match(es). Click "Apply & Update All" on the right one:`;
    resultsEl.innerHTML = combined.map((r, index) => {
      const p = r.ProviderIds || {};
      const rTmdb = p.Tmdb || p.tmdb || '';
      const rImdb = p.Imdb || p.imdb || '';
      const rTvdb = p.Tvdb || p.tvdb || '';
      const img = r.ImageUrl || '';
      return `
        <div class="search-card">
          <img src="${escapeHtml(img)}" alt="" onerror="this.style.visibility='hidden'" />
          <div class="search-card-info">
            <div class="title">${escapeHtml(r.Name || 'Unknown')} (${escapeHtml(r.ProductionYear || 'N/A')})</div>
            <div class="badges" style="margin:6px 0;">
              ${r.SearchProviderName ? `<span class="badge rating">${escapeHtml(r.SearchProviderName)}</span>` : ''}
              ${rTmdb ? `<span class="badge tmdb">TMDb: ${escapeHtml(rTmdb)}</span>` : ''}
              ${rImdb ? `<span class="badge imdb">IMDb: ${escapeHtml(rImdb)}</span>` : ''}
              ${rTvdb ? `<span class="badge emby-link">TVDb: ${escapeHtml(rTvdb)}</span>` : ''}
            </div>
            <div class="search-overview">${escapeHtml(r.Overview || 'No overview returned.')}</div>
            <button class="btn-sm btn-auto" onclick="selectRemoteMatch(${index})">✓ Apply &amp; Update Img + All Info</button>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    statusEl.className = 'status error';
    statusEl.textContent = `Search failed: ${err.message}`;
  }
}

async function selectRemoteMatch(index) {
  if (!currentModalItem || !currentSearchMatches[index]) return;
  const item = currentModalItem;
  const match = currentSearchMatches[index];
  const statusEl = document.getElementById('identifyStatus');

  statusEl.className = 'status';
  statusEl.textContent = `Applying "${match.Name || item.Name}" and refreshing all images & metadata...`;

  try {
    const cleanMatch = { ...match };
    const extraMeta = cleanMatch._extraWebMeta || null;
    delete cleanMatch._extraWebMeta;

    await applyMatchAndRefresh(item, cleanMatch);

    if (extraMeta) {
      await updateItemInfoHybrid(item.Id, {
        overview: extraMeta.overview || '',
        year: extraMeta.year || null,
        genres: extraMeta.genres || [],
        providerIds: cleanMatch.ProviderIds || {}
      }).catch(() => {});
      if (cleanMatch.ImageUrl) {
        await uploadImageUrlHybrid(item.Id, 'Primary', cleanMatch.ImageUrl).catch(() => {});
      }
    }

    closeIdentifyModal();
    await reloadSingleItemCard(item.Id);
    setItemStatus(item.Id, 'Matched! All images and metadata updated in Emby.', 'ok');
  } catch (err) {
    statusEl.className = 'status error';
    statusEl.textContent = `Apply failed: ${err.message}`;
  }
}

async function forceApplyIdsFromModal() {
  if (!currentModalItem) return;
  const item = currentModalItem;
  const name = document.getElementById('idSearchName').value.trim() || item.Name;
  const year = document.getElementById('idSearchYear').value.trim();
  const tmdbId = document.getElementById('idSearchTmdb').value.trim();
  const imdbId = document.getElementById('idSearchImdb').value.trim();
  const tvdbId = (document.getElementById('idSearchTvdb') && document.getElementById('idSearchTvdb').value.trim()) || '';
  const statusEl = document.getElementById('identifyStatus');

  const providerIds = {};
  if (tmdbId) providerIds.Tmdb = tmdbId;
  if (imdbId) providerIds.Imdb = imdbId;
  if (tvdbId) providerIds.Tvdb = tvdbId;

  if (Object.keys(providerIds).length === 0) {
    statusEl.className = 'status error';
    statusEl.textContent = 'Enter at least one TMDb, IMDb (e.g. tt1234567), or TVDb ID first.';
    return;
  }

  const payload = { Name: name, ProviderIds: providerIds };
  if (year) payload.ProductionYear = Number(year);

  statusEl.className = 'status';
  statusEl.textContent = 'Applying entered IDs and updating all images & metadata...';

  try {
    await applyMatchAndRefresh(item, payload);
    closeIdentifyModal();
    await reloadSingleItemCard(item.Id);
    setItemStatus(item.Id, 'IDs applied & all images/info refreshed in Emby!', 'ok');
  } catch (err) {
    statusEl.className = 'status error';
    statusEl.textContent = `Failed: ${err.message}`;
  }
}

function updateImageSearchLinks() {
  const rawQ = (document.getElementById('imgSearchQuery') && document.getElementById('imgSearchQuery').value.trim()) || '';
  const cleanTitle = rawQ
    .replace(/\b(?:poster|backdrop|wallpaper|web series|tv series|movie)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim() || rawQ;
  const links = {
    googleImagesLink: `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(rawQ)}`,
    bingImagesLink: `https://www.bing.com/images/search?q=${encodeURIComponent(rawQ)}`,
    ddgImagesLink: `https://duckduckgo.com/?iax=images&ia=images&q=${encodeURIComponent(rawQ)}`,
    yandexImagesLink: `https://yandex.com/images/search?text=${encodeURIComponent(rawQ)}`,
    imdbSearchLink: `https://www.imdb.com/find/?q=${encodeURIComponent(cleanTitle)}`,
    tmdbSearchLink: `https://www.themoviedb.org/search?query=${encodeURIComponent(cleanTitle)}`,
    tvdbSearchLink: `https://www.thetvdb.com/search?query=${encodeURIComponent(cleanTitle)}`
  };
  for (const [id, url] of Object.entries(links)) {
    const el = document.getElementById(id);
    if (el) el.href = url;
  }
}

function openImageModal(itemId) {
  const item = loadedItems.find(x => x.Id === itemId);
  if (!item) return;
  currentImageModalItem = item;
  const parsed = parseTitleAndYear(item.Name, item.ProductionYear, item.Path);
  const q = `${parsed.name} ${parsed.year || ''} ${parsed.hint || ''} ${item.Type === 'Movie' ? 'movie' : 'web series'} poster`.replace(/\s+/g, ' ').trim();
  document.getElementById('imageModalTitle').textContent = `Web Image Search & Upload: ${item.Name}`;
  document.getElementById('imgSearchQuery').value = q;
  document.getElementById('directImgUrl').value = '';
  document.getElementById('localImgFile').value = '';
  document.getElementById('imageResultsGrid').innerHTML = '';
  updateImageSearchLinks();
  document.getElementById('imageModal').classList.add('open');
  runWebImageSearch();
}

function closeImageModal() {
  modalImageBatchAbort = true;
  document.getElementById('imageModal').classList.remove('open');
  currentImageModalItem = null;
}

function stopModalImagesOneByOne() {
  modalImageBatchAbort = true;
  document.getElementById('stopModalImgsBtn').disabled = true;
}

async function tryAllModalImagesOneByOne() {
  if (!currentImageModalItem || !modalImageList.length || modalImageBatchRunning) return;
  const item = currentImageModalItem;
  const statusEl = document.getElementById('imageModalStatus');
  const tryBtn = document.getElementById('tryAllModalImgsBtn');
  const stopBtn = document.getElementById('stopModalImgsBtn');

  modalImageBatchRunning = true;
  modalImageBatchAbort = false;
  tryBtn.disabled = true;
  stopBtn.style.display = 'inline-block';
  stopBtn.disabled = false;

  let succeeded = false;
  for (let i = 0; i < modalImageList.length; i++) {
    if (modalImageBatchAbort || !currentImageModalItem) break;
    const card = document.getElementById(`modal-img-card-${i}`);
    if (card) card.className = 'img-card img-trying';
    statusEl.className = 'status';
    statusEl.textContent = `Trying image ${i + 1} / ${modalImageList.length} 1-by-1 (${modalImageList[i].source || 'Web'})...`;

    try {
      await uploadImageUrlHybrid(item.Id, 'Primary', modalImageList[i].url);
      if (card) card.className = 'img-card img-ok';
      await reloadSingleItemCard(item.Id, 600);
      setItemStatus(item.Id, `Poster uploaded (#${i + 1} from ${modalImageList[i].source || 'Web'})!`, 'ok');
      statusEl.textContent = `Success! Image #${i + 1} uploaded and saved to Emby.`;
      succeeded = true;
      break;
    } catch (err) {
      if (card) card.className = 'img-card img-fail';
      statusEl.textContent = `Image #${i + 1} failed (${err.message}), trying next...`;
    }
  }

  if (!succeeded && !modalImageBatchAbort) {
    statusEl.className = 'status error';
    statusEl.textContent = 'Tried all images 1-by-1, none succeeded. Try searching a different title or opening Google Images.';
  }

  modalImageBatchRunning = false;
  tryBtn.disabled = false;
  stopBtn.style.display = 'none';
}

async function runWebImageSearch() {
  const q = document.getElementById('imgSearchQuery').value.trim();
  const statusEl = document.getElementById('imageModalStatus');
  const gridEl = document.getElementById('imageResultsGrid');
  const tryBtn = document.getElementById('tryAllModalImgsBtn');
  if (!q) return;
  updateImageSearchLinks();

  modalImageList = [];
  if (tryBtn) tryBtn.style.display = 'none';
  statusEl.className = 'status';
  statusEl.textContent = `Searching ALL image sources (Emby, IMDb, TheTVDB, TVMaze, iTunes, Google/Web, Wikipedia) for "${q}"...`;
  gridEl.innerHTML = '';

  try {
    const itemId = currentImageModalItem ? currentImageModalItem.Id : '';
    const data = await searchImagesHybrid(q, itemId);
    const images = data.images || [];
    modalImageList = images;
    if (!images.length) {
      statusEl.textContent = backendAvailable
        ? 'No images found for this query. Try another search term, open Google/Bing/DuckDuckGo/Yandex/IMDb/TMDb/TheTVDB above, paste an Image URL, or upload a local file.'
        : 'No images found in Emby/TheTVDB/TVMaze/iTunes/Wikipedia (Global Mode). Click Google/Bing/DuckDuckGo/Yandex/IMDb/TMDb/TheTVDB above to copy an image URL, upload a local file, or run pc-local/helper-only.bat.';
      return;
    }
    if (tryBtn) tryBtn.style.display = 'inline-block';
    statusEl.textContent = `Found ${images.length} image(s) from all sources. Click "Set Poster" or use "Try All Images 1-by-1 (Auto)":`;
    gridEl.innerHTML = images.map((img, idx) => {
      const safeUrl = escapeHtml(img.url);
      const encoded = encodeURIComponent(img.url);
      const caption = img.title ? `<div class="img-source" title="${escapeHtml(img.title)}" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(img.title)}</div>` : '';
      return `
        <div class="img-card" id="modal-img-card-${idx}">
          <img src="${safeUrl}" alt="" loading="lazy" onerror="this.closest('.img-card').style.display='none'" />
          <div class="img-source">#${idx + 1} • ${escapeHtml(img.source || 'Web')}</div>
          ${caption}
          <button class="btn-sm btn-auto" onclick="uploadImageUrlToEmby(decodeURIComponent('${encoded}'), 'Primary')">⬆ Set Poster</button>
          <button class="btn-sm btn-refresh" onclick="uploadImageUrlToEmby(decodeURIComponent('${encoded}'), 'Backdrop')">⬆ Set Backdrop</button>
        </div>
      `;
    }).join('');
  } catch (err) {
    statusEl.className = 'status error';
    statusEl.textContent = `Image search failed: ${err.message}`;
  }
}

async function uploadImageUrlToEmby(imageUrl, imageType = 'Primary') {
  if (!currentImageModalItem) return;
  const url = (imageUrl || '').trim();
  const statusEl = document.getElementById('imageModalStatus');
  if (!url) {
    statusEl.className = 'status error';
    statusEl.textContent = 'Please provide a valid Image URL.';
    return;
  }

  statusEl.className = 'status';
  statusEl.textContent = `Downloading & uploading ${imageType} image to Emby...`;
  try {
    await uploadImageUrlHybrid(currentImageModalItem.Id, imageType, url);
    const itemId = currentImageModalItem.Id;
    await reloadSingleItemCard(itemId);
    setItemStatus(itemId, `${imageType} image uploaded to Emby!`, 'ok');
    statusEl.className = 'status';
    statusEl.textContent = `Success! ${imageType} image uploaded to Emby.`;
  } catch (err) {
    statusEl.className = 'status error';
    statusEl.textContent = `Upload failed: ${err.message}`;
  }
}

function uploadLocalFileToEmby(inputEl) {
  if (!currentImageModalItem || !inputEl.files || !inputEl.files[0]) return;
  const file = inputEl.files[0];
  const statusEl = document.getElementById('imageModalStatus');
  const reader = new FileReader();
  reader.onload = async () => {
    statusEl.className = 'status';
    statusEl.textContent = `Uploading "${file.name}" to Emby...`;
    try {
      await uploadLocalFileHybrid(currentImageModalItem.Id, 'Primary', reader.result, file.type || '');
      const itemId = currentImageModalItem.Id;
      await reloadSingleItemCard(itemId);
      setItemStatus(itemId, `Local poster "${file.name}" uploaded to Emby!`, 'ok');
      statusEl.textContent = `Success! "${file.name}" uploaded as Primary poster.`;
    } catch (err) {
      statusEl.className = 'status error';
      statusEl.textContent = `Upload failed: ${err.message}`;
    }
  };
  reader.readAsDataURL(file);
}

async function copyText(encodedPath, btn) {
  try {
    await navigator.clipboard.writeText(decodeURIComponent(encodedPath));
    const old = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.textContent = old; }, 1200);
  } catch {
    // Ignore clipboard errors if not allowed
  }
}
