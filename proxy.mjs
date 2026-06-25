import http from 'http';
import https from 'https';
import { URL } from 'url';

const PORT = 8788;
const MAPY_KEY = 'ehgfX-m8u7mNUFmf0viuGcFut_EdYOsV60qv6H1btRo';
const MAPY_HEADERS = {
  'Origin': 'http://localhost:8787',
  'Referer': 'http://localhost:8787/',
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
};

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    mod.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'cs-CZ,cs;q=0.9',
      }
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchUrl(res.headers.location).then(resolve).catch(reject);
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

function parseIdos(html) {
  // Extract embedded JSON from script tag
  const jsonMatch = html.match(/new Conn\.ConnResult\(params,\s*null,\s*(\{.+?\})\s*\);/s);
  if (!jsonMatch) return null;

  let data;
  try { data = JSON.parse(jsonMatch[1]); } catch (e) { return null; }

  const userInput = data?.searchItem?.oConn?.oUserInput;
  const conn = data?.connData?.[0];
  const train = conn?.trains?.[0];

  if (!userInput || !train) return null;

  const from = userInput.oFrom?.sAdvancedName || '';
  const to = userInput.oTo?.sAdvancedName || '';
  const date = conn.trains[0]?.dateFrom || '';

  // All train segments with times
  const segments = conn.trains.map(t => ({ timeFrom: t.timeFrom || '', timeTo: t.timeTo || '' }));

  // Duration from HTML
  const durationMatch = html.match(/Celkov[ýy]\s*čas\s*<strong>([^<]+)<\/strong>/);
  const duration = durationMatch ? durationMatch[1].trim() : '';

  // Train names from HTML
  const trainNames = [];
  const trainRegex = /<h3[^>]*title="([^"]+)"[^>]*style="color:[^"]+"><span>([^<]+)<\/span><\/h3>/g;
  let m;
  while ((m = trainRegex.exec(html)) !== null) {
    trainNames.push(m[2].trim());
  }

  const transfers = segments.length - 1;

  return { from, to, date, duration, transfers, segments, trains: trainNames };
}

function fetchJson(url, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { ...MAPY_HEADERS, 'Accept': 'application/json', ...extraHeaders } }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => data += chunk);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch(e) { reject(e); } });
    }).on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const reqUrl = new URL(req.url, `http://localhost:${PORT}`);

  // ── IDOS info ──
  if (reqUrl.pathname === '/idos-info') {
    const idosUrl = reqUrl.searchParams.get('url');
    if (!idosUrl || !idosUrl.includes('idos.cz')) {
      res.writeHead(400); res.end(JSON.stringify({ error: 'Chybí nebo neplatná IDOS URL' })); return;
    }
    try {
      const html = await fetchUrl(idosUrl);
      const result = parseIdos(html);
      if (!result) { res.writeHead(422); res.end(JSON.stringify({ error: 'Nepodařilo se načíst data' })); return; }
      res.writeHead(200); res.end(JSON.stringify(result));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: e.message })); }
    return;
  }

  // ── Geocoding suggest ──
  if (reqUrl.pathname === '/geocode-suggest') {
    const query = reqUrl.searchParams.get('q');
    if (!query || query.length < 2) { res.writeHead(400); res.end(JSON.stringify({ items: [] })); return; }
    try {
      const url = `https://api.mapy.com/v1/suggest?query=${encodeURIComponent(query)}&lang=cs&limit=6&apikey=${MAPY_KEY}`;
      const data = await fetchJson(url);
      res.writeHead(200); res.end(JSON.stringify(data));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: e.message })); }
    return;
  }

  // ── Geocode (full result) ──
  if (reqUrl.pathname === '/geocode') {
    const query = reqUrl.searchParams.get('q');
    if (!query) { res.writeHead(400); res.end(JSON.stringify({ error: 'Chybí query' })); return; }
    try {
      const url = `https://api.mapy.com/v1/geocode?query=${encodeURIComponent(query)}&lang=cs&limit=1&apikey=${MAPY_KEY}`;
      const data = await fetchJson(url);
      res.writeHead(200); res.end(JSON.stringify(data));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: e.message })); }
    return;
  }

  res.writeHead(404); res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, () => console.log(`IDOS proxy běží na http://localhost:${PORT}`));
