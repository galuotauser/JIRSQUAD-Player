// Adapted from rootscripts/riff 0.8.2 (AGPL-3.0). See NOTICE.md.
const http = require('http');

const https = require('https');

const keepAliveHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 32,
  maxFreeSockets: 10,
  family: 4
});

const url = require('url');

const fs = require('fs');

const path = require('path');

const crypto = require('crypto');

const { spawn, execFile } = require("child_process");

const { StringDecoder } = require("string_decoder");

const os = require('os');

const PORT = 38472;

let ACTIVE_PORT = PORT;

const { DATA_DIR, CACHE_DIR, CUSTOM_LYRICS_DIR, LYRICS_DIR, THUMBNAILS_DIR, METADATA_PATH, LIBRARY_DIR, LIBRARY_PATH, ytDlpCommand, resolveDownloadDir, defaultDownloadDir, resolveBinary, clearBinaryCache, cookieJarHasYtLogin } = require('./platform');

const { normalizeSearch, tokenizeSearch } = require('./search-text');

const YT_COOKIES_FILE = path.join(DATA_DIR, 'yt-cookies.txt');

let ytCookieCache = { mtime: -1, valid: false };

function hasYtLoginCookies() {
  try {
    if (!fs.existsSync(YT_COOKIES_FILE)) {
      ytCookieCache = { mtime: -1, valid: false };
      return false;
    }
    const stat = fs.statSync(YT_COOKIES_FILE);
    if (stat.mtimeMs === ytCookieCache.mtime) return ytCookieCache.valid;
    const txt = fs.readFileSync(YT_COOKIES_FILE, 'utf8');
    const valid = cookieJarHasYtLogin(txt);
    ytCookieCache = { mtime: stat.mtimeMs, valid };
    return valid;
  } catch (_) {
    return false;
  }
}

function getYtAuthHeaders(origin = 'https://www.youtube.com') {
  try {
    if (!fs.existsSync(YT_COOKIES_FILE)) return null;
    const raw = fs.readFileSync(YT_COOKIES_FILE, 'utf8');
    const cookiePairs = [];
    let sapisid = '';
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split('\t');
      if (parts.length >= 7) {
        const domain = parts[0];
        const name = parts[5];
        const val = parts[6];
        if (domain.includes('youtube.com')) {
          cookiePairs.push(`${name}=${val}`);
          if (name === 'SAPISID' || (!sapisid && name === '__Secure-3PAPISID')) {
            sapisid = val;
          }
        }
      }
    }
    if (!sapisid || !cookiePairs.length) return null;
    const ts = Math.floor(Date.now() / 1000);
    const hash = crypto.createHash('sha1').update(`${ts} ${sapisid} ${origin}`).digest('hex');
    return {
      'Cookie': cookiePairs.join('; '),
      'Authorization': `SAPISIDHASH ${ts}_${hash}`,
      'Origin': origin,
      'X-Origin': origin,
      'X-Goog-AuthUser': '0'
    };
  } catch (_) {
    return null;
  }
}

const logger = require('./logger');

let serverActiveProxy = '';

const _nativeFetch = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;

function riffFetch(...args) {
  if (serverActiveProxy && typeof global.riffSessionFetch === 'function') {
    return global.riffSessionFetch(...args);
  }
  return _nativeFetch ? _nativeFetch(...args) : Promise.reject(new Error('fetch not available'));
}

const fetch = riffFetch;

function stripYoutubeTopic(artist) {
  if (!artist || typeof artist !== 'string') return artist || '';
  return artist.endsWith(' - Topic') ? artist.slice(0, -8).trim() : artist;
}

function boundMap(map, maxSize = 35) {
  if (!map) return;
  if (map instanceof Map) {
    while (map.size > maxSize) {
      const firstKey = map.keys().next().value;
      map.delete(firstKey);
    }
  } else if (typeof map === 'object') {
    const keys = Object.keys(map);
    if (keys.length > maxSize) {
      for (let i = 0; i < keys.length - maxSize; i++) {
        delete map[keys[i]];
      }
    }
  }
}

const SAFE_MEDIA_URL = /^https?:\/\//i;

function isSafeMediaUrl(value) {
  return typeof value === 'string' && SAFE_MEDIA_URL.test(value);
}

const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });

if (!fs.existsSync(CUSTOM_LYRICS_DIR)) fs.mkdirSync(CUSTOM_LYRICS_DIR, { recursive: true });

if (!fs.existsSync(LYRICS_DIR)) fs.mkdirSync(LYRICS_DIR, { recursive: true });

if (!fs.existsSync(THUMBNAILS_DIR)) fs.mkdirSync(THUMBNAILS_DIR, { recursive: true });

if (!fs.existsSync(LIBRARY_DIR)) fs.mkdirSync(LIBRARY_DIR, { recursive: true });

let trackMetadataIndex = {};

try {
  if (fs.existsSync(METADATA_PATH)) {
    trackMetadataIndex = JSON.parse(fs.readFileSync(METADATA_PATH, 'utf-8'));
  }
} catch (e) {
  trackMetadataIndex = {};
}

function metaKey(artist, title) {
  const a = typeof artist === 'string' ? artist.trim() : '';
  const t = typeof title === 'string' ? title.trim() : '';
  if (!a || !t) return '';
  return a + '\u0000' + t;
}

function matchMeta(a1, t1, a2, t2) {
  const k = metaKey(a1, t1);
  return Boolean(k && k === metaKey(a2, t2));
}

function getMetaCacheId(artist, title) {
  const key = metaKey(artist, title);
  if (!key) return '';
  return 'trk_' + crypto.createHash('sha1').update(key, 'utf8').digest('hex').slice(0, 12);
}

function saveTrackSource(artist, title, sourceData) {
  const key = metaKey(artist, title);
  if (!key || !sourceData) return;
  if (!trackMetadataIndex.__sources || typeof trackMetadataIndex.__sources !== 'object') {
    trackMetadataIndex.__sources = {};
  }
  trackMetadataIndex.__sources[key] = {
    ...(trackMetadataIndex.__sources[key] || {}),
    ...sourceData,
    artist: artist.trim(),
    title: title.trim(),
    updatedAt: Date.now()
  };
  try {
    fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8');
  } catch (_) {}
}

function getSavedTrackSource(artist, title) {
  const key = metaKey(artist, title);
  if (!key) return null;
  if (!trackMetadataIndex.__sources || typeof trackMetadataIndex.__sources !== 'object') return null;
  const direct = trackMetadataIndex.__sources[key];
  if (direct && matchMeta(direct.artist, direct.title, artist, title)) return direct;
  for (const val of Object.values(trackMetadataIndex.__sources)) {
    if (val && matchMeta(val.artist, val.title, artist, title)) return val;
  }
  return null;
}

let _audioLruRunning = false;

function saveTrackMetadata(cleanId, meta) {
  if (!cleanId) return;
  trackMetadataIndex[cleanId] = {
    ...(trackMetadataIndex[cleanId] || {}),
    ...meta,
    lastPlayed: Date.now()
  };
  try {
    fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8');
  } catch (e) {}
}

const CACHE_LIMIT_FILE = path.join(DATA_DIR, 'cache-limit.json');

const CACHE_LIMIT_ALLOWED_GB = [0, 1, 5, 10];

let configuredCacheLimitGb = 5;

function readConfiguredCacheLimitGb() {
  try {
    if (fs.existsSync(CACHE_LIMIT_FILE)) {
      const raw = JSON.parse(fs.readFileSync(CACHE_LIMIT_FILE, 'utf-8'));
      const v = Number(raw && raw.limitGb);
      if (CACHE_LIMIT_ALLOWED_GB.includes(v)) {
        configuredCacheLimitGb = v;
      }
    }
  } catch (_) {}
  return configuredCacheLimitGb;
}

readConfiguredCacheLimitGb();

async function enforceAudioCacheLruCap() {
  if (_audioLruRunning) return;
  _audioLruRunning = true;
  try {
    if (!CACHE_DIR || !fs.existsSync(CACHE_DIR)) return;
    const files = await fs.promises.readdir(CACHE_DIR);
    const audioExtRegex = /\.(opus|webm|m4a|mp3)$/i;
    const now = Date.now();
    const entries = [];
    let totalBytes = 0;
    const keptIds = new Set();

    for (const file of files) {
      const fullPath = path.join(CACHE_DIR, file);
      let stat;
      try { stat = await fs.promises.stat(fullPath); } catch (_) { continue; }
      if (!stat || !stat.isFile()) continue;
      if (file.includes('.temp.')) {
        if (now - stat.mtimeMs > 10 * 60 * 1000) {
          try { await fs.promises.unlink(fullPath); } catch (_) {}
        }
        continue;
      }
      if (!audioExtRegex.test(file)) continue;
      const cleanId = file.replace(audioExtRegex, '');
      const meta = (trackMetadataIndex[cleanId] && typeof trackMetadataIndex[cleanId] === 'object') ? trackMetadataIndex[cleanId] : {};
      const isProtected = cleanId.startsWith('tt_') || meta.platform === 'tiktok' || meta.isOffline === true || meta.pinned === true;
      if (isProtected) {
        keptIds.add(cleanId);
        continue;
      }
      const lastUsed = Math.max(Number(meta.lastPlayed) || 0, Number(stat.mtimeMs) || 0);
      totalBytes += stat.size;
      entries.push({ file, fullPath, cleanId, size: stat.size, lastUsed });
      keptIds.add(cleanId);
    }

    let metaDirty = false;
    const limitGb = readConfiguredCacheLimitGb();
    const effectiveMaxBytes = limitGb === 0 ? Infinity : limitGb * 1024 * 1024 * 1024;
    const effectiveTargetBytes = limitGb === 0 ? Infinity : Math.floor(effectiveMaxBytes * 0.9);
    if (Number.isFinite(effectiveMaxBytes) && totalBytes > effectiveMaxBytes) {
      entries.sort((a, b) => a.lastUsed - b.lastUsed);
      for (const item of entries) {
        if (totalBytes <= effectiveTargetBytes) break;
        try {
          await fs.promises.unlink(item.fullPath);
          totalBytes -= item.size;
          keptIds.delete(item.cleanId);
          if (trackMetadataIndex[item.cleanId]) {
            delete trackMetadataIndex[item.cleanId];
            metaDirty = true;
          }
          const thumbPath = path.join(THUMBNAILS_DIR, `${item.cleanId}.jpg`);
          if (fs.existsSync(thumbPath)) {
            try { await fs.promises.unlink(thumbPath); } catch (_) {}
          }
        } catch (_) {}
      }
    }

    try {
      if (THUMBNAILS_DIR && fs.existsSync(THUMBNAILS_DIR)) {
        const thumbFiles = await fs.promises.readdir(THUMBNAILS_DIR);
        if (thumbFiles.length > 250) {
          for (const tf of thumbFiles) {
            if (!tf.endsWith('.jpg')) continue;
            const tid = tf.slice(0, -4);
            if (!keptIds.has(tid)) {
              try { await fs.promises.unlink(path.join(THUMBNAILS_DIR, tf)); } catch (_) {}
            }
          }
        }
      }
    } catch (_) {}

    if (metaDirty) {
      try { fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8'); } catch (_) {}
    }
  } catch (_) {
  } finally {
    _audioLruRunning = false;
  }
}

let libraryIndex = {};

try {
  if (fs.existsSync(LIBRARY_PATH)) {
    libraryIndex = JSON.parse(fs.readFileSync(LIBRARY_PATH, 'utf-8'));
  }
} catch (e) {
  libraryIndex = {};
}

const streamUrlCache = new Map();

const streamInfoInflight = new Map();

const lyricsCache = new Map();

const scClientCache = new Map();

const downloadingSet = new Set();

const YT_DLP_CLIENTS = ['visionos,tv_embedded', 'default,android'];

const YT_PLAYER_CLIENTS = ['visionos', 'tv_embedded', 'default', 'android_vr', 'android'];

const YT_EXTRACTOR_ARGS = 'youtube:player_client=' + YT_PLAYER_CLIENTS.join(',');

const ytContentLengthByUrl = new Map();

function rememberYtContentLength(u, len) {
  const n = parseInt(len, 10);
  if (!u || !n) return;
  ytContentLengthByUrl.set(u, n);
  if (ytContentLengthByUrl.size > 300) ytContentLengthByUrl.delete(ytContentLengthByUrl.keys().next().value);
}

let _bgYtDlpActive = 0;

const _bgYtDlpQueue = [];

function bgYtDlp(fn) {
  return new Promise((resolve, reject) => {
    const run = () => {
      _bgYtDlpActive++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => {
        _bgYtDlpActive--;
        if (_bgYtDlpQueue.length > 0) _bgYtDlpQueue.shift()();
      });
    };
    if (_bgYtDlpActive < 1) { run(); } else { _bgYtDlpQueue.push(run); }
  });
}

function cleanTrackId(id) {
  return (id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

async function findCachedFile(trackId) {
  const cleanId = cleanTrackId(trackId);
  if (!cleanId) return null;
  const extensions = ['.opus', '.webm', '.m4a', '.mp3'];
  for (const ext of extensions) {
    const filePath = path.join(CACHE_DIR, `${cleanId}${ext}`);
    try {
      const stat = await fs.promises.stat(filePath);
      if (stat.size > 16000 || (cleanId.startsWith('tt_') && stat.size > 1000)) {
        const now = new Date();
        try {
          await fs.promises.utimes(filePath, now, now);
        } catch (e) {}
        return filePath;
      }
    } catch (e) {}
  }
  for (const ext of extensions) {
    const filePath = path.join(LIBRARY_DIR, `${cleanId}${ext}`);
    try {
      const stat = await fs.promises.stat(filePath);
      if (stat.size > 1000) {
        return filePath;
      }
    } catch (e) {}
  }
  return null;
}

function findCachedFileByMeta(title, artist) {
  if (!fs.existsSync(METADATA_PATH)) {
    trackMetadataIndex = {};
  }
  if (!metaKey(artist, title)) return null;
  const extensions = ['.opus', '.webm', '.m4a', '.mp3'];
  const metaCacheId = getMetaCacheId(artist, title);
  if (metaCacheId) {
    for (const ext of extensions) {
      const fp = path.join(CACHE_DIR, `${metaCacheId}${ext}`);
      try {
        if (fs.existsSync(fp) && fs.statSync(fp).size > 16000) return fp;
      } catch (_) {}
    }
  }
  const savedSrc = getSavedTrackSource(artist, title);
  if (savedSrc && savedSrc.resolvedId) {
    const cleanSaved = cleanTrackId(savedSrc.resolvedId);
    for (const ext of extensions) {
      const fp = path.join(CACHE_DIR, `${cleanSaved}${ext}`);
      try {
        if (fs.existsSync(fp) && fs.statSync(fp).size > 16000) return fp;
      } catch (_) {}
    }
  }
  for (const [cid, meta] of Object.entries(trackMetadataIndex)) {
    if (cid === '__sources' || !meta) continue;
    if (matchMeta(meta.artist, meta.title, artist, title)) {
      for (const ext of extensions) {
        const fp = path.join(CACHE_DIR, `${cid}${ext}`);
        try {
          if (fs.existsSync(fp) && fs.statSync(fp).size > 16000) return fp;
        } catch (_) {}
      }
    }
  }
  return null;
}

async function pruneDiskCache() {
  try {
    const files = await fs.promises.readdir(CACHE_DIR);
    const now = Date.now();
    for (const file of files) {
      const fullPath = path.join(CACHE_DIR, file);
      try {
        const stat = await fs.promises.stat(fullPath);
        if (file.includes('.temp.')) {
          if (now - stat.mtimeMs > 10 * 60 * 1000) {
            await fs.promises.unlink(fullPath);
          }
          continue;
        }
        if (stat.size < 1000) {
          await fs.promises.unlink(fullPath);
          continue;
        }
      } catch (e) {}
    }
  } catch (e) {
    console.warn('Prune cache error:', e);
  }
}

pruneDiskCache();

function parseDurationSeconds(str) {
  if (!str) return 0;
  const parts = str.split(':').map(Number);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function isSpamOrUnofficial(title, duration, channelName = '') {
  if (duration && (duration < 90 || duration > 420)) return true;

  const t = (title || '').toLowerCase();
  const c = (channelName || '').toLowerCase();
  const combined = `${t} ${c}`;

  const nonMusicWordPatterns = [
    /\blecture\b/i,
    /\btalk\b/i,
    /\bconversation\b/i,
    /\bin conversation\b/i,
    /\bacademy\b/i,
    /\bmasterclass\b/i,
    /\bdocumentary\b/i,
    /\bbehind the scenes\b/i,
    /\bmaking of\b/i,
    /\bexplained\b/i,
    /\bhistory of\b/i,
    /\bhow to\b/i,
    /\bnews\b/i,
    /\blive stream\b/i,
    /\blivestream\b/i,
    /\bfull concert\b/i,
    /\bfull set\b/i,
    /\blive at\b/i,
    /\bofficial video essay\b/i
  ];
  if (nonMusicWordPatterns.some(pat => pat.test(combined))) return true;

  const nonMusicPatterns = [
    /\bepisode\s*\d+/i,
    /\bseason\s*\d+/i,
    /\bs\d+e\d+\b/i,
    /\bep\s*\.?\s*\d+\b/i,
    /\bseries\b/i,
    /\btrailer\b/i,
    /\bteaser\b/i,
    /\bfull movie\b/i,
    /\bshort film\b/i,
    /\bpodcast\b/i,
    /\bgameplay\b/i,
    /\bwalkthrough\b/i,
    /\bplaythrough\b/i,
    /\breview\b/i,
    /\breaction\b/i,
    /\binterview\b/i,
    /\baudiobook\b/i,
    /\bvlog\b/i,
    /\bunboxing\b/i,
    /\btutorial\b/i,
    /\bparody\b/i
  ];
  if (nonMusicPatterns.some(pat => pat.test(combined))) return true;

  const badKeywords = [
    '1 hour', '2 hours', '10 hours', 'hour loop', 'hours loop',
    'full album', 'discography', 'ost compilation', 'soundtrack compilation',
    'playlist mix', 'dj set', 'type beat', 'slowed + reverb', 'slowed down',
    'sped up', 'bass boosted', 'nightcore', 'reaction to', 'reacting to'
  ];
  if (badKeywords.some(bad => combined.includes(bad))) return true;

  return false;
}

const YTM_CLIENT_VERSION = '1.20250101.01.00';

function normalizeSoundCloudUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  try {
    const dec = decodeURIComponent(rawUrl);
    const m = dec.match(/soundcloud:tracks:(\d+)/i);
    if (m && m[1]) return 'https://api.soundcloud.com/tracks/' + m[1];
  } catch (_) {}
  return rawUrl;
}

const GV_UA = {
  VISIONOS: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
  ANDROID_VR: 'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
  TV: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36',
  ANDROID: 'com.google.android.youtube/19.44.38 (Linux; U; Android 14; en_US; sdk_gphone64_x86_64 Build/UE1A.230829.036) gzip',
  ANDROID_TESTSUITE: 'com.google.android.youtube/1.9 (Linux; U; Android 11; en_US) gzip',
  WEB: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  IOS: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)'
};

function getUa(parsed) {
  const c = (parsed && parsed.searchParams ? parsed.searchParams.get('c') || '' : '').toUpperCase();
  if (c === 'VISIONOS') return GV_UA.VISIONOS;
  if (c === 'ANDROID_VR') return GV_UA.ANDROID_VR;
  if (c.startsWith('TVHTML5')) return GV_UA.TV;
  if (c === 'ANDROID_TESTSUITE') return GV_UA.ANDROID_TESTSUITE;
  if (c.startsWith('ANDROID')) return GV_UA.ANDROID;
  if (c === 'IOS') return GV_UA.IOS;
  if (c === 'WEB' || c === 'WEB_REMIX' || c === 'MWEB') return GV_UA.WEB;
  return GV_UA.VISIONOS;
}

const googleVideoUserAgent = getUa;

function isStrictYtVideoId(id) {
  const s = String(id || '').trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(s)) return false;
  if (/^\d{11}$/.test(s)) return false;
  if (/^(cand_|dz_|it_|sp_|ym_|alb_|local_|track_|dz-|it-|gn_|lfm_|mb_|ia_|tt_|vk_|trk_)/i.test(s)) return false;
  return true;
}

function extractYtIdFromAny(urlOrId) {
  const s = String(urlOrId || '').trim();
  if (!s) return '';
  if (isStrictYtVideoId(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|\/embed\/|\/v\/)([a-zA-Z0-9_-]{11})/);
  return (m && isStrictYtVideoId(m[1])) ? m[1] : '';
}

function isStreamCacheExpired(cached) {
  if (!cached || !cached.timestamp) return true;
  const rawUrl = cached.data && (cached.data.rawStreamUrl || cached.data.streamUrl);
  if (typeof rawUrl === 'string') {
    if (/(?:[?&]|%3F|%26)c(?:=|%3D)IOS(?:[&%]|$)/i.test(rawUrl)) return true;
    const m = rawUrl.match(/(?:[?&]|%3F|%26)expire(?:=|%3D)(\d+)/i);
    if (m && m[1]) {
      const expSec = parseInt(m[1], 10);
      if (Number.isFinite(expSec) && expSec > 0) {
        return Date.now() >= expSec * 1000;
      }
    }
  }
  return (Date.now() - cached.timestamp >= 7200000);
}

function verifyStreamPlayable(streamUrl, userAgent, redirectsLeft = 3) {
  return new Promise((resolve) => {
    if (!streamUrl || typeof streamUrl !== 'string') return resolve(false);
    if (streamUrl.includes('.m3u8')) return resolve(true);
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const parsed = new URL(streamUrl);
      const isGv = (parsed.hostname || '').toLowerCase().endsWith('googlevideo.com');
      const cParam = (parsed.searchParams.get('c') || '').toUpperCase();
      if (isGv && cParam === 'IOS') return done(false);
      const ua = userAgent || (isGv ? getUa(parsed) : GV_UA.WEB);
      if (serverActiveProxy) {
        riffFetch(streamUrl, {
          method: 'GET',
          headers: { 'Range': 'bytes=0-1023', 'User-Agent': ua, 'Accept': '*/*' },
          signal: AbortSignal.timeout(5000)
        }).then((r) => done(r.status === 200 || r.status === 206)).catch(() => done(false));
        return;
      }
      const isIpv6Stream = /ip=[^&]*(?:%3A|:)/i.test(streamUrl);
      const streamFamily = isIpv6Stream ? 6 : 4;
      const req = https.request(streamUrl, {
        method: 'GET',
        agent: isIpv6Stream ? undefined : keepAliveHttpsAgent,
        family: streamFamily,
        timeout: 5000,
        headers: {
          'Host': parsed.host,
          'Range': 'bytes=0-1023',
          'User-Agent': ua,
          'Accept': '*/*',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, streamUrl).toString();
          return verifyStreamPlayable(nextUrl, ua, redirectsLeft - 1).then(done);
        }
        if (res.statusCode === 200 || res.statusCode === 206) {
          res.destroy();
          return done(true);
        }
        res.destroy();
        return done(false);
      });
      req.on('timeout', () => { req.destroy(); done(false); });
      req.on('error', () => done(false));
      req.end();
    } catch (_) {
      done(false);
    }
  });
}

let cachedYtVisitorData = '';

let cachedYtVisitorTs = 0;

let ytVisitorInflight = null;

async function getYtVisitorData(force = false) {
  if (!force && cachedYtVisitorData && (Date.now() - cachedYtVisitorTs < 25 * 60 * 1000)) return cachedYtVisitorData;
  if (ytVisitorInflight) return ytVisitorInflight;
  ytVisitorInflight = (async () => {
    const urls = [
      'https://www.youtube.com/watch?bpctr=9999999999&has_verified=1&v=dQw4w9WgXcQ',
      'https://www.youtube.com/'
    ];
    for (const u of urls) {
      try {
        const r = await fetch(u, {
          headers: {
            'User-Agent': GV_UA.WEB,
            'Accept-Language': 'en-US,en;q=0.9'
          },
          signal: AbortSignal.timeout(5000)
        });
        if (r.ok) {
          const txt = await r.text();
          const m = txt.match(/"visitorData"\s*:\s*"([^"]{80,})"/);
          if (m && m[1]) {
            cachedYtVisitorData = m[1];
            cachedYtVisitorTs = Date.now();
            return cachedYtVisitorData;
          }
        }
      } catch (_) {}
    }
    return cachedYtVisitorData;
  })().finally(() => { ytVisitorInflight = null; });
  return ytVisitorInflight;
}

const VIS_CLIENT = {
  clientId: '101',
  clientName: 'VISIONOS',
  clientVersion: '1.02',
  deviceMake: 'Apple',
  deviceModel: 'RealityDevice17,1',
  userAgent: GV_UA.VISIONOS,
  osName: 'visionOS',
  osVersion: '26.5.23O471'
};

const VR_CLIENT = {
  clientId: '28',
  clientName: 'ANDROID_VR',
  clientVersion: '1.61.48',
  deviceMake: 'Oculus',
  deviceModel: 'Quest 3',
  androidSdkVersion: 32,
  userAgent: GV_UA.ANDROID_VR,
  osName: 'Android',
  osVersion: '12L'
};

const TV_EMB_CLIENT = {
  clientId: '85',
  clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
  clientVersion: '2.0',
  userAgent: GV_UA.TV,
  embedded: true
};

async function getVr(videoId, quality = 'medium') {
  const vid = extractYtIdFromAny(videoId);
  if (!vid) return null;
  let vd = await getYtVisitorData(false);

  const extractAudio = (data) => {
    if (data.playabilityStatus && data.playabilityStatus.status !== 'OK') {
      throw new Error('playability: ' + (data.playabilityStatus.status || 'UNPLAYABLE') + ' ' + (data.playabilityStatus.reason || ''));
    }
    const adaptive = (data.streamingData && data.streamingData.adaptiveFormats) || [];
    const muxed = (data.streamingData && data.streamingData.formats) || [];
    const allFormats = [...adaptive, ...muxed];
    const audioFormats = allFormats.filter(f => f && f.url && !f.signatureCipher && !f.cipher && typeof f.mimeType === 'string' && f.mimeType.startsWith('audio/'));
    if (audioFormats.length > 0) {
      let pool = audioFormats;
      if (quality === 'low') {
        pool.sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0));
      } else if (quality === 'high' || quality === 'max') {
        pool.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      } else {
        const m4a = audioFormats.filter(f => f.mimeType.includes('mp4') || f.mimeType.includes('m4a'));
        const webm = audioFormats.filter(f => f.mimeType.includes('webm') || f.mimeType.includes('opus'));
        pool = m4a.length > 0 ? m4a : webm.length > 0 ? webm : audioFormats;
        pool.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      }
      if (pool[0].contentLength) rememberYtContentLength(pool[0].url, pool[0].contentLength);
      return pool[0].url;
    }
    const itag18 = muxed.find(f => f && f.itag === 18 && f.url && !f.signatureCipher && !f.cipher);
    if (itag18) {
      if (itag18.contentLength) rememberYtContentLength(itag18.url, itag18.contentLength);
      return itag18.url;
    }
    throw new Error('no audio formats');
  };

  const queryClient = async (c, curVd) => {
    const clientPayload = {
      clientName: c.clientName,
      clientVersion: c.clientVersion,
      userAgent: c.userAgent,
      hl: 'en',
      gl: 'US'
    };
    if (curVd && !c.extraHeaders) clientPayload.visitorData = curVd;
    if (c.deviceMake) clientPayload.deviceMake = c.deviceMake;
    if (c.deviceModel) clientPayload.deviceModel = c.deviceModel;
    if (c.androidSdkVersion) clientPayload.androidSdkVersion = c.androidSdkVersion;
    if (c.osName) clientPayload.osName = c.osName;
    if (c.osVersion) clientPayload.osVersion = c.osVersion;

    const ctx = { client: clientPayload };
    if (c.embedded) ctx.thirdParty = { embedUrl: 'https://www.youtube.com/' };

    const bodyPayload = JSON.stringify({
      videoId: vid,
      context: ctx,
      contentCheckOk: true,
      racyCheckOk: true
    });

    const reqHeaders = Object.assign({
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyPayload),
      'User-Agent': c.userAgent,
      'X-Goog-Api-Format-Version': '2'
    }, c.clientId ? {
      'X-YouTube-Client-Name': c.clientId,
      'X-YouTube-Client-Version': c.clientVersion
    } : {}, c.extraHeaders || (curVd ? { 'X-Goog-Visitor-Id': curVd } : {}));

    if (serverActiveProxy) {
      const targetUrl = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
      const fetchOpts = { method: 'POST', headers: reqHeaders, body: bodyPayload };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        fetchOpts.signal = AbortSignal.timeout(3500);
      }
      const res = await riffFetch(targetUrl, fetchOpts);
      if (!res.ok) throw new Error('status ' + res.status);
      const data = await res.json();
      const chosenUrl = extractAudio(data);
      const ok = await verifyStreamPlayable(chosenUrl, c.userAgent);
      if (!ok) throw new Error(c.clientName + ' 403');
      return chosenUrl;
    }

    return new Promise((resolve, reject) => {
      const req = https.request({
        hostname: 'www.youtube.com',
        path: '/youtubei/v1/player?prettyPrint=false',
        method: 'POST',
        timeout: 2500,
        headers: reqHeaders
      }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { raw += chunk; });
        res.on('end', async () => {
          if (res.statusCode !== 200) return reject(new Error('status ' + res.statusCode));
          try {
            const data = JSON.parse(raw);
            const chosenUrl = extractAudio(data);
            const ok = await verifyStreamPlayable(chosenUrl, c.userAgent);
            if (!ok) return reject(new Error(c.clientName + ' 403'));
            resolve(chosenUrl);
          } catch (e) {
            reject(e);
          }
        });
      });
      req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
      req.on('error', reject);
      req.write(bodyPayload);
      req.end();
    });
  };

  let ageGate = false;
  try {
    const u = await queryClient(VIS_CLIENT, vd);
    if (u) return u;
  } catch (e) {
    const msg = String(e && e.message || '');
    if (/age/i.test(msg)) {
      ageGate = true;
    } else if (/not a bot|LOGIN_REQUIRED/i.test(msg)) {
      vd = await getYtVisitorData(true);
      try {
        const u2 = await queryClient(VIS_CLIENT, vd);
        if (u2) return u2;
      } catch (_) {}
    }
  }

  const authHeaders = getYtAuthHeaders('https://www.youtube.com');
  if (authHeaders) {
    try {
      const u = await queryClient({
        clientId: '7',
        clientName: 'TVHTML5',
        clientVersion: '7.20250312.16.00',
        userAgent: GV_UA.TV,
        extraHeaders: authHeaders
      }, '');
      if (u) return u;
    } catch (_) {}
  }

  for (const c of (ageGate ? [TV_EMB_CLIENT, VR_CLIENT] : [VR_CLIENT, TV_EMB_CLIENT])) {
    try {
      const u = await queryClient(c, vd);
      if (u) return u;
    } catch (_) {}
  }
  return null;
}

async function resolveScTranscodingServer(trackObj, cid) {
  if (!trackObj || !trackObj.media || !Array.isArray(trackObj.media.transcodings)) return null;
  const list = trackObj.media.transcodings.filter(t => !t.snipped);
  const prog = list.find(t => t.format && t.format.protocol === 'progressive');
  const hls = list.find(t => t.format && t.format.protocol === 'hls' && !/encrypted/i.test(t.format.mime_type || ''));
  const chosen = prog || hls || list[0];
  if (!chosen || !chosen.url || chosen.snipped === true) return null;
  const sep = chosen.url.includes('?') ? '&' : '?';
  const auth = trackObj.track_authorization ? `&track_authorization=${encodeURIComponent(trackObj.track_authorization)}` : '';
  const res = await fetch(`${chosen.url}${sep}client_id=${cid}${auth}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) return null;
  const j = await res.json();
  const u = (j && j.url) ? j.url : null;
  if (!u || u.includes('/preview/') || u.includes('cf-preview-media')) return null;
  return u;
}

let serverScClientId = 'tHVbSbDP4TaoMbPppngv6Tdry83vNbMQ';

let serverScClientIdTs = 0;

async function refreshSoundCloudClientId(force = false) {
  if (!force && serverScClientId && (Date.now() - serverScClientIdTs < 30 * 60 * 1000)) {
    return serverScClientId;
  }
  try {
    const html = await fetch('https://soundcloud.com', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' }
    }).then(r => r.text());
    const scripts = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(m => m[1]);
    for (let i = scripts.length - 1; i >= Math.max(0, scripts.length - 5); i--) {
      try {
        const js = await fetch(scripts[i]).then(r => r.text());
        const m = js.match(/client_id\s*[:=]\s*["']([a-zA-Z0-9]{32})["']/);
        if (m && m[1]) {
          serverScClientId = m[1];
          serverScClientIdTs = Date.now();
          scClientCache.set('clientId', serverScClientId);
          boundMap(scClientCache, 35);
          return serverScClientId;
        }
      } catch (_) {}
    }
  } catch (_) {}
  return serverScClientId;
}

const refreshServerScClientId = () => refreshSoundCloudClientId(true);

const scStreamMetaByUrl = new Map();

function rememberScStreamMeta(streamUrl, tObj) {
  if (!streamUrl || !tObj) return;
  const rawThumb = tObj.artwork_url || (tObj.user && tObj.user.avatar_url) || '';
  const thumbnail = rawThumb ? rawThumb.replace('-large', '-t500x500') : '';
  scStreamMetaByUrl.set(streamUrl, {
    id: String(tObj.id || ''),
    title: tObj.title || '',
    artist: (tObj.user && (tObj.user.username || tObj.user.name)) || (tObj.publisher_metadata && tObj.publisher_metadata.artist) || '',
    thumbnail: thumbnail || rawThumb,
    url: normalizeSoundCloudUrl(tObj.permalink_url || (tObj.id ? `https://api.soundcloud.com/tracks/${tObj.id}` : '')),
    platform: 'soundcloud'
  });
  boundMap(scStreamMetaByUrl, 100);
}

async function fetchDirectSoundCloudStreamServer(scUrlOrId, queryFallback) {
  let cid = await refreshSoundCloudClientId(false);
  const norm = normalizeSoundCloudUrl(scUrlOrId || '');
  const idMatch = String(norm).match(/(?:tracks\/|^)(\d{6,})/i);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (idMatch && idMatch[1]) {
        const r = await fetch(`https://api-v2.soundcloud.com/tracks/${idMatch[1]}?client_id=${cid}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (r.status === 401 || r.status === 403) { cid = await refreshServerScClientId(); continue; }
        if (r.ok) {
          const tObj = await r.json();
          const u = await resolveScTranscodingServer(tObj, cid);
          if (u && !u.includes('/preview/') && !u.includes('cf-preview-media')) {
            rememberScStreamMeta(u, tObj);
            return u;
          }
        }
      }
      if (norm && /^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/[^/]+\/[^/?#]+/i.test(norm)) {
        const resv = await fetch(`https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(norm)}&client_id=${cid}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (resv.status === 401 || resv.status === 403) { cid = await refreshServerScClientId(); continue; }
        if (resv.ok) {
          const tObj = await resv.json();
          const u = await resolveScTranscodingServer(tObj, cid);
          if (u && !u.includes('/preview/') && !u.includes('cf-preview-media')) {
            rememberScStreamMeta(u, tObj);
            return u;
          }
        }
      }
      if (queryFallback) {
        const sr = await fetch(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(queryFallback)}&limit=5&client_id=${cid}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (sr.status === 401 || sr.status === 403) { cid = await refreshServerScClientId(); continue; }
        if (sr.ok) {
          const sj = await sr.json();
          const col = (sj && Array.isArray(sj.collection)) ? sj.collection : [];
          const pick = col.find(t => t.policy !== 'SNIP' && t.duration > 30000 && !t.snipped) || col[0];
          if (pick) {
            const u = await resolveScTranscodingServer(pick, cid);
            if (u && !u.includes('/preview/') && !u.includes('cf-preview-media')) {
              rememberScStreamMeta(u, pick);
              return u;
            }
          }
        }
      }
      break;
    } catch (_) {}
  }
  return null;
}

async function httpGetJson(url, timeoutMs = 6000, extraHeaders = {}) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(url);
      const mod = parsed.protocol === 'http:' ? http : https;
      const headers = Object.assign({ 'User-Agent': 'Riff' }, extraHeaders);
      const req = mod.get(url, { family: 4, headers, timeout: timeoutMs }, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return resolve(null);
        }
        let data = '';
        let bytesRead = 0;
        res.on('data', chunk => {
          bytesRead += chunk.length;
          if (bytesRead > 1024 * 1024) {
            res.destroy();
            return resolve(null);
          }
          data += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (_) {
            resolve(null);
          }
        });
      });
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
      req.on('error', () => {
        resolve(null);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

function isTextExplicit(text) {
  if (!text) return false;
  return /\bexplicit\b|\[e\]|\(e\)|\[explicit\]|\(explicit\)|\b18\+\b|\[18\+\]|\(18\+\)|\b\+18\b|\[\+18\]|\(\+18\)|\buncensored\b|\[uncensored\]|\(uncensored\)|\bdirty\b|\[dirty\]|\(dirty\)|без\s+цензуры|нецензурн|\bмат\b/i.test(text) || (typeof isLyricsExplicit === 'function' && isLyricsExplicit(text));
}

function directYoutubeSearch(query, isMusic = false, limit = 40) {
  const filterSpam = !!isMusic;
  return new Promise((resolve) => {
    const bodyPayload = JSON.stringify({
      context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en', gl: 'US' } },
      query
    });

    const req = https.request({
      hostname: 'www.youtube.com',
      path: '/youtubei/v1/search?prettyPrint=false',
      method: 'POST',
      agent: keepAliveHttpsAgent,
      family: 4,
      timeout: 8000,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyPayload),
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    }, (res) => {
      let raw = '';
      const dec = new StringDecoder('utf8');
      res.on('data', chunk => { raw += dec.write(chunk); });
      res.on('end', async () => {
        try {
          const json = JSON.parse(raw);
          const contents = json.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ||
                           json.contents?.sectionListRenderer?.contents || [];
          const tracks = [];

          searchLoop:
          for (const section of contents) {
            const items = section.itemSectionRenderer?.contents || [];
            for (const item of items) {
              if (tracks.length >= limit) break searchLoop;
              const v = item.videoRenderer;
              if (v && v.videoId) {
                const vidId = v.videoId;
                const title = (v.title?.runs?.[0]?.text || 'untitled');
                const ownerName = v.ownerText?.runs?.[0]?.text || v.longBylineText?.runs?.[0]?.text || v.shortBylineText?.runs?.[0]?.text || '';
                if (!item.uploader && !item.channel && !item.artist && ownerName) {
                  item.artist = ownerName;
                }
                const artist = stripYoutubeTopic(item.uploader || item.channel || item.artist || 'Unknown Artist');
                const durStr = v.lengthText?.simpleText || '0:00';
                const durSec = parseDurationSeconds(durStr);
                const thumbs = v.thumbnail?.thumbnails || [];
                const thumbnail = thumbs.length > 0 ? thumbs[thumbs.length - 1].url : '';

                if (filterSpam && isSpamOrUnofficial(title, durSec, artist)) {
                  continue;
                }

                const isCached = await findCachedFile(vidId);
                const isExplicit = Boolean(
                  (v.badges && v.badges.some(b => {
                    const mb = b.metadataBadgeRenderer;
                    return mb && (/explicit|18\+/i.test(mb.label || '') || /explicit/i.test(mb.style || '') || /explicit/i.test(mb.accessibilityData?.label || ''));
                  })) || isTextExplicit(title)
                );

                tracks.push({
                  id: vidId,
                  title: title,
                  artist: artist,
                  duration: durSec,
                  thumbnail: thumbnail,
                  url: `https://www.youtube.com/watch?v=${vidId}`,
                  platform: 'youtube',
                  isCached: !!isCached,
                  isExplicit: isExplicit
                });
              }
            }
          }
          resolve(tracks);
        } catch (e) {
          resolve([]);
        }
      });
    });

    req.on('error', () => resolve([]));
    req.on('timeout', () => { req.destroy(); resolve([]); });
    req.write(bodyPayload);
    req.end();
  });
}

function executeYtDlp(args, timeoutMs = 15000, opts = {}) {
  return new Promise((resolve, reject) => {
    const cleanEnv = Object.assign({}, process.env);
    {
      const home = os.homedir();
      const extra = ['/usr/bin', '/usr/local/bin', path.join(home, '.local/bin'), path.join(home, '.deno/bin'), '/opt/homebrew/bin'];
      const cur = (cleanEnv.PATH || '').split(path.delimiter).filter(Boolean);
      for (const d of extra) if (!cur.includes(d)) cur.push(d);
      cleanEnv.PATH = cur.join(path.delimiter);
    }
    let finalArgs = Array.isArray(args) ? [...args] : [];
    const prependFlags = [];
    let cookieJarPath = null;
    const cleanupCookieJar = () => {
      if (!cookieJarPath) return;
      const p = cookieJarPath;
      cookieJarPath = null;
      try { fs.unlinkSync(p); } catch (_) {}
    };
    if (!finalArgs.includes('--force-ipv4')) prependFlags.push('--force-ipv4');
    prependFlags.push('--ignore-config', '--no-geo-bypass');
    if (!opts.noCookies && hasYtLoginCookies() && !finalArgs.includes('--cookies')) {
      try {
        cookieJarPath = path.join(DATA_DIR, `.yt-cookies-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
        fs.copyFileSync(YT_COOKIES_FILE, cookieJarPath);
        prependFlags.push('--cookies', cookieJarPath);
      } catch (_) {
        prependFlags.push('--cookies', YT_COOKIES_FILE);
      }
    }
    if (prependFlags.length > 0) {
      finalArgs.unshift(...prependFlags);
    }
    const hasProxy = finalArgs.some(a => typeof a === 'string' && (a === '--proxy' || a.startsWith('--proxy=')));
    if (!hasProxy) {
      if (serverActiveProxy && typeof serverActiveProxy === 'string' && serverActiveProxy.trim()) {
        finalArgs.unshift('--proxy', serverActiveProxy.trim());
      } else {
        delete cleanEnv.HTTP_PROXY;
        delete cleanEnv.HTTPS_PROXY;
        delete cleanEnv.ALL_PROXY;
        delete cleanEnv.http_proxy;
        delete cleanEnv.https_proxy;
        delete cleanEnv.all_proxy;
      }
    }
    let cmd;
    try {
      cmd = ytDlpCommand(finalArgs);
    } catch (cmdErr) {
      cleanupCookieJar();
      return reject(cmdErr);
    }
    const YTDLP_PATH = cmd.bin;
    const proc = spawn(YTDLP_PATH, cmd.args, { windowsHide: true, env: cleanEnv });
    if (opts && typeof opts.onChild === 'function') {
      try { opts.onChild(proc); } catch (_) {}
    }
    let stdout = '';
    let stderr = '';
    const outDecoder = new StringDecoder('utf8');
    const errDecoder = new StringDecoder('utf8');
    let timer = null;

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch (e) {}
        cleanupCookieJar();
        reject(new Error(`yt-dlp timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    }

    proc.stdout.on('data', (d) => { stdout += outDecoder.write(d); });
    proc.stderr.on('data', (d) => { stderr += errDecoder.write(d); });

    proc.on('close', (code) => {
      cleanupCookieJar();
      if (timer) clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
      } else {
        const firstArgs = (args || []).slice(0, 3).join(' ');
        const errSnippet = String(stderr || `code ${code}`).slice(0, 300);
        const isWarn = !stderr || /not available|unavailable|private video|timed out/i.test(errSnippet);
        if (!opts.quiet) {
          try { logger.log(isWarn ? 'warn' : 'error', `yt-dlp failed: ${firstArgs} - ${errSnippet}`); } catch (_) {}
        }
        reject(new Error(stderr || `yt-dlp exited with code ${code}`));
      }
    });

    proc.on('error', (err) => {
      cleanupCookieJar();
      if (timer) clearTimeout(timer);
      const firstArgs = (args || []).slice(0, 3).join(' ');
      const errSnippet = String(err && err.message ? err.message : err).slice(0, 300);
      try { logger.log('error', `yt-dlp spawn error: ${firstArgs} - ${errSnippet}`); } catch (_) {}
      if (err && err.code === 'ENOENT' && !opts.retried) {
        clearBinaryCache();
        try {
          resolveBinary('yt-dlp');
        } catch (_) {}
        return executeYtDlp(args, timeoutMs, Object.assign({}, opts, { retried: true })).then(resolve, reject);
      }
      reject(err);
    });
  });
}

async function cacheThumbnailToDisk(cleanId, thumbnailUrl) {
  if (!cleanId || !thumbnailUrl || !thumbnailUrl.startsWith('http')) return null;
  const destPath = path.join(THUMBNAILS_DIR, `${cleanId}.jpg`);
  if (fs.existsSync(destPath)) return destPath;
  try {
    const res = await fetch(thumbnailUrl);
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > 500) {
      await fs.promises.writeFile(destPath, buffer);
      return destPath;
    }
  } catch (e) {}
  return null;
}

async function cacheResolvedStreamToDisk(rawStreamUrl, primaryCleanId, secondaryCleanId, platform, meta = {}) {
  const metaCacheId = getMetaCacheId(meta.artist, meta.title);
  const ids = Array.from(new Set([cleanTrackId(primaryCleanId), cleanTrackId(secondaryCleanId), metaCacheId].filter(Boolean)));
  if (!ids.length || !rawStreamUrl) return;
  const mainId = ids[0];
  for (const cid of ids) {
    if (downloadingSet.has(cid) || await findCachedFile(cid)) return;
  }
  downloadingSet.add(mainId);

  const isHls = rawStreamUrl.includes('.m3u8');
  const ext = isHls ? '.m4a'
            : ((rawStreamUrl.includes('mime=audio%2Fwebm') || rawStreamUrl.includes('mime=audio/webm')) ? '.webm'
            : (rawStreamUrl.includes('.mp3') ? '.mp3' : '.m4a'));
  const tempPath = path.join(CACHE_DIR, `${mainId}.temp${ext}`);
  const finalPath = path.join(CACHE_DIR, `${mainId}${ext}`);

  if (meta.thumbnail) {
    cacheThumbnailToDisk(mainId, meta.thumbnail).catch(() => {});
  }

  try {
    if (isHls) {
      const ffmpegBin = resolveBinary('ffmpeg');
      if (!ffmpegBin) throw new Error('ffmpeg unavailable for HLS cache');
      await new Promise((resolve, reject) => {
        const proc = spawn(ffmpegBin, ['-y', '-i', rawStreamUrl, '-vn', '-c:a', 'aac', '-b:a', '192k', tempPath], { windowsHide: true });
        const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} reject(new Error('ffmpeg hls timeout')); }, 120000);
        proc.on('close', code => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error('ffmpeg exit ' + code));
        });
        proc.on('error', err => { clearTimeout(timer); reject(err); });
      });
      const stat = await fs.promises.stat(tempPath);
      if (stat.size > 16000) {
        await fs.promises.rename(tempPath, finalPath);
        saveTrackMetadata(mainId, {
          id: mainId,
          title: meta.title || '',
          artist: meta.artist || '',
          duration: meta.duration || 0,
          thumbnail: meta.thumbnail || '',
          platform: platform || 'soundcloud',
          sourceMeta: meta.sourceMeta || null,
          isAutoCache: true,
          fileSize: stat.size
        });
        enforceAudioCacheLruCap().catch(() => {});
      } else {
        try { await fs.promises.unlink(tempPath); } catch (_) {}
      }
      return;
    }

    let parsed;
    try { parsed = new URL(rawStreamUrl); } catch (_) { downloadingSet.delete(mainId); return; }
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
    if (parsed.hostname.endsWith('googlevideo.com')) {
      headers['User-Agent'] = googleVideoUserAgent(parsed);
      headers['Range'] = 'bytes=0-';
    }
    const resp = await fetch(rawStreamUrl, { headers, signal: AbortSignal.timeout(45000) });
    if (!resp.ok || !resp.body) throw new Error('HTTP ' + resp.status);
    const arrayBuf = await resp.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length > 16000) {
      await fs.promises.writeFile(tempPath, buf);
      await fs.promises.rename(tempPath, finalPath);
      saveTrackMetadata(mainId, {
        id: mainId,
        title: meta.title || '',
        artist: meta.artist || '',
        duration: meta.duration || 0,
        thumbnail: meta.thumbnail || '',
        platform: platform || 'ytmusic',
        sourceMeta: meta.sourceMeta || null,
        isAutoCache: true,
        fileSize: buf.length
      });
      enforceAudioCacheLruCap().catch(() => {});
    }
  } catch (_) {
    try { if (fs.existsSync(tempPath)) await fs.promises.unlink(tempPath); } catch (_) {}
    downloadingSet.delete(mainId);
    const ytVid = [secondaryCleanId, primaryCleanId].find(x => /^[a-zA-Z0-9_-]{11}$/.test(String(x || '').trim()));
    if (ytVid) {
      downloadTrackToDisk('https://www.youtube.com/watch?v=' + ytVid, primaryCleanId || ytVid, platform, meta).catch(() => {});
    }
  } finally {
    downloadingSet.delete(mainId);
  }
}

async function downloadTrackToDisk(trackUrl, trackId, platform, meta = {}) {
  const cleanId = cleanTrackId(trackId);
  if (downloadingSet.has(cleanId) || await findCachedFile(cleanId)) return;
  downloadingSet.add(cleanId);

  const tempBase = path.join(CACHE_DIR, `${cleanId}.temp`);

  const args = [
    '--no-config',
    '--no-playlist',
    '--no-check-certificates',
    '--no-warnings',
    '-x',
    '--audio-format', 'best',
    '-o', `${tempBase}.%(ext)s`
  ];

  if (platform === 'youtube') {
    args.push('--extractor-args', YT_EXTRACTOR_ARGS);
  }

  args.push(trackUrl);

  if (meta.thumbnail) {
    cacheThumbnailToDisk(cleanId, meta.thumbnail).catch(() => {});
  }

  let cmd;
  try { cmd = ytDlpCommand(args); } catch (e) { downloadingSet.delete(cleanId); try { logger.error('Download command error: ' + (meta.title || trackId), e); } catch (_) {} return; }

  bgYtDlp(() => new Promise((done) => {
    const proc = spawn(cmd.bin, cmd.args, { windowsHide: true });
    let downloadTimer = null;
    if (DOWNLOAD_TIMEOUT_MS > 0) {
      downloadTimer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch (e) {}
      }, DOWNLOAD_TIMEOUT_MS);
    }
    let downloadStderr = '';
    if (proc.stdout) proc.stdout.resume();
    if (proc.stderr) proc.stderr.on('data', (d) => { downloadStderr += d.toString(); });
    proc.on('close', async (code) => {
      if (downloadTimer) clearTimeout(downloadTimer);
      downloadingSet.delete(cleanId);
      if (code !== 0 && downloadStderr) console.error('download failed:', downloadStderr.slice(0, 500));
      if (code === 0) {
        try {
          const files = await fs.promises.readdir(CACHE_DIR);
          const tempFile = files.map(f => path.join(CACHE_DIR, f)).find(f => f.startsWith(tempBase + '.') && !f.endsWith('.part'));
          if (tempFile) {
            const stat = await fs.promises.stat(tempFile);
            if (stat.size > 60000) {
              const ext = path.extname(tempFile);
              const outputPath = path.join(CACHE_DIR, `${cleanId}${ext}`);
              await fs.promises.rename(tempFile, outputPath);
              const isProtectedDl = cleanId.startsWith('tt_') || platform === 'tiktok';
              saveTrackMetadata(cleanId, {
                id: trackId,
                title: meta.title || '',
                artist: meta.artist || '',
                duration: meta.duration || 0,
                thumbnail: meta.thumbnail || '',
                platform: platform || 'youtube',
                isAutoCache: !isProtectedDl,
                fileSize: stat.size
              });
              if (!isProtectedDl) {
                enforceAudioCacheLruCap().catch(() => {});
              }
            } else {
              try { await fs.promises.unlink(tempFile); } catch (e) {}
            }
          }
        } catch (e) {}
      } else {
        try { logger.error('Download failure: ' + (meta.title || trackId) + ' (exit code ' + code + ')'); } catch (_) {}
        try {
          const files = await fs.promises.readdir(CACHE_DIR);
          for (const f of files) {
            if (f.startsWith(`${cleanId}.temp`)) {
              try { await fs.promises.unlink(path.join(CACHE_DIR, f)); } catch (e) {}
            }
          }
        } catch (e) {}
      }
      done();
    });
    proc.on('error', (err) => {
      if (downloadTimer) clearTimeout(downloadTimer);
      downloadingSet.delete(cleanId);
      try { logger.error('Download spawn error: ' + (meta.title || trackId), err); } catch (_) {}
      done();
    });
  })).catch(() => { downloadingSet.delete(cleanId); });
}

const YTM_SONGS_PARAMS = 'EgWKAQIIAWoMEA4QChADEAQQCRAF';

async function ytmSearchRequest(query, params = YTM_SONGS_PARAMS, attempt = 0, timeoutMs = 10000, maxRetries = 2) {
  const reqBody = {
    context: { client: { clientName: 'WEB_REMIX', clientVersion: YTM_CLIENT_VERSION, hl: 'en', gl: 'US' } },
    query
  };
  if (params) reqBody.params = params;
  const body = JSON.stringify(reqBody);

  if (typeof global.riffSessionFetch === 'function') {
    return global.riffSessionFetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'https://music.youtube.com',
        'Referer': 'https://music.youtube.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      },
      body,
      signal: AbortSignal.timeout(timeoutMs)
    }).then(r => {
      if (!r.ok) throw new Error('status ' + r.status);
      return r.json();
    });
  }

  return new Promise((resolve, reject) => {
    const doSessionFallback = () => {
      if (typeof global.riffSessionFetch === 'function') {
        return global.riffSessionFetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Origin': 'https://music.youtube.com',
            'Referer': 'https://music.youtube.com/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
          },
          body,
          signal: AbortSignal.timeout(7000)
        }).then(r => r.json()).then(resolve).catch(reject);
      }
      return false;
    };

    const req = https.request({
      hostname: 'music.youtube.com',
      path: '/youtubei/v1/search?prettyPrint=false',
      method: 'POST',
      agent: attempt === 0 ? keepAliveHttpsAgent : false,
      family: 4,
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'Origin': 'https://music.youtube.com',
        'Referer': 'https://music.youtube.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
      }
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        try { logger.log('warn', `ytmusic search status ${res.statusCode}`); } catch (_) {}
        res.resume();
        if (typeof global.riffSessionFetch === 'function') {
          return doSessionFallback();
        }
        return reject(new Error(`ytmusic status ${res.statusCode}`));
      }
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (err) {
          try { logger.log('warn', `ytmusic search parse error: ${err.message}`); } catch (_) {}
          if (typeof global.riffSessionFetch === 'function') {
            return doSessionFallback();
          }
          reject(err);
        }
      });
    });
    let retryStarted = false;
    const retryOrReject = (err) => {
      if (retryStarted) return;
      retryStarted = true;
      if (attempt < maxRetries) {
        return resolve(ytmSearchRequest(query, params, attempt + 1, timeoutMs, maxRetries));
      }
      if (typeof global.riffSessionFetch === 'function') {
        return doSessionFallback();
      }
      try { logger.log('warn', `ytmusic search error: ${err.message}`); } catch (_) {}
      reject(err);
    };
    req.on('timeout', () => {
      req.destroy();
      retryOrReject(new Error('The operation was aborted due to timeout'));
    });
    req.on('error', (err) => {
      if (/ECONNRESET|socket hang up|EPIPE|ETIMEDOUT/i.test(err && err.message || '')) {
        return retryOrReject(err);
      }
      if (typeof global.riffSessionFetch === 'function') {
        return doSessionFallback();
      }
      try { logger.log('warn', `ytmusic search error: ${err.message}`); } catch (_) {}
      reject(err);
    });
    req.write(body);
    req.end();
  });
}

function parseYtmDuration(text) {
  if (!text || !/^\d+(:\d{1,2}){1,2}$/.test(text.trim())) return 0;
  return text.trim().split(':').map(Number).reduce((acc, n) => acc * 60 + n, 0);
}

function parseListenerCount(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  if (!raw) return 0;
  const s = String(raw).replace(/[\u00a0\u202f\s]+/g, ' ').trim();
  if (!s) return 0;
  const m = s.match(/(\d+(?:[.,\s]\d{3})*(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s*(k|m|b|тыс\.?|млн|млрд)?/i);
  if (!m) return 0;
  let numStr = m[1].trim();
  const suf = (m[2] || '').toLowerCase();
  let multiplier = 1;
  if (suf.startsWith('k') || suf.startsWith('тыс')) multiplier = 1e3;
  else if (suf.startsWith('m') || suf.startsWith('млн')) multiplier = 1e6;
  else if (suf.startsWith('b') || suf.startsWith('млрд')) multiplier = 1e9;

  if (multiplier > 1) {
    if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(numStr)) {
      numStr = numStr.replace(/,/g, '');
    } else if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(numStr)) {
      numStr = numStr.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(?:\s\d{3})+$/.test(numStr)) {
      numStr = numStr.replace(/\s+/g, '');
    } else {
      numStr = numStr.replace(/\s+/g, '').replace(',', '.');
    }
    const val = parseFloat(numStr);
    return Number.isFinite(val) && val > 0 ? Math.round(val * multiplier) : 0;
  }

  if (/^\d{1,3}(?:,\d{3})+$/.test(numStr) || /^\d{1,3}(?:\.\d{3})+$/.test(numStr) || /^\d{1,3}(?:\s\d{3})+$/.test(numStr)) {
    const val = parseInt(numStr.replace(/[.,\s]/g, ''), 10);
    return Number.isFinite(val) && val > 0 ? val : 0;
  }
  if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(numStr)) {
    const val = parseFloat(numStr.replace(/,/g, ''));
    return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
  }
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(numStr)) {
    const val = parseFloat(numStr.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
  }
  const clean = numStr.replace(/\s+/g, '').replace(',', '.');
  const val = parseFloat(clean);
  return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
}

function parsePlays(str) {
  if (!str) return 0;
  const s = String(str).replace(/[\u00a0\u202f\s]+/g, ' ').trim();
  const m = s.match(/(\d+(?:[.,\s]\d{3})*(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s*(k|m|b|тыс\.?|млн|млрд)?\s*(?:plays?|views?|listeners?|прослуш\S*|просмотр\S*|слушател\S*|слухач\S*)/i)
    || s.match(/^(\d+(?:[.,\s]\d{3})*(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s*(k|m|b|тыс\.?|млн|млрд)$/i);
  if (!m) return 0;
  return parseListenerCount(`${m[1]}${m[2] || ''}`);
}

function parseYtmSongs(json) {
  const out = [];
  const tabs = (json && json.contents && json.contents.tabbedSearchResultsRenderer && json.contents.tabbedSearchResultsRenderer.tabs) || [];
  const sections = (tabs[0] && tabs[0].tabRenderer && tabs[0].tabRenderer.content && tabs[0].tabRenderer.content.sectionListRenderer && tabs[0].tabRenderer.content.sectionListRenderer.contents) || [];
  for (const section of sections) {
    const items = [];
    if (section && section.musicShelfRenderer && Array.isArray(section.musicShelfRenderer.contents)) {
      items.push(...section.musicShelfRenderer.contents);
    }
    if (section && section.itemSectionRenderer && Array.isArray(section.itemSectionRenderer.contents)) {
      items.push(...section.itemSectionRenderer.contents);
    }
    if (section && section.musicCardShelfRenderer && Array.isArray(section.musicCardShelfRenderer.contents)) {
      items.push(...section.musicCardShelfRenderer.contents);
    }
    for (const wrap of items) {
      const r = wrap && wrap.musicResponsiveListItemRenderer;
      if (!r) continue;
      const cols = r.flexColumns || [];
      const runsOf = (i) => (cols[i] && cols[i].musicResponsiveListItemFlexColumnRenderer && cols[i].musicResponsiveListItemFlexColumnRenderer.text && cols[i].musicResponsiveListItemFlexColumnRenderer.text.runs) || [];
      const overlay = r.overlay && r.overlay.musicItemThumbnailOverlayRenderer && r.overlay.musicItemThumbnailOverlayRenderer.content && r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer;
      const videoId = (r.playlistItemData && r.playlistItemData.videoId) || (overlay && overlay.playNavigationEndpoint && overlay.playNavigationEndpoint.watchEndpoint && overlay.playNavigationEndpoint.watchEndpoint.videoId);
      if (!videoId || !/^[\w-]{11}$/.test(videoId)) continue;

      const title = runsOf(0).map((x) => x.text).join('').trim();
      const segments = [];
      let cur = [];
      for (const run of runsOf(1)) {
        if (run.text === ' • ') { segments.push(cur.join('').trim()); cur = []; } else cur.push(run.text);
      }
      segments.push(cur.join('').trim());
      let playCount = 0;
      const clean = [];
      for (const s of segments) {
        if (!s || /^(song|video)$/i.test(s)) continue;
        const pc = parsePlays(s);
        if (pc > 0 && /plays?|views?|прослуш|просмотр/i.test(s)) {
          playCount = Math.max(playCount, pc);
          continue;
        }
        clean.push(s);
      }
      if (!playCount) {
        const col2Text = runsOf(2).map((x) => x.text).join('').trim();
        if (col2Text) playCount = parsePlays(col2Text);
      }
      let duration = 0;
      if (clean.length && parseYtmDuration(clean[clean.length - 1])) duration = parseYtmDuration(clean.pop());
      const artist = (clean[0] || '').replace(/\s*-\s*Topic$/i, '').trim();
      const album = clean[1] || '';

      const thumbs = (r.thumbnail && r.thumbnail.musicThumbnailRenderer && r.thumbnail.musicThumbnailRenderer.thumbnail && r.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails) || [];
      let thumbnail = thumbs.length ? thumbs[thumbs.length - 1].url : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      thumbnail = thumbnail.replace(/=w\d+-h\d+[^&]*$/, '=w544-h544');

      const isExplicit = Boolean(
        (r.badges && r.badges.some((b) => {
          const badge = b.musicInlineBadgeRenderer;
          return badge && (
            badge.icon?.iconType === 'MUSIC_EXPLICIT_BADGE' ||
            /explicit|нецензурн|18\+/i.test(badge.accessibilityData?.accessibilityData?.label || '')
          );
        })) ||
        isTextExplicit(title) ||
        isTextExplicit(album)
      );

      if (!title || (duration && duration < 30)) continue;
      out.push({
        id: videoId,
        title,
        artist: artist || 'Unknown Artist',
        album,
        duration,
        thumbnail,
        isExplicit,
        playCount,
        playsText: playCount > 0 ? formatListeners(playCount) : ''
      });
    }
  }
  return out;
}

async function fetchSoundCloudSearch(query, limit = 20, timeoutMs = 1500, fastMode = false) {
  try {
    let cid = fastMode ? serverScClientId : await refreshSoundCloudClientId(false);
    if (!cid) return [];
    const maxTry = fastMode ? 1 : 2;
    for (let attempt = 0; attempt < maxTry; attempt++) {
      try {
        const sr = await fetch(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&limit=${limit}&client_id=${cid}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (sr.status === 401 || sr.status === 403) {
          if (fastMode) {
            refreshServerScClientId().catch(() => {});
            return [];
          }
          cid = await refreshServerScClientId();
          continue;
        }
        if (sr.ok) {
          const sj = await sr.json();
          const col = (sj && Array.isArray(sj.collection)) ? sj.collection : [];
          const tracks = col.filter(t => t && t.id && t.title && (t.duration || t.full_duration || 0) >= 25000).map(t => {
            const rawThumb = t.artwork_url || (t.user && t.user.avatar_url) || '';
            const thumbnail = rawThumb ? rawThumb.replace('-large', '-t500x500') : '';
            const plays = Number(t.playback_count) || 0;
            return {
              id: String(t.id),
              title: t.title || 'untitled',
              artist: (t.user && (t.user.username || t.user.name)) || (t.publisher_metadata && t.publisher_metadata.artist) || 'unknown artist',
              duration: Math.round((t.duration || t.full_duration || 0) / 1000),
              thumbnail: thumbnail || rawThumb,
              url: normalizeSoundCloudUrl(t.permalink_url || ''),
              platform: 'soundcloud',
              playCount: plays,
              playsText: plays > 0 ? formatListeners(plays) : '',
              isCached: false
            };
          });
          if (tracks.length > 0) return tracks;
        }
      } catch (_) {}
    }
  } catch (_) {}
  return [];
}

async function ytmusicSearch(query, options = {}) {
  const limit = typeof options === 'number' ? options : (typeof options === 'object' && options?.limit) || 0;
  const timeoutMs = (typeof options === 'object' && options?.timeoutMs) || 10000;
  const maxRetries = (typeof options === 'object' && Number.isInteger(options?.maxRetries)) ? options.maxRetries : 2;
  const useFallback = typeof options === 'object' && options?.fallback !== false;
  let json;
  try {
    json = await ytmSearchRequest(query, YTM_SONGS_PARAMS, 0, timeoutMs, maxRetries);
  } catch (_) {
    if (!useFallback) return [];
    try {
      const fbTracks = await directYoutubeSearch(query, true).then(tracks => tracks || []);
      return limit > 0 ? fbTracks.slice(0, limit) : fbTracks;
    } catch (_) { return []; }
  }
  try {
    let songs = parseYtmSongs(json);
    if (songs && songs.length > 0) {
      if (limit > 0) songs = songs.slice(0, limit);
      return songs.map(s => {
        const artist = stripYoutubeTopic(s.artist);
        return {
          id: s.id,
          title: s.title,
          artist: stripYoutubeTopic(artist),
          album: s.album,
          duration: s.duration || 180,
          thumbnail: s.thumbnail || `https://i.ytimg.com/vi/${s.id}/hqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${s.id}`,
          platform: 'youtube',
          playCount: s.playCount || 0,
          playsText: s.playsText || '',
          isExplicit: !!s.isExplicit
        };
      });
    }
  } catch (_) {}
  if (!useFallback) return [];
  return [];
}

function formatListeners(num) {
  const n = Math.max(0, Math.round(Number(num) || 0));
  if (n >= 1000000) {
    const m = (n / 1000000).toFixed(1).replace(/\.0$/, '');
    return `${m}M`;
  }
  if (n >= 1000) {
    const k = Math.round(n / 1000);
    return `${k}K`;
  }
  return String(n);
}

function pickLargestThumbUrl(thumbs) {
  if (!Array.isArray(thumbs) || thumbs.length === 0) return '';
  let best = thumbs[thumbs.length - 1];
  let bestArea = (Number(best && best.width) || 0) * (Number(best && best.height) || 0);
  for (let i = 0; i < thumbs.length; i++) {
    const item = thumbs[i];
    if (!item || !item.url) continue;
    const area = (Number(item.width) || 0) * (Number(item.height) || 0);
    if (area >= bestArea) {
      best = item;
      bestArea = area;
    }
  }
  return (best && best.url) ? String(best.url) : '';
}

function upgradeGoogleThumbUrl(raw, size = 544) {
  if (!raw || typeof raw !== 'string') return '';
  let u = raw.trim();
  if (!u) return '';
  if (u[0] === '/' && u[1] === '/') u = 'https:' + u;
  if (/(?:googleusercontent\.com|ggpht\.com)/i.test(u)) {
    if (/=w\d+-h\d+/i.test(u)) {
      u = u.replace(/=w\d+-h\d+[^?&#]*/i, `=w${size}-h${size}-p-l90-rj`);
    } else if (/=s\d+/i.test(u)) {
      u = u.replace(/=s\d+([^?&#]*)/i, (_, rest) => {
        const flags = String(rest || '');
        return /(?:^|-)[cp](?:-|$)/i.test(flags) ? `=s${size}${flags}` : `=s${size}-p${flags}`;
      });
    } else if (!/=[^/?&#]+$/.test(u)) {
      u = u + `=w${size}-h${size}-p-l90-rj`;
    }
  } else {
    u = u.replace(/=w\d+-h\d+[^?&#]*/i, `=w${size}-h${size}-p-l90-rj`);
    u = u.replace(/=s\d+([^?&#]*)/i, (_, rest) => {
      const flags = String(rest || '');
      return /(?:^|-)[cp](?:-|$)/i.test(flags) ? `=s${size}${flags}` : `=s${size}-p${flags}`;
    });
  }
  if (/i\.ytimg\.com\/vi\/[^/]+\/(?:default|sddefault)\.jpg/i.test(u)) {
    u = u.replace(/\/(?:default|sddefault)\.jpg/i, '/hqdefault.jpg');
  }
  return u;
}

function normalizeYtmThumb(thumbs, size = 544) {
  if (!Array.isArray(thumbs) || thumbs.length === 0) return '';
  const googleThumbs = thumbs.filter(t => t && t.url && /(?:googleusercontent\.com|ggpht\.com)/i.test(String(t.url)));
  if (googleThumbs.length > 0) {
    return upgradeGoogleThumbUrl(pickLargestThumbUrl(googleThumbs), size);
  }
  const squareThumbs = thumbs.filter(t => t && t.url && Number(t.width) > 0 && Number(t.height) > 0 && Math.abs(Number(t.width) - Number(t.height)) <= 8);
  if (squareThumbs.length > 0) {
    return upgradeGoogleThumbUrl(pickLargestThumbUrl(squareThumbs), size);
  }
  const raw = pickLargestThumbUrl(thumbs);
  if (!raw) return '';
  return upgradeGoogleThumbUrl(raw, size);
}

const STREAM_VARIANT_MARKERS = [
  'remix',
  'rmx',
  'nightcore',
  'daycore',
  'slowed',
  'sped up',
  'speed up',
  'karaoke',
  'instrumental',
  'off vocal',
  'cover',
  '8d',
  'mashup',
  '歌ってみた',
  'リミックス'
];

const SOURCE_CYCLE_ORDER = ['ytmusic', 'soundcloud', 'youtube'];

const sourceCycleState = new Map();

function getSourceOrderForCycle(startSource) {
  const idx = SOURCE_CYCLE_ORDER.indexOf(startSource);
  if (idx === -1) return SOURCE_CYCLE_ORDER.slice();
  return [...SOURCE_CYCLE_ORDER.slice(idx), ...SOURCE_CYCLE_ORDER.slice(0, idx)];
}

function getNextCycleSource(prevSource) {
  const idx = SOURCE_CYCLE_ORDER.indexOf(prevSource);
  if (idx === -1) return 'soundcloud';
  return SOURCE_CYCLE_ORDER[(idx + 1) % SOURCE_CYCLE_ORDER.length];
}

function textHasVariantMarker(normStr, tokens, marker) {
  if (!normStr) return false;
  if (/[\u3040-\u30ff\u3400-\u9fff]/.test(marker)) {
    return normStr.includes(marker);
  }
  const padded = ' ' + tokens.join(' ') + ' ';
  return padded.includes(' ' + marker + ' ');
}

function scoreStreamCandidate(targetTitle, targetArtist, targetDur, cand) {
  if (!cand || !cand.title) return -999;

  const targetTitleTokens = tokenizeSearch(targetTitle || '');
  const candTitleTokens = tokenizeSearch(cand.title || '');
  if (!targetTitleTokens.length || !candTitleTokens.length) return -999;

  const rawTargetArtist = stripYoutubeTopic(String(targetArtist || '').trim());
  const isGenericTargetArtist = !rawTargetArtist || /^unknown\s+artist$/i.test(rawTargetArtist);
  const targetArtistTokens = isGenericTargetArtist ? [] : tokenizeSearch(rawTargetArtist);

  const rawCandAuthor = String(cand.artist || cand.author || cand.uploader || cand.channel || '').trim();
  const strippedCandAuthor = stripYoutubeTopic(rawCandAuthor).replace(/\s*vevo$/i, '').trim();
  const candAuthorTokens = tokenizeSearch(strippedCandAuthor);
  const candAuthorSet = new Set(candAuthorTokens);
  const candTitleSet = new Set(candTitleTokens);
  const candCombinedSet = new Set([...candAuthorTokens, ...candTitleTokens]);

  let score = 0;

  if (targetArtistTokens.length > 0) {
    const primaryPart = rawTargetArtist.split(/[,;&\/]|\s+(?:feat\.?|ft\.?|with|x|×)\s+/i)[0] || rawTargetArtist;
    const primaryArtistTokens = tokenizeSearch(primaryPart);
    const targetArtistJoined = targetArtistTokens.join(' ');
    const primaryArtistJoined = primaryArtistTokens.join(' ');
    const candAuthorJoined = candAuthorTokens.join(' ');
    const candAuthorParts = strippedCandAuthor
      .split(/[,;&\/]|\s+(?:feat\.?|ft\.?|with|x|×)\s+/i)
      .map(p => tokenizeSearch(p).join(' '))
      .filter(Boolean);

    const isExactAuthor = Boolean(
      (candAuthorJoined && (candAuthorJoined === targetArtistJoined || (primaryArtistJoined && candAuthorJoined === primaryArtistJoined))) ||
      (primaryArtistJoined && candAuthorParts.includes(primaryArtistJoined)) ||
      (targetArtistJoined && candAuthorParts.includes(targetArtistJoined))
    );

    const allTargetMatched = targetArtistTokens.every(tok => candCombinedSet.has(tok));
    const primaryAllMatched = primaryArtistTokens.length > 0 && primaryArtistTokens.every(tok => candCombinedSet.has(tok));
    const artistHitCount = targetArtistTokens.filter(tok => candCombinedSet.has(tok)).length;
    const artistRatio = artistHitCount / targetArtistTokens.length;
    const hasArtistTokenMatch = Boolean(
      allTargetMatched ||
      primaryAllMatched ||
      (targetArtistTokens.length >= 3 && artistRatio >= 0.6) ||
      (candAuthorTokens.length > 0 && targetArtistTokens.every(tok => candAuthorSet.has(tok)))
    );

    if (isExactAuthor) {
      score += 70;
    } else if (hasArtistTokenMatch) {
      score += 50;
    } else {
      score -= 100;
    }
  }

  const titleHitCount = targetTitleTokens.filter(tok => candTitleSet.has(tok)).length;
  const titleRatio = titleHitCount / targetTitleTokens.length;
  if (titleHitCount === 0) {
    score -= 100;
  } else {
    score += Math.round(titleRatio * 50);
    if (targetTitleTokens.length >= 2 && titleRatio < 0.35) {
      score -= 60;
    }
  }

  const reqFullText = `${targetTitle || ''} ${rawTargetArtist}`;
  const reqFullNorm = normalizeSearch(reqFullText).normalize('NFC');
  const reqFullTokens = [...targetTitleTokens, ...targetArtistTokens];
  const candFullText = `${cand.title || ''} ${strippedCandAuthor}`;
  const candFullNorm = normalizeSearch(candFullText).normalize('NFC');
  const candFullTokens = [...candTitleTokens, ...candAuthorTokens];

  for (const marker of STREAM_VARIANT_MARKERS) {
    const reqHasMarker = textHasVariantMarker(reqFullNorm, reqFullTokens, marker);
    if (!reqHasMarker && textHasVariantMarker(candFullNorm, candFullTokens, marker)) {
      score -= 80;
    }
  }

  const tDur = Number(targetDur) || 0;
  const cDur = Number(cand.duration) || 0;
  if (tDur > 0 && cDur > 0) {
    const diff = Math.abs(tDur - cDur);
    if (diff <= 5) score += 25;
    else if (diff > 20) score -= 40;
  }

  return score;
}

function buildIntactSearchQueries(artist, title, fallbackQuery = '') {
  const a = stripYoutubeTopic(String(artist || '').trim()).replace(/\s+/g, ' ').trim();
  const t = String(title || '').replace(/\s+/g, ' ').trim();
  const queries = [];
  const pushUnique = (q) => {
    const clean = String(q || '').replace(/\s+/g, ' ').trim();
    if (clean && !queries.includes(clean)) queries.push(clean);
  };
  if (a && t) {
    pushUnique(`${a} - ${t}`);
    pushUnique(`${t} ${a}`);
  } else if (t) {
    pushUnique(t);
  } else if (a) {
    pushUnique(a);
  }
  if (fallbackQuery) pushUnique(fallbackQuery);
  return queries;
}

async function handleStreamInfo(req, res, trackUrl, trackId, platform = 'youtube', title = '', artist = '', duration = 0, thumbnail = '', timeoutSec = 20) {
  const deadlineAt = Date.now() + timeoutSec * 1000;
  let timedOut = false;
  let inflightWaiters = 0;
  let releaseInflightOnTimeout = null;
  const activeYtDlps = new Set();
  const stopActiveYtDlps = () => {
    for (const proc of activeYtDlps) {
      if (!proc.killed) proc.kill('SIGKILL');
    }
  };
  const deadlineTimer = setTimeout(() => {
    timedOut = true;
    if (inflightWaiters <= 0) stopActiveYtDlps();
    if (typeof releaseInflightOnTimeout === 'function') releaseInflightOnTimeout();
    if (!res.writableEnded) {
      res.writeHead(504, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Stream resolution timed out' }));
    }
  }, timeoutSec * 1000);
  deadlineTimer.unref();
  res.once('finish', () => {
    clearTimeout(deadlineTimer);
  });
  res.once('close', () => {
    clearTimeout(deadlineTimer);
    if (!res.writableEnded && inflightWaiters <= 0) stopActiveYtDlps();
  });
  const runYtDlp = (args, limit, extraOpts = {}) => {
    const remaining = deadlineAt - Date.now();
    if (timedOut || remaining <= 0) return Promise.reject(new Error('Stream resolution timed out'));
    return executeYtDlp(args, Math.max(1, Math.min(limit, remaining)), {
      ...extraOpts,
      onChild: (proc) => {
        activeYtDlps.add(proc);
        proc.once('close', () => activeYtDlps.delete(proc));
        if (timedOut) proc.kill('SIGKILL');
      }
    });
  };
  artist = stripYoutubeTopic(artist);
  trackUrl = normalizeSoundCloudUrl(trackUrl);
  const parsedUrl = (req && req.url) ? require('url').parse(req.url, true) : { query: {} };
  const bust = Boolean(parsedUrl.query && parsedUrl.query.bust);
  const blockedIds = String(parsedUrl.query?.blocked || '').split(',').map(s => s.trim()).filter(Boolean);
  const forShare = Boolean(parsedUrl.query && parsedUrl.query.forShare === '1');
  const forceYtDlp = Boolean(parsedUrl.query && parsedUrl.query.forceYtDlp === '1');
  const quality = (parsedUrl.query && parsedUrl.query.quality) || 'medium';
  const queryQ = (parsedUrl.query && parsedUrl.query.q) ? String(parsedUrl.query.q).trim() : '';
  const exact = Boolean(parsedUrl.query && (parsedUrl.query.exact === '1' || parsedUrl.query.exact === 'true'));
  const rawPlatform = String((parsedUrl.query && parsedUrl.query.platform) || '').toLowerCase().trim();
  const rawSource = String((parsedUrl.query && parsedUrl.query.source) || '').toLowerCase().trim();
  const forceReset = Boolean(parsedUrl.query && (parsedUrl.query.resetSource === '1' || parsedUrl.query.resetSource === 'true'));
  const explicitSwitch = Boolean(parsedUrl.query && (parsedUrl.query.switchSource === '1' || parsedUrl.query.switchSource === 'true'));
  if (exact && ['youtube', 'ytmusic', 'soundcloud'].includes(rawSource)) {
    platform = rawSource;
  }

  let cleanId = cleanTrackId(trackId);
  if (!cleanId && trackUrl && trackUrl.includes('v=')) {
    cleanId = cleanTrackId(trackUrl.split('v=')[1].split('&')[0]);
  }
  const ytExactId = isStrictYtVideoId(trackId)
    ? String(trackId).trim()
    : (isStrictYtVideoId(cleanId) ? cleanId : extractYtIdFromAny(trackUrl));
  if (!cleanId && ytExactId) cleanId = ytExactId;

  const nonYtOrigins = new Set(['soundcloud', 'spotify', 'local', 'deezer', 'itunes', 'apple', 'yandex', 'tiktok', 'vk', 'genius', 'lastfm', 'musicbrainz', 'archive']);
  const originPlatform = rawPlatform || (nonYtOrigins.has(String(platform || '').toLowerCase()) ? String(platform).toLowerCase() : '');
  const isYtOrigin = Boolean(
    (originPlatform === 'youtube' || originPlatform === 'ytmusic') ||
    (!originPlatform && !rawSource && trackUrl && /(?:youtube\.com|youtu\.be)/i.test(trackUrl))
  );
  const isSwitchingSource = Boolean(
    forceReset ||
    explicitSwitch ||
    (rawSource && rawPlatform && rawSource !== rawPlatform)
  );
  const isSc = platform === 'soundcloud' || rawPlatform === 'soundcloud' || rawSource === 'soundcloud' || (trackUrl && /soundcloud\.com/i.test(trackUrl));
  if (!ytExactId && trackUrl && /cand_|dz_|it_|sp_|ym_|gn_|lfm_|mb_|ia_|tt_|vk_/i.test(trackUrl)) {
    trackUrl = '';
  }
  if (isSc && (!title && !artist) && trackUrl) {
    const slugMatch = trackUrl.match(/soundcloud\.com\/[^/]+\/([^/?#]+)/);
    if (slugMatch && slugMatch[1] && slugMatch[1] !== 'sets') {
      title = slugMatch[1].replace(/[-_]+/g, ' ').trim();
    }
  }

  const meta = { title, artist, duration, thumbnail };

  if (!fs.existsSync(METADATA_PATH)) {
    trackMetadataIndex = {};
  }

  const exactMetaKey = metaKey(artist, title);
  let cachedFile = (!forceReset && !isSwitchingSource && cleanId) ? await findCachedFile(cleanId) : null;
  if (!forceReset && !isSwitchingSource && !cachedFile && exactMetaKey) {
    cachedFile = findCachedFileByMeta(title, artist);
  }
  if (forceYtDlp && cachedFile) {
    try { await fs.promises.unlink(cachedFile); } catch (_) {}
    cachedFile = null;
  }
  const downloadedName = (!forceReset && !isSwitchingSource && exactMetaKey) ? await findDownloadedFile(title, artist) : null;

  if (!forceReset && !isSwitchingSource && !forShare && cachedFile) {
    const cachedId = path.basename(cachedFile, path.extname(cachedFile));
    const savedSrc = getSavedTrackSource(artist, title);
    const indexedMeta = trackMetadataIndex[cachedId] || {};
    const sourceMeta = savedSrc?.sourceMeta || indexedMeta.sourceMeta || {
      id: savedSrc?.resolvedId || indexedMeta.id || cachedId || cleanId,
      title: indexedMeta.title || title || '',
      artist: indexedMeta.artist || artist || '',
      thumbnail: indexedMeta.thumbnail || thumbnail || '',
      platform: savedSrc?.platform || indexedMeta.platform || platform || 'ytmusic',
      url: savedSrc?.url || trackUrl || ''
    };
    const data = {
      success: true,
      isLocal: true,
      cachedId: cachedId || cleanId,
      resolvedId: savedSrc?.resolvedId || indexedMeta.id || cachedId || cleanId,
      sourceMeta,
      streamUrl: `http://127.0.0.1:${ACTIVE_PORT}/api/local-track?id=${encodeURIComponent(cachedId || cleanId)}&title=${encodeURIComponent(title || '')}&artist=${encodeURIComponent(artist || '')}`
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(data));
  }

  if (!bust && !forceReset && !isSwitchingSource && !forShare && downloadedName) {
    const data = {
      success: true,
      isLocal: true,
      isDownload: true,
      streamUrl: `http://127.0.0.1:${ACTIVE_PORT}/api/downloaded-track?name=${encodeURIComponent(downloadedName)}`
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(data));
  }

  const metaStreamKey = exactMetaKey ? `${exactMetaKey}\u0000${quality}` : null;
  const cacheKey = (cleanId || trackUrl || queryQ || exactMetaKey).toLowerCase() + '_' + quality;
  if (forceYtDlp || bust || forceReset || isSwitchingSource) {
    if (cacheKey) streamUrlCache.delete(cacheKey);
    if (cleanId) streamUrlCache.delete(cleanId.toLowerCase() + '_' + quality);
    if (metaStreamKey) streamUrlCache.delete(metaStreamKey);
  }
  if (!bust && !forShare && !forceYtDlp && !forceReset && !isSwitchingSource && (
    (cacheKey && streamUrlCache.has(cacheKey)) ||
    (cleanId && streamUrlCache.has(cleanId.toLowerCase() + '_' + quality)) ||
    (metaStreamKey && streamUrlCache.has(metaStreamKey))
  )) {
    const cached = (cacheKey && streamUrlCache.get(cacheKey)) ||
      (cleanId ? streamUrlCache.get(cleanId.toLowerCase() + '_' + quality) : null) ||
      (metaStreamKey ? streamUrlCache.get(metaStreamKey) : null);
    if (cached && !isStreamCacheExpired(cached)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(cached.data));
    } else if (cached) {
      if (cacheKey) streamUrlCache.delete(cacheKey);
      if (cleanId) streamUrlCache.delete(cleanId.toLowerCase() + '_' + quality);
      if (metaStreamKey) streamUrlCache.delete(metaStreamKey);
    }
  }

  if (!bust && !forceYtDlp && !forceReset && !isSwitchingSource && streamInfoInflight.has(cacheKey)) {
    const existingInflight = streamInfoInflight.get(cacheKey);
    const inflightProm = existingInflight && typeof existingInflight.then === 'function'
      ? existingInflight
      : existingInflight?.promise;
    if (inflightProm) {
      if (existingInflight && typeof existingInflight.addWaiter === 'function') existingInflight.addWaiter();
      const waitMs = Math.max(1000, Math.min(15000, deadlineAt - Date.now()));
      let waitTimer = null;
      const inflightUrl = await Promise.race([
        inflightProm.catch(() => null),
        new Promise((resolve) => { waitTimer = setTimeout(() => resolve(null), waitMs); })
      ]);
      if (waitTimer) clearTimeout(waitTimer);
      if (existingInflight && typeof existingInflight.removeWaiter === 'function') existingInflight.removeWaiter();
      if (res.writableEnded || timedOut) return;
      if (inflightUrl) {
        const freshCached = (cacheKey && streamUrlCache.get(cacheKey)) ||
          (cleanId ? streamUrlCache.get(cleanId.toLowerCase() + '_' + quality) : null) ||
          (metaStreamKey ? streamUrlCache.get(metaStreamKey) : null);
        if (freshCached && !isStreamCacheExpired(freshCached) && freshCached.data) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(freshCached.data));
        }
        const isHls = inflightUrl.includes('.m3u8');
        const proxied = 'http://127.0.0.1:' + ACTIVE_PORT + '/api/audio-proxy?url=' + encodeURIComponent(inflightUrl);
        const data = {
          success: true,
          isLocal: false,
          streamUrl: isHls ? inflightUrl : proxied,
          rawStreamUrl: inflightUrl,
          proxyUrl: proxied,
          isHls
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(data));
      }
    }
  }

  if (isYtOrigin && ytExactId && (!trackUrl || !trackUrl.startsWith('http'))) {
    trackUrl = `https://www.youtube.com/watch?v=${ytExactId}`;
  }

  let streamUrl = null;
  let needYtAuth = false;
  let shareWebUrl = '';
  let resolveInflight;
  let inflightSettled = false;
  const inflightPromise = new Promise((resolve) => { resolveInflight = resolve; });
  const inflightEntry = {
    promise: inflightPromise,
    addWaiter: () => { inflightWaiters++; },
    removeWaiter: () => { inflightWaiters = Math.max(0, inflightWaiters - 1); }
  };
  const finishInflight = (val) => {
    if (inflightSettled) return;
    inflightSettled = true;
    resolveInflight(val || null);
    if (streamInfoInflight.get(cacheKey) === inflightEntry) {
      streamInfoInflight.delete(cacheKey);
    }
  };
  releaseInflightOnTimeout = () => finishInflight(null);
  streamInfoInflight.set(cacheKey, inflightEntry);

  try {
    needYtAuth = false;
    const isYt = isYtOrigin || platform === 'youtube' || platform === 'ytmusic' || (trackUrl && (trackUrl.includes('youtube.com') || trackUrl.includes('youtu.be')));
    let ytDlpQualityFormat = 'ba[ext=m4a]/ba[ext=webm]/ba/18/b/best';
    if (quality === 'low') ytDlpQualityFormat = 'wa[ext=m4a]/wa/ba/18/b/best';
    else if (quality === 'high' || quality === 'max') ytDlpQualityFormat = 'ba/18/b/best';

    const audioFormat = (forShare || platform === 'soundcloud' || isSc)
      ? 'http_mp3_128/bestaudio[ext=mp3][protocol^=http][protocol!=http_dash_segments]/bestaudio[ext=m4a][protocol^=http]/bestaudio[protocol=https]/bestaudio/18/best'
      : ytDlpQualityFormat;

    const queries = buildIntactSearchQueries(artist, title, queryQ);
    const cycleKey = exactMetaKey || cleanId || queries[0] || '';

    const sendStreamResponse = (resolvedStreamUrl, resolvedId = null, sourceMetaObj = null) => {
      if (!resolvedStreamUrl) {
        finishInflight(null);
        if (!res.writableEnded) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'could not extract audio stream' }));
        }
        return;
      }
      const finalId = resolvedId || cleanId;
      if (forShare) {
        finishInflight(resolvedStreamUrl);
        if (res.writableEnded) return;
        const shareWebUrl = (finalId && isStrictYtVideoId(finalId)) ? `https://www.youtube.com/watch?v=${finalId}` : (trackUrl || '');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, streamUrl: resolvedStreamUrl, shareWebUrl }));
      }
      const scMeta = scStreamMetaByUrl.get(resolvedStreamUrl) || null;
      const effectiveSourceMeta = sourceMetaObj || scMeta || {
        id: finalId || cleanId || '',
        title: title || '',
        artist: artist || '',
        thumbnail: thumbnail || (finalId && isStrictYtVideoId(finalId) ? `https://i.ytimg.com/vi/${finalId}/hqdefault.jpg` : ''),
        url: (finalId && isStrictYtVideoId(finalId)) ? `https://www.youtube.com/watch?v=${finalId}` : (trackUrl || ''),
        platform: (scMeta ? 'soundcloud' : (platform || 'ytmusic'))
      };
      const effectiveResolvedId = resolvedId || (scMeta && scMeta.id) || finalId;
      const portVal = typeof ACTIVE_PORT !== 'undefined' ? ACTIVE_PORT : PORT;
      const isHls = typeof resolvedStreamUrl === 'string' && resolvedStreamUrl.includes('.m3u8');
      const proxied = 'http://127.0.0.1:' + portVal + '/api/audio-proxy?url=' + encodeURIComponent(resolvedStreamUrl);
      const data = {
        success: true,
        isLocal: false,
        streamUrl: isHls ? resolvedStreamUrl : proxied,
        rawStreamUrl: resolvedStreamUrl,
        proxyUrl: proxied,
        isHls: isHls,
        sourceMeta: effectiveSourceMeta
      };
      if (effectiveResolvedId) data.resolvedId = effectiveResolvedId;
      if (cycleKey && effectiveSourceMeta && effectiveSourceMeta.platform) {
        const rec = sourceCycleState.get(cycleKey) || { lastPlatform: '', triedIds: new Set() };
        rec.lastPlatform = effectiveSourceMeta.platform;
        if (effectiveResolvedId) rec.triedIds.add(String(effectiveResolvedId));
        if (effectiveSourceMeta.url) rec.triedIds.add(String(effectiveSourceMeta.url));
        sourceCycleState.set(cycleKey, rec);
        boundMap(sourceCycleState, 150);
      }
      const reqQuery = (parsedUrl && parsedUrl.query) || {};
      const isPrefetchReq = reqQuery.prefetch === '1' || reqQuery.prefetch === 'true';
      const allowDiskCache = !isPrefetchReq && (reqQuery.allowCache === '1' || reqQuery.allowCache === 'true');
      if (!isPrefetchReq && exactMetaKey) {
        saveTrackSource(artist, title, {
          resolvedId: effectiveResolvedId || '',
          url: effectiveSourceMeta?.url || (effectiveResolvedId && isStrictYtVideoId(effectiveResolvedId) ? `https://www.youtube.com/watch?v=${effectiveResolvedId}` : (trackUrl || '')),
          platform: effectiveSourceMeta?.platform || platform || 'ytmusic',
          sourceMeta: effectiveSourceMeta
        });
      }
      if (cacheKey) streamUrlCache.set(cacheKey, { timestamp: Date.now(), data });
      if (effectiveResolvedId) streamUrlCache.set(String(effectiveResolvedId).toLowerCase() + '_' + quality, { timestamp: Date.now(), data });
      if (cleanId) streamUrlCache.set(cleanId.toLowerCase() + '_' + quality, { timestamp: Date.now(), data });
      if (metaStreamKey) streamUrlCache.set(metaStreamKey, { timestamp: Date.now(), data });
      boundMap(streamUrlCache, 384);
      finishInflight(resolvedStreamUrl);
      if (allowDiskCache && !forShare && resolvedStreamUrl) {
        const metaId = getMetaCacheId(artist, title);
        const enrichedMeta = { ...meta, sourceMeta: effectiveSourceMeta };
        setTimeout(() => {
          cacheResolvedStreamToDisk(resolvedStreamUrl, cleanId || metaId, effectiveResolvedId || metaId || cleanId, effectiveSourceMeta?.platform || platform, enrichedMeta).catch(() => {});
        }, 600);
      }
      if (res.writableEnded) return;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(data));
    };

    const resolveYtCandidateStreamDlp = async (candId) => {
      const vid = extractYtIdFromAny(candId);
      if (!vid) return null;
      const vUrl = `https://www.youtube.com/watch?v=${vid}`;
      for (const clientArg of YT_DLP_CLIENTS) {
        const args = [
          '--no-config', '-g', '--no-warnings', '--no-playlist', '--no-check-certificates',
          '--socket-timeout', '10', '--retries', '1',
          '--extractor-args', `youtube:player_client=${clientArg}`,
          '-f', ytDlpQualityFormat,
          '--', vUrl
        ];
        try {
          const raw = await runYtDlp(args, 12000, { quiet: true, noCookies: true });
          const lines = raw.trim().split('\n').map(l => l.trim()).filter(l => l.startsWith('http'));
          for (const line of lines) {
            if (await verifyStreamPlayable(line)) return line;
          }
        } catch (err) {
          const msg = String((err && err.message) || err || '');
          if (/confirm your age|age-restricted|LOGIN_REQUIRED/i.test(msg) && hasYtLoginCookies()) {
            try {
              const retryRaw = await runYtDlp(args, 12000, { quiet: true, noCookies: false });
              const retryLines = retryRaw.trim().split('\n').map(l => l.trim()).filter(l => l.startsWith('http'));
              for (const line of retryLines) {
                if (await verifyStreamPlayable(line)) return line;
              }
            } catch (_) {}
          }
          if (/confirm your age|not a bot|Sign in to confirm|age-restricted|LOGIN_REQUIRED/i.test(msg)) {
            needYtAuth = true;
          }
        }
      }
      return null;
    };

    const resolveYtCandidateStream = async (candId) => {
      const vid = extractYtIdFromAny(candId);
      if (!vid) return null;
      let s = null;
      if (!forceYtDlp) {
        try {
          s = await getVr(vid, quality);
          if (s) return s;
        } catch (_) {}
      }
      try {
        s = await resolveYtCandidateStreamDlp(vid);
        if (s) return s;
      } catch (_) {}
      return null;
    };

    const resolveScCandidateStream = async (candUrl, candId) => {
      let s = null;
      try {
        s = await fetchDirectSoundCloudStreamServer(candUrl || candId, '');
      } catch (_) {}
      if (!s && candUrl && isSafeMediaUrl(candUrl)) {
        try {
          const args = [
            '--no-config', '-g', '--no-warnings', '--no-playlist', '--no-check-certificates',
            '--socket-timeout', '8', '--retries', '1',
            '-f', audioFormat,
            '--', candUrl
          ];
          const raw = await runYtDlp(args, 10000);
          const lines = raw.trim().split('\n').map(l => l.trim()).filter(l => l.startsWith('http'));
          const nonDrm = lines.find(l => !/preview|drm|cf-preview-media/i.test(l));
          if (nonDrm && !nonDrm.includes('/preview/') && !nonDrm.includes('cf-preview-media')) s = nonDrm;
        } catch (_) {}
      }
      return s;
    };

    const failedIds = new Set(blockedIds);

    const canUseDirectYtId = Boolean(
      isYtOrigin &&
      ytExactId &&
      isStrictYtVideoId(ytExactId) &&
      !isSwitchingSource &&
      !failedIds.has(ytExactId)
    );

    const canUseExactScUrl = Boolean(
      exact &&
      rawSource === 'soundcloud' &&
      !forceReset &&
      trackUrl &&
      isSafeMediaUrl(trackUrl) &&
      /soundcloud\.com/i.test(trackUrl) &&
      !failedIds.has(trackUrl) &&
      !failedIds.has(cleanId)
    );

    if (!forShare && canUseExactScUrl) {
      streamUrl = await resolveScCandidateStream(trackUrl, cleanId);
      if (streamUrl) return sendStreamResponse(streamUrl, cleanId);
      finishInflight(null);
      if (!res.writableEnded) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, exact: true, needAuth: needYtAuth, error: 'could not extract exact audio stream' }));
      }
      return;
    }

    if (!forShare && canUseDirectYtId) {
      streamUrl = await resolveYtCandidateStream(ytExactId);
      if (streamUrl) {
        const directPlatform = originPlatform === 'youtube' ? 'youtube' : 'ytmusic';
        return sendStreamResponse(streamUrl, ytExactId, {
          id: ytExactId,
          title: title || '',
          artist: artist || '',
          thumbnail: thumbnail || `https://i.ytimg.com/vi/${ytExactId}/hqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${ytExactId}`,
          platform: directPlatform
        });
      }
      failedIds.add(ytExactId);
    }

    if (!forceReset && !isSwitchingSource && !forceYtDlp && exactMetaKey) {
      const savedSrc = getSavedTrackSource(artist, title);
      if (savedSrc) {
        const savedId = String(savedSrc.resolvedId || '').trim();
        const savedUrl = String(savedSrc.url || '').trim();
        if (savedSrc.platform === 'soundcloud' && (savedUrl || savedId) && !failedIds.has(savedId) && !failedIds.has(savedUrl)) {
          const scStream = await resolveScCandidateStream(savedUrl, savedId);
          if (scStream) return sendStreamResponse(scStream, savedId || cleanId, savedSrc.sourceMeta || null);
        } else if (isStrictYtVideoId(savedId) && !failedIds.has(savedId)) {
          const ytStream = await resolveYtCandidateStream(savedId);
          if (ytStream) return sendStreamResponse(ytStream, savedId, savedSrc.sourceMeta || null);
          failedIds.add(savedId);
        }
      }
    }

    if (forShare && canUseDirectYtId) {
      streamUrl = await resolveYtCandidateStream(ytExactId);
      if (streamUrl) return sendStreamResponse(streamUrl, ytExactId);
    }

    if (!streamUrl && queries.length > 0) {
      const cycleRec = cycleKey ? sourceCycleState.get(cycleKey) : null;
      const prevSaved = (!cycleRec && exactMetaKey) ? getSavedTrackSource(artist, title) : null;
      const prevPlatform = (cycleRec && cycleRec.lastPlatform) || (prevSaved && prevSaved.platform) || '';

      let startSource = 'ytmusic';
      if (forceReset || explicitSwitch) {
        if (['ytmusic', 'soundcloud', 'youtube'].includes(rawSource) && rawSource !== prevPlatform) {
          startSource = rawSource;
        } else if (prevPlatform) {
          startSource = getNextCycleSource(prevPlatform);
        } else if (rawPlatform === 'ytmusic' || rawPlatform === 'soundcloud' || rawPlatform === 'youtube') {
          startSource = getNextCycleSource(rawPlatform);
        } else {
          startSource = 'soundcloud';
        }
        if (cycleRec && cycleRec.triedIds) {
          if (startSource === 'ytmusic' && prevPlatform === 'youtube') {
            cycleRec.triedIds.clear();
          } else {
            for (const tid of cycleRec.triedIds) failedIds.add(tid);
          }
        }
        if (prevSaved) {
          if (prevSaved.resolvedId) failedIds.add(String(prevSaved.resolvedId));
          if (prevSaved.url) failedIds.add(String(prevSaved.url));
        }
      } else if (['ytmusic', 'soundcloud', 'youtube'].includes(rawSource)) {
        startSource = rawSource;
      }

      const sourceOrder = getSourceOrderForCycle(startSource);
      const targetTitle = title || queryQ || queries[0];
      const targetArtist = artist || '';
      const targetDur = Number(duration) || 0;
      const maxCand = needYtAuth ? 1 : 3;

      const dedupeAndScore = (items, tierPlatform) => {
        const seen = new Set();
        const scored = [];
        for (const raw of (items || [])) {
          if (!raw) continue;
          const cid = String(raw.id || '').trim();
          const curl = String(raw.url || '').trim();
          if (tierPlatform !== 'soundcloud' && !isStrictYtVideoId(cid)) continue;
          if (tierPlatform === 'soundcloud' && !cid && !curl) continue;
          if ((cid && failedIds.has(cid)) || (curl && failedIds.has(curl))) continue;
          const dedupeKey = cid || curl;
          if (!dedupeKey || seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          const cand = { ...raw, platform: tierPlatform };
          const score = scoreStreamCandidate(targetTitle, targetArtist, targetDur, cand);
          scored.push({ cand, score });
        }
        scored.sort((a, b) => b.score - a.score);
        return scored;
      };

      const fetchTierCandidates = async (tier) => {
        if (tier === 'ytmusic') {
          const lists = await Promise.all(
            queries.map(qStr => ytmusicSearch(qStr, { limit: 10, timeoutMs: 3000, maxRetries: 0, fallback: false }).catch(() => []))
          );
          return dedupeAndScore(lists.flat(), 'ytmusic');
        }
        if (tier === 'soundcloud') {
          const lists = await Promise.all(
            queries.map(qStr => fetchSoundCloudSearch(qStr, 10, 2500, false).catch(() => []))
          );
          return dedupeAndScore(lists.flat(), 'soundcloud');
        }
        const lists = await Promise.all(
          queries.map(qStr => directYoutubeSearch(qStr, false, 12).catch(() => []))
        );
        return dedupeAndScore(lists.flat(), 'youtube');
      };

      const resolveTierBatch = async (rankedList, tier) => {
        const picks = rankedList.slice(0, maxCand);
        if (!picks.length) return null;
        if (tier === 'soundcloud') {
          for (const { cand } of picks) {
            if (cand.id) failedIds.add(String(cand.id));
            if (cand.url) failedIds.add(String(cand.url));
            const s = await resolveScCandidateStream(cand.url, cand.id);
            if (s) {
              return {
                url: s,
                id: cand.id || null,
                sourceMeta: {
                  id: cand.id || '',
                  title: cand.title || '',
                  artist: cand.artist || '',
                  thumbnail: cand.thumbnail || '',
                  url: cand.url || '',
                  platform: 'soundcloud'
                }
              };
            }
          }
          return null;
        }

        for (const { cand } of picks) {
          failedIds.add(cand.id);
          if (!forceYtDlp) {
            try {
              const fastUrl = await getVr(cand.id, quality);
              if (fastUrl) {
                return {
                  url: fastUrl,
                  id: cand.id,
                  sourceMeta: {
                    id: cand.id,
                    title: cand.title || '',
                    artist: cand.artist || '',
                    thumbnail: cand.thumbnail || `https://i.ytimg.com/vi/${cand.id}/hqdefault.jpg`,
                    url: cand.url || `https://www.youtube.com/watch?v=${cand.id}`,
                    platform: tier
                  }
                };
              }
            } catch (_) {}
          }
        }

        for (const { cand } of picks.slice(0, 1)) {
          try {
            const dlpUrl = await resolveYtCandidateStreamDlp(cand.id);
            if (dlpUrl) {
              return {
                url: dlpUrl,
                id: cand.id,
                sourceMeta: {
                  id: cand.id,
                  title: cand.title || '',
                  artist: cand.artist || '',
                  thumbnail: cand.thumbnail || `https://i.ytimg.com/vi/${cand.id}/hqdefault.jpg`,
                  url: cand.url || `https://www.youtube.com/watch?v=${cand.id}`,
                  platform: tier
                }
              };
            }
          } catch (_) {}
        }
        return null;
      };

      const residualPools = [];
      for (const tier of sourceOrder) {
        const ranked = await fetchTierCandidates(tier);
        const strong = ranked.filter(item => item.score >= 40);
        if (strong.length > 0) {
          const resolved = await resolveTierBatch(strong, tier);
          if (resolved) {
            return sendStreamResponse(resolved.url, resolved.id, resolved.sourceMeta);
          }
        }
        for (const item of ranked) {
          if (item.score < 40 && item.score > -50) {
            residualPools.push({ ...item, tier });
          }
        }
      }

      if (residualPools.length > 0) {
        residualPools.sort((a, b) => b.score - a.score);
        for (const item of residualPools.slice(0, 2)) {
          const resolved = await resolveTierBatch([item], item.tier);
          if (resolved) {
            return sendStreamResponse(resolved.url, resolved.id, resolved.sourceMeta);
          }
        }
      }
    }


    shareWebUrl = '';
    if (forShare && (!streamUrl || streamUrl.includes('.m3u8')) && (title || artist)) {
      try {
        const rawYt = await runYtDlp([
          '--no-config', '--no-warnings', '--no-playlist',
          '--extractor-args', YT_EXTRACTOR_ARGS,
          '--print', '%(webpage_url)s\n%(url)s',
          '-f', 'bestaudio[ext=m4a]/bestaudio',
          'ytsearch1:' + ((artist ? artist + ' - ' : '') + title).trim() + ' audio'
        ], 10000);
        const lines = rawYt.trim().split(String.fromCharCode(10)).map(l => l.trim()).filter(Boolean);
        if (lines.length >= 2) {
          shareWebUrl = lines[0];
          streamUrl = lines[1];
        } else if (lines.length === 1) {
          if (lines[0].startsWith('http') && (lines[0].includes('youtube.com') || lines[0].includes('youtu.be'))) {
            shareWebUrl = lines[0];
          } else if (lines[0].startsWith('http')) {
            streamUrl = lines[0];
          }
        }
      } catch (e) {}
    }
    if (forShare && !shareWebUrl) {
      if (trackUrl && (trackUrl.includes('youtube.com') || trackUrl.includes('youtu.be'))) {
        shareWebUrl = trackUrl;
      } else if (cleanId && isYt) {
        shareWebUrl = `https://www.youtube.com/watch?v=${cleanId}`;
      }
    }

    finishInflight(streamUrl);
  } catch (e) {
    finishInflight(null);
  } finally {
    finishInflight(null);
  }

  if (forShare) {
    if (!res.writableEnded) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        streamUrl: streamUrl || '',
        shareWebUrl: shareWebUrl || ''
      }));
    }
    return;
  }

  if (!streamUrl) {
    if (!res.writableEnded) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, needAuth: needYtAuth, error: 'could not extract audio stream' }));
    }
    return;
  }

  const portVal = typeof ACTIVE_PORT !== 'undefined' ? ACTIVE_PORT : PORT;
  const isHls = streamUrl.includes('.m3u8');
  const proxied = 'http://127.0.0.1:' + portVal + '/api/audio-proxy?url=' + encodeURIComponent(streamUrl);
  const data = {
    success: true,
    isLocal: false,
    streamUrl: isHls ? streamUrl : proxied,
    rawStreamUrl: streamUrl,
    proxyUrl: proxied,
    isHls: isHls
  };

  if (cacheKey) streamUrlCache.set(cacheKey, { timestamp: Date.now(), data });
  if (cleanId) streamUrlCache.set(cleanId.toLowerCase() + '_' + quality, { timestamp: Date.now(), data });
  boundMap(streamUrlCache, 384);

  const reqQueryTail = (parsedUrl && parsedUrl.query) || {};
  const isPrefetchTail = reqQueryTail.prefetch === '1' || reqQueryTail.prefetch === 'true';
  const allowDiskCacheTail = !isPrefetchTail && (reqQueryTail.allowCache === '1' || reqQueryTail.allowCache === 'true');
  if (allowDiskCacheTail && !forShare && streamUrl) {
    setTimeout(() => {
      if (!streamUrl.includes('.m3u8')) {
        cacheResolvedStreamToDisk(streamUrl, cleanId, cleanId, platform, meta).catch(() => {});
      } else {
        downloadTrackToDisk(trackUrl, cleanId, platform, meta).catch(() => {});
      }
    }, 2000);
  }

  if (res.writableEnded) return;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function defaultDownloadsDir() {
  return defaultDownloadDir();
}

function getDownloadsDir() {
  const dir = resolveDownloadDir() || defaultDownloadsDir();
  if (!fs.existsSync(dir)) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  }
  return dir;
}

function sanitizeFilename(str) {
  return (str || 'track')
  .replace(/[<>:"/\\|?*]/g, '')
  .replace(/\s+/g, ' ')
  .trim();
}

const AUDIO_EXTENSIONS = new Set(['.mp3', '.m4a', '.flac', '.opus', '.wav', '.ogg', '.oga', '.aac', '.webm', '.weba']);

let downloadsIndex = null;

let downloadsIndexBuiltAt = 0;

const DOWNLOADS_INDEX_TTL = 15000;

async function buildDownloadsIndex() {
  const dir = getDownloadsDir();
  const map = new Map();
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!AUDIO_EXTENSIONS.has(ext)) continue;
      const base = entry.name.slice(0, entry.name.length - ext.length).toLowerCase();
      if (base) map.set(base, entry.name);
    }
  } catch (e) {}
  downloadsIndex = map;
  downloadsIndexBuiltAt = Date.now();
  return map;
}

async function findDownloadedFile(title, artist) {
  if (!downloadsIndex || Date.now() - downloadsIndexBuiltAt > DOWNLOADS_INDEX_TTL) {
    await buildDownloadsIndex();
  }
  return findDownloadedFileName(downloadsIndex, title, artist);
}

function findDownloadedFileName(index, title, artist) {
  if (!title && !artist) return null;
  const key = `${sanitizeFilename(artist || 'unknown artist')} - ${sanitizeFilename(title || 'untitled')}`.toLowerCase();
  return index.get(key) || null;
}

function sanitizeForLyrics(title, artist) {
  let cleanTitle = (title || '')
  .replace(/\[.*?\]|\(.*?\)/g, '')
  .replace(/official\s*(music)?\s*video|official\s*audio|lyrics|hd|4k|remastered|visualizer|clip\s*officiel|video\s*clip/gi, '')
  .replace(/ft\.?|feat\.?/gi, '')
  .replace(/[^\w\s\u0400-\u04FF]/gi, ' ')
  .replace(/\s+/g, ' ')
  .trim();

  let cleanArtist = (artist || '')
  .replace(/\[.*?\]|\(.*?\)/g, '')
  .replace(/- topic|vevo|records|official/gi, '')
  .replace(/[^\w\s\u0400-\u04FF]/gi, ' ')
  .replace(/\s+/g, ' ')
  .trim();

  return { cleanTitle, cleanArtist };
}

function logNetworkFailure(targetUrl) {
  try {
    const u = new URL(targetUrl);
    logger.log('warn', `${u.host}${u.pathname}`);
  } catch (_) {}
}

function decodeUtf8Chunks(chunks) {
  return Buffer.concat(chunks).toString('utf8');
}

function hasBrokenLyricText(text) {
  return typeof text === 'string' && text.includes('\uFFFD');
}

function isInstrumentalOrBreakcore(title, artist) {
  return /\b(?:instrumental|breakcore|type\s+beat|backing\s+track|minus\s+one|minusovka|минусовка|karaoke\s+version|karaoke\s+mix)\b/i.test(`${title || ''} ${artist || ''}`);
}

function normalizeLyricMeta(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\s*-\s*topic$/i, '')
    .replace(/\s*[\(\[][^)\]]*(?:official\s*(?:music\s*)?(?:audio|video)|lyric\s*video|lyrics?|visualizer|hd|hq|4k)[^)\]]*[\)\]]/gi, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isStrictLyricMatch(reqTitle, reqArtist, candTitle, candArtist) {
  if (isInstrumentalOrBreakcore(reqTitle, reqArtist) || isInstrumentalOrBreakcore(candTitle, candArtist)) {
    return false;
  }
  const t1 = normalizeLyricMeta(reqTitle);
  const t2 = normalizeLyricMeta(candTitle);
  if (!t1 || !t2 || t1 !== t2) return false;
  const a1 = normalizeLyricMeta(reqArtist);
  const a2 = normalizeLyricMeta(candArtist);
  if (!a1 || !a2) return false;
  return a1 === a2;
}

function fetchLyricsDirect(title, artist) {
  return new Promise((resolve) => {
    if (isInstrumentalOrBreakcore(title, artist)) {
      return resolve({ instrumental: true, syncedLyrics: '', plainLyrics: '' });
    }
    const { cleanTitle, cleanArtist } = sanitizeForLyrics(title, artist);
    const apiUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`;

    const req1 = https.get(apiUrl, { headers: { 'User-Agent': 'devsize/2.0' }, timeout: 8000 }, (res) => {
      let data = '';
      const dec = new StringDecoder('utf8');
      res.on('data', c => data += dec.write(c));
      res.on('end', () => {
        data += dec.end();
        try {
          if (res.statusCode === 200) {
            const parsed = JSON.parse(data);
            if (isStrictLyricMatch(title, artist, parsed.trackName || parsed.title || parsed.name, parsed.artistName || parsed.artist)) {
              if (parsed.instrumental) {
                return resolve({ instrumental: true, syncedLyrics: '', plainLyrics: '' });
              }
              if (parsed.syncedLyrics || parsed.plainLyrics) {
                return resolve(parsed.syncedLyrics || parsed.plainLyrics);
              }
            }
          }
        } catch (e) {}

        const query = `${cleanArtist} ${cleanTitle}`.trim();
        const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`;
        const req2 = https.get(searchUrl, { headers: { 'User-Agent': 'devsize/2.0' }, timeout: 8000 }, (res2) => {
          const chunks = [];
          res2.on('data', chunk => chunks.push(chunk));
          res2.on('end', () => {
            const data2 = decodeUtf8Chunks(chunks);
            try {
              const list = JSON.parse(data2);
              if (Array.isArray(list) && list.length > 0) {
                const matched = list.find(item => item && isStrictLyricMatch(title, artist, item.trackName || item.title || item.name, item.artistName || item.artist));
                if (matched) {
                  if (matched.instrumental) {
                    return resolve({ instrumental: true, syncedLyrics: '', plainLyrics: '' });
                  }
                  return resolve(matched.syncedLyrics || matched.plainLyrics || null);
                }
              }
            } catch (e) {}
            resolve(null);
          });
        });
        req2.on('timeout', () => {
          req2.destroy();
          logNetworkFailure(searchUrl);
          resolve(null);
        });
        req2.on('error', () => {
          logNetworkFailure(searchUrl);
          resolve(null);
        });
      });
    });
    req1.on('timeout', () => {
      req1.destroy();
      logNetworkFailure(apiUrl);
      resolve(null);
    });
    req1.on('error', () => {
      logNetworkFailure(apiUrl);
      resolve(null);
    });
  });
}

function curlFetch(url, headers = {}, timeoutSec = 10) {
  return new Promise((resolve) => {
    const headerArgs = [];
    for (const [k, v] of Object.entries(headers)) {
      headerArgs.push('-H', `${k}: ${v}`);
    }
    const defaultHeaders = [
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    ];
    const args = ['-s', '-L', ...defaultHeaders, ...headerArgs, '--max-time', String(timeoutSec), url];
    execFile('curl', args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(stdout);
    });
  });
}

function extractGeniusLyrics(html) {
  if (!html || typeof html !== 'string') return '';
  let lyrics = '';
  const marker = 'data-lyrics-container="true"';
  let pos = 0;
  while (true) {
    const idx = html.indexOf(marker, pos);
    if (idx === -1) break;
    const contentStart = html.indexOf('>', idx) + 1;
    let depth = 1;
    let cur = contentStart;
    while (depth > 0 && cur < html.length) {
      const nextOpen = html.indexOf('<div', cur);
      const nextClose = html.indexOf('</div>', cur);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++;
        cur = nextOpen + 4;
      } else {
        depth--;
        if (depth === 0) {
          const block = html.substring(contentStart, nextClose);
          lyrics += (lyrics ? '\n' : '') + block;
          pos = nextClose + 6;
          break;
        }
        cur = nextClose + 6;
      }
    }
    if (depth > 0) break;
  }
  lyrics = lyrics.replace(/<div[^>]*data-exclude-from-selection="true"[^>]*>[\s\S]*?<\/div>/gi, '');
  let text = lyrics
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (m, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16)));

  text = text.replace(/\[(?!(?:instrumental|music|intro|outro|solo)\b)[^\]]*\]/gi, '').replace(/\n{3,}/g, '\n\n');

  const lines = text.split('\n')
    .map(l => l.trim())
    .filter(l => {
      if (!l) return false;
      if (/Read More/i.test(l)) return false;
      if (/\b(?:Contributors|Translations|Romanization)\b/i.test(l)) return false;
      if (/^\d*\s*Contributors/i.test(l)) return false;
      if (/(?:Lyrics|Текст песни)\s*$/i.test(l)) return false;
      if (/\b(?:Lyrics|Текст песни)\b/i.test(l) && (l.length > 40 || /Read More/i.test(l))) return false;
      if (/^You might also like$/i.test(l)) return false;
      if (/^\d*\s*Embed$/i.test(l)) return false;
      return true;
    });
  let cleanLyrics = lines.join('\n').trim();
  cleanLyrics = cleanLyrics.replace(/^[^\n]*\b(?:Lyrics|Текст песни)\b[^\n]*\n+/i, '').trim();
  const splitted = cleanLyrics.split('\n');
  if (splitted.length >= 8) {
    const half = Math.floor(splitted.length / 2);
    if (splitted.slice(0, half).join('\n').trim() === splitted.slice(half).join('\n').trim()) {
      cleanLyrics = splitted.slice(0, half).join('\n').trim();
    }
  }
  return cleanLyrics;
}

const GENIUS_BROWSER_HEADERS = {
  'Accept': 'application/json, text/plain, */*',
  'Referer': 'https://genius.com/',
  'Origin': 'https://genius.com',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
};

async function fetchGeniusApiJson(endpointUrl, timeoutMs = 7000) {
  try {
    const raw = await curlFetch(endpointUrl, GENIUS_BROWSER_HEADERS, Math.ceil(timeoutMs / 1000));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed) return parsed;
    }
  } catch (_) {}
  return await httpGetJson(endpointUrl, timeoutMs, GENIUS_BROWSER_HEADERS);
}

async function fetchGeniusPageHtml(pageUrl, timeoutMs = 8000) {
  try {
    const raw = await curlFetch(pageUrl, {
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Referer': 'https://genius.com/'
    }, Math.ceil(timeoutMs / 1000));
    if (raw && raw.length > 500) return raw;
  } catch (_) {}
  const res = await fetchHtmlWithRedirects(pageUrl, 5, timeoutMs).catch(() => null);
  return res?.body || null;
}

function isGeniusLyricMatch(reqTitle, reqArtist, candTitle, candArtist) {
  if (isInstrumentalOrBreakcore(reqTitle, reqArtist) || isInstrumentalOrBreakcore(candTitle, candArtist)) {
    return false;
  }
  const t1 = normalizeLyricMeta(reqTitle);
  const t2 = normalizeLyricMeta(candTitle);
  if (!t1 || !t2) return false;

  const a1 = normalizeLyricMeta(reqArtist);
  const a2 = normalizeLyricMeta(candArtist);

  if (a1 && a2) {
    const artistMatch = a1 === a2 || a1.includes(a2) || a2.includes(a1);
    if (!artistMatch) return false;
  }

  if (t1 === t2) return true;
  if (t2.startsWith(t1) || t1.startsWith(t2)) return true;
  if (t2.includes(t1) || t1.includes(t2)) return true;
  return false;
}

async function fetchGeniusCandidates(title, artist, duration = 0) {
  const candidates = [];
  try {
    if (isInstrumentalOrBreakcore(title, artist)) return [];
    const { cleanTitle, cleanArtist } = sanitizeForLyrics(title, artist);
    const queries = [];
    const q1 = `${cleanTitle} ${cleanArtist}`.trim();
    if (q1) queries.push(q1);
    const q2 = `${title || ''} ${artist || ''}`.trim();
    if (q2 && q2 !== q1) queries.push(q2);
    if (!queries.length) return [];

    const seenUrls = new Set();
    const hitsToFetch = [];

    for (const q of queries) {
      const data = await fetchGeniusApiJson(`https://genius.com/api/search/multi?q=${encodeURIComponent(q)}`, 6000);
      const sections = data?.response?.sections || [];
      for (const sec of sections) {
        if (!Array.isArray(sec?.hits)) continue;
        for (const h of sec.hits) {
          const res = h?.result;
          const url = res?.url;
          if (!url || typeof url !== 'string' || !url.endsWith('-lyrics') || seenUrls.has(url)) continue;
          if (res.instrumental) continue;

          const cTitle = res.title || '';
          const cArtist = res.primary_artist?.name || res.artist_names || '';
          if (isGeniusLyricMatch(title, artist, cTitle, cArtist) || isGeniusLyricMatch(cleanTitle, cleanArtist, cTitle, cArtist)) {
            seenUrls.add(url);
            hitsToFetch.push({
              id: res.id,
              title: cTitle,
              artist: cArtist,
              url
            });
            if (hitsToFetch.length >= 3) break;
          }
        }
        if (hitsToFetch.length >= 3) break;
      }
      if (hitsToFetch.length >= 3) break;
    }

    const lyricsPromises = hitsToFetch.map(async (hit) => {
      try {
        const html = await fetchGeniusPageHtml(hit.url, 8000);
        if (!html) return null;
        const lyrics = extractGeniusLyrics(html);
        if (!lyrics || !lyrics.trim()) return null;
        return {
          id: `genius_${hit.id}`,
          provider: 'genius',
          providerKey: `genius:${hit.id}`,
          trackName: hit.title,
          artistName: hit.artist,
          duration: duration || 0,
          syncedLyrics: '',
          plainLyrics: lyrics,
          instrumental: false,
          url: hit.url
        };
      } catch (_) {
        return null;
      }
    });

    const results = await Promise.allSettled(lyricsPromises);
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) {
        candidates.push(r.value);
      }
    }
  } catch (_) {}
  return candidates;
}

async function fetchGeniusLyrics(title, artist) {
  try {
    const candidates = await fetchGeniusCandidates(title, artist, 0);
    if (candidates && candidates.length > 0) {
      return candidates[0].plainLyrics || null;
    }
    return null;
  } catch (_) {
    return null;
  }
}

function parseYrcWords(rest) {
  const wordRegex = /\((\d+),(\d+)(?:,\d+)?\)([^\(]*)/g;
  const words = [];
  let curWord = null;
  let wMatch;
  while ((wMatch = wordRegex.exec(rest)) !== null) {
    const wStartMs = parseInt(wMatch[1], 10);
    const wDurMs = parseInt(wMatch[2], 10);
    const rawText = wMatch[3];
    const startSec = wStartMs / 1000;
    const endSec = (wStartMs + wDurMs) / 1000;
    const isCjk = /[\u4e00-\u9fa5\u3040-\u30ff]/.test(rawText);

    if (curWord && (isCjk || /[\u4e00-\u9fa5\u3040-\u30ff]/.test(curWord.text))) {
      curWord.text = curWord.text.trim();
      if (curWord.text) words.push(curWord);
      curWord = null;
    }

    if (!curWord) {
      curWord = { text: rawText, start: startSec, end: endSec };
    } else {
      curWord.text += rawText;
      curWord.end = Math.max(curWord.end, endSec);
    }

    if (/\s/.test(rawText) || isCjk) {
      curWord.text = curWord.text.trim();
      if (curWord.text) words.push(curWord);
      curWord = null;
    }
  }
  if (curWord) {
    curWord.text = curWord.text.trim();
    if (curWord.text) words.push(curWord);
  }
  return words;
}

function parseYrc(yrcText) {
  const lines = [];
  const lineRegex = /^\[(\d+),(\d+)\](.*)$/;

  for (const rawLine of (yrcText || '').split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const match = lineRegex.exec(trimmed);
    if (!match) continue;

    const lineStartMs = parseInt(match[1], 10);
    const lineDurMs = parseInt(match[2], 10);
    const lineStart = lineStartMs / 1000;
    const lineEnd = (lineStartMs + lineDurMs) / 1000;
    const rest = match[3];

    const words = parseYrcWords(rest);
    if (words.length > 0) {
      const fullText = words.map(w => w.text).join(' ').trim();
      if (fullText && !fullText.startsWith('作词') && !fullText.startsWith('作曲') && !fullText.startsWith('制作人')) {
        lines.push({
          start: lineStart,
          end: lineEnd,
          text: fullText,
          words: words
        });
      }
    }
  }
  return lines;
}

let musixmatchToken = null;

let musixmatchTokenExpires = 0;

async function getMusixmatchToken() {
  if (musixmatchToken && Date.now() < musixmatchTokenExpires) {
    return musixmatchToken;
  }
  try {
    const res = await fetch('https://apic-desktop.musixmatch.com/ws/1.1/token.get?app_id=web-desktop-app-v1.0', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
    });
    if (res.ok) {
      const data = await res.json();
      const token = data?.message?.body?.user_token;
      if (token) {
        musixmatchToken = token;
        musixmatchTokenExpires = Date.now() + 24 * 3600 * 1000;
        return token;
      }
    }
  } catch (_) {}
  return musixmatchToken || '';
}

const fetchLrcLib = fetchLyricsDirect;

async function fetchMusixmatchLyrics(title, artist) {
  try {
    const token = await getMusixmatchToken();
    const cleanTitle = (title || '').replace(/\s*[\(\[][^\)\]]*(?:feat|ft|remix|official|audio)[^\)\]]*[\)\]]/gi, '').trim();
    const cleanArtist = (artist || '').replace(/ - Topic|VEVO/gi, '').trim();
    const qTrack = encodeURIComponent(cleanTitle || title);
    const qArtist = encodeURIComponent(cleanArtist || artist);
    const tokParam = token ? `&usertoken=${encodeURIComponent(token)}` : '';

    const macroUrl = `https://apic-desktop.musixmatch.com/ws/1.1/macro.subtitles.get?app_id=web-desktop-app-v1.0${tokParam}&q_track=${qTrack}&q_artist=${qArtist}`;
    const res = await fetch(macroUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
    });
    if (res.ok) {
      const data = await res.json();
      const macro = data?.message?.body?.macro_calls;
      if (macro) {
        const trackObj = macro['matcher.track.get']?.message?.body?.track || macro['track.get']?.message?.body?.track;
        if (!trackObj || !isStrictLyricMatch(title, artist, trackObj.track_name, trackObj.artist_name)) {
          return null;
        }
        const subList = macro['track.subtitles.get']?.message?.body?.subtitle_list;
        const subBody = subList?.[0]?.subtitle?.subtitle_body || '';
        const lyrBody = macro['track.lyrics.get']?.message?.body?.lyrics?.lyrics_body || '';
        if (subBody || lyrBody) {
          return { syncedLyrics: subBody || '', plainLyrics: lyrBody || '' };
        }
      }
    }

    const trackRes = await fetch(`https://apic-desktop.musixmatch.com/ws/1.1/matcher.track.get?app_id=web-desktop-app-v1.0${tokParam}&q_track=${qTrack}&q_artist=${qArtist}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
    }).catch(() => null);
    if (trackRes && trackRes.ok) {
      const trackData = await trackRes.json().catch(() => null);
      const trackObj = trackData?.message?.body?.track;
      if (!trackObj || !isStrictLyricMatch(title, artist, trackObj.track_name, trackObj.artist_name)) {
        return null;
      }
    } else {
      return null;
    }

    let synced = '';
    let plain = '';
    const subUrl = `https://apic-desktop.musixmatch.com/ws/1.1/matcher.subtitle.get?app_id=web-desktop-app-v1.0${tokParam}&q_track=${qTrack}&q_artist=${qArtist}`;
    const subRes = await fetch(subUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }).catch(() => null);
    if (subRes && subRes.ok) {
      const subData = await subRes.json().catch(() => null);
      synced = subData?.message?.body?.subtitle?.subtitle_body || '';
    }

    const lyrUrl = `https://apic-desktop.musixmatch.com/ws/1.1/matcher.lyrics.get?app_id=web-desktop-app-v1.0${tokParam}&q_track=${qTrack}&q_artist=${qArtist}`;
    const lyrRes = await fetch(lyrUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }).catch(() => null);
    if (lyrRes && lyrRes.ok) {
      const lyrData = await lyrRes.json().catch(() => null);
      plain = lyrData?.message?.body?.lyrics?.lyrics_body || '';
    }

    if (synced || plain) {
      return { syncedLyrics: synced, plainLyrics: plain };
    }
  } catch (_) {}
  return null;
}

async function fetchKugouLyrics(title, artist, durationSec = 0) {
  try {
    const durMs = Math.round((durationSec || 0) * 1000);
    const searchUrl = `http://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(artist + ' - ' + title)}&duration=${durMs}&hash=`;
    const res = await fetch(searchUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
    });
    if (!res.ok) return null;
    const json = await res.json();
    const candidates = Array.isArray(json?.candidates) ? json.candidates : [];
    const validCandidates = candidates.filter(cand =>
      cand && isStrictLyricMatch(title, artist, cand.songname || cand.filename?.split('-')[1], cand.singername || cand.filename?.split('-')[0])
    );
    if (!validCandidates.length) return null;
    const cand = validCandidates[0];
    if (!cand || !cand.id || !cand.accesskey) return null;

    const dlUrl = `http://lyrics.kugou.com/download?ver=1&client=pc&id=${cand.id}&accesskey=${cand.accesskey}&fmt=lrc&charset=utf8`;
    const dlRes = await fetch(dlUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
    });
    if (!dlRes.ok) return null;
    const dlJson = await dlRes.json();
    if (!dlJson || !dlJson.content) return null;

    let lrcText = Buffer.from(dlJson.content, 'base64').toString('utf8');
    lrcText = lrcText.replace(/^\[(id|ti|ar|al|by|hash|sign|qq|total|offset):[^\]]*\]\r?\n?/gim, '').trim();

    if (lrcText) {
      return { syncedLyrics: lrcText, plainLyrics: '' };
    }
  } catch (_) {}
  return null;
}

function fetchNeteaseLyrics(title, artist, targetDuration) {
  return new Promise((resolve) => {
    if (isInstrumentalOrBreakcore(title, artist)) return resolve(null);
    const cleanQuery = (title + ' ' + artist)
      .replace(/\s*\(feat\.[^)]*\)/gi, '')
      .replace(/\s*\[feat\.[^\]]*\]/gi, '')
      .replace(/\s*\(featuring[^)]*\)/gi, '')
      .replace(/\s*feat\.[^\s]+/gi, '')
      .replace(/\s*-\s*remaster(ed)?(\s*\d+)?/gi, '')
      .replace(/\s*\(live[^)]*\)/gi, '')
      .replace(/\s*\[live[^\]]*\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    const fetchLyric = (songId) => {
      const lyricUrl = `http://music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1`;
      const lReq = http.get(lyricUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://music.163.com' },
        timeout: 8000
      }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const d = decodeUtf8Chunks(chunks);
          if (res.statusCode !== 200) return resolve(null);
          try {
            const j = JSON.parse(d);
            const lrc = j.lrc && j.lrc.lyric;
            if (lrc && /\[\d{2}:\d{2}/.test(lrc)) {
              return resolve({ syncedLyrics: lrc, plainLyrics: '' });
            } else if (lrc) {
              return resolve({ syncedLyrics: '', plainLyrics: lrc });
            }
          } catch (_) {}
          resolve(null);
        });
      });
      lReq.on('timeout', () => { lReq.destroy(); resolve(null); });
      lReq.on('error', () => resolve(null));
    };

    const searchUrl = `http://music.163.com/api/search/get/web?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`;
    const u = new URL(searchUrl);
    const sReq = http.get({
      hostname: u.hostname,
      path: u.pathname + u.search,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://music.163.com' },
      timeout: 8000
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const d = decodeUtf8Chunks(chunks);
        if (res.statusCode !== 200) return resolve(null);
        try {
          const j = JSON.parse(d);
          const songs = (j.result && j.result.songs) || [];
          const validSongs = songs.filter(s =>
            s && isStrictLyricMatch(title, artist, s.name, (s.artists || s.ar || []).map(a => a.name).join(' '))
          );
          if (!validSongs.length) return resolve(null);
          const matched = validSongs.find(song => {
            if (targetDuration && targetDuration > 0) {
              const songDur = (song.dt || song.duration || 0) / 1000;
              if (Math.abs(songDur - targetDuration) > 4) return false;
            }
            return true;
          });
          if (matched && matched.id) {
            return fetchLyric(matched.id);
          }
        } catch (_) {}
        resolve(null);
      });
    });
    sReq.on('timeout', () => { sReq.destroy(); resolve(null); });
    sReq.on('error', () => resolve(null));
  });
}

function fetchNetEaseWords(title, artist, targetDuration) {
  return new Promise((resolve) => {
    if (isInstrumentalOrBreakcore(title, artist)) return resolve(null);
    const cleanQuery = (title + ' ' + artist)
      .replace(/\s*\(feat\.[^)]*\)/gi, '')
      .replace(/\s*\[feat\.[^\]]*\]/gi, '')
      .replace(/\s*\(featuring[^)]*\)/gi, '')
      .replace(/\s*feat\.[^\s]+/gi, '')
      .replace(/\s*-\s*remaster(ed)?(\s*\d+)?/gi, '')
      .replace(/\s*\(live[^)]*\)/gi, '')
      .replace(/\s*\[live[^\]]*\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    const fetchLyric = (songId) => {
      const lyricUrl = `http://music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1&yv=1`;
      const lReq = http.get(lyricUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://music.163.com' },
        timeout: 8000
      }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const d = decodeUtf8Chunks(chunks);
          if (res.statusCode !== 200) {
            logNetworkFailure(lyricUrl);
            return resolve(null);
          }
          try {
            const j = JSON.parse(d);
            if (j.yrc && j.yrc.lyric) {
              const lines = parseYrc(j.yrc.lyric);
              if (lines.length > 0) return resolve(lines);
            }
          } catch (_) {}
          resolve(null);
        });
      });
      lReq.on('timeout', () => {
        lReq.destroy();
        logNetworkFailure(lyricUrl);
        resolve(null);
      });
      lReq.on('error', () => {
        logNetworkFailure(lyricUrl);
        resolve(null);
      });
    };

    const trySearch = (searchUrl, isWeb) => {
      const u = new URL(searchUrl);
      const sReq = http.get({
        hostname: u.hostname,
        path: u.pathname + u.search,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://music.163.com' },
        timeout: 8000
      }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const d = decodeUtf8Chunks(chunks);
          if (res.statusCode !== 200) {
            logNetworkFailure(searchUrl);
            if (isWeb) {
              return trySearch(`http://music.163.com/api/search/get?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, false);
            }
            return resolve(null);
          }
          try {
            const j = JSON.parse(d);
            const songs = (j.result && j.result.songs) || [];
            const validSongs = songs.filter(s =>
              s && isStrictLyricMatch(title, artist, s.name, (s.artists || s.ar || []).map(a => a.name).join(' '))
            );
            if (validSongs.length > 0) {
              const matched = validSongs.find(song => {
                if (targetDuration && targetDuration > 0) {
                  const songDur = (song.dt || song.duration || 0) / 1000;
                  if (Math.abs(songDur - targetDuration) > 3) return false;
                }
                return true;
              });
              if (matched && matched.id) {
                return fetchLyric(matched.id);
              }
            }
          } catch (_) {}
          if (isWeb) {
            trySearch(`http://music.163.com/api/search/get?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, false);
          } else {
            resolve(null);
          }
        });
      });
      sReq.on('timeout', () => {
        sReq.destroy();
        logNetworkFailure(searchUrl);
        if (isWeb) {
          trySearch(`http://music.163.com/api/search/get?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, false);
        } else {
          resolve(null);
        }
      });
      sReq.on('error', () => {
        logNetworkFailure(searchUrl);
        if (isWeb) {
          trySearch(`http://music.163.com/api/search/get?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, false);
        } else {
          resolve(null);
        }
      });
    };

    trySearch(`http://music.163.com/api/search/get/web?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, true);
  });
}

function normalizeLyricsProvider(raw) {
  const v = String(raw || '').toLowerCase().trim();
  if (!v || v === 'auto' || v === 'ttml') return '';
  if (v.includes('apple') || v === 'amll' || v === 'amll-ttml') return 'apple-music';
  if (v.includes('musixmatch') || v === 'mxm' || v === 'richsync') return 'musixmatch';
  if (v.includes('lyricsplus') || v.includes('lyrics-plus') || v === 'kpoe') return 'lyricsplus';
  if (v.includes('lrclib') || v === 'lrc') return 'lrclib';
  if (v.includes('netease') || v === 'ncm' || v === 'yrc') return 'netease';
  if (v.includes('genius')) return 'genius';
  if (v.includes('qq') || v === 'qrc') return 'qqmusic';
  if (v.includes('kugou') || v === 'krc') return 'kugou';
  if (v.includes('spotify')) return 'spotify';
  if (v === 'custom' || v === 'local') return 'local';
  return v;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
}

function parseTtmlTime(ts) {
  const s = String(ts || '').trim();
  if (!s) return NaN;
  if (/^\d+(?:\.\d+)?ms$/i.test(s)) return parseFloat(s) / 1000;
  if (/^\d+(?:\.\d+)?s$/i.test(s)) return parseFloat(s);
  const parts = s.split(':');
  if (parts.length === 3) {
    return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
  }
  if (parts.length === 2) {
    return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
  }
  return parseFloat(s);
}

function mergeSyllableTokens(tokens) {
  const words = [];
  let cur = null;
  const cjkRe = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    if (!tk || typeof tk.text !== 'string') continue;
    const raw = tk.text;
    const trimmed = raw.trim();
    const start = Number(tk.start);
    const end = Math.max(start + 0.05, Number(tk.end) || (start + 0.25));
    const startsWithSpace = /^\s/.test(raw);
    const endsWithSpace = /\s$/.test(raw) || Boolean(tk.hasSpaceAfter);
    if (!trimmed) {
      if (cur) {
        words.push(cur);
        cur = null;
      }
      continue;
    }
    const isCjk = cjkRe.test(trimmed);
    if (cur && (startsWithSpace || isCjk || cjkRe.test(cur.text))) {
      words.push(cur);
      cur = null;
    }
    if (!cur) {
      cur = { text: trimmed, start, end };
    } else {
      cur.text += trimmed;
      cur.end = Math.max(cur.end, end);
    }
    if (endsWithSpace || isCjk) {
      words.push(cur);
      cur = null;
    }
  }
  if (cur) words.push(cur);
  return words;
}

function stripTtmlRoleSpans(xml) {
  let out = String(xml || '');
  const openRoleRe = /<span\b[^>]*\bttm:role=["']x-(?:translation|roman|bg)["'][^>]*>/i;
  let guard = 0;
  while (guard++ < 500) {
    const m = openRoleRe.exec(out);
    if (!m) break;
    let depth = 1;
    let cur = m.index + m[0].length;
    while (depth > 0 && cur < out.length) {
      const nextOpen = out.indexOf('<span', cur);
      const nextClose = out.indexOf('</span>', cur);
      if (nextClose === -1) {
        cur = out.length;
        break;
      }
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++;
        cur = nextOpen + 5;
      } else {
        depth--;
        cur = nextClose + 7;
      }
    }
    out = out.slice(0, m.index) + out.slice(cur);
  }
  return out;
}

function parseTtmlLyrics(xml) {
  if (!xml || typeof xml !== 'string') return [];
  const cleaned = stripTtmlRoleSpans(xml).replace(/<br\s*\/?>/gi, ' ');
  const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  const spanRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
  const attrVal = (attrs, name) => {
    const m = new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(attrs || '');
    return m ? m[1] : '';
  };
  const lines = [];
  let pm;
  while ((pm = pRegex.exec(cleaned)) !== null) {
    const pAttrs = pm[1];
    const pInner = pm[2];
    const pBegin = parseTtmlTime(attrVal(pAttrs, 'begin'));
    const tokens = [];
    spanRegex.lastIndex = 0;
    let sm;
    let lastEndIdx = 0;
    while ((sm = spanRegex.exec(pInner)) !== null) {
      const sAttrs = sm[1];
      if (/x-(?:translation|roman|bg)/i.test(sAttrs)) {
        lastEndIdx = spanRegex.lastIndex;
        continue;
      }
      const between = pInner.slice(lastEndIdx, sm.index).replace(/<[^>]+>/g, '');
      if (tokens.length > 0 && /\s/.test(between)) {
        tokens[tokens.length - 1].hasSpaceAfter = true;
      }
      lastEndIdx = spanRegex.lastIndex;
      const sBegin = parseTtmlTime(attrVal(sAttrs, 'begin'));
      const sEnd = parseTtmlTime(attrVal(sAttrs, 'end'));
      const sText = decodeXmlEntities(sm[2].replace(/<[^>]+>/g, ''));
      if (!isNaN(sBegin) && sText) {
        tokens.push({
          text: sText,
          start: sBegin,
          end: (!isNaN(sEnd) && sEnd > sBegin) ? sEnd : (sBegin + 0.25),
          hasSpaceAfter: /\s$/.test(sText)
        });
      }
    }
    const words = mergeSyllableTokens(tokens);
    if (words.length > 0) {
      const lineStart = words[0].start;
      const lineEnd = words[words.length - 1].end;
      const fullText = words.map(w => w.text).join(' ').trim();
      if (fullText) {
        lines.push({
          start: !isNaN(pBegin) ? Math.min(pBegin, lineStart) : lineStart,
          end: Math.max(lineStart + 0.05, lineEnd),
          text: fullText,
          words
        });
      }
    }
  }
  return lines.length >= 3 ? lines : [];
}

function formatEnhancedLrcTimestamp(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.round((rem - whole) * 100));
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function wordLinesToLrc(lines) {
  if (!Array.isArray(lines) || !lines.length) return '';
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const lineStart = Number(line.start);
    if (isNaN(lineStart)) continue;
    const prefix = `[${formatEnhancedLrcTimestamp(lineStart)}]`;
    if (Array.isArray(line.words) && line.words.length > 0) {
      const parts = [];
      for (let j = 0; j < line.words.length; j++) {
        const w = line.words[j];
        if (!w || !w.text) continue;
        const wStart = Number(w.start);
        if (isNaN(wStart)) continue;
        const rawEnd = Number(w.end);
        const wEnd = (!isNaN(rawEnd) && rawEnd > wStart) ? Math.max(wStart + 0.05, rawEnd) : (wStart + 0.25);
        parts.push(`<${formatEnhancedLrcTimestamp(wStart)}>${w.text}<${formatEnhancedLrcTimestamp(wEnd)}>`);
      }
      if (parts.length > 0) {
        out.push(`${prefix}${parts.join(' ')}`);
      }
    } else if (line.text) {
      out.push(`${prefix}${line.text}`);
    }
  }
  return out.join('\n');
}

function firstPriorityResult(promises, graceMs = 180) {
  return new Promise((resolve) => {
    const total = promises.length;
    if (total === 0) return resolve(null);
    // A lower-priority hit gives preferred providers a short head start.
    // A miss never stops a slower provider from returning the only result.
    const pending = new Set(promises.keys());
    let best = total, value = null, timer, done = false;
    function finish() {
      done = true;
      clearTimeout(timer);
      resolve(value);
    }
    promises.forEach((p, index) => {
      Promise.resolve(p).catch(() => null).then(result => {
        if (done) return;
        pending.delete(index);
        if (result && index < best) {
          best = index;
          value = result;
        }
        if (!pending.size || pending.values().next().value > best) finish();
        else if (value && !timer) timer = setTimeout(finish, graceMs);
      });
    });
  });
}

async function fetchLyricsPlusWords(title, artist, durationSec = 0) {
  if (isInstrumentalOrBreakcore(title, artist)) return null;
  const { cleanTitle, cleanArtist } = sanitizeForLyrics(title, artist);
  if (!cleanTitle) return null;
  const durParam = durationSec > 0 ? `&duration=${Math.round(durationSec)}` : '';
  const query = `title=${encodeURIComponent(cleanTitle)}&artist=${encodeURIComponent(cleanArtist)}${durParam}&source=apple,lyricsplus,musixmatch,spotify,musixmatch-word`;
  const endpoints = [
    `https://lyricsplus.prjktla.workers.dev/v2/lyrics/get?${query}`,
    `https://lyrics-plus-backend.vercel.app/v2/lyrics/get?${query}`
  ];
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(6000)
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (!data) continue;
      const meta = data.metadata || {};
      if (meta.title && meta.artist && !isGeniusLyricMatch(title, artist, meta.title, meta.artist) && !isGeniusLyricMatch(cleanTitle, cleanArtist, meta.title, meta.artist)) {
        continue;
      }
      const provider = normalizeLyricsProvider(meta.source || data.source || 'lyricsplus') || 'lyricsplus';
      if (typeof data.ttml === 'string' && data.ttml.includes('<p')) {
        const parsed = parseTtmlLyrics(data.ttml);
        if (parsed.length >= 3) return { provider, lines: parsed };
      }
      if (Array.isArray(data.lyrics) && data.lyrics.length >= 3) {
        const lines = [];
        let wordTimedLines = 0;
        for (const item of data.lyrics) {
          if (!item) continue;
          const lStart = Number(item.time) / 1000;
          const lDur = Number(item.duration) / 1000;
          if (isNaN(lStart)) continue;
          const lEnd = lDur > 0 ? (lStart + lDur) : (lStart + 3.0);
          if (Array.isArray(item.syllabus) && item.syllabus.length > 0) {
            const syllabusItems = item.syllabus.filter(s => s && !s.isBackground && typeof s.text === 'string');
            const tokens = syllabusItems.map((s, sIdx) => {
              const st = Number(s.time) / 1000;
              const sd = Number(s.duration) / 1000;
              const nextS = syllabusItems[sIdx + 1];
              const nextSt = nextS ? Number(nextS.time) / 1000 : NaN;
              const safeStart = isNaN(st) ? lStart : st;
              const fallbackEnd = (Number.isFinite(nextSt) && nextSt > safeStart)
                ? nextSt
                : (lEnd > safeStart ? lEnd : safeStart + 0.4);
              return {
                text: s.text,
                start: safeStart,
                end: (sd > 0) ? (safeStart + sd) : fallbackEnd,
                hasSpaceAfter: /\s$/.test(s.text)
              };
            });
            const words = mergeSyllableTokens(tokens);
            if (words.length > 0) {
              wordTimedLines++;
              const text = words.map(w => w.text).join(' ').trim();
              if (text) {
                lines.push({
                  start: lStart,
                  end: Math.max(lEnd, words[words.length - 1].end),
                  text,
                  words
                });
              }
            }
          }
        }
        if (wordTimedLines >= 3 && lines.length >= 3) {
          return { provider, lines };
        }
      }
    } catch (_) {}
  }
  return null;
}

async function fetchAmllTtmlWords(title, artist, durationSec = 0) {
  if (isInstrumentalOrBreakcore(title, artist)) return null;
  const { cleanTitle, cleanArtist } = sanitizeForLyrics(title, artist);
  if (!cleanTitle) return null;
  try {
    const searchUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(`${cleanArtist} ${cleanTitle}`.trim())}&entity=song&limit=6`;
    const sr = await fetch(searchUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(2400)
    });
    if (!sr.ok) return null;
    const sj = await sr.json();
    const results = Array.isArray(sj?.results) ? sj.results : [];
    const matched = results.find(item => {
      if (!item || !item.trackId) return false;
      if (!isGeniusLyricMatch(title, artist, item.trackName, item.artistName) && !isGeniusLyricMatch(cleanTitle, cleanArtist, item.trackName, item.artistName)) {
        return false;
      }
      if (durationSec > 0 && item.trackTimeMillis) {
        const diff = Math.abs((item.trackTimeMillis / 1000) - durationSec);
        if (diff > 8) return false;
      }
      return true;
    });
    if (!matched || !matched.trackId) return null;
    const ttmlUrls = [
      `https://cdn.jsdelivr.net/gh/Steve-xmh/amll-ttml-db@main/am-lyrics/${matched.trackId}.ttml`,
      `https://raw.githubusercontent.com/Steve-xmh/amll-ttml-db/main/am-lyrics/${matched.trackId}.ttml`
    ];
    for (const ttmlUrl of ttmlUrls) {
      try {
        const tr = await fetch(ttmlUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
          signal: AbortSignal.timeout(2400)
        });
        if (!tr.ok) continue;
        const xml = await tr.text();
        const lines = parseTtmlLyrics(xml);
        if (lines.length >= 3) {
          return { provider: 'apple-music', lines };
        }
      } catch (_) {}
    }
  } catch (_) {}
  return null;
}

async function fetchMusixmatchRichsyncWords(title, artist, durationSec = 0) {
  if (isInstrumentalOrBreakcore(title, artist)) return null;
  try {
    const token = await getMusixmatchToken();
    const { cleanTitle, cleanArtist } = sanitizeForLyrics(title, artist);
    const qTrack = encodeURIComponent(cleanTitle || title);
    const qArtist = encodeURIComponent(cleanArtist || artist);
    const tokParam = token ? `&usertoken=${encodeURIComponent(token)}` : '';
    const macroUrl = `https://apic-desktop.musixmatch.com/ws/1.1/macro.subtitles.get?format=json&namespace=lyrics_richsynched&subtitle_format=mxm&app_id=web-desktop-app-v1.0${tokParam}&q_track=${qTrack}&q_artist=${qArtist}`;
    const res = await fetch(macroUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(3400)
    });
    if (!res.ok) return null;
    const data = await res.json();
    const macro = data?.message?.body?.macro_calls;
    if (!macro) return null;
    const trackObj = macro['matcher.track.get']?.message?.body?.track || macro['track.get']?.message?.body?.track;
    if (!trackObj || !isStrictLyricMatch(title, artist, trackObj.track_name, trackObj.artist_name)) {
      return null;
    }
    if (durationSec > 0 && trackObj.track_length && Math.abs(Number(trackObj.track_length) - durationSec) > 8) {
      return null;
    }
    let richBody = macro['track.richsync.get']?.message?.body?.richsync?.richsync_body || '';
    if (!richBody && trackObj.commontrack_id) {
      const rsRes = await fetch(`https://apic-desktop.musixmatch.com/ws/1.1/track.richsync.get?format=json&app_id=web-desktop-app-v1.0${tokParam}&commontrack_id=${encodeURIComponent(trackObj.commontrack_id)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(2500)
      }).catch(() => null);
      if (rsRes && rsRes.ok) {
        const rsData = await rsRes.json().catch(() => null);
        richBody = rsData?.message?.body?.richsync?.richsync_body || '';
      }
    }
    if (!richBody) return null;
    const parsed = typeof richBody === 'string' ? JSON.parse(richBody) : richBody;
    if (!Array.isArray(parsed) || parsed.length < 3) return null;
    const lines = [];
    for (const row of parsed) {
      if (!row || !Array.isArray(row.l)) continue;
      const lineStart = Number(row.ts);
      const lineEnd = Number(row.te);
      if (isNaN(lineStart)) continue;
      const tokens = [];
      for (let i = 0; i < row.l.length; i++) {
        const seg = row.l[i];
        const nextSeg = row.l[i + 1];
        if (!seg || typeof seg.c !== 'string') continue;
        const wStart = lineStart + (Number(seg.o) || 0);
        let wEnd;
        if (nextSeg) {
          wEnd = lineStart + (Number(nextSeg.o) || 0);
        } else {
          const rawTail = lineEnd > wStart ? (lineEnd - wStart) : 0.35;
          const maxTail = Math.max(0.45, Math.min(2.2, seg.c.trim().length * 0.22));
          wEnd = wStart + (rawTail > 2.2 ? maxTail : rawTail);
        }
        tokens.push({
          text: seg.c,
          start: wStart,
          end: Math.max(wStart + 0.05, wEnd),
          hasSpaceAfter: /\s$/.test(seg.c)
        });
      }
      const words = mergeSyllableTokens(tokens);
      if (words.length > 0) {
        const text = words.map(w => w.text).join(' ').trim();
        if (text) {
          lines.push({
            start: lineStart,
            end: Math.max(lineEnd || lineStart + 0.5, words[words.length - 1].end),
            text,
            words
          });
        }
      }
    }
    return lines.length >= 3 ? { provider: 'musixmatch', lines } : null;
  } catch (_) {
    return null;
  }
}

function parseQrcWordLines(qrcText) {
  if (!qrcText || typeof qrcText !== 'string') return [];
  const lines = [];
  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const wordRe = /([^\(\r\n]+?)\((\d+),(\d+)\)/g;
  for (const rawLine of qrcText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const lm = lineRe.exec(trimmed);
    if (!lm) continue;
    const lStart = parseInt(lm[1], 10) / 1000;
    const lDur = parseInt(lm[2], 10) / 1000;
    const rest = lm[3];
    const tokens = [];
    wordRe.lastIndex = 0;
    let wm;
    while ((wm = wordRe.exec(rest)) !== null) {
      const wText = wm[1];
      const wStart = parseInt(wm[2], 10) / 1000;
      const wDur = parseInt(wm[3], 10) / 1000;
      tokens.push({
        text: wText,
        start: wStart,
        end: wStart + Math.max(0.05, wDur),
        hasSpaceAfter: /\s$/.test(wText)
      });
    }
    const words = mergeSyllableTokens(tokens);
    if (words.length > 0) {
      const fullText = words.map(w => w.text).join(' ').trim();
      if (fullText) {
        lines.push({ start: lStart, end: lStart + Math.max(0.1, lDur), text: fullText, words });
      }
    }
  }
  return lines.length >= 3 ? lines : [];
}

async function fetchQQMusicWords(title, artist, durationSec = 0) {
  if (isInstrumentalOrBreakcore(title, artist)) return null;
  const { cleanTitle, cleanArtist } = sanitizeForLyrics(title, artist);
  if (!cleanTitle) return null;
  try {
    const searchUrl = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=${encodeURIComponent(`${cleanArtist} ${cleanTitle}`.trim())}&format=json&n=6`;
    const sr = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://y.qq.com/'
      },
      signal: AbortSignal.timeout(2600)
    });
    if (!sr.ok) return null;
    const sj = await sr.json();
    const list = sj?.data?.song?.list || [];
    const matched = list.find(song => {
      if (!song || !song.songmid) return false;
      const singers = Array.isArray(song.singer) ? song.singer.map(s => s.name).join(' ') : '';
      if (!isStrictLyricMatch(title, artist, song.songname, singers)) return false;
      if (durationSec > 0 && song.interval && Math.abs(Number(song.interval) - durationSec) > 6) return false;
      return true;
    });
    if (!matched) return null;
    const lyricUrl = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(matched.songmid)}&format=json&nobase64=1`;
    const lr = await fetch(lyricUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://y.qq.com/'
      },
      signal: AbortSignal.timeout(2600)
    });
    if (!lr.ok) return null;
    const lj = await lr.json();
    let raw = lj?.lyric || '';
    if (!raw) return null;
    if (!/[\[\(]\d+/.test(raw)) {
      try { raw = Buffer.from(raw, 'base64').toString('utf8'); } catch (_) {}
    }
    const qrcLines = parseQrcWordLines(raw);
    if (qrcLines.length >= 3) {
      return { provider: 'qqmusic', lines: qrcLines };
    }
    const yrcLines = parseYrc(raw);
    if (yrcLines.length >= 3) {
      return { provider: 'qqmusic', lines: yrcLines };
    }
  } catch (_) {}
  return null;
}

function parseKrcWordLines(krcText) {
  if (!krcText || typeof krcText !== 'string') return [];
  const lines = [];
  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const wordRe = /<(\d+),(\d+),\d+>([^<]*)/g;
  for (const rawLine of krcText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const lm = lineRe.exec(trimmed);
    if (!lm) continue;
    const lStart = parseInt(lm[1], 10) / 1000;
    const lDur = parseInt(lm[2], 10) / 1000;
    const rest = lm[3];
    const tokens = [];
    wordRe.lastIndex = 0;
    let wm;
    while ((wm = wordRe.exec(rest)) !== null) {
      const wOff = parseInt(wm[1], 10) / 1000;
      const wDur = parseInt(wm[2], 10) / 1000;
      const wText = wm[3];
      tokens.push({
        text: wText,
        start: lStart + wOff,
        end: lStart + wOff + Math.max(0.05, wDur),
        hasSpaceAfter: /\s$/.test(wText)
      });
    }
    const words = mergeSyllableTokens(tokens);
    if (words.length > 0) {
      const fullText = words.map(w => w.text).join(' ').trim();
      if (fullText) {
        lines.push({ start: lStart, end: lStart + Math.max(0.1, lDur), text: fullText, words });
      }
    }
  }
  return lines.length >= 3 ? lines : [];
}

async function fetchKugouWords(title, artist, durationSec = 0) {
  if (isInstrumentalOrBreakcore(title, artist)) return null;
  const { cleanTitle, cleanArtist } = sanitizeForLyrics(title, artist);
  if (!cleanTitle) return null;
  try {
    const durMs = Math.round((durationSec || 0) * 1000);
    const searchUrl = `http://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(`${cleanArtist} - ${cleanTitle}`)}&duration=${durMs}&hash=`;
    const res = await fetch(searchUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(2600)
    });
    if (!res.ok) return null;
    const json = await res.json();
    const candidates = Array.isArray(json?.candidates) ? json.candidates : [];
    const cand = candidates.find(c =>
      c && c.id && c.accesskey && isStrictLyricMatch(title, artist, c.songname || c.filename?.split('-')[1], c.singername || c.filename?.split('-')[0])
    );
    if (!cand) return null;
    const dlUrl = `http://lyrics.kugou.com/download?ver=1&client=pc&id=${cand.id}&accesskey=${cand.accesskey}&fmt=krc&charset=utf8`;
    const dlRes = await fetch(dlUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(2600)
    });
    if (!dlRes.ok) return null;
    const dlJson = await dlRes.json();
    if (!dlJson || !dlJson.content) return null;
    const rawBuf = Buffer.from(dlJson.content, 'base64');
    if (rawBuf.length <= 4) return null;
    const enc = rawBuf.subarray(4);
    const key = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];
    const dec = Buffer.alloc(enc.length);
    for (let i = 0; i < enc.length; i++) {
      dec[i] = enc[i] ^ key[i % 16];
    }
    const krcText = require('zlib').inflateSync(dec).toString('utf8');
    const lines = parseKrcWordLines(krcText);
    if (lines.length >= 3) {
      return { provider: 'kugou', lines };
    }
  } catch (_) {}
  return null;
}

async function fetchWordLevelTier1(title, artist, durationSec = 0) {
  return await firstPriorityResult([
    fetchLyricsPlusWords(title, artist, durationSec),
    fetchAmllTtmlWords(title, artist, durationSec),
    fetchMusixmatchRichsyncWords(title, artist, durationSec)
  ]);
}

async function fetchWordLevelTier2(title, artist, durationSec = 0) {
  return await firstPriorityResult([
    fetchQQMusicWords(title, artist, durationSec),
    fetchKugouWords(title, artist, durationSec),
    fetchNetEaseWords(title, artist, durationSec).then(lines => (lines && lines.length >= 3 ? { provider: 'netease', lines } : null))
  ]);
}

async function fetchWordLevelLyrics(title, artist, durationSec = 0) {
  if (isInstrumentalOrBreakcore(title, artist)) return null;
  const tier1 = await fetchWordLevelTier1(title, artist, durationSec);
  if (tier1 && Array.isArray(tier1.lines) && tier1.lines.length >= 3) return tier1;
  const tier2 = await fetchWordLevelTier2(title, artist, durationSec);
  if (tier2 && Array.isArray(tier2.lines) && tier2.lines.length >= 3) return tier2;
  return null;
}

function legacyCustomLyricsPath(title, artist) {
  const safeName = `${(artist || 'unknown').replace(/[^\w\s-]/g, '_')}_${(title || 'untitled').replace(/[^\w\s-]/g, '_')}.lrc`.toLowerCase().replace(/\s+/g, '_');
  return path.join(CUSTOM_LYRICS_DIR, safeName);
}

function lyricsKey(title, artist) {
  return crypto.createHash('sha1').update(`${(artist || '').trim().toLowerCase()}\u0000${(title || '').trim().toLowerCase()}`).digest('hex').slice(0, 16);
}

function getCustomLyricsPath(title, artist) {
  return path.join(CUSTOM_LYRICS_DIR, lyricsKey(title, artist) + '.lrc');
}

function getFetchedLyricsPath(title, artist, source = 'lrclib') {
  return path.join(LYRICS_DIR, lyricsKey(title, artist) + '_strict_v2_' + (source === 'genius' ? 'genius' : 'lrc') + '.lrc');
}

function isLyricsExplicit(lyrics) {
  if (!lyrics || typeof lyrics !== 'string') return false;
  return /\b(fuck|fucking|fucked|fucker|fucks|shit|bitch|bitches|bitching|asshole|cunt|nigger|nigga|dick|pussy)\b|ху[йеяёюи]|пизд|залуп|муда[кч]|мудил|г[ао]ндон|дерьм|дроч|(?:^|[^а-яё])(?:бля[а-яё]*|сук[аиуео]|суч[екьяа][а-яё]*)|(?:^|[^а-яё])(?:[её]б[а-яё]+|[её]б\b|(?:вы|за|на|до|по|пере|про|разъ|раз|съ|въ|под|от|у)[её]б[а-яё]*)/i.test(lyrics);
}

async function handleLyrics(req, res, title, artist, allowOnline = true, source = 'auto', duration = 0, bust = false) {
  const normSource = source || 'auto';
  const cacheKey = `${artist || ''}:${title || ''}:${normSource}`.toLowerCase();

  if (bust) {
    lyricsCache.delete(cacheKey);
    for (const k of lyricsCache.keys()) {
      if (k.startsWith(`${artist || ''}:${title || ''}:`.toLowerCase())) {
        lyricsCache.delete(k);
      }
    }
  }

  let cached = bust ? null : lyricsCache.get(cacheKey);
  if (cached?.promise) {
    const outcome = await cached.promise;
    if (!hasBrokenLyricText(outcome.lyrics)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(outcome));
    }
    if (lyricsCache.get(cacheKey) === cached) lyricsCache.delete(cacheKey);
    cached = null;
  }
  if (cached) {
    if (cached.instrumental) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, instrumental: true, syncedLyrics: '', plainLyrics: '', provider: '' }));
    }
    if (!hasBrokenLyricText(cached.text)) {
      const cachedProvider = normalizeLyricsProvider(cached.provider || '') || (cached.isCustom ? 'local' : '');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, lyrics: cached.text, isCustom: cached.isCustom || false, provider: cachedProvider, isExplicit: isLyricsExplicit(cached.text) }));
    }
    lyricsCache.delete(cacheKey);
  }

  let resolveLyrics;
  const lyricsPromise = new Promise(resolve => { resolveLyrics = resolve; });
  const inFlightEntry = { promise: lyricsPromise };
  lyricsCache.set(cacheKey, inFlightEntry);
  let outcome = null;
  const sendLyrics = (lyrics, isCustom = false, provider = '') => {
    const normProvider = normalizeLyricsProvider(provider) || (isCustom ? 'local' : '');
    outcome = { success: true, lyrics, isCustom, provider: normProvider, isExplicit: isLyricsExplicit(lyrics) };
    resolveLyrics(outcome);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(outcome));
  };
  const sendInstrumental = () => {
    outcome = { success: true, instrumental: true, syncedLyrics: '', plainLyrics: '', provider: '' };
    if (lyricsCache.get(cacheKey) === inFlightEntry) {
      lyricsCache.set(cacheKey, { text: '', instrumental: true, isCustom: false, provider: '' });
    }
    resolveLyrics(outcome);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(outcome));
  };

  try {
    let customPath = getCustomLyricsPath(title, artist);
    if (!fs.existsSync(customPath) && /^[\x00-\x7F]*$/.test((title || '') + (artist || ''))) {
      const legacyPath = legacyCustomLyricsPath(title, artist);
      if (fs.existsSync(legacyPath)) {
        customPath = legacyPath;
      }
    }

    if (fs.existsSync(customPath)) {
      try {
        const customLyrics = await fs.promises.readFile(customPath, 'utf-8');
        let customProvider = '';
        const customProvPath = `${customPath}.provider`;
        try {
          if (fs.existsSync(customProvPath)) {
            customProvider = normalizeLyricsProvider(await fs.promises.readFile(customProvPath, 'utf-8'));
          }
        } catch (_) {}
        if (!customProvider) customProvider = 'local';
        if (lyricsCache.get(cacheKey) === inFlightEntry) {
          lyricsCache.set(cacheKey, { text: customLyrics, isCustom: true, provider: customProvider });
        }
        return sendLyrics(customLyrics, true, customProvider);
      } catch (e) {}
    }

    if (isInstrumentalOrBreakcore(title, artist)) {
      return sendInstrumental();
    }

    let fetchedLyricsPath = getFetchedLyricsPath(title, artist, normSource);
    const providerMetaPath = `${fetchedLyricsPath}.provider`;

    if (bust && fs.existsSync(fetchedLyricsPath)) {
      try {
        await fs.promises.unlink(fetchedLyricsPath);
      } catch (e) {}
      try {
        if (fs.existsSync(providerMetaPath)) await fs.promises.unlink(providerMetaPath);
      } catch (e) {}
    } else if (fs.existsSync(fetchedLyricsPath)) {
      try {
        const diskLyrics = await fs.promises.readFile(fetchedLyricsPath, 'utf-8');
        if (hasBrokenLyricText(diskLyrics)) {
          await fs.promises.unlink(fetchedLyricsPath);
          if (fs.existsSync(providerMetaPath)) await fs.promises.unlink(providerMetaPath).catch(() => {});
        } else {
          let diskProvider = '';
          try {
            if (fs.existsSync(providerMetaPath)) {
              diskProvider = normalizeLyricsProvider(await fs.promises.readFile(providerMetaPath, 'utf-8'));
            }
          } catch (_) {}
          if (!diskProvider) {
            diskProvider = normSource !== 'auto'
              ? normalizeLyricsProvider(normSource)
              : (/_genius\.lrc$/i.test(fetchedLyricsPath) ? 'genius' : 'lrclib');
          }
          if (lyricsCache.get(cacheKey) === inFlightEntry) {
            lyricsCache.set(cacheKey, { text: diskLyrics, isCustom: false, provider: diskProvider });
          }
          return sendLyrics(diskLyrics, false, diskProvider);
        }
      } catch (e) {}
    }

    if (!allowOnline) {
      return sendLyrics('', false, '');
    }

    try {
      let rawLyrics = null;
      let successfulBackend = null;

      if (normSource === 'lyricsplus') {
        const lp = await fetchLyricsPlusWords(title, artist, duration);
        rawLyrics = lp ? wordLinesToLrc(lp.lines) : '';
        successfulBackend = lp ? lp.provider : 'lyricsplus';
      } else if (normSource === 'apple-music') {
        const am = await fetchAmllTtmlWords(title, artist, duration);
        rawLyrics = am ? wordLinesToLrc(am.lines) : '';
        successfulBackend = 'apple-music';
      } else if (normSource === 'qqmusic') {
        const qq = await fetchQQMusicWords(title, artist, duration);
        rawLyrics = qq ? wordLinesToLrc(qq.lines) : '';
        successfulBackend = 'qqmusic';
      } else if (normSource === 'musixmatch') {
        const rs = await fetchMusixmatchRichsyncWords(title, artist, duration);
        if (rs && rs.lines.length) {
          rawLyrics = wordLinesToLrc(rs.lines);
        } else {
          const mm = await fetchMusixmatchLyrics(title, artist);
          rawLyrics = mm ? (mm.syncedLyrics || mm.plainLyrics || '') : '';
        }
        successfulBackend = 'musixmatch';
      } else if (normSource === 'kugou') {
        const kw = await fetchKugouWords(title, artist, duration);
        if (kw && kw.lines.length) {
          rawLyrics = wordLinesToLrc(kw.lines);
        } else {
          const kg = await fetchKugouLyrics(title, artist, duration);
          rawLyrics = kg ? (kg.syncedLyrics || kg.plainLyrics || '') : '';
        }
        successfulBackend = 'kugou';
      } else if (normSource === 'netease') {
        const nw = await fetchNetEaseWords(title, artist, duration);
        if (nw && nw.length) {
          rawLyrics = wordLinesToLrc(nw);
        } else {
          const ne = await fetchNeteaseLyrics(title, artist, duration);
          rawLyrics = ne ? (ne.syncedLyrics || ne.plainLyrics || '') : '';
        }
        successfulBackend = 'netease';
      } else if (normSource === 'genius') {
        rawLyrics = await fetchGeniusLyrics(title, artist);
        successfulBackend = 'genius';
      } else if (normSource === 'lrclib') {
        const lrcLib = await fetchLrcLib(title, artist);
        if (lrcLib && lrcLib.instrumental) return sendInstrumental();
        rawLyrics = typeof lrcLib === 'string' ? lrcLib : (lrcLib?.syncedLyrics || lrcLib?.plainLyrics || '');
        successfulBackend = 'lrclib';
      } else {
        let plainFallback = '';
        let plainFallbackBackend = '';

        const tier1Promise = fetchWordLevelTier1(title, artist, duration).catch(() => null);
        const lrcPromise = fetchLrcLib(title, artist).catch(() => null);
        const synced = lrcPromise.then(data => {
          const text = typeof data === 'string' ? data : data?.syncedLyrics;
          return text && /\[\d{2}:\d{2}/.test(text) && !hasBrokenLyricText(text) ? text : null;
        });
        let finished = false;
        const words = tier1Promise.then(first => {
          if (first?.lines?.length >= 3 || finished) return first;
          return fetchWordLevelTier2(title, artist, duration);
        });
        const hit = await firstPriorityResult([words, synced], 650);
        finished = true;
        if (typeof hit === 'string') {
          rawLyrics = hit;
          successfulBackend = 'lrclib';
        } else if (hit?.lines?.length >= 3) {
          rawLyrics = wordLinesToLrc(hit.lines);
          successfulBackend = hit.provider;
        }

        if (!rawLyrics) {
          const lib = await lrcPromise;
          if (lib?.instrumental) return sendInstrumental();
          plainFallback = typeof lib === 'string' ? lib : (lib?.plainLyrics || '');
          plainFallbackBackend = 'lrclib';
          const sources = [
            ['musixmatch', fetchMusixmatchLyrics(title, artist)],
            ['kugou', fetchKugouLyrics(title, artist, duration)],
            ['netease', fetchNeteaseLyrics(title, artist, duration)]
          ];
          const plain = [];
          const match = await firstPriorityResult(sources.map(async ([provider, job], index) => {
            const result = await job;
            if (result?.plainLyrics) plain[index] = { provider, text: result.plainLyrics };
            const text = result?.syncedLyrics;
            return text && /\[\d{2}:\d{2}/.test(text) && !hasBrokenLyricText(text) ? { provider, text } : null;
          }));
          if (match) {
            rawLyrics = match.text;
            successfulBackend = match.provider;
          } else if (!plainFallback && plain.some(Boolean)) {
            const fallback = plain.find(Boolean);
            plainFallback = fallback.text;
            plainFallbackBackend = fallback.provider;
          }
        }

        if (!rawLyrics) {
          const gn = await fetchGeniusLyrics(title, artist);
          if (gn) {
            rawLyrics = gn;
            successfulBackend = 'genius';
          }
        }

        if (!rawLyrics && plainFallback) {
          rawLyrics = plainFallback;
          successfulBackend = plainFallbackBackend || 'lrclib';
        }
      }

      if (hasBrokenLyricText(rawLyrics)) rawLyrics = '';

      if (rawLyrics && rawLyrics.trim().length > 0) {
        const normBackend = normalizeLyricsProvider(successfulBackend || '');
        if (normBackend) {
          try {
            await fs.promises.writeFile(fetchedLyricsPath, rawLyrics, 'utf-8');
            await fs.promises.writeFile(providerMetaPath, normBackend, 'utf-8');
          } catch (e) {}
        }
        if (lyricsCache.get(cacheKey) === inFlightEntry) {
          lyricsCache.set(cacheKey, { text: rawLyrics, isCustom: false, provider: normBackend });
        }
        return sendLyrics(rawLyrics, false, normBackend);
      }

      if (lyricsCache.get(cacheKey) === inFlightEntry) {
        lyricsCache.delete(cacheKey);
      }
      return sendLyrics('', false, '');
    } catch (err) {
      return sendLyrics('', false, '');
    }
  } finally {
    if (!outcome) {
      outcome = { success: true, lyrics: '', isCustom: false, provider: '', isExplicit: false };
      resolveLyrics(outcome);
    }
    if (lyricsCache.get(cacheKey) === inFlightEntry) {
      lyricsCache.delete(cacheKey);
    }
    // Keep in-flight entries so concurrent requests can still share the lookup.
    if (lyricsCache.size > 64) {
      for (const [key, entry] of lyricsCache) {
        if (!entry.promise) lyricsCache.delete(key);
        if (lyricsCache.size <= 64) break;
      }
    }
  }
}

async function handleLyricsCandidates(req, res, query) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json');

  const title = query.title || '';
  const artist = query.artist || '';
  const cleanTitle = query.cleanTitle || title;
  const cleanArtist = query.cleanArtist || artist;
  const duration = parseFloat(query.duration) || 0;

  const candidates = [];
  const seenCandidateKeys = new Set();

  const addCandidate = (cand) => {
    if (!cand) return;
    const text = cand.syncedLyrics || cand.plainLyrics || '';
    if (!text || !text.trim()) return;
    const key = (cand.id ? String(cand.id) : '') + ':' + text.slice(0, 100);
    if (seenCandidateKeys.has(key)) return;
    seenCandidateKeys.add(key);
    candidates.push(cand);
  };

  const tasks = [];

  
  const lrclibQueries = [
    `track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`,
    `q=${encodeURIComponent(`${cleanArtist} ${cleanTitle}`.trim())}`
  ];
  if (cleanTitle !== title || cleanArtist !== artist) {
    lrclibQueries.push(`track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`);
    lrclibQueries.push(`q=${encodeURIComponent(`${artist} ${title}`.trim())}`);
  }

  for (const qStr of lrclibQueries) {
    tasks.push((async () => {
      try {
        const u = `https://lrclib.net/api/search?${qStr}`;
        const data = await httpGetJson(u, 5000, { 'User-Agent': 'devsize/2.0' });
        if (Array.isArray(data)) {
          for (const item of data) {
            if (item && !item.instrumental && (item.syncedLyrics || item.plainLyrics)) {
              addCandidate({
                id: item.id ? `lrclib_${item.id}` : null,
                provider: 'lrclib',
                providerKey: item.id ? `lrclib:${item.id}` : null,
                trackName: item.trackName || item.name || '',
                artistName: item.artistName || '',
                duration: item.duration || 0,
                syncedLyrics: item.syncedLyrics || '',
                plainLyrics: item.plainLyrics || '',
                instrumental: !!item.instrumental
              });
            }
          }
        }
      } catch (_) {}
    })());
  }

  
  tasks.push((async () => {
    try {
      const u = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`;
      const item = await httpGetJson(u, 4000, { 'User-Agent': 'devsize/2.0' });
      if (item && !item.instrumental && (item.syncedLyrics || item.plainLyrics)) {
        addCandidate({
          id: item.id ? `lrclib_${item.id}` : null,
          provider: 'lrclib',
          providerKey: item.id ? `lrclib:${item.id}` : null,
          trackName: item.trackName || item.name || '',
          artistName: item.artistName || '',
          duration: item.duration || 0,
          syncedLyrics: item.syncedLyrics || '',
          plainLyrics: item.plainLyrics || '',
          instrumental: !!item.instrumental
        });
      }
    } catch (_) {}
  })());

  
  tasks.push((async () => {
    try {
      const gCands = await fetchGeniusCandidates(title, artist, duration);
      if (Array.isArray(gCands)) {
        for (const gc of gCands) {
          addCandidate(gc);
        }
      }
      if ((!gCands || !gCands.length) && (cleanTitle !== title || cleanArtist !== artist)) {
        const altCands = await fetchGeniusCandidates(cleanTitle, cleanArtist, duration);
        if (Array.isArray(altCands)) {
          for (const ac of altCands) {
            addCandidate(ac);
          }
        }
      }
    } catch (_) {}
  })());

  tasks.push((async () => {
    try {
      const wordRes = await fetchWordLevelLyrics(cleanTitle, cleanArtist, duration);
      if (wordRes && Array.isArray(wordRes.lines) && wordRes.lines.length >= 3) {
        const enhanced = wordLinesToLrc(wordRes.lines);
        if (enhanced) {
          const prov = normalizeLyricsProvider(wordRes.provider) || 'lyricsplus';
          addCandidate({
            id: `${prov}_${lyricsKey(cleanTitle, cleanArtist)}`,
            provider: prov,
            providerKey: `${prov}:${lyricsKey(cleanTitle, cleanArtist)}`,
            trackName: cleanTitle,
            artistName: cleanArtist,
            duration: duration,
            syncedLyrics: enhanced,
            plainLyrics: '',
            instrumental: false
          });
        }
      }
    } catch (_) {}
  })());

  tasks.push((async () => {
    try {
      const mm = await fetchMusixmatchLyrics(cleanTitle, cleanArtist);
      if (mm && (mm.syncedLyrics || mm.plainLyrics)) {
        addCandidate({
          id: `musixmatch_${lyricsKey(cleanTitle, cleanArtist)}`,
          provider: 'musixmatch',
          providerKey: `musixmatch:${lyricsKey(cleanTitle, cleanArtist)}`,
          trackName: cleanTitle,
          artistName: cleanArtist,
          duration: duration,
          syncedLyrics: mm.syncedLyrics || '',
          plainLyrics: mm.plainLyrics || '',
          instrumental: false
        });
      }
    } catch (_) {}
  })());

  await Promise.allSettled(tasks);

  res.writeHead(200);
  return res.end(JSON.stringify({ success: true, candidates }));
}

const SPOTIFY_PATHFINDER_URL = 'https://api-partner.spotify.com/pathfinder/v1/query';

const SPOTIFY_FETCH_PLAYLIST_HASH = '8964e8eafb21aa992a7d951d256d83285c04be2105d209262901de70cb97584a';

function pathfinderRequest(accessToken, variables) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      variables,
      operationName: 'fetchPlaylist',
      extensions: { persistedQuery: { version: 1, sha256Hash: SPOTIFY_FETCH_PLAYLIST_HASH } }
    });
    const req = https.request(SPOTIFY_PATHFINDER_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Accept': 'text/html,application/json',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://open.spotify.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: 15000
    }, (r) => {
      if (r.statusCode !== 200) {
        try { logger.log('error', `api-partner.spotify.com status ${r.statusCode}`); } catch (_) {}
      }
      let b = '';
      r.on('data', c => b += c);
      r.on('end', () => {
        if (r.statusCode !== 200) return reject(new Error(`Pathfinder status ${r.statusCode}`));
        try { resolve(JSON.parse(b)); } catch (e) { reject(new Error('Invalid pathfinder response')); }
      });
    });
    req.on('error', (err) => {
      try { logger.log('error', `api-partner.spotify.com error: ${err.message}`); } catch (_) {}
      reject(err);
    });
    req.on('timeout', () => {
      req.destroy();
      try { logger.log('error', 'api-partner.spotify.com timeout'); } catch (_) {}
      reject(new Error('Pathfinder request timed out'));
    });
    req.write(payload);
    req.end();
  });
}

async function fetchFullSpotifyPlaylist(playlistId, accessToken) {
  const uri = `spotify:playlist:${playlistId}`;
  const first = await pathfinderRequest(accessToken, { uri, offset: 0, limit: 100, enableWatchFeedEntrypoint: true });
  const content = first?.data?.playlistV2?.content;
  if (!content || !Array.isArray(content.items)) return null;
  const total = content.totalCount || content.items.length;
  const items = content.items.slice();
  let offset = items.length;
  let guard = 0;
  while (offset < total && guard++ < 100) {
    const page = await pathfinderRequest(accessToken, { uri, offset, limit: 100, enableWatchFeedEntrypoint: true });
    const pageItems = page?.data?.playlistV2?.content?.items;
    if (!Array.isArray(pageItems) || pageItems.length === 0) throw new Error('Incomplete Pathfinder playlist');
    items.push(...pageItems);
    offset += pageItems.length;
  }
  if (offset < total) throw new Error('Incomplete Pathfinder playlist');
  const tracks = items.map(it => {
    const t = it?.itemV2?.data || it?.item?.data || {};
    const artists = (t.albumOfTrack?.artists?.items || []).map(a => a.profile?.name).filter(Boolean);
    const durationMs = t.trackDuration?.totalMilliseconds || t.duration?.totalMilliseconds || t.duration_ms;
    const duration = typeof durationMs === 'number' ? Math.round(durationMs / 1000) : 0;
    const sources = t.albumOfTrack?.coverArt?.sources || [];
    const cover = sources.length ? sources[sources.length - 1].url : '';
    return {
      title: (t.name || '').trim(),
      artist: artists.join(', '),
      duration,
      cover,
      thumbnail: cover,
      isUnavailable: Boolean(t.playability?.playable === false || t.isPlayable === false || t.is_playable === false)
    };
  }).filter(t => t.title);
  return { tracks, total };
}

async function trySpotifyWebApi(playlistId) {
  loadSpotifyAuth();
  if (!spotifyAuth.token && !spotifyAuth.refreshToken) return null;
  try {
    const resp = await spotifyGetWithRetry(`https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}`);
    if (resp.status >= 200 && resp.status < 300) {
      const d = JSON.parse(resp.body);
      const name = d.name || 'Spotify Playlist';
      const cover = (d.images && Array.isArray(d.images) && d.images[0] && d.images[0].url) ? d.images[0].url : '';
      const playlistItems = d.items || d.tracks;
      if (!Array.isArray(playlistItems?.items)) return null;
      let items = playlistItems.items.slice();
      let nextUrl = playlistItems?.next;
      let guard = 0;
      while (nextUrl && guard++ < 100) {
        const nextResp = await spotifyGetWithRetry(nextUrl);
        if (nextResp.status < 200 || nextResp.status >= 300) return null;
        const nextData = JSON.parse(nextResp.body);
        if (!Array.isArray(nextData.items) || !nextData.items.length) return null;
        items.push(...nextData.items);
        nextUrl = nextData.next;
      }
      if (nextUrl || (Number.isInteger(playlistItems.total) && items.length < playlistItems.total)) return null;
      const tracks = items.map(it => {
        const t = it?.item || it?.track || it || {};
        const imgs = t.album?.images || [];
        const cover = imgs.length ? imgs[0].url : '';
        return {
          title: t.name || '',
          artist: Array.isArray(t.artists) ? t.artists.map(a => a.name).join(', ') : '',
          duration: t.duration_ms ? Math.round(t.duration_ms / 1000) : undefined,
          cover,
          thumbnail: cover,
          isUnavailable: Boolean(t.playability?.playable === false || t.isPlayable === false || t.is_playable === false)
        };
      }).filter(t => t.title);
      return { success: true, name, cover, tracks, total: tracks.length };
    }
  } catch (e) {}
  return null;
}

function fetchSpotifyEmbed(playlistId, ua) {
  return new Promise((resolve, reject) => {
    const embedUrl = `https://open.spotify.com/embed/playlist/${playlistId}`;
    const req = https.get(embedUrl, {
      headers: {
        'User-Agent': ua,
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept': 'text/html,application/json',
        'Referer': 'https://open.spotify.com/'
      },
      timeout: 10000
    }, (res) => {
      if (res.statusCode !== 200) {
        try { logger.log('error', `open.spotify.com status ${res.statusCode}`); } catch (_) {}
      }
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', (err) => {
      try { logger.log('error', `open.spotify.com error: ${err.message}`); } catch (_) {}
      reject(err);
    });
    req.on('timeout', () => {
      req.destroy();
      try { logger.log('error', 'open.spotify.com timeout'); } catch (_) {}
      reject(new Error('timeout'));
    });
  });
}

async function handleSpotifyImport(req, res, inputUrl) {
  const m = (inputUrl || '').match(/^(?:(?:https:\/\/)?open\.spotify\.com\/(?:embed\/)?playlist\/|spotify:playlist:)([a-zA-Z0-9]{22})(?:[/?#]|$)/);
  if (!m) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_error', error: 'Invalid Spotify playlist URL' }));
  }
  const playlistId = m[1];
  const apiResult = await trySpotifyWebApi(playlistId);
  if (apiResult && apiResult.tracks.length) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(apiResult));
  }
  const primaryUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const retryUa = 'Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0';

  let embedRes;
  try {
    embedRes = await fetchSpotifyEmbed(playlistId, primaryUa);
    if (embedRes.status === 403 || embedRes.status === 429) {
      await new Promise(r => setTimeout(r, 800));
      embedRes = await fetchSpotifyEmbed(playlistId, retryUa);
    }
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_error', error: 'Network error connecting to Spotify' }));
  }

  if (embedRes.status === 404) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_not_found', error: 'Playlist not found' }));
  }
  if (embedRes.status === 403) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_forbidden', error: 'Spotify refused request (403)' }));
  }
  if (embedRes.status === 429) {
    res.writeHead(429, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_rate_limited', error: 'Spotify rate limited (429)' }));
  }
  if (embedRes.status !== 200) {
    res.writeHead(embedRes.status || 500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_error', error: `Spotify returned status ${embedRes.status}` }));
  }

  try {
    const body = embedRes.body;
    const nextDataMatch = body.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!nextDataMatch) {
      const isPriv = /private/i.test(body);
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, code: isPriv ? 'spotify_forbidden' : 'spotify_error', error: isPriv ? 'Private playlist' : 'Could not parse playlist' }));
    }

    const data = JSON.parse(nextDataMatch[1]);
    const pageProps = data?.props?.pageProps;
    if (pageProps?.status === 404) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, code: 'spotify_not_found', error: 'Playlist not found' }));
    }

    const entity = pageProps?.state?.data?.entity;
    const name = entity?.name || pageProps?.title || 'Spotify Playlist';
    const ogMatch = body.match(/<meta\s+(?:property|name)=["'](?:og:image|twitter:image)["']\s+content=["']([^"']+)["']/i);
    let cover = (entity?.images && Array.isArray(entity.images) && entity.images[0]?.url) ||
                (entity?.coverArt?.sources && Array.isArray(entity.coverArt.sources) && entity.coverArt.sources[0]?.url) ||
                entity?.image ||
                pageProps?.metadata?.image ||
                (ogMatch ? ogMatch[1] : '') ||
                '';

    let tracks = [];
    let limited = false;
    const accessToken = pageProps?.state?.settings?.session?.accessToken;
    let total = 0;
    if (accessToken) {
      try {
        const full = await fetchFullSpotifyPlaylist(playlistId, accessToken);
        if (full && full.tracks && full.tracks.length) {
          tracks = full.tracks;
          total = full.total || full.tracks.length;
        } else {
          limited = true;
          try { logger.log('warn', 'Spotify pathfinder non-200 or empty, falling back to embed trackList'); } catch (_) {}
        }
      } catch (e) {
        limited = true;
        try { logger.log('warn', `Spotify pathfinder error: ${e.message}, falling back to embed trackList`); } catch (_) {}
      }
    } else {
      limited = true;
    }

    if (!tracks.length) {
      if (Array.isArray(entity?.trackList) && entity.trackList.length > 0) {
        tracks = entity.trackList.slice(0, 100).map(t => {
          const duration = typeof t.duration === 'number' ? Math.round(t.duration / 1000) : (typeof t.duration_ms === 'number' ? Math.round(t.duration_ms / 1000) : 0);
          const trackCover = t.image || t.coverArt?.sources?.[0]?.url || '';
          return {
            title: (t.title || t.name || '').trim(),
            artist: (t.subtitle || t.artist || '').trim(),
            duration,
            thumbnail: trackCover,
            cover: trackCover,
            isUnavailable: Boolean(t.playability?.playable === false || t.isPlayable === false || t.is_playable === false)
          };
        }).filter(t => t.title);
      }
      if (!tracks.length) {
        const seen = new Set();
        function walk(node) {
          if (!node || typeof node !== 'object') return;
          if (Array.isArray(node)) { for (const item of node) walk(item); return; }
          const uri = typeof node.uri === 'string' ? node.uri : '';
          const title = node.title || node.name;
          const subtitle = node.subtitle || node.artist || (Array.isArray(node.artists) ? node.artists.map(a => typeof a === 'string' ? a : (a.name || a.profile?.name)).filter(Boolean).join(', ') : (node.albumOfTrack?.artists?.items || []).map(a => a.profile?.name).filter(Boolean).join(', '));
          const duration = node.duration?.totalMilliseconds || node.trackDuration?.totalMilliseconds || node.duration_ms || (typeof node.duration === 'number' ? node.duration : 0);
          if (title && typeof title === 'string' && (subtitle || uri.startsWith('spotify:track:')) && (uri.startsWith('spotify:track:') || node.entityType === 'track' || duration)) {
            const key = `${title}__${subtitle || ''}`;
            if (!seen.has(key)) {
              seen.add(key);
              const durSec = typeof duration === 'number' ? (duration > 1000 ? Math.round(duration / 1000) : Math.round(duration)) : 0;
              const trackCover = node.image || node.coverArt?.sources?.[0]?.url || '';
              tracks.push({ title: title.trim(), artist: typeof subtitle === 'string' ? subtitle.trim() : '', duration: durSec, thumbnail: trackCover, cover: trackCover });
            }
            return;
          }
          for (const k of Object.keys(node)) walk(node[k]);
        }
        walk(data);
        tracks = tracks.slice(0, 100);
      }
    }

    if (!total) {
      total = entity?.totalCount || (Array.isArray(entity?.trackList) ? entity.trackList.length : 0) || tracks.length;
    }

    if (!tracks.length) {
      const isPriv = /private/i.test(body) || /private/i.test(JSON.stringify(pageProps || {}));
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, code: isPriv ? 'spotify_forbidden' : 'spotify_error', error: isPriv ? 'Private playlist' : 'Could not read tracks' }));
    }

    if (limited && (!Array.isArray(entity?.trackList) || !Number.isInteger(entity.totalCount) || entity.totalCount > entity.trackList.length || entity.trackList.length > 100)) {
      res.writeHead(409, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, code: 'spotify_incomplete', error: 'Spotify exposed only part of this playlist. Connect your account or use Export files.' }));
    }
    const hasMore = false;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, name, cover, tracks, hasMore, total, limited }));
  } catch (err) {
    try { logger.log('error', `Spotify import failed: ${err.message}`); } catch (_) {}
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, code: 'spotify_error', error: 'Internal server error' }));
  }
}

function fetchHtmlWithRedirects(targetUrl, maxRedirects = 5, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let redirects = 0;
    function fetchUrl(currentUrl) {
      let parsed;
      try { parsed = new URL(currentUrl); } catch (e) { return reject(e); }
      const client = parsed.protocol === 'http:' ? http : https;
      const req = client.get(currentUrl, {
        family: 4,
        agent: parsed.protocol === 'https:' ? keepAliveHttpsAgent : undefined,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9'
        },
        timeout: timeoutMs
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          if (++redirects > maxRedirects) {
            return reject(new Error('Too many redirects'));
          }
          const nextUrl = new URL(res.headers.location, currentUrl).toString();
          return fetchUrl(nextUrl);
        }
        let body = '';
        res.on('data', c => body += c);
        res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body }));
      });
      req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
      req.on('error', reject);
    }
    fetchUrl(targetUrl);
  });
}

async function handleAppleImport(req, res, inputUrl) {
  const albumMatch = (inputUrl || '').match(/music\.apple\.com\/(?:[a-z]{2}\/)?album\/(?:[^/]+\/)?(\d+)/i);
  if (albumMatch) {
    try {
      const data = await fetchItunesJson(`https://itunes.apple.com/lookup?id=${albumMatch[1]}&entity=song`);
      const results = (data && Array.isArray(data.results)) ? data.results : [];
      const albumItem = results.find(r => r && r.wrapperType === 'collection');
      if (albumItem) {
        const tracks = results
          .filter(r => r && r.wrapperType === 'track')
          .map(item => {
            const artUrl = (item.artworkUrl100 || albumItem.artworkUrl100 || '').replace('100x100', '600x600');
            return {
              title: item.trackName || '',
              artist: item.artistName || albumItem.artistName || '',
              duration: item.trackTimeMillis ? Math.round(item.trackTimeMillis / 1000) : 0,
              thumbnail: artUrl,
              cover: artUrl
            };
          });
        if (tracks.length > 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            name: albumItem.collectionName || 'Album',
            cover: (albumItem.artworkUrl100 || '').replace('100x100', '600x600'),
            tracks
          }));
        }
      }
    } catch (_) {}
  }

  const m = (inputUrl || '').match(/music\.apple\.com\/.*?(pl\.(?:u-)?[a-zA-Z0-9_-]+)/i);
  if (!m) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Invalid Apple Music playlist URL' }));
  }

  try {
    const fetched = await fetchHtmlWithRedirects(inputUrl, 5, 15000);
    const { statusCode, body } = fetched;

    if (statusCode === 404) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'not_found', status: 404 }));
    }
    if (statusCode === 429) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'rate_limit', status: 429 }));
    }
    if (statusCode === 401 || statusCode === 403) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'private', status: 403 }));
    }

    let parsedData = null;
    const serverDataMatch = body.match(/<script\s+type=["']application\/json["']\s+id=["']serialized-server-data["'][^>]*>([\s\S]*?)<\/script>/i);
    if (serverDataMatch) {
      try { parsedData = JSON.parse(serverDataMatch[1]); } catch (e) {}
    }
    if (!parsedData) {
      const ldMatch = body.match(/<script\s+id=["']schema:music-playlist["']\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
      if (ldMatch) {
        try { parsedData = JSON.parse(ldMatch[1]); } catch (e) {}
      }
    }

    if (!parsedData) {
      const isPriv = /private|sign\s*in|login/i.test(body);
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: isPriv ? 'private' : 'restricted', status: 403 }));
    }

    const tracks = [];
    const seen = new Set();
    let plTitle = '';
    let plCover = '';
    let totalCount = 0;

    function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }

      if (!plTitle) {
        if (node.contentDescriptor?.kind === 'playlist' || node.type === 'playlists' || node.type === 'playlist') {
          plTitle = node.title || node.name || node.attributes?.name || '';
          if (node.artwork?.dictionary?.url) plCover = node.artwork.dictionary.url;
          else if (node.artwork?.url) plCover = node.artwork.url;
        } else if (node['@type'] === 'MusicPlaylist') {
          plTitle = node.name || '';
        }
      }

      if (!totalCount && typeof node.trackCount === 'number') {
        totalCount = node.trackCount;
      }

      const title = (typeof node.title === 'string' ? node.title : (typeof node.name === 'string' && (node['@type'] === 'MusicRecording' || node.type === 'songs') ? node.name : '')).trim();
      const artist = (typeof node.artistName === 'string' ? node.artistName : (typeof node.artist === 'string' ? node.artist : (typeof node.byArtist?.name === 'string' ? node.byArtist.name : ''))).trim();
      const durRaw = node.durationInMillis || node.duration || node.duration_ms;
      let duration;
      if (typeof durRaw === 'number') {
        duration = durRaw > 1000 ? Math.round(durRaw / 1000) : Math.round(durRaw);
      } else if (typeof durRaw === 'string' && durRaw.startsWith('PT')) {
        const mDur = durRaw.match(/PT(?:(\d+)M)?(?:(\d+)S)?/);
        if (mDur) duration = (parseInt(mDur[1] || '0', 10) * 60) + parseInt(mDur[2] || '0', 10);
      }

      if (title && artist && (node.contentDescriptor?.kind === 'song' || node.contentDescriptor?.kind === 'music-video' || node.type === 'songs' || node.type === 'song' || node.type === 'library-songs' || node['@type'] === 'MusicRecording' || duration || node.audioTraits)) {
        const key = `${title.toLowerCase()}___${artist.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          let artUrl = node.artwork?.dictionary?.url || node.artwork?.url || '';
          if (artUrl) artUrl = artUrl.replace('{w}x{h}bb.{f}', '600x600bb.jpg').replace('{w}x{h}', '600x600');
          tracks.push({ title, artist, duration, thumbnail: artUrl, cover: artUrl });
        }
        return;
      }

      for (const k of Object.keys(node)) {
        walk(node[k]);
      }
    }

    walk(parsedData);

    if (!plTitle) {
      const ogMatch = body.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']*)["']/i);
      if (ogMatch) {
        plTitle = ogMatch[1].replace(/\s*on Apple Music\s*$/i, '').trim();
      } else {
        const titleMatch = body.match(/<title>([^<]*)<\/title>/i);
        if (titleMatch) {
          plTitle = titleMatch[1].replace(/\s*-\s*Playlist\s*-\s*Apple Music\s*$/i, '').replace(/^[^\w\s]+/, '').trim();
        }
      }
    }

    if (plCover && typeof plCover === 'string' && plCover.includes('{w}x{h}bb.{f}')) {
      plCover = plCover.replace('{w}x{h}bb.{f}', '600x600bb.jpg');
    }

    if (!tracks.length) {
      const isPriv = /private|sign\s*in|login/i.test(body) || !tracks.length;
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: isPriv ? 'private' : 'restricted', status: 403 }));
    }

    const total = totalCount || tracks.length;
    const hasMore = total > tracks.length;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, name: plTitle || 'Apple Music Playlist', cover: plCover, tracks, hasMore, total }));
  } catch (err) {
    try { logger.error('Apple import failed: ' + inputUrl, err); } catch (_) {}
    const isNet = err.message === 'timeout' || /fetch|network|dns|econnrefused|etimedout/i.test(err.message || '');
    res.writeHead(isNet ? 504 : 500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: isNet ? 'network' : 'unknown', status: isNet ? 504 : 500 }));
  }
}

const YANDEX_API = 'https://api.music.yandex.net';

const YANDEX_HEADERS = {
  'User-Agent': 'Yandex-Music-API',
  'X-Yandex-Music-Client': 'YandexMusicAndroid/24023231',
  'Accept': 'application/json'
};

function parseYandexLink(input) {
  const text = String(input || '').trim();
  let m = text.match(/users\/([^/?#]+)\/playlists\/(\d+)/i);
  if (m) return { type: 'playlist', path: `/users/${m[1]}/playlists/${m[2]}` };
  m = text.match(/playlists\/((?:lk\.)?[a-f0-9-]{8,})/i);
  if (m) return { type: 'playlist', path: `/playlist/${m[1]}` };
  m = text.match(/album\/(\d+)\/track\/(\d+)/i);
  if (m) return { type: 'track', ids: [`${m[2]}:${m[1]}`] };
  m = text.match(/track\/(\d+)/i);
  if (m) return { type: 'track', ids: [m[1]] };
  m = text.match(/album\/(\d+)/i);
  if (m) return { type: 'album', id: m[1] };
  return null;
}

async function yandexRequest(apiPath, options = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(YANDEX_API + apiPath, {
        method: options.method || 'GET',
        headers: Object.assign({}, YANDEX_HEADERS, options.headers || {}),
        body: options.body,
        signal: AbortSignal.timeout(15000)
      });
      if (response.status >= 500 && attempt === 0) {
        await new Promise(r => setTimeout(r, 400));
        continue;
      }
      return response;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('network');
}

async function fetchYandexTracksByIds(ids) {
  const found = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const body = new URLSearchParams({ 'track-ids': ids.slice(i, i + 100).join(',') });
    const response = await yandexRequest('/tracks', {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
    if (!response.ok) continue;
    const data = await response.json().catch(() => null);
    const list = data && Array.isArray(data.result) ? data.result : [];
    for (const t of list) {
      if (t && t.id != null) found.set(String(t.id), t);
    }
  }
  return found;
}

function yandexCoverUrl(uri, size = '400x400') {
  if (!uri || typeof uri !== 'string') return '';
  const value = uri.replace('%%', size);
  return /^https?:\/\//i.test(value) ? value : 'https://' + value;
}

function normalizeYandexTrack(t, fallbackAlbum = '') {
  if (!t || !t.title) return null;
  let title = String(t.title).trim();
  const version = typeof t.version === 'string' ? t.version.trim() : '';
  if (version && !title.toLowerCase().includes(version.toLowerCase())) title += ` (${version})`;
  const names = Array.isArray(t.artists) ? t.artists.map(a => a && a.name).filter(Boolean) : [];
  const artist = names.join(', ') || (typeof t.artist === 'string' ? t.artist : '');
  const album = Array.isArray(t.albums) && t.albums[0] ? t.albums[0] : null;
  const cover = yandexCoverUrl(t.ogImage || t.coverUri || (album && album.coverUri) || (typeof t.cover === 'string' ? t.cover : '')) || t.thumbnail || t.image || '';
  const duration = t.durationMs ? Math.round(t.durationMs / 1000) : (t.duration ? Math.round(t.duration) : 0);
  return { title, artist, album: (album && album.title) || fallbackAlbum, duration, cover, thumbnail: cover, image: cover };
}

async function handleYandexImport(req, res, inputUrl) {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  };
  const fail = (status) => {
    if (status === 401 || status === 403) return send(403, { success: false, error: 'private', status: 403 });
    if (status === 404) return send(404, { success: false, error: 'not found', status: 404 });
    if (status === 429) return send(429, { success: false, error: 'too many requests', status: 429 });
    return send(status || 502, { success: false, error: 'Failed to fetch from Yandex Music', status: status || 502 });
  };

  const link = parseYandexLink(inputUrl);
  if (!link) return send(400, { success: false, error: 'unsupported link', status: 400 });

  try {
    let name = 'Yandex Music Playlist';
    let cover = '';
    let rawTracks = [];

    if (link.type === 'playlist') {
      const response = await yandexRequest(link.path);
      if (!response.ok) return fail(response.status);
      const data = await response.json();
      const r = data && data.result ? data.result : (data || {});
      name = r.title || r.name || name;
      cover = yandexCoverUrl(r.ogImage || r.coverUrl || (r.cover && r.cover.uri) || (typeof r.cover === 'string' ? r.cover : ''));
      const items = Array.isArray(r.tracks) ? r.tracks : [];
      const resolved = new Array(items.length).fill(null);
      const missing = [];
      items.forEach((item, idx) => {
        const t = item && item.track ? item.track : (item && item.title ? item : null);
        if (t && t.title) resolved[idx] = t;
        else if (item && item.id != null) missing.push({ idx, id: String(item.id), key: item.albumId != null ? `${item.id}:${item.albumId}` : String(item.id) });
      });
      if (missing.length) {
        const found = await fetchYandexTracksByIds(missing.map(m => m.key));
        for (const m of missing) resolved[m.idx] = found.get(m.id) || null;
      }
      rawTracks = resolved;
    } else if (link.type === 'album') {
      const response = await yandexRequest(`/albums/${link.id}/with-tracks`);
      if (!response.ok) return fail(response.status);
      const data = await response.json();
      const r = data && data.result ? data.result : {};
      name = r.title || 'Yandex Music Album';
      cover = yandexCoverUrl(r.ogImage || r.coverUri);
      rawTracks = (Array.isArray(r.volumes) ? r.volumes : []).flat();
      rawTracks = rawTracks.map(t => (t && !t.albums ? Object.assign({}, t, { albums: [{ title: r.title, coverUri: r.coverUri }] }) : t));
    } else {
      const found = await fetchYandexTracksByIds(link.ids);
      rawTracks = Array.from(found.values());
      if (!rawTracks.length) return fail(404);
      const first = normalizeYandexTrack(rawTracks[0]);
      name = first ? first.title : 'Yandex Music Track';
      cover = first ? first.cover : '';
    }

    const tracks = rawTracks.map(t => normalizeYandexTrack(t)).filter(Boolean);
    if (!tracks.length) return fail(404);
    return send(200, { success: true, name, cover, tracks, total: rawTracks.length, skipped: rawTracks.length - tracks.length });
  } catch (err) {
    try { logger.error('Yandex import failed: ' + inputUrl, err); } catch (_) {}
    const isNet = err && (err.name === 'TimeoutError' || err.name === 'AbortError' || /fetch|network|dns|econnrefused|etimedout|timeout/i.test(err.message || ''));
    return send(isNet ? 504 : 500, { success: false, error: isNet ? 'network' : (err.message || 'unknown'), status: isNet ? 504 : 500 });
  }
}

function parseSmartArtistAndTitle(rawTitle, rawArtist) {
  let title = String(rawTitle || '').trim();
  let artist = String(rawArtist || '').replace(/\s*-\s*Topic$/i, '').replace(/\bVEVO$/i, '').trim();

  title = title
    .replace(/\s*[\(\[]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer)|lyrics?\s*video|lyrics?|visualizer|hd|hq|4k|remastered\s*\d*|mv|clip\s*officiel|официальный\s*клип|премьера\s*клипа|премьера\s*трека)\s*[\)\]]/gi, '')
    .trim();

  const sepMatch = title.match(/^(.+?)\s+(?:[-–—]|\/\/)\s+(.+)$/);
  if (sepMatch) {
    const left = sepMatch[1].trim();
    const right = sepMatch[2].trim();
    const normLeft = left.toLowerCase();
    const normUploader = artist.toLowerCase();
    const isGenericChannel = !normUploader || /unknown|various|music|records|channel|archive|vibes|lyrics|topic|sound|audio|prod|beats|ost|ch\./i.test(normUploader);
    if (left.length >= 2 && left.length <= 60 && right.length >= 2) {
      if (isGenericChannel || normUploader === normLeft || normUploader.includes(normLeft) || !right.toLowerCase().includes(normUploader)) {
        artist = left;
        title = right;
      }
    }
  }

  return {
    title: title || 'untitled',
    artist: artist || 'unknown artist'
  };
}

async function fetchYoutubePlaylistDirect(listId, platform) {
  const result = { name: 'YouTube Playlist', cover: '', tracks: [] };
  try {
    const browseId = listId.startsWith('VL') ? listId : ('VL' + listId);
    let json = null;

    if (platform === 'ytmusic') {
      try {
        const ytmRes = await fetch('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Origin': 'https://music.youtube.com',
            'Referer': 'https://music.youtube.com/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'WEB_REMIX',
                clientVersion: '1.20240101.01.00',
                hl: 'en',
                gl: 'US'
              }
            },
            browseId
          })
        });
        if (ytmRes.ok) {
          const ytmJson = await ytmRes.json();
          if (ytmJson && (ytmJson.contents || ytmJson.header)) {
            json = ytmJson;
          }
        }
      } catch (_) {}
    }

    if (!json) {
      const body = {
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20250101.00.00',
            hl: 'en',
            gl: 'US'
          }
        },
        browseId
      };

      const res = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        },
        body: JSON.stringify(body)
      });

      if (!res.ok) return result;
      json = await res.json();
    }

    function getText(obj) {
      if (!obj) return '';
      if (typeof obj === 'string') return obj;
      if (obj.simpleText) return obj.simpleText;
      if (Array.isArray(obj.runs)) return obj.runs.map(r => r && r.text ? r.text : '').join('');
      return '';
    }

    if (json.header) {
      const phr = json.header.playlistHeaderRenderer;
      if (phr) {
        if (phr.title) result.name = getText(phr.title) || result.name;
        if (phr.playlistHeaderBannerRenderer?.heroImage?.thumbnails) {
          result.cover = normalizeYtmThumb(phr.playlistHeaderBannerRenderer.heroImage.thumbnails) || result.cover;
        }
      }
      const mdhr = json.header.musicDetailHeaderRenderer;
      if (mdhr) {
        if (mdhr.title) result.name = getText(mdhr.title) || result.name;
        const mdThumbs = mdhr.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails
          || mdhr.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
        if (mdThumbs) {
          result.cover = normalizeYtmThumb(mdThumbs) || result.cover;
        }
      }
      const mrhr = json.header.musicResponsiveHeaderRenderer;
      if (mrhr) {
        if (mrhr.title) result.name = getText(mrhr.title) || result.name;
        const mrThumbs = mrhr.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
        if (mrThumbs) {
          result.cover = normalizeYtmThumb(mrThumbs) || result.cover;
        }
      }
    }
    if (!result.cover && json.microformat?.microformatDataRenderer?.thumbnail?.thumbnails) {
      result.cover = normalizeYtmThumb(json.microformat.microformatDataRenderer.thumbnail.thumbnails) || result.cover;
    }
    if (json.microformat?.microformatDataRenderer?.title) {
      result.name = getText(json.microformat.microformatDataRenderer.title) || result.name;
    }

    function parseDurationStr(str) {
      if (!str) return 0;
      const parts = str.trim().split(':').map(Number);
      if (parts.some(isNaN)) return 0;
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      return parts[0] || 0;
    }

    const seenIds = new Set();
    const isDeletedOrGhostTitle = (t) => {
      const s = String(t || '').trim();
      if (!s) return true;
      return /^(?:\[?\s*(?:deleted|private|unavailable)\s+video\s*\]?|удаленное\s+видео|личное\s+видео|видео\s+недоступно)$/i.test(s);
    };
    const hasLoopKeywords = (t) => /\b(?:1\s*hour|one\s*hour|\d+\s*hours?|hour\s*loop|extended(?:\s+version|\s+mix)?|1\s*час|часовая(?:\s+версия)?|10\s*часов)\b/i.test(String(t || ''));
    const stripLoopKeywords = (t) => String(t || '')
      .replace(/[\(\[\{][^\)\]\}]*\b(?:1\s*hour|one\s*hour|\d+\s*hours?|hour\s*loop|extended|1\s*час|часовая)\b[^\)\]\}]*[\)\]\}]/gi, '')
      .replace(/\b(?:1\s*hour|one\s*hour|\d+\s*hours?|hour\s*loop|1\s*час|часовая\s+версия)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    function walk(node) {
      if (!node || typeof node !== 'object') return;

      if (node.musicResponsiveHeaderRenderer) {
        const h = node.musicResponsiveHeaderRenderer;
        if (!result.name && h.title) result.name = getText(h.title).trim() || result.name;
        const ths = h.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails
          || h.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails;
        if (ths && !result.cover) {
          result.cover = normalizeYtmThumb(ths) || result.cover;
        }
      }

      if (node.musicDetailHeaderRenderer) {
        const h = node.musicDetailHeaderRenderer;
        if (!result.name && h.title) result.name = getText(h.title).trim() || result.name;
        const ths = h.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails
          || h.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
        if (ths && !result.cover) {
          result.cover = normalizeYtmThumb(ths) || result.cover;
        }
      }

      if (node.playlistHeaderRenderer) {
        const h = node.playlistHeaderRenderer;
        if (!result.name && h.title) result.name = getText(h.title).trim() || result.name;
        const ths = h.playlistHeaderBannerRenderer?.heroImage?.thumbnails
          || h.playlistHeaderBannerRenderer?.thumbnail?.thumbnails;
        if (ths && !result.cover) {
          result.cover = normalizeYtmThumb(ths) || result.cover;
        }
      }

      if (node.playlistVideoRenderer) {
        const item = node.playlistVideoRenderer;
        const id = item.videoId;
        if (id && /^[\w-]{11}$/.test(id) && !seenIds.has(id)) {
          const rawT = getText(item.title).trim();
          const rawA = stripYoutubeTopic(getText(item.shortBylineText).trim());
          if (!isDeletedOrGhostTitle(rawT)) {
            const smartMeta = parseSmartArtistAndTitle(rawT, rawA || 'Unknown Artist');
            const title = (smartMeta.title || '').trim();
            const artist = (smartMeta.artist || '').trim();
            if (title && !(/^untitled$/i.test(title) && (!artist || /^unknown\s+artist$/i.test(artist)))) {
              seenIds.add(id);
              let duration = 0;
              if (item.lengthSeconds) {
                duration = parseInt(item.lengthSeconds, 10) || 0;
              } else if (item.lengthText) {
                duration = parseDurationStr(getText(item.lengthText));
              }
              let thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
              if (item.thumbnail?.thumbnails?.length) {
                thumbnail = normalizeYtmThumb(item.thumbnail.thumbnails) || thumbnail;
              }
              result.tracks.push({
                id: String(id),
                title,
                artist: artist || 'Unknown Artist',
                duration,
                thumbnail,
                url: `https://www.youtube.com/watch?v=${id}`,
                platform: platform === 'ytmusic' ? 'ytmusic' : 'youtube',
                isCached: false
              });
            }
          }
        }
      }

      if (node.musicResponsiveListItemRenderer) {
        const item = node.musicResponsiveListItemRenderer;
        const overlay = item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer;
        const id = item.playlistItemData?.videoId
          || overlay?.playNavigationEndpoint?.watchEndpoint?.videoId
          || item.doubleTapCommand?.watchEndpoint?.videoId;
        if (id && /^[\w-]{11}$/.test(id) && !seenIds.has(id)) {
          const flex = item.flexColumns || [];
          let rawT = '';
          let rawA = '';
          if (flex[0]?.musicResponsiveListItemFlexColumnRenderer?.text) {
            rawT = getText(flex[0].musicResponsiveListItemFlexColumnRenderer.text).trim();
          }
          if (flex[1]?.musicResponsiveListItemFlexColumnRenderer?.text) {
            const runs = flex[1].musicResponsiveListItemFlexColumnRenderer.text.runs || [];
            const parts = [];
            let cur = [];
            for (const r of runs) {
              if (r.text === ' • ') {
                const seg = cur.join('').trim();
                if (seg) parts.push(seg);
                cur = [];
              } else {
                cur.push(r.text || '');
              }
            }
            const last = cur.join('').trim();
            if (last) parts.push(last);
            const cleanParts = parts.filter(s => s && !/^(?:song|video|песня|видео)$/i.test(s) && !/views?|plays?|просмотр/i.test(s));
            rawA = stripYoutubeTopic(cleanParts[0] || '');
          }
          if (!isDeletedOrGhostTitle(rawT)) {
            const smartMeta = parseSmartArtistAndTitle(rawT, rawA || 'Unknown Artist');
            const title = (smartMeta.title || '').trim();
            const artist = (smartMeta.artist || '').trim();
            if (title && !(/^untitled$/i.test(title) && (!artist || /^unknown\s+artist$/i.test(artist)))) {
              seenIds.add(id);
              let duration = 0;
              const fixed = item.fixedColumns || [];
              if (fixed[0]?.musicResponsiveListItemFixedColumnRenderer?.text) {
                duration = parseDurationStr(getText(fixed[0].musicResponsiveListItemFixedColumnRenderer.text));
              }
              let thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
              if (item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.length) {
                const ths = item.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails;
                thumbnail = normalizeYtmThumb(ths) || thumbnail;
              }
              result.tracks.push({
                id: String(id),
                title,
                artist: artist || 'Unknown Artist',
                duration,
                thumbnail,
                url: `https://www.youtube.com/watch?v=${id}`,
                platform: platform === 'ytmusic' ? 'ytmusic' : 'youtube',
                isCached: false
              });
            }
          }
        }
      }

      for (const key of Object.keys(node)) {
        walk(node[key]);
      }
    }

    walk(json);

    const resolveLongOrLoopTrack = async (tr) => {
      if (!tr || !tr.title) return tr;
      const baseTitle = stripLoopKeywords(tr.title) || tr.title;
      const explicitLong = /\b(?:hour|hours|mix|set|live\s+set|full\s+album)\b/i.test(baseTitle);
      const isSuspicious = (!explicitLong && tr.duration > 900) || (!explicitLong && hasLoopKeywords(tr.title));
      if (!isSuspicious || typeof ytmSearchRequest !== 'function') return tr;
      try {
        const q = `${tr.artist && !/^unknown\s+artist$/i.test(tr.artist) ? tr.artist + ' ' : ''}${baseTitle}`.trim();
        const searchJson = await ytmSearchRequest(q, 'EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D', 0, 6000, 1).catch(() => null);
        if (!searchJson) return tr;
        const candidates = [];
        const walkSearch = (n, d) => {
          if (!n || typeof n !== 'object' || d > 20) return;
          if (n.musicResponsiveListItemRenderer) {
            const r = n.musicResponsiveListItemRenderer;
            const ov = r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer;
            const vid = r.playlistItemData?.videoId
              || ov?.playNavigationEndpoint?.watchEndpoint?.videoId
              || r.doubleTapCommand?.watchEndpoint?.videoId;
            if (vid && /^[\w-]{11}$/.test(vid)) {
              const cols = r.flexColumns || [];
              const cTitle = getText(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text).trim();
              const cMetaRuns = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
              let cDur = 0;
              for (let i = cMetaRuns.length - 1; i >= 0; i--) {
                const dVal = parseDurationStr(cMetaRuns[i]?.text || '');
                if (dVal > 0) { cDur = dVal; break; }
              }
              const ths = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
              const cThumb = normalizeYtmThumb(ths) || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
              if (cTitle && (cDur === 0 || cDur <= 900) && !hasLoopKeywords(cTitle)) {
                candidates.push({ id: vid, title: baseTitle, duration: cDur, thumbnail: cThumb });
              }
            }
            return;
          }
          for (const k of Object.keys(n)) walkSearch(n[k], d + 1);
        };
        walkSearch(searchJson, 0);
        if (candidates.length > 0) {
          const best = candidates.find(c => c.duration > 30 && c.duration <= 600) || candidates[0];
          tr.id = best.id;
          tr.title = best.title || tr.title;
          if (best.duration > 0) tr.duration = best.duration;
          if (best.thumbnail) tr.thumbnail = best.thumbnail;
          tr.url = `https://www.youtube.com/watch?v=${best.id}`;
          tr.platform = 'ytmusic';
        }
      } catch (_) {}
      return tr;
    };

    const suspiciousTracks = result.tracks.filter(t => t && (t.duration > 900 || hasLoopKeywords(t.title))).slice(0, 12);
    if (suspiciousTracks.length > 0) {
      await Promise.all(suspiciousTracks.map(t => resolveLongOrLoopTrack(t)));
    }
    result.tracks = result.tracks.filter(t => {
      if (!t || !t.id || !t.title) return false;
      const baseTitle = stripLoopKeywords(t.title) || t.title;
      const explicitLong = /\b(?:hour|hours|mix|set|live\s+set|full\s+album)\b/i.test(baseTitle);
      if (!explicitLong && t.duration > 900) return false;
      return true;
    });
  } catch (err) {
    try { logger.error('fetchYoutubePlaylistDirect failed: ' + err.message); } catch (_) {}
  }
  return result;
}

async function handlePlaylistImport(req, res, inputUrl) {
  if (typeof inputUrl === 'string' && (inputUrl.includes('on.soundcloud.com') || inputUrl.includes('soundcloud.app.goo.gl') || inputUrl.includes('link.deezer.com') || inputUrl.includes('deezer.page.link') || inputUrl.includes('vm.tiktok.com') || inputUrl.includes('vt.tiktok.com') || inputUrl.includes('spotify.link'))) {
    try {
      const resp = await fetch(inputUrl, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (resp && resp.url) inputUrl = resp.url;
    } catch (_) {}
  }

  let parsed;
  try {
    parsed = new URL(inputUrl);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Unsupported link' }));
  }

  const host = (parsed.hostname || '').toLowerCase();
  const isSoundCloud = host === 'soundcloud.com' || host === 'www.soundcloud.com' || host.endsWith('.soundcloud.com');
  const isYouTube = host === 'youtube.com' || host === 'music.youtube.com' || host === 'www.youtube.com' || host === 'youtu.be' || host.endsWith('.youtube.com');
  const isDeezer = host === 'deezer.com' || host === 'www.deezer.com' || host.endsWith('.deezer.com') || host === 'deezer.page.link';
  const isSpotify = host === 'spotify.com' || host === 'open.spotify.com' || host.endsWith('.spotify.com') || (typeof inputUrl === 'string' && inputUrl.startsWith('spotify:'));
  const isApple = host === 'music.apple.com' || host.endsWith('.music.apple.com');
  const isYandex = host.startsWith('music.yandex.');
  const isTikTok = host === 'tiktok.com' || host === 'www.tiktok.com' || host.endsWith('.tiktok.com');
  const isVk = host === 'vk.com' || host === 'www.vk.com' || host === 'vk.ru' || host === 'www.vk.ru' || host.endsWith('.vk.com') || host.endsWith('.vk.ru');

  if (isSpotify) {
    return handleSpotifyImport(req, res, inputUrl);
  }
  if (isApple) {
    return handleAppleImport(req, res, inputUrl);
  }
  if (isYandex) {
    return handleYandexImport(req, res, inputUrl);
  }
  if (isTikTok) {
    return handleTikTokImport(req, res, inputUrl);
  }
  if (isVk) {
    return handleVkImport(req, res, { url: inputUrl });
  }

  if (isDeezer) {
    const dzMatch = parsed.pathname.match(/\/(playlist|album|track)\/(\d+)(?:\/|$)/i);
    if (!dzMatch) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Unsupported Deezer link' }));
    }

    try {
      const dzType = dzMatch[1].toLowerCase();
      const dzId = dzMatch[2];
      if (dzType === 'track') {
        const tr = await fetchItunesJson(`https://api.deezer.com/track/${dzId}`);
        if (!tr || tr.error || !tr.id) throw new Error('Deezer track was not found');
        const cover = (tr.album && (tr.album.cover_xl || tr.album.cover_big || tr.album.cover)) || '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          name: tr.title || 'Deezer Track',
          cover,
          tracks: [{
            id: String(tr.id),
            title: String(tr.title || ''),
            artist: String((tr.artist && tr.artist.name) || ''),
            duration: Number(tr.duration) || 0,
            thumbnail: cover,
            url: tr.link || '',
            platform: 'deezer',
            isExplicit: Boolean(tr.explicit_lyrics)
          }]
        }));
      }
      const playlist = await fetchItunesJson(`https://api.deezer.com/${dzType}/${dzId}`);
      if (!playlist || playlist.error || !playlist.id) throw new Error('Deezer playlist was not found');
      const items = [];
      let next = playlist.tracks && playlist.tracks.next;
      if (playlist.tracks && Array.isArray(playlist.tracks.data)) items.push(...playlist.tracks.data);
      let pages = 0;
      while (next && pages < 100) {
        const page = await fetchItunesJson(next);
        if (page && Array.isArray(page.data)) items.push(...page.data);
        next = page && page.next;
        pages++;
      }

      const tracks = items.filter(track => track && track.id && track.title && track.artist && track.artist.name)
        .map(track => ({
          id: String(track.id),
          title: String(track.title),
          artist: String(track.artist.name),
          duration: Number(track.duration) || 0,
          thumbnail: track.album && (track.album.cover_xl || track.album.cover_big || track.album.cover) || '',
          url: track.link || '',
          platform: 'deezer',
          isExplicit: Boolean(track.explicit_lyrics)
        }));

      if (!tracks.length) throw new Error('No tracks found in this Deezer playlist');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        name: playlist.title || 'Deezer Playlist',
        cover: playlist.picture_xl || playlist.picture_big || playlist.picture || '',
        tracks
      }));
    } catch (error) {
      try { logger.error('Deezer playlist import failed: ' + error.message); } catch (_) {}
      res.writeHead(502, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: error.message || 'Deezer playlist import failed' }));
    }
  }

  if (!isSoundCloud && !isYouTube) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Unsupported link' }));
  }

  if (isSoundCloud && !inputUrl.includes('/s-')) {
    try {
      const cleanUrlObj = new URL(inputUrl);
      const toDelete = [];
      for (const key of cleanUrlObj.searchParams.keys()) {
        if (key === 'si' || key.toLowerCase().startsWith('utm_')) {
          toDelete.push(key);
        }
      }
      for (const k of toDelete) cleanUrlObj.searchParams.delete(k);
      inputUrl = cleanUrlObj.toString();
      parsed = new URL(inputUrl);
    } catch (_) {}
  }

  const platform = isSoundCloud ? 'soundcloud' : (host === 'music.youtube.com' ? 'ytmusic' : 'youtube');
  const listId = parsed.searchParams.get('list') || '';

  if (isSoundCloud && /\/likes\/?(?:[?#]|$)/i.test(inputUrl)) {
    try {
      let cid = await refreshSoundCloudClientId(false);
      let user = null;

      try {
        const pageRes = await fetch(inputUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' } });
        if (pageRes.ok) {
          const pageHtml = await pageRes.text();
          const hyd = pageHtml.match(/window\.__sc_hydration\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/);
          if (hyd) {
            const list = JSON.parse(hyd[1]);
            user = list.find(x => x.hydratable === 'user')?.data;
          }
        }
      } catch (_) {}

      if (!user) {
        const cleanUserUrl = inputUrl.replace(/\/likes\/?(?:[?#].*)?$/i, '');
        let resolveUrl = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(cleanUserUrl)}&client_id=${cid}`;
        let resolveRes = await fetch(resolveUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (resolveRes.status === 401 || resolveRes.status === 403) {
          cid = await refreshSoundCloudClientId(true);
          resolveUrl = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(cleanUserUrl)}&client_id=${cid}`;
          resolveRes = await fetch(resolveUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        }
        if (resolveRes.ok) {
          user = await resolveRes.json();
        }
      }

      const userId = user && (user.id || user.urn?.split(':').pop());
      if (userId) {
        const userName = user.username || user.name || 'User';
        const cover = user.avatar_url || (user.visuals && user.visuals.visuals?.[0]?.visual_url) || '';
        let nextUrl = `https://api-v2.soundcloud.com/users/${userId}/likes?limit=200&client_id=${cid}`;
        let pageCount = 0;
        const allItems = [];

        while (nextUrl && pageCount < 25) {
          pageCount++;
          const fetchUrl = nextUrl.includes('client_id=') ? nextUrl : `${nextUrl}&client_id=${cid}`;
          let lRes = await fetch(fetchUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
          if (lRes.status === 401 || lRes.status === 403) {
            cid = await refreshSoundCloudClientId(true);
            const retryUrl = fetchUrl.replace(/client_id=[^&]+/, `client_id=${cid}`);
            lRes = await fetch(retryUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
          }
          if (!lRes.ok) break;
          const lData = await lRes.json();
          if (Array.isArray(lData.collection)) {
            allItems.push(...lData.collection);
          }
          nextUrl = lData.next_href || null;
        }

        const tracks = [];
        for (const item of allItems) {
          const t = item?.track || (item?.title ? item : null);
          if (!t || !t.id || !t.title) continue;
          const smartMeta = parseSmartArtistAndTitle(t.title || 'untitled', (t.user && (t.user.username || t.user.name)) || 'unknown artist');
          tracks.push({
            id: String(t.id),
            title: smartMeta.title,
            artist: smartMeta.artist,
            duration: Math.round((t.duration || t.full_duration || 0) / 1000),
            thumbnail: t.artwork_url || (t.user && t.user.avatar_url) || '',
            url: t.permalink_url || '',
            platform: 'soundcloud',
            isCached: false
          });
        }


        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          name: userName + ' - Likes',
          cover,
          tracks
        }));
      }
    } catch (scLikesErr) {
      try { logger.error('SoundCloud likes import failed: ' + scLikesErr.message); } catch (_) {}
    }
  }

  if (isSoundCloud && inputUrl.includes('/sets/')) {
    try {
      const secretMatch = inputUrl.match(/\/(s-[a-zA-Z0-9_-]+)/);
      const secretToken = secretMatch ? secretMatch[1] : '';
      let cid = await refreshSoundCloudClientId(false);
      let pl = null;

      try {
        const page = await fetch(inputUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' } }).then(r => r.text());
        const hyd = page.match(/window\.__sc_hydration\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/);
        if (hyd) {
          const list = JSON.parse(hyd[1]);
          pl = list.find(x => x.hydratable === 'playlist')?.data;
          if (!pl) {
            for (const item of list) {
              if (item.data && (item.data.kind === 'playlist' || Array.isArray(item.data.tracks))) {
                pl = item.data;
                break;
              }
            }
          }
        }
      } catch (_) {}

      if (!pl) {
        let resolveUrl = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(inputUrl)}&client_id=${cid}${secretToken ? '&secret_token=' + secretToken : ''}`;
        let resolveRes = await fetch(resolveUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (resolveRes.status === 401 || resolveRes.status === 403) {
          cid = await refreshSoundCloudClientId(true);
          resolveUrl = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(inputUrl)}&client_id=${cid}${secretToken ? '&secret_token=' + secretToken : ''}`;
          resolveRes = await fetch(resolveUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        }
        if (resolveRes.ok) {
          pl = await resolveRes.json();
        }
      }

      if (pl && Array.isArray(pl.tracks)) {
        const tracksById = new Map();
        for (const t of pl.tracks) {
          if (t && t.title) tracksById.set(t.id, t);
        }
        const missing = pl.tracks.filter(t => t && !t.title).map(t => t.id);
        for (let i = 0; i < missing.length; i += 50) {
          const chunk = missing.slice(i, i + 50);
          try {
            let u = `https://api-v2.soundcloud.com/tracks?ids=${chunk.join(',')}&client_id=${cid}${secretToken ? '&secret_token=' + secretToken : ''}`;
            let tRes = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
            if (tRes.status === 401 || tRes.status === 403) {
              cid = await refreshSoundCloudClientId(true);
              u = `https://api-v2.soundcloud.com/tracks?ids=${chunk.join(',')}&client_id=${cid}${secretToken ? '&secret_token=' + secretToken : ''}`;
              tRes = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
            }
            if (tRes.ok) {
              const items = await tRes.json();
              if (Array.isArray(items)) {
                for (const it of items) {
                  if (it && it.id) tracksById.set(it.id, it);
                }
              }
            }
          } catch (_) {}
        }
        const full = pl.tracks.map(t => (t && t.id ? (tracksById.get(t.id) || t) : t)).filter(t => t && t.title);
        const tracks = full.map(t => {
          const smartMeta = parseSmartArtistAndTitle(t.title || 'untitled', (t.user && (t.user.username || t.user.name)) || 'unknown artist');
          return {
            id: String(t.id),
            title: smartMeta.title,
            artist: smartMeta.artist,
            duration: Math.round((t.duration || t.full_duration || 0) / 1000),
            thumbnail: t.artwork_url || (t.user && t.user.avatar_url) || '',
            url: t.permalink_url || '',
            platform: 'soundcloud',
            isCached: false
          };
        });

        const plCover = pl.artwork_url || '';
        if (tracks.length > 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            name: pl.title || 'SoundCloud Playlist',
            cover: plCover,
            tracks
          }));
        }
      }
    } catch (_) {}
  }
  const targetUrl = (isYouTube && listId) ? ('https://www.youtube.com/playlist?list=' + encodeURIComponent(listId)) : inputUrl;
  const args = [
    '--dump-single-json',
    '--ignore-errors',
    '--no-warnings',
    '--no-check-certificates',
    '--playlist-end',
    '5000'
  ];
  if (isYouTube) {
    args.unshift('--flat-playlist');
    args.push('--extractor-args', YT_EXTRACTOR_ARGS);
  }
  args.push(targetUrl);

  try {
    let raw = await executeYtDlp(args, 60000);
    let data = JSON.parse(raw);
    let entries = Array.isArray(data.entries) ? data.entries : [data];

    if (entries.length > 0 && !entries[0].title && args.includes('--flat-playlist')) {
      const deepArgs = args.filter(a => a !== '--flat-playlist');
      const deepRaw = await executeYtDlp(deepArgs, 60000);
      data = JSON.parse(deepRaw);
      entries = Array.isArray(data.entries) ? data.entries : [data];
    }

    const tracks = [];

    for (const item of entries) {
      if (!item || !item.id) continue;
      if (item.title === '[Private video]' || item.title === '[Deleted video]') continue;

      const trackUrl = isYouTube
        ? `https://www.youtube.com/watch?v=${item.id}`
        : (item.webpage_url || item.url);
      if (!trackUrl) continue;

      let rawTitleVal = (item.title || item.track || item.fulltitle || item.name || '').trim();
      let rawArtistVal = (item.artist || (Array.isArray(item.artists) ? item.artists.join(', ') : '') || item.creator || item.channel || item.uploader || item.album_artist || '').trim();
      const smartMeta = parseSmartArtistAndTitle(rawTitleVal, rawArtistVal);
      let titleVal = smartMeta.title;
      let artistVal = smartMeta.artist;

      let thumbnail = '';
      if (isYouTube) {
        if (Array.isArray(item.thumbnails) && item.thumbnails.length > 0) {
          thumbnail = normalizeYtmThumb(item.thumbnails) || '';
        }
        if (!thumbnail && item.thumbnail) {
          thumbnail = upgradeGoogleThumbUrl(item.thumbnail, 544);
        }
        if (!thumbnail) {
          thumbnail = `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`;
        }
      } else {
        if (Array.isArray(item.thumbnails) && item.thumbnails.length > 0) {
          const t = item.thumbnails.find(x => x.id === 't500x500' || x.id === 'large' || x.id === 'crop' || x.id === 'original') || item.thumbnails[item.thumbnails.length - 1];
          thumbnail = (t && t.url) ? t.url : '';
        }
        if (!thumbnail) thumbnail = item.thumbnail || item.artwork_url || item.avatar_url || '';
      }

      tracks.push({
        id: String(item.id),
        title: titleVal,
        artist: artistVal,
        duration: Math.round(item.duration || 0),
        thumbnail,
        url: trackUrl,
        platform,
        isCached: false
      });
    }

    if (!tracks.length) {
      if (isYouTube && listId) {
        const fallbackPl = await fetchYoutubePlaylistDirect(listId, platform);
        if (fallbackPl && fallbackPl.tracks && fallbackPl.tracks.length > 0) {
          const fbCover = fallbackPl.cover || '';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            name: fallbackPl.name || data.title || 'YouTube Playlist',
            cover: fbCover,
            tracks: fallbackPl.tracks
          }));
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'No tracks found' }));
    }

    let cover = data.coverUrl || data.ogImage || '';
    if (!cover && Array.isArray(data.thumbnails) && data.thumbnails.length > 0) {
      const last = data.thumbnails[data.thumbnails.length - 1];
      cover = (last && last.url) ? last.url : (typeof last === 'string' ? last : '');
    }
    if (!cover && data.thumbnail) {
      cover = typeof data.thumbnail === 'string' ? data.thumbnail : (data.thumbnail.url || '');
    }
    if (!cover && tracks.length === 1 && tracks[0] && tracks[0].thumbnail) {
      cover = tracks[0].thumbnail;
    }
    if (!cover) cover = '';

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, name: data.title || 'Imported playlist', cover, tracks }));
  } catch (err) {
    if (isYouTube && listId) {
      try {
        const fallbackPl = await fetchYoutubePlaylistDirect(listId, platform);
        if (fallbackPl && fallbackPl.tracks && fallbackPl.tracks.length > 0) {
          const fbCover = fallbackPl.cover || '';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            name: fallbackPl.name || 'YouTube Playlist',
            cover: fbCover,
            tracks: fallbackPl.tracks
          }));
        }
      } catch (_) {}
    }
    try { logger.error('Playlist import failed: ' + inputUrl, err); } catch (_) {}
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: err.message }));
  }
}

async function handleTikTokImport(req, res, inputUrl) {
  const send = (status, body) => {
    if (res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  };
  const fail = (status, msg) => {
    return send(status || 500, { success: false, error: msg || 'Failed to import TikTok track' });
  };

  const rawUrl = String(inputUrl || '').trim();
  if (!rawUrl) return fail(400, 'Missing TikTok URL');

  try {
    const data = await httpGetJson(`https://www.tikwm.com/api/?url=${encodeURIComponent(rawUrl)}`, 6000).catch(() => null);
    if (data && data.code === 0 && data.data) {
      const d = data.data;
      const m = d.music_info || {};
      const isOrig = Boolean(m.original || !m.title || /original sound|оригинальный звук|звук\s*-/i.test(m.title || ''));
      const rawTitle = (!isOrig && m.title) ? m.title : (d.title || m.title || 'TikTok Sound');
      const cleanTitle = rawTitle.replace(/#[^\s#]+/g, '').replace(/\s+/g, ' ').trim() || (m.title || 'TikTok Audio');
      const cleanArtist = (!isOrig && m.author) ? m.author : (d.author?.nickname || d.author?.unique_id || m.author || 'TikTok');
      const cover = m.cover || d.origin_cover || d.cover || '';
      const audioUrl = m.play || d.play || d.wmplay || '';
      const dur = Number(m.duration || d.duration) || 0;

      if (audioUrl) {
        try {
          const tid = 'tt_' + String(d.id || m.id || crypto.createHash('md5').update(inputUrl).digest('hex').slice(0, 12)).replace(/[^a-zA-Z0-9_-]/g, '');
          const fp = path.join(CACHE_DIR, tid + '.mp3');
          const fpLib = path.join(LIBRARY_DIR, tid + '.mp3');
          const resp = await fetch(audioUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(10000)
          });
          if (resp.ok) {
            const buf = Buffer.from(await resp.arrayBuffer());
            if (buf && buf.length > 1000) {
              await fs.promises.writeFile(fp, buf);
              try { await fs.promises.writeFile(fpLib, buf); } catch (_) {}
              saveTrackMetadata(tid, {
                id: tid,
                title: cleanTitle,
                artist: cleanArtist,
                duration: dur,
                thumbnail: cover,
                platform: 'tiktok'
              });
              return send(200, {
                success: true,
                name: cleanTitle,
                cover,
                tracks: [{
                  id: tid,
                  title: cleanTitle,
                  artist: cleanArtist,
                  duration: dur,
                  thumbnail: cover,
                  cover,
                  isCached: true,
                  isTikTok: true,
                  staticAudio: true,
                  url: 'http://127.0.0.1:' + ACTIVE_PORT + '/api/local-track?id=' + encodeURIComponent(tid),
                  platform: 'tiktok'
                }]
              });
            }
          }
        } catch (_) {}
      }
    }

    const rawJson = await executeYtDlp(['--no-playlist', '--dump-single-json', '--no-warnings', rawUrl], 12000);
    const info = JSON.parse(rawJson);
    const rawInfoTitle = info.track || info.title || 'TikTok Sound';
    const cleanTitle = rawInfoTitle.replace(/#[^\s#]+/g, '').replace(/\s+/g, ' ').trim() || 'TikTok Audio';
    const cleanArtist = String(info.artist || info.uploader || info.creator || 'TikTok').trim();
    const cover = info.thumbnail || '';
    const dur = Math.round(Number(info.duration) || 0);
    const tid = 'tt_' + String(info.id || crypto.createHash('md5').update(inputUrl).digest('hex').slice(0, 12)).replace(/[^a-zA-Z0-9_-]/g, '');

    await downloadTrackToDisk(rawUrl, tid, 'tiktok', {
      title: cleanTitle,
      artist: cleanArtist,
      duration: dur,
      thumbnail: cover
    }).catch(() => {});

    const cachedFp = await findCachedFile(tid);
    if (cachedFp) {
      try {
        const ext = path.extname(cachedFp);
        await fs.promises.copyFile(cachedFp, path.join(LIBRARY_DIR, `${tid}${ext}`));
      } catch (_) {}
    }

    saveTrackMetadata(tid, {
      id: tid,
      title: cleanTitle,
      artist: cleanArtist,
      duration: dur,
      thumbnail: cover,
      platform: 'tiktok'
    });

    return send(200, {
      success: true,
      name: cleanTitle,
      cover,
      tracks: [{
        id: tid,
        title: cleanTitle,
        artist: cleanArtist,
        duration: dur,
        thumbnail: cover,
        cover,
        isCached: true,
        isTikTok: true,
        staticAudio: true,
        url: 'http://127.0.0.1:' + ACTIVE_PORT + '/api/local-track?id=' + encodeURIComponent(tid),
        platform: 'tiktok'
      }]
    });
  } catch (err) {
    try { logger.error('TikTok import failed: ' + inputUrl, err); } catch (_) {}
    return fail(500, err.message || 'TikTok import failed');
  }
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

function parseVkImportText(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => {
      if (!l) return false;
      if (/^(?:мне нравится|слушать всё|слушать все|перемешать|плейлист)$/i.test(l)) return false;
      if (/^[eе]$/i.test(l)) return false;
      if (/^\d+$/.test(l)) return false;
      return true;
    });

  if (!lines.length) return [];

                                                                            
  const singleLineTracks = [];
  for (const line of lines) {
    if (/^\d{1,2}:\d{2}$/.test(line)) continue;
    const match = line.match(/^(\d+[\.\)]\s*)?([^-–—\t]+?)\s*(?:[-–—]|\t)\s*(.+?)(?:\s*[\(\[]?(\d{1,2}:\d{2})[\)\]]?)?$/);
    if (match) {
      const artist = match[2].trim();
      const title = match[3].trim();
      const duration = match[4] ? parseDurationSeconds(match[4]) : 0;
      if (artist && title && artist.length < 100 && title.length < 150) {
        singleLineTracks.push({ title, artist, duration });
      }
    }
  }

                                                                                                                    
  const multiLineTracks = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\d{1,2}:\d{2}$/.test(lines[i])) {
      if (i >= 2) {
        const title = lines[i - 2];
        const artist = lines[i - 1];
        const duration = parseDurationSeconds(lines[i]);
        if (title && artist && !/^\d{1,2}:\d{2}$/.test(title) && !/^\d{1,2}:\d{2}$/.test(artist)) {
          multiLineTracks.push({ title, artist, duration });
        }
      }
    }
  }

  if (multiLineTracks.length > singleLineTracks.length) {
    return multiLineTracks;
  }
  if (singleLineTracks.length > 0) {
    return singleLineTracks;
  }
  return multiLineTracks;
}

async function enrichVkTracks(rawItems) {
  const tracksToResolve = rawItems.slice(0, 100);
  const enriched = [];
  const BATCH_SIZE = 6;

  for (let i = 0; i < tracksToResolve.length; i += BATCH_SIZE) {
    const batch = tracksToResolve.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(batch.map(async (item, batchIdx) => {
      const idx = i + batchIdx;
      const query = `${item.artist} - ${item.title}`.trim();
      try {
        const ytHits = await ytmusicSearch(query, 1).catch(() => []);
        if (ytHits && ytHits[0]) {
          const hit = ytHits[0];
          let thumb = hit.thumbnail || hit.cover || '';
          if (thumb.includes('=w')) thumb = thumb.replace(/=w\d+-h\d+[^"]*/, '=w600-h600-l90-rj');
          return {
            id: hit.id,
            title: hit.title || item.title,
            artist: hit.artist || item.artist,
            album: hit.album || '',
            duration: hit.duration || item.duration || 180,
            thumbnail: thumb,
            cover: thumb,
            url: hit.url || `https://www.youtube.com/watch?v=${hit.id}`,
            platform: 'ytmusic'
          };
        }
      } catch (_) {}

      return {
        id: 'vk_' + idx,
        title: item.title,
        artist: item.artist,
        duration: item.duration || 180,
        thumbnail: item.thumbnail || '',
        cover: item.thumbnail || '',
        searchQuery: `${item.artist} ${item.title}`.trim(),
        platform: 'ytmusic'
      };
    }));
    enriched.push(...batchResults);
  }
  return enriched;
}

async function handleVkImport(req, res, payload = {}) {
  const send = (status, body) => {
    if (res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  };
  const fail = (status, msg) => {
    return send(status || 500, { success: false, error: msg || 'VK import failed' });
  };

  const parsedQuery = (req && req.url) ? url.parse(req.url, true).query : {};
  const text = String(payload?.text || parsedQuery?.text || '').trim();
  const targetUrl = String(payload?.url || parsedQuery?.url || '').trim();
  let name = payload?.name || parsedQuery?.name || 'VK Music';
  let cover = '';

  if (text) {
    const rawTracks = parseVkImportText(text);
    if (!rawTracks.length) {
      return fail(400, 'Could not parse any tracks from pasted text');
    }
    const enriched = await enrichVkTracks(rawTracks);
    return send(200, {
      success: true,
      name,
      cover: cover || enriched[0]?.cover || enriched[0]?.thumbnail || '',
      tracks: enriched
    });
  }

  if (targetUrl) {
    try {
      const tracks = [];
      const seen = new Set();
      const stripTags = (s) => decodeHtmlEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

      try {
        const fetched = await fetchHtmlWithRedirects(targetUrl, 5, 10000);
        const html = fetched && fetched.body ? fetched.body : '';

        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        if (titleMatch) {
          name = titleMatch[1].replace(/\s*\|\s*(?:VK|ВКонтакте).*$/i, '').trim() || name;
        }

        const coverMatch = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i) || html.match(/class="[^"]*audio_pl_snippet__cover[^"]*"[^>]*style="[^"]*background-image:\s*url\('?([^'\)]+)'?\)/i);
        if (coverMatch) cover = coverMatch[1];

                                                                                        
        const dataAudioRegex = /data-audio\s*=\s*(["'])([\s\S]*?)\1/gi;
        let daMatch;
        while ((daMatch = dataAudioRegex.exec(html)) !== null) {
          try {
            const jsonStr = decodeHtmlEntities(daMatch[2]);
            const arr = JSON.parse(jsonStr);
            if (Array.isArray(arr) && arr.length >= 5) {
              const rawTitle = arr[3];
              const rawArtist = arr[4];
              if (rawTitle && rawArtist) {
                const title = stripTags(rawTitle);
                const artist = stripTags(rawArtist);
                const duration = Number(arr[5]) || 0;
                if (title && artist) {
                  const key = `${artist.toLowerCase()} - ${title.toLowerCase()}`;
                  if (!seen.has(key)) {
                    seen.add(key);
                    tracks.push({ title, artist, duration });
                  }
                }
              }
            }
          } catch (_) {}
        }

                                                                                                       
        const rowRegex = /class="[^"]*(?:audio_row__performer_title|audio_row)[^"]*"[\s\S]*?(?=class="[^"]*(?:audio_row__performer_title|audio_row)[^"]*"|$)/gi;
        let rMatch;
        while ((rMatch = rowRegex.exec(html)) !== null) {
          const rowHtml = rMatch[0];
          const perfMatch = rowHtml.match(/class="[^"]*audio_row__performers?[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span|a)>/i);
          const titleMatch2 = rowHtml.match(/class="[^"]*(?:audio_row__title_inner|audio_row__title|ai_title)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span|a)>/i);
          const durMatch = rowHtml.match(/class="[^"]*(?:audio_row__duration|ai_dur)[^"]*"[^>]*>([^<]+)<\/(?:div|span|a)>/i);

          if (perfMatch && titleMatch2) {
            const artist = stripTags(perfMatch[1]);
            const title = stripTags(titleMatch2[1]);
            let duration = 0;
            if (durMatch) {
              duration = parseDurationSeconds(durMatch[1].trim());
            }
            if (title && artist) {
              const key = `${artist.toLowerCase()} - ${title.toLowerCase()}`;
              if (!seen.has(key)) {
                seen.add(key);
                tracks.push({ title, artist, duration });
              }
            }
          }
        }
      } catch (_) {}

                                                             
      if (tracks.length === 0) {
        try {
          const raw = await executeYtDlp(['--flat-playlist', '--dump-single-json', targetUrl], 30000);
          const data = JSON.parse(raw);
          if (data.title && name === 'VK Music') name = data.title;
          if (data.thumbnail && !cover) cover = data.thumbnail;
          const entries = Array.isArray(data.entries) ? data.entries : [data];
          for (const item of entries) {
            if (!item) continue;
            const rawTitle = (item.title || item.track || '').trim();
            const rawArtist = (item.artist || item.uploader || item.creator || '').trim();
            const smart = parseSmartArtistAndTitle(rawTitle, rawArtist);
            if (smart.title && smart.title !== 'untitled') {
              tracks.push({
                title: smart.title,
                artist: smart.artist || 'Unknown Artist',
                duration: Math.round(item.duration || 0),
                thumbnail: item.thumbnail || ''
              });
            }
          }
        } catch (_) {}
      }

      if (tracks.length === 0) {
        return fail(404, 'No tracks found in VK link');
      }

      const enriched = await enrichVkTracks(tracks);
      return send(200, {
        success: true,
        name,
        cover: cover || enriched[0]?.cover || enriched[0]?.thumbnail || '',
        tracks: enriched
      });
    } catch (err) {
      try { logger.error('VK import failed: ' + targetUrl, err); } catch (_) {}
      return fail(500, err.message || 'VK import failed');
    }
  }

  return fail(400, 'Neither url nor text was provided');
}

let spotifyAuth = { verifier: '', state: '', clientId: '', token: '', refreshToken: '', expiresAt: 0 };

let spotifyAuthError = '';

let spotifyAuthLoaded = false;

let spotifyRefreshPromise = null;

const spotifyAuthPath = path.join(DATA_DIR, 'spotify-auth.enc');

const spotifySafeStorage = process.versions.electron ? require('electron').safeStorage : null;

function canStoreSpotifyAuth() {
  return spotifySafeStorage?.isEncryptionAvailable() &&
    (process.platform !== 'linux' || (typeof spotifySafeStorage.getSelectedStorageBackend === 'function' ? spotifySafeStorage.getSelectedStorageBackend() !== 'basic_text' : true));
}

function loadSpotifyAuth() {
  if (spotifyAuthLoaded) return;
  if (!canStoreSpotifyAuth()) return;
  spotifyAuthLoaded = true;
  try {
    const saved = JSON.parse(spotifySafeStorage.decryptString(fs.readFileSync(spotifyAuthPath)));
    if (/^[a-f0-9]{32}$/i.test(saved.clientId) && typeof saved.refreshToken === 'string' && saved.refreshToken) {
      spotifyAuth = { ...spotifyAuth, clientId: saved.clientId, refreshToken: saved.refreshToken };
    }
  } catch (e) {
    if (e.code !== 'ENOENT') spotifyAuthError = 'Stored Spotify login could not be read. Please connect again.';
  }
}

function saveSpotifyAuth() {
  if (!canStoreSpotifyAuth()) return false;
  const tmp = `${spotifyAuthPath}.tmp`;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(tmp, spotifySafeStorage.encryptString(JSON.stringify({ clientId: spotifyAuth.clientId, refreshToken: spotifyAuth.refreshToken })), { mode: 0o600 });
    fs.renameSync(tmp, spotifyAuthPath);
    return true;
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
    return false;
  }
}

function clearStoredSpotifyAuth() {
  fs.rmSync(spotifyAuthPath, { force: true });
}

function requestSpotifyToken(params) {
  return new Promise((resolve, reject) => {
    const postData = new URLSearchParams(params).toString();

    const req = https.request('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 15000
    }, (resp) => {
      let body = '';
      resp.on('data', c => body += c);
      resp.on('end', () => {
        try {
          const data = JSON.parse(body);
          resolve({ status: resp.statusCode, data });
        } catch (e) {
          resolve({ status: resp.statusCode, error: e });
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Token exchange timed out')); });
    req.write(postData);
    req.end();
  });
}

async function getSpotifyAccessToken(forceRefresh = false) {
  loadSpotifyAuth();
  if (!forceRefresh && spotifyAuth.token && (!spotifyAuth.expiresAt || Date.now() < spotifyAuth.expiresAt - 60000)) return spotifyAuth.token;
  if (!spotifyAuth.refreshToken) throw new Error('Spotify session expired. Connect your account again.');
  if (!spotifyRefreshPromise) {
    spotifyRefreshPromise = (async () => {
      const session = spotifyAuth;
      let result;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          result = await requestSpotifyToken({ grant_type: 'refresh_token', refresh_token: session.refreshToken, client_id: session.clientId });
        } catch (err) {
          result = undefined;
          if (attempt === 2) throw err;
        }
        if (result && result.status !== 429 && result.status < 500) break;
        if (attempt < 2) await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
      }
      if (spotifyAuth !== session) throw new Error('Spotify session changed. Try again.');
      if (result.data?.error === 'invalid_grant') {
        spotifyAuth.token = '';
        spotifyAuth.refreshToken = '';
        spotifyAuth.expiresAt = 0;
        clearStoredSpotifyAuth();
        throw new Error('Spotify login expired. Connect your account again.');
      }
      if (result.status !== 200 || typeof result.data?.access_token !== 'string' || !result.data.access_token || !Number.isFinite(result.data.expires_in) || result.data.expires_in <= 0) {
        throw new Error(`Spotify token refresh failed (HTTP ${result.status}). Try again later.`);
      }
      spotifyAuth.token = result.data.access_token;
      spotifyAuth.expiresAt = Date.now() + result.data.expires_in * 1000;
      spotifyAuthError = '';
      if (typeof result.data.refresh_token === 'string' && result.data.refresh_token) {
        spotifyAuth.refreshToken = result.data.refresh_token;
        if (!saveSpotifyAuth()) spotifyAuthError = 'Spotify login could not be saved securely; reconnect after restarting Riff.';
      }
      return spotifyAuth.token;
    })().finally(() => { spotifyRefreshPromise = null; });
  }
  return spotifyRefreshPromise;
}

function spotifyApiGet(requestUrl, token, timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    const u = new URL(requestUrl);
    if (u.protocol !== 'https:' || u.hostname !== 'api.spotify.com') return reject(new Error('Invalid Spotify API URL'));
    const options = {
      headers: {
        'Authorization': `Bearer ${token}`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: timeoutMs
    };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
      try {
        options.signal = AbortSignal.timeout(timeoutMs);
      } catch (_) {}
    }
    const req = https.get(u, options, (resp) => {
      let body = '';
      resp.on('data', c => body += c);
      resp.on('end', () => {
        resolve({ status: resp.statusCode, headers: resp.headers, body });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Spotify API timed out')); });
  });
}

async function spotifyGetWithRetry(requestUrl, timeoutMs = 7000, deadline = 0) {
  let token = await getSpotifyAccessToken();
  let resp = await spotifyApiGet(requestUrl, token, timeoutMs);
  if (resp.status === 401 && spotifyAuth.refreshToken) {
    token = await getSpotifyAccessToken(true);
    resp = await spotifyApiGet(requestUrl, token, timeoutMs);
  }
  for (let attempt = 0; resp.status === 429 && attempt < 3; attempt++) {
    const retryAfter = spotifyRetryAfterSeconds(resp);
    if (retryAfter > 15 || (deadline > 0 && Date.now() + (retryAfter * 1000) >= deadline)) {
      return resp;
    }
    await new Promise(r => setTimeout(r, retryAfter * 1000));
    resp = await spotifyApiGet(requestUrl, token, timeoutMs);
  }
  return resp;
}

function spotifyRetryAfterSeconds(resp) {
  const raw = resp.headers?.['retry-after'];
  const seconds = Number(raw);
  if (raw !== undefined && Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : 1;
}

const DEEPL_LANG_MAP = {
  'en': 'EN', 'ru': 'RU', 'uk': 'UK', 'de': 'DE', 'fr': 'FR',
  'es': 'ES', 'it': 'IT', 'pt': 'PT', 'pl': 'PL', 'nl': 'NL',
  'ja': 'JA', 'zh-CN': 'ZH', 'zh-TW': 'ZH', 'ko': 'KO', 'tr': 'TR',
  'sv': 'SV', 'da': 'DA', 'fi': 'FI', 'cs': 'CS', 'ro': 'RO',
  'hu': 'HU', 'el': 'EL', 'bg': 'BG', 'id': 'ID'
};

async function queryOfficialDeepLApi(text, targetLang, key) {
  const isFree = key.endsWith(':fx');
  const host = isFree ? 'api-free.deepl.com' : 'api.deepl.com';
  const postData = JSON.stringify({
    text: text.split('\n'),
    target_lang: targetLang,
    preserve_formatting: true
  });
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: host,
      path: '/v2/translate',
      method: 'POST',
      headers: {
        'Authorization': `DeepL-Auth-Key ${key}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 9000
    }, (res) => {
      let b = '';
      res.on('data', chunk => b += chunk);
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`DeepL API HTTP ${res.statusCode}`));
        try {
          const json = JSON.parse(b);
          if (Array.isArray(json?.translations)) {
            resolve(json.translations.map(t => t.text));
          } else reject(new Error('Invalid DeepL response'));
        } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('DeepL timeout')); });
    req.write(postData);
    req.end();
  });
}

function queryGoogleTranslateFallback(text, to) {
  return new Promise((resolve) => {
    if (!text || !to) return resolve(null);
    const rawTo = String(to).trim();
    const cleanTo = /^(zh-(?:CN|TW)|mni-Mtei)$/i.test(rawTo) ? rawTo : rawTo.split(/[-_]/)[0];
    const postData = 'q=' + encodeURIComponent(text);
    const req = https.request({
      hostname: 'translate.googleapis.com',
      path: `/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(cleanTo)}&dt=t`,
      method: 'POST',
      family: 4,
      agent: keepAliveHttpsAgent,
      timeout: 6000,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'Content-Length': Buffer.byteLength(postData),
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36'
      }
    }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { b += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) return resolve(null);
        try {
          const data = JSON.parse(b);
          if (data && Array.isArray(data[0])) {
            const out = data[0].map(s => s[0] || '').join('');
            return resolve(out.split('\n').map(s => s.trim()));
          }
        } catch (_) {}
        resolve(null);
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
    req.write(postData);
    req.end();
  });
}

async function callDeepLTranslate(text, toLang, apiKey = '') {
  if (!text || typeof text !== 'string') return null;
  const safeText = text.replace(/\bRiff\b/g, '__RIFF_BRAND__');
  if (!DEEPL_LANG_MAP[toLang]) {
    const googleResult = await queryGoogleTranslateFallback(safeText, toLang);
    const gArr = Array.isArray(googleResult) ? googleResult : (typeof googleResult === 'string' ? googleResult.split('\n') : null);
    if (gArr) {
      return gArr.map(str => { const s = String(str || '').replace(/__RIFF_BRAND__/g, 'Riff').replace(/__RIFF_APP__/g, 'Riff').trim(); return (!s || s.includes('linux.do') || /https?:\/\//i.test(s)) ? '' : s; });
    }
    return null;
  }
  const targetCode = DEEPL_LANG_MAP[toLang];

  let results = null;
  if (apiKey && apiKey.trim()) {
    try {
      results = await queryOfficialDeepLApi(safeText, targetCode, apiKey.trim());
    } catch (err) {
      console.warn('[DeepL] Official API failed, falling back to Google Translate:', err.message);
      results = await queryGoogleTranslateFallback(safeText, toLang);
    }
  } else {
    results = await queryGoogleTranslateFallback(safeText, toLang);
  }

  const resArr = Array.isArray(results) ? results : (typeof results === 'string' ? results.split('\n') : null);
  if (resArr) {
    return resArr.map(str => { const s = String(str || '').replace(/__RIFF_BRAND__/g, 'Riff').replace(/__RIFF_APP__/g, 'Riff').trim(); return (!s || s.includes('linux.do') || /https?:\/\//i.test(s)) ? '' : s; });
  }
  return null;
}

async function handleTranslate(req, res, lines, to = 'en', apiKey = '') {
  if (!Array.isArray(lines) || lines.length === 0) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, translations: [] }));
  }

  const chunks = [];
  let curChunk = [];
  let curLen = 0;
  for (const line of lines) {
    if (curChunk.length > 0 && curLen + line.length + 1 > 1800) {
      chunks.push(curChunk);
      curChunk = [];
      curLen = 0;
    }
    curChunk.push(line);
    curLen += line.length + 1;
  }
  if (curChunk.length > 0) chunks.push(curChunk);

  const allTranslations = [];
  for (const chunk of chunks) {
    const joined = chunk.join('\n');
    let chunkTrans = await callDeepLTranslate(joined, to, apiKey);
    if (!chunkTrans || chunkTrans.length !== chunk.length) {
      chunkTrans = [];
      for (const line of chunk) {
        if (!line.trim()) {
          chunkTrans.push('');
          continue;
        }
        const single = await callDeepLTranslate(line, to, apiKey);
        chunkTrans.push((single && single[0]) ? single[0] : line);
      }
    }
    allTranslations.push(...chunkTrans);
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: true, translations: allTranslations }));
}

function fetchItunesJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      timeout: 10000
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('timeout'));
    });
    req.on('error', err => reject(err));
  });
}
module.exports={ytmusicSearch,directYoutubeSearch,parseSmartArtistAndTitle,handleSpotifyImport,handleAppleImport,handleYandexImport,handleVkImport,handlePlaylistImport,handleTikTokImport,handleStreamInfo,handleLyrics,handleLyricsCandidates,handleTranslate,fetchWordLevelLyrics,wordLinesToLrc,scoreStreamCandidate,getSourceOrderForCycle,findCachedFile,saveTrackSource,getMetaCacheId,queryGoogleTranslateFallback,pruneDiskCache,readConfiguredCacheLimitGb};
