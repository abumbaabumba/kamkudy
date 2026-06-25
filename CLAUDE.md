# kam–kudy — Dokumentace projektu

Webová aplikace pro sbírku a sdílení turistických výletů s etapami, mapami a dopravními informacemi.

---

## Architektura

```
[Prohlížeč]
    │
    ▼
[Cloudflare Tunnel]
    │
    ▼
[Raspberry Pi — ajucha.local / 192.168.0.169]
    │
    └── Docker kontejner: map-server
            ├── server.mjs  (Node.js HTTP, port 3456)
            ├── data/
            │   ├── users.json
            │   └── trips/{userId}.json
            └── uploads/
                └── {uuid}.jpg|png|...
```

- **Frontend:** vanilla JS SPA (`mapova-sbirka.html`, 1 668 řádků)
- **Backend:** čistý Node.js bez frameworku (`server.mjs`, 537 řádků)
- **Databáze:** JSON soubory na disku
- **Infra:** Docker na Raspberry Pi, přístup přes Cloudflare Tunnel

---

## Soubory projektu

| Soubor | Popis |
|---|---|
| `mapova-sbirka.html` | Hlavní SPA — celá aplikace v jednom souboru |
| `server.mjs` | Backend HTTP server |
| `etapy.html` | Samostatná mapa etap (Tyrolsko, hardcoded data) |
| `proxy.mjs` | Starší standalone IDOS+Mapy proxy (port 8788, není v provozu) |
| `inspect.mjs` | Playwright skript pro testování UI |
| `Dockerfile` | Docker image (Node 22, bookworm-slim) |
| `docker-compose.yml` | Docker Compose konfigurace |
| `sync-to-pi.sh` | fswatch sync skript — synchronizuje změny na Pi přes rsync+SSH |
| `data/users.json` | Seznam registrovaných uživatelů |
| `data/trips/{userId}.json` | Výlety jednotlivých uživatelů |
| `uploads/` | Nahrané fotky (UUID názvy) |

---

## Backend — server.mjs

### Spuštění
```
node --watch server.mjs   # port 3456, auto-restart při změně souboru
```

### API endpointy

| Metoda | URL | Auth | Popis |
|---|---|---|---|
| POST | `/api/auth/register` | ne | Registrace nového uživatele |
| POST | `/api/auth/login` | ne | Přihlášení |
| POST | `/api/auth/logout` | ne | Odhlášení |
| GET | `/api/auth/me` | cookie | Vrátí aktuálního uživatele |
| GET | `/api/trips` | ano | Načte výlety přihlášeného uživatele |
| POST | `/api/trips` | ano | Uloží celý seznam výletů |
| GET | `/api/trips/public/:id` | ne | Veřejné zobrazení výletu (sdílení) |
| POST | `/upload` | ano | Nahrání fotky (jpg/png/gif/webp) |
| POST | `/api/parse-gpx` | ano | Parsování GPX souboru → vzdálenost, převýšení, profil |
| POST | `/api/import-trip` | ano | Import ZIP souboru s více GPX (mapy.cz export) |
| GET | `/idos-info?url=` | ne | Proxy pro IDOS — parsování jízdního řádu |
| GET | `/geocode?q=` | ne | Geokódování přes Mapy.com API |
| GET | `/geocode-suggest?q=` | ne | Autocomplete geokódování |
| POST | `/api/route-stats` | ne | Výpočet trasy + výškový profil (Mapy.com Routing API) |

### Autentizace a sessions
- Hesla: `scrypt` s náhodnou solí (64-byte klíč, hex kódování)
- Session tokeny: `randomUUID()` uložené v in-memory `Map`
- Cookie: `mapsession`, `HttpOnly`, `SameSite=Lax`, platnost 30 dní
- ⚠️ Sessions se ztratí při restartu serveru (uloženy jen v paměti)

### Klíče externích API (hardcoded v server.mjs)
- **Mapy.com API key:** `ehgfX-m8u7mNUFmf0viuGcFut_EdYOsV60qv6H1btRo`
  - Geocoding, Routing, Elevation API
- **Mapbox token** (v `etapy.html`): `YOUR_MAPBOX_TOKEN_HERE`

### GPX parsování
Server parsuje GPX ručně (regex), bez knihovny:
- Čte `<trkpt>` body s `lat`, `lon`, `ele`
- Počítá vzdálenost Haversine formulí
- Počítá výškový zisk/ztrátu
- Downsampleuje profil na max 200 bodů

### ZIP import
- Rozbalí ZIP do dočasného adresáře (`unzip` shell příkaz)
- Najde všechny `.gpx` soubory, seřadí je abecedně
- Parsuje každý jako samostatnou etapu
- Dočasný adresář smaže po zpracování

---

## Frontend — mapova-sbirka.html

### Pohledy (views)
Aplikace přepíná mezi třemi pohledy (show/hide divů):

1. **`#view-auth`** — přihlášení/registrace
2. **`#view-list`** — grid karet s výlety
3. **`#view-detail`** — detail konkrétního výletu

### Stav aplikace (globální proměnné)
```js
let trips = [];          // pole všech výletů přihlášeného uživatele
let currentTrip = null;  // aktuálně zobrazený výlet (detail view)
let editingTrip = null;  // výlet editovaný v modalu
let pendingDeleteId = null;
let currentUser = null;  // { id, username }
```

### Datový model výletu

```json
{
  "id": 1234567890,
  "name": "Šumava — Modrava až Kvilda",
  "desc": "Krátký popis (plain text nebo markdown)",
  "date": "23. března 2026",
  "overviewSrc": "<iframe ... /> nebo URL z mapy.cz",
  "transportThere": [
    { "label": "Popis spoje", "url": "https://idos.cz/..." }
  ],
  "transportBack": [...],
  "legs": [
    {
      "name": "Název etapy",
      "mapSrc": "<iframe ... /> nebo URL z mapy.cz",
      "desc": "HTML (rich text) nebo plain text",
      "photos": [
        {
          "src": "/uploads/uuid.jpg",
          "label": "Popisek fotky",
          "link": "https://mapy.cz/..."
        }
      ],
      "gpxName": "etapa1.gpx",
      "stats": {
        "distanceM": 15000,
        "durationS": 0,
        "elevationUp": 450,
        "elevationDown": 380,
        "profile": [{ "d": 0, "e": 800 }, ...]
      }
    }
  ]
}
```

### Klíčové funkce JS

| Funkce | Popis |
|---|---|
| `init()` | Vstupní bod — zkontroluje URL hash pro sdílení, pak session |
| `showList()` / `showDetail()` / `showAuth()` | Přepínání pohledů |
| `renderList()` | Generuje HTML grid karet |
| `renderDetail(trip)` | Renderuje detail výletu včetně dopravy, mapy, etap, fotek |
| `buildElevationProfileHtml(legs)` | Generuje SVG výškový profil |
| `openModal(trip)` / `closeModal()` | Modal pro vytvoření/editaci výletu |
| `renderLegs()` | Renderuje editor etap v modalu |
| `saveTrip()` | Uloží editovaný výlet na server |
| `loadIdosInfo(url, ...)` | Načte info o spoji z IDOS proxy |
| `uploadPhoto(input, li, pi)` | Nahraje fotku na `/upload` |
| `uploadGpx(input, li)` | Nahraje GPX, parsuje stats přes `/api/parse-gpx` |
| `importTripFromZip(input)` | Importuje etapy ze ZIP přes `/api/import-trip` |
| `shareTrip()` | Zkopíruje sdílecí URL do schránky (`/#share-{id}`) |
| `sanitizeHtml(html)` | XSS sanitizace rich textu (povolené tagy: B, STRONG, I, EM, UL, LI, BR, P, DIV, SPAN, H2, H3) |
| `carouselNav(id, dir)` | Navigace v carouselu fotek |

### Výškový profil (SVG)
- Viewbox `1000×230` SVG, responzivní šířka
- Šedá plocha (default) + zelené zvýraznění při hoveru nad etapou
- Kliknutím na etapu → scroll na příslušný `#leg-{i}` div
- Mobilní náhrada: tlačítka pro scroll (SVG se na mobilu skrývá)

### Fotogalerie (carousel)
- 2 fotky viditelné najednou
- Touch swipe podpora
- Lazy loading obrázků
- Chybové zobrazení pro nedostupné fotky
- Fotky mohou být: URL, `/uploads/uuid.ext`, klikatelné (link na mapy.cz)

### Dopravní karty (IDOS)
- Accordion – po kliknutí se rozbalí iframe s IDOS stránkou
- Header karty se asynchronně doplní daty z `/idos-info`: čas odjezdu, trasa, přestupy, vozidla (ikony 🚆🚄🚌)
- Fallback: odkaz na IDOS pokud se nepodaří parsovat

---

## Samostatná stránka — etapy.html

Vizualizace etap konkrétního výletu (zatím hardcoded — Tyrolsko):

- **Knihovna:** Mapbox GL JS v3.4.0
- **Styl mapy:** Přepracovaný na černo-bílý (voda skryta, hranice státu zvýrazněny)
- **Sidebar:** List etap s čísly a barvami
- **Markery:** Teardrop markery s číslem etapy
- **Linie:** Propojení etap čarou
- **Export:** PNG (pouze mapa bez overlayů) a SVG (mapa + vektory)
- ⚠️ **Není napojená na data z hlavní aplikace** — etapy jsou hardcoded v JS

---

## Infrastruktura

### Raspberry Pi
```
Host: ajucha.local (192.168.0.169)
User: ajucha
SSH klíč: ~/.ssh/ajucha_pi
```

### Docker kontejnery na Pi
```
map-server          → map-map-server:latest, port 3456, spuštěný 7 týdnů
b2b_pulse_dashboard → streamlit, port 8501
b2b_pulse_scraper   → python scheduler
portainer           → port 8000/9443
musing_gates        → cloudflare/cloudflared (běží)
charming_gates      → cloudflare/cloudflared (⚠️ neustále restartuje)
```

### Cloudflare Tunnel
- Web je veřejně dostupný přes Cloudflare Tunnel
- Analytics jsou v Cloudflare Dashboard: https://dash.cloudflare.com

### Sync workflow
```bash
./sync-to-pi.sh   # sleduje lokální změny a pushuje je na Pi přes rsync
```
Po změně `server.mjs` se automaticky restartuje Docker kontejner.

### Lokální vývoj
```bash
node server.mjs   # přímo lokálně, port 3456
# nebo přes Docker:
docker-compose up
```

---

## Data na serveru

### Uživatelé (6 celkem)
| Username | Registrace |
|---|---|
| test | 1. 4. 2026 |
| Aleš Bumba | 1. 4. 2026 |
| Ales | 1. 4. 2026 |
| michalt | 14. 4. 2026 |
| jaroslav.chomout@gmail.com | 21. 4. 2026 |
| JaroslavChomout | 22. 4. 2026 |

### Výlety (4 celkem ve 3 souborech)
| Uživatel | Výlet |
|---|---|
| JaroslavChomout | Slavonice - Telč |
| Ales | Jižní hranice |
| Ales | Ústí – Plzeň |
| (3. soubor) | Jižní hranice |

### Uploads
- 4 soubory JPEG (~900 KB každý), UUID názvy

---

## Známé limitace a technický dluh

| # | Problém | Závažnost |
|---|---|---|
| 1 | Sessions pouze in-memory → ztráta při restartu | Střední |
| 2 | API klíče hardcoded v kódu (Mapy.com, Mapbox) | Střední |
| 3 | `durationS` vždy 0 — GPX nepočítá čas (chybí `<time>` z trackpointů) | Nízká |
| 4 | `etapy.html` má hardcoded data, není napojená na API | Nízká |
| 5 | `charming_gates` (druhý Cloudflare tunel) neustále restartuje | Nízká |
| 6 | `proxy.mjs` je mrtvý kód (funkce je v `server.mjs`) | Nízká |
| 7 | Žádné logování návštěvnosti — jen Cloudflare Analytics | Nízká |
| 8 | Žádný rate limiting na API endpointech | Nízká |
| 9 | `POST /api/trips` ukládá celý seznam najednou — race condition u více tabů | Nízká |
| 10 | `STORAGE_KEY = 'mapovaSbirka3'` v JS — starý localStorage klíč, již se nepoužívá | Kosmetická |

---

## Závislosti

### Runtime
- **Node.js 22** (Docker image: `node:22-bookworm-slim`)
- `unzip` (systémový balíček, pro ZIP import)
- `playwright` (v package.json, ale v produkci se nepoužívá)

### Frontend (CDN, bez build toolů)
- **Inter** font — Google Fonts
- **Mapbox GL JS v3.4.0** — pouze v `etapy.html`
- **Mapy.com API** — geocoding, routing, elevation (přes backend proxy)

### Žádný build krok — vše je plain HTML/CSS/JS
