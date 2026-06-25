import { createServer } from 'http';
import https from 'https';
import { readFile, writeFile, mkdir, mkdtemp, readdir, rm } from 'fs/promises';
import { extname, join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { randomUUID, scrypt, randomBytes, timingSafeEqual } from 'crypto';
import { exec } from 'child_process';
import { promisify } from 'util';
import { tmpdir } from 'os';
import { URL as NodeURL } from 'url';
const execP = promisify(exec);

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = 3456;
const UPLOADS_DIR = join(__dirname, 'uploads');
const DATA_DIR   = join(__dirname, 'data');
const TRIPS_DIR  = join(DATA_DIR, 'trips');
const USERS_FILE = join(DATA_DIR, 'users.json');

await mkdir(UPLOADS_DIR, { recursive: true });
await mkdir(TRIPS_DIR,   { recursive: true });

// Sessions in memory: token -> { userId, username }
const sessions = new Map();

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);

/* ── Auth helpers ── */

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await new Promise((res, rej) =>
    scrypt(password, salt, 64, (e, d) => e ? rej(e) : res(d))
  );
  return `${salt}:${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':');
  const derived = await new Promise((res, rej) =>
    scrypt(password, salt, 64, (e, d) => e ? rej(e) : res(d))
  );
  return timingSafeEqual(Buffer.from(key, 'hex'), derived);
}

function parseCookies(header) {
  const c = {};
  if (!header) return c;
  header.split(';').forEach(p => {
    const [k, ...v] = p.trim().split('=');
    c[k.trim()] = v.join('=');
  });
  return c;
}

function getSession(req) {
  const { mapsession } = parseCookies(req.headers.cookie);
  return mapsession ? sessions.get(mapsession) : null;
}

function requireAuth(req, res) {
  const session = getSession(req);
  if (!session) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return null;
  }
  return session;
}

/* ── Data helpers ── */

async function loadUsers() {
  try { return JSON.parse(await readFile(USERS_FILE, 'utf-8')); }
  catch { return []; }
}
async function saveUsers(users) {
  await writeFile(USERS_FILE, JSON.stringify(users, null, 2));
}
async function loadUserTrips(userId) {
  try { return JSON.parse(await readFile(join(TRIPS_DIR, `${userId}.json`), 'utf-8')); }
  catch { return []; }
}
async function saveUserTrips(userId, trips) {
  await writeFile(join(TRIPS_DIR, `${userId}.json`), JSON.stringify(trips));
}
async function findPublicTrip(tripId) {
  try {
    const files = await readdir(TRIPS_DIR);
    for (const file of files) {
      const trips = JSON.parse(await readFile(join(TRIPS_DIR, file), 'utf-8'));
      const trip = trips.find(t => String(t.id) === String(tripId));
      if (trip) return trip;
    }
  } catch {}
  return null;
}

/* ── Request helpers ── */

function parseMultipart(buffer, boundary) {
  const sep = Buffer.from('\r\n--' + boundary);
  let pos = buffer.indexOf('--' + boundary + '\r\n');
  if (pos === -1) return null;
  pos += ('--' + boundary + '\r\n').length;
  const headerEnd = buffer.indexOf('\r\n\r\n', pos);
  if (headerEnd === -1) return null;
  const headers = buffer.slice(pos, headerEnd).toString();
  const filenameMatch = headers.match(/filename="([^"]+)"/);
  const contentTypeMatch = headers.match(/Content-Type:\s*(.+)/i);
  if (!filenameMatch) return null;
  const bodyStart = headerEnd + 4;
  let bodyEnd = buffer.indexOf(sep, bodyStart);
  if (bodyEnd === -1) bodyEnd = buffer.length;
  return {
    filename: filenameMatch[1],
    contentType: contentTypeMatch ? contentTypeMatch[1].trim() : 'application/octet-stream',
    data: buffer.slice(bodyStart, bodyEnd),
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const f1 = lat1 * Math.PI / 180, f2 = lat2 * Math.PI / 180;
  const df = (lat2 - lat1) * Math.PI / 180, dl = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(df/2)**2 + Math.cos(f1) * Math.cos(f2) * Math.sin(dl/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseGpxContent(content) {
  const nameMatch = content.match(/<name>([^<]+)<\/name>/);
  const name = nameMatch ? nameMatch[1].trim() : '';
  const trkptRe = /<trkpt[^>]*lat="([^"]+)"[^>]*lon="([^"]+)"[^>]*>([\s\S]*?)<\/trkpt>/g;
  const eleRe = /<ele>([^<]+)<\/ele>/;
  const pts = [];
  let m;
  while ((m = trkptRe.exec(content)) !== null) {
    const lat = parseFloat(m[1]), lon = parseFloat(m[2]);
    const eleM = eleRe.exec(m[3]);
    const ele = eleM ? parseFloat(eleM[1]) : null;
    if (!isNaN(lat) && !isNaN(lon)) pts.push({ lat, lon, ele });
  }
  if (pts.length < 2) return null;

  let distanceM = 0, elevationUp = 0, elevationDown = 0;
  const cumDists = [0];
  for (let i = 1; i < pts.length; i++) {
    distanceM += haversineM(pts[i-1].lat, pts[i-1].lon, pts[i].lat, pts[i].lon);
    cumDists.push(distanceM);
    if (pts[i].ele != null && pts[i-1].ele != null) {
      const diff = pts[i].ele - pts[i-1].ele;
      if (diff > 0) elevationUp += diff; else elevationDown += Math.abs(diff);
    }
  }
  const maxPts = 200;
  const step = Math.max(1, Math.floor(pts.length / maxPts));
  const profile = [];
  for (let i = 0; i < pts.length; i += step)
    if (pts[i].ele != null) profile.push({ d: Math.round(cumDists[i]), e: pts[i].ele });
  if (profile[profile.length-1]?.d !== Math.round(distanceM) && pts[pts.length-1].ele != null)
    profile.push({ d: Math.round(distanceM), e: pts[pts.length-1].ele });

  return { name, distanceM: Math.round(distanceM), elevationUp: Math.round(elevationUp), elevationDown: Math.round(elevationDown), profile };
}

/* ── IDOS Proxy helpers ── */

const MAPY_KEY = 'ehgfX-m8u7mNUFmf0viuGcFut_EdYOsV60qv6H1btRo';

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'cs-CZ,cs;q=0.9',
      }
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location)
        return fetchUrl(res.headers.location).then(resolve).catch(reject);
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
        'Accept': 'application/json',
        'Origin': 'http://localhost:8787',
      }
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => data += chunk);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch(e) { reject(e); } });
    }).on('error', reject);
  });
}

function parseIdos(html) {
  const jsonMatch = html.match(/new Conn\.ConnResult\(params,\s*null,\s*(\{.+?\})\s*\);/s);
  if (!jsonMatch) return null;
  let data;
  try { data = JSON.parse(jsonMatch[1]); } catch (e) { return null; }
  const userInput = data?.searchItem?.oConn?.oUserInput;
  const conn = data?.connData?.[0];
  if (!userInput || !conn) return null;
  const from = userInput.oFrom?.sAdvancedName || '';
  const to = userInput.oTo?.sAdvancedName || '';
  const date = conn.trains?.[0]?.dateFrom || '';
  const segments = (conn.trains || []).map(t => ({ timeFrom: t.timeFrom || '', timeTo: t.timeTo || '' }));
  const durationMatch = html.match(/Celkov[ýy]\s*čas\s*<strong>([^<]+)<\/strong>/);
  const duration = durationMatch ? durationMatch[1].trim() : '';
  const trainNames = [];
  const trainRegex = /<h3[^>]*title="([^"]+)"[^>]*style="color:[^"]+"><span>([^<]+)<\/span><\/h3>/g;
  let m;
  while ((m = trainRegex.exec(html)) !== null) trainNames.push(m[2].trim());
  return { from, to, date, duration, transfers: segments.length - 1, segments, trains: trainNames };
}

/* ── Server ── */

createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const url = req.url.split('?')[0];

  // ── AUTH: Register ──
  if (req.method === 'POST' && url === '/api/auth/register') {
    res.setHeader('Content-Type', 'application/json');
    try {
      const body = JSON.parse((await readBody(req)).toString());
      const { username, password } = body;
      if (!username || !password || username.trim().length < 2 || password.length < 6) {
        res.writeHead(400); res.end(JSON.stringify({ error: 'Uživatelské jméno (min. 2 znaky) a heslo (min. 6 znaků) jsou povinné.' })); return;
      }
      const users = await loadUsers();
      if (users.find(u => u.username.toLowerCase() === username.trim().toLowerCase())) {
        res.writeHead(409); res.end(JSON.stringify({ error: 'Toto uživatelské jméno je již obsazeno.' })); return;
      }
      const id = randomUUID();
      const passwordHash = await hashPassword(password);
      users.push({ id, username: username.trim(), passwordHash, createdAt: new Date().toISOString() });
      await saveUsers(users);
      const token = randomUUID();
      sessions.set(token, { userId: id, username: username.trim() });
      res.writeHead(200, { 'Set-Cookie': `mapsession=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60*60*24*30}` });
      res.end(JSON.stringify({ id, username: username.trim() }));
    } catch (e) {
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // ── AUTH: Login ──
  if (req.method === 'POST' && url === '/api/auth/login') {
    res.setHeader('Content-Type', 'application/json');
    try {
      const body = JSON.parse((await readBody(req)).toString());
      const { username, password } = body;
      const users = await loadUsers();
      const user = users.find(u => u.username.toLowerCase() === (username || '').toLowerCase());
      if (!user || !(await verifyPassword(password || '', user.passwordHash))) {
        res.writeHead(401); res.end(JSON.stringify({ error: 'Špatné uživatelské jméno nebo heslo.' })); return;
      }
      const token = randomUUID();
      sessions.set(token, { userId: user.id, username: user.username });
      res.writeHead(200, { 'Set-Cookie': `mapsession=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60*60*24*30}` });
      res.end(JSON.stringify({ id: user.id, username: user.username }));
    } catch (e) {
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // ── AUTH: Logout ──
  if (req.method === 'POST' && url === '/api/auth/logout') {
    const { mapsession } = parseCookies(req.headers.cookie);
    if (mapsession) sessions.delete(mapsession);
    res.writeHead(200, {
      'Set-Cookie': 'mapsession=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0',
      'Content-Type': 'application/json'
    });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // ── AUTH: Me ──
  if (req.method === 'GET' && url === '/api/auth/me') {
    res.setHeader('Content-Type', 'application/json');
    const session = getSession(req);
    if (!session) { res.writeHead(401); res.end(JSON.stringify({ error: 'Not logged in' })); return; }
    res.writeHead(200);
    res.end(JSON.stringify({ id: session.userId, username: session.username }));
    return;
  }

  // ── TRIPS: Get ──
  if (req.method === 'GET' && url === '/api/trips') {
    res.setHeader('Content-Type', 'application/json');
    const session = requireAuth(req, res);
    if (!session) return;
    res.writeHead(200);
    res.end(JSON.stringify(await loadUserTrips(session.userId)));
    return;
  }

  // ── TRIPS: Save ──
  if (req.method === 'POST' && url === '/api/trips') {
    res.setHeader('Content-Type', 'application/json');
    const session = requireAuth(req, res);
    if (!session) return;
    try {
      const body = JSON.parse((await readBody(req)).toString());
      await saveUserTrips(session.userId, body);
      res.writeHead(200); res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // ── TRIPS: Public (no auth) ──
  if (req.method === 'GET' && url.startsWith('/api/trips/public/')) {
    res.setHeader('Content-Type', 'application/json');
    const tripId = url.slice('/api/trips/public/'.length);
    const trip = await findPublicTrip(tripId);
    if (!trip) { res.writeHead(404); res.end(JSON.stringify({ error: 'Výlet nenalezen' })); return; }
    res.writeHead(200); res.end(JSON.stringify(trip));
    return;
  }

  // ── Upload (auth required) ──
  if (req.method === 'POST' && url === '/upload') {
    const session = requireAuth(req, res);
    if (!session) return;
    try {
      const contentType = req.headers['content-type'] || '';
      const boundaryMatch = contentType.match(/boundary=(.+)/);
      if (!boundaryMatch) { res.writeHead(400); res.end('Missing boundary'); return; }
      const body = await readBody(req);
      const file = parseMultipart(body, boundaryMatch[1]);
      if (!file) { res.writeHead(400); res.end('No file found'); return; }
      const ext = extname(file.filename).toLowerCase();
      if (!ALLOWED_EXTS.has(ext)) { res.writeHead(400); res.end('Unsupported file type'); return; }
      const filename = randomUUID() + ext;
      await writeFile(join(UPLOADS_DIR, filename), file.data);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ url: `/uploads/${filename}` }));
    } catch (e) {
      res.writeHead(500); res.end('Upload failed');
    }
    return;
  }

  // ── GPX parse (auth required) ──
  if (req.method === 'POST' && url === '/api/parse-gpx') {
    const session = requireAuth(req, res);
    if (!session) return;
    res.setHeader('Content-Type', 'application/json');
    try {
      const contentType = req.headers['content-type'] || '';
      const boundaryMatch = contentType.match(/boundary=(.+)/);
      if (!boundaryMatch) { res.writeHead(400); res.end(JSON.stringify({ error: 'Missing boundary' })); return; }
      const body = await readBody(req);
      const file = parseMultipart(body, boundaryMatch[1]);
      if (!file) { res.writeHead(400); res.end(JSON.stringify({ error: 'No file' })); return; }
      const content = file.data.toString('utf-8');
      const result = parseGpxContent(content);
      if (!result) { res.writeHead(400); res.end(JSON.stringify({ error: 'Nedostatek bodů v GPX' })); return; }
      res.writeHead(200); res.end(JSON.stringify({ ...result, durationS: 0 }));
    } catch (e) {
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // ── ZIP import (auth required) ──
  if (req.method === 'POST' && url === '/api/import-trip') {
    const session = requireAuth(req, res);
    if (!session) return;
    res.setHeader('Content-Type', 'application/json');
    let tmpDir = null;
    try {
      const contentType = req.headers['content-type'] || '';
      const boundaryMatch = contentType.match(/boundary=(.+)/);
      if (!boundaryMatch) { res.writeHead(400); res.end(JSON.stringify({ error: 'Missing boundary' })); return; }
      const body = await readBody(req);
      const file = parseMultipart(body, boundaryMatch[1]);
      if (!file) { res.writeHead(400); res.end(JSON.stringify({ error: 'No file' })); return; }
      tmpDir = await mkdtemp(join(tmpdir(), 'trip-import-'));
      const zipPath = join(tmpDir, 'upload.zip');
      const extractDir = join(tmpDir, 'extracted');
      await writeFile(zipPath, file.data);
      await execP(`unzip -o "${zipPath}" -d "${extractDir}"`);
      const allFiles = await readdir(extractDir);
      const gpxFiles = allFiles.filter(f => f.toLowerCase().endsWith('.gpx')).sort();
      if (gpxFiles.length === 0) { res.writeHead(400); res.end(JSON.stringify({ error: 'ZIP neobsahuje GPX soubory' })); return; }
      const legs = [];
      for (const gpxFile of gpxFiles) {
        const content = await readFile(join(extractDir, gpxFile), 'utf-8');
        const result = parseGpxContent(content);
        if (result) legs.push({ ...result, durationS: 0, gpxName: gpxFile });
      }
      res.writeHead(200); res.end(JSON.stringify({ legs }));
    } catch (e) {
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    } finally {
      if (tmpDir) rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
    return;
  }

  // ── IDOS info ──
  if (req.method === 'GET' && url === '/idos-info') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const reqUrl = new NodeURL(req.url, `http://localhost:${PORT}`);
    const idosUrl = reqUrl.searchParams.get('url');
    if (!idosUrl || !idosUrl.includes('idos.cz')) { res.writeHead(400); res.end(JSON.stringify({ error: 'Chybí nebo neplatná IDOS URL' })); return; }
    try {
      const html = await fetchUrl(idosUrl);
      const result = parseIdos(html);
      if (!result) { res.writeHead(422); res.end(JSON.stringify({ error: 'Nepodařilo se načíst data' })); return; }
      res.writeHead(200); res.end(JSON.stringify(result));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: e.message })); }
    return;
  }

  // ── Geocoding ──
  if (req.method === 'GET' && url.startsWith('/geocode')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const reqUrl = new NodeURL(req.url, `http://localhost:${PORT}`);
    const query = reqUrl.searchParams.get('q');
    if (!query || query.length < 2) { res.writeHead(400); res.end(JSON.stringify({ items: [] })); return; }
    try {
      const endpoint = url.startsWith('/geocode-suggest')
        ? `https://api.mapy.com/v1/suggest?query=${encodeURIComponent(query)}&lang=cs&limit=6&apikey=${MAPY_KEY}`
        : `https://api.mapy.com/v1/geocode?query=${encodeURIComponent(query)}&lang=cs&limit=1&apikey=${MAPY_KEY}`;
      const data = await fetchJson(endpoint);
      res.writeHead(200); res.end(JSON.stringify(data));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: e.message })); }
    return;
  }

  // ── Route stats ──
  if (req.method === 'POST' && url === '/api/route-stats') {
    res.setHeader('Content-Type', 'application/json');
    try {
      const body = await readBody(req);
      const { start, end, routeType = 'foot_fast' } = JSON.parse(body.toString());
      if (!start || !end) { res.writeHead(400); res.end(JSON.stringify({ error: 'Missing start or end' })); return; }
      const APIKEY = 'ehgfX-m8u7mNUFmf0viuGcFut_EdYOsV60qv6H1btRo';
      const routeRes = await fetch(`https://api.mapy.com/v1/routing/route?apikey=${APIKEY}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&routeType=${routeType}&lang=cs`);
      if (!routeRes.ok) throw new Error(`Routing API: ${routeRes.status}`);
      const routeData = await routeRes.json();
      const distanceM = routeData.length ?? 0;
      const durationS = routeData.duration ?? 0;
      const coords = routeData.geometry?.geometry?.coordinates ?? [];
      const maxPts = 200;
      const step = Math.max(1, Math.floor(coords.length / maxPts));
      const sampled = [];
      for (let i = 0; i < coords.length; i += step) sampled.push(coords[i]);
      if (coords.length && sampled[sampled.length - 1] !== coords[coords.length - 1]) sampled.push(coords[coords.length - 1]);
      let profile = [], elevationUp = 0, elevationDown = 0;
      if (sampled.length > 0) {
        const positions = sampled.map(c => `${c[0]},${c[1]}`).join(';');
        const elevRes = await fetch(`https://api.mapy.com/v1/elevation?apikey=${APIKEY}&positions=${positions}`);
        if (elevRes.ok) {
          const elevData = await elevRes.json();
          const elevations = (elevData.items ?? []).map(i => i.elevation ?? null);
          let cumDist = 0;
          profile = sampled.map((coord, i) => {
            if (i > 0) {
              const prev = sampled[i - 1];
              const dx = (coord[0] - prev[0]) * 111320 * Math.cos(coord[1] * Math.PI / 180);
              const dy = (coord[1] - prev[1]) * 110540;
              cumDist += Math.sqrt(dx * dx + dy * dy);
            }
            return { d: Math.round(cumDist), e: elevations[i] ?? null };
          });
          for (let i = 1; i < elevations.length; i++) {
            if (elevations[i] == null || elevations[i - 1] == null) continue;
            const diff = elevations[i] - elevations[i - 1];
            if (diff > 0) elevationUp += diff; else elevationDown += Math.abs(diff);
          }
        }
      }
      res.writeHead(200); res.end(JSON.stringify({ distanceM, durationS, elevationUp: Math.round(elevationUp), elevationDown: Math.round(elevationDown), profile }));
    } catch (e) {
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // ── Static files ──
  let path = url;
  if (path === '/' || path === '') path = '/mapova-sbirka.html';
  const filePath = join(__dirname, path);
  if (!filePath.startsWith(__dirname)) { res.writeHead(403); res.end('Forbidden'); return; }
  try {
    const data = await readFile(filePath);
    const ext = extname(filePath);
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('Not found');
  }
}).listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
