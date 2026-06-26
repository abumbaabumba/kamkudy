# Handoff dokument — kam–kudy redesign

Tento dokument je určen pro **Claude Code**, který bude implementovat designové změny lokálně v repu kam–kudy. Aleš (autor projektu) s ním prošel kompletní designovou fází a má hotové mockupy a specifikace v `/_VISUALS` (nebo kdekoli, kde si je rozbalíš).

---

## TL;DR

Rozšířit `kam–kudy` o **sdílení a komunitu**:

- Tři stavy viditelnosti výletů (private / unlisted / public)
- Kurátorská moderace public výletů (admin schvaluje do 24h, whitelist po 3 schválených)
- Sociální vrstva: "byl/a jsem tam" toggle + komentáře
- Veřejná galerie na úvodní stránce s filtry
- Stránka "Moje výlety" pro autora
- Sjednocený icon system (Google Material Symbols Outlined)
- Redesignovaný modal pro tvorbu/úpravu výletu

**Storage:** zůstává JSON souborový systém (SQLite migrace později). **Backend:** rozšíření stávajícího `server.mjs`. **Frontend:** úpravy `mapova-sbirka.html`.

---

## 1. Kontext projektu

Kompletní popis projektu je v repu v souboru `CLAUDE.md` — pročti si ho jako první. Stručně:

- Vanilla JS SPA + frameworkless Node backend
- Běží na Raspberry Pi za Cloudflare Tunnel přes Docker
- Data v JSON souborech (`data/users.json`, `data/trips/{userId}.json`)
- Existující funkce: auth, výlety, etapy, GPX upload, fotky, doprava (IDOS), mapa (Mapy.com), ZIP import
- Build krok není (vše plain HTML/CSS/JS)
- Deploy: `./sync-to-pi.sh` (fswatch + rsync + SSH)

**Důležitá omezení:**
- Sessions jsou in-memory (restart = odhlášení). Toto neměnit teď — vědomý technický dluh.
- Žádné externí build nástroje (webpack, vite, atd.) — vše musí fungovat plain.
- Žádné nové runtime závislosti bez konzultace, kromě `better-sqlite3` (až později při SQLite migraci).

---

## 2. Designová rozhodnutí (shrnutí)

Tabulka rozhodnutí, ke kterým došlo během designové fáze. Tohle **není k diskuzi**, je to vstup pro implementaci:

| Oblast | Rozhodnutí |
|---|---|
| **Viditelnost výletu** | 3 stavy: `private` / `unlisted` (default) / `public` |
| **Hodnocení** | Žádné hvězdičky. Místo toho "byl/a jsem tam" toggle + textové komentáře |
| **Moderace** | Kurátorská — admin schvaluje každý public výlet (SLA: do 24h). Po 3 schválených od stejného autora se další jeho public výlety publikují automaticky (whitelist) |
| **Region** | Auto-detect z GPX trackpointů přes static bounding box lookup. Uživatel může přepsat ručně |
| **Náročnost** | Není. Místo toho objektivní filtry (km + převýšení) |
| **Styl výletu** | Single-select: `hiking` / `road` / `gravel` / `mtb` |
| **Sezóna** | Multi-select chips: jaro / léto / podzim / zima (volitelné) |
| **Sdílecí URL** | `unlisted` a `public` výlety mají funkční share link. `private` ne. |
| **Před loginem** | 9 výletů ukázka + tutoriálové video + load-more triggeruje registrační prompt |
| **Po loginu** | Plná galerie s filtry (region, styl, délka, ...), grid 3 sloupce |
| **Moje výlety** | Tabs podle stavu, grid karet s akcemi (upravit / sdílet / smazat) |
| **Icon system** | Google Material Symbols Outlined, viz `ICON-SYSTEM.md` |
| **Akcentní barva** | Lesní zelená `#2d4a2b` (`--forest`) jako jediný non-neutral accent |

---

## 3. Datový model — rozšíření

JSON storage zůstává. Rozšiřte existující struktury:

### users.json (rozšíření)

```js
{
  id: "...",
  username: "...",
  displayName: "...",       // NEW: zobrazované jméno (default = username)
  passwordHash: "...",
  salt: "...",
  createdAt: "...",

  // NEW
  role: "user" | "admin",   // default "user"
  bio: "",                  // krátký popis profilu, max 200 znaků
  whitelisted: false        // pokud true, public výlety bez review
}
```

### trips/{userId}.json (rozšíření)

```js
{
  // existující pole zůstávají

  // NEW — visibility
  visibility: "private" | "unlisted" | "public",  // default "unlisted"
  reviewStatus: null | "pending" | "approved" | "rejected",
  reviewedAt: null,         // ISO datetime
  reviewedBy: null,         // admin userId
  rejectionReason: null,    // text důvodu zamítnutí
  publishedAt: null,        // kdy bylo schváleno → na úvodce

  // NEW — public metadata (povinné jen pokud visibility === "public")
  region: "Šumava",
  tripStyle: "hiking" | "road" | "gravel" | "mtb",
  seasons: ["spring", "summer", "autumn", "winter"],  // pole, multi-select

  // NEW — aggregated stats (počítá se z legs)
  totalDistanceM: 27400,    // součet ze všech legs[].stats.distanceM
  totalElevationUp: 540,    // součet ze všech legs[].stats.elevationUp

  // NEW — social
  views: 0,                 // počet zobrazení detailu (jen public)
  beenThereUserIds: [],     // seznam userId, kdo kliknul "byl jsem tam"
  comments: [               // seznam komentářů (jen public)
    {
      id: "uuid",
      userId: "...",
      displayName: "...",   // denormalizováno pro rychlejší render
      text: "...",
      createdAt: "ISO",
      editedAt: null        // null nebo ISO pokud editováno
    }
  ]
}
```

### data/regions.json (NEW soubor)

Static lookup tabulka bounding boxů pro region auto-detect. Příklad:

```json
[
  { "name": "Šumava",     "minLat": 48.55, "maxLat": 49.20, "minLon": 13.20, "maxLon": 14.10 },
  { "name": "Krkonoše",   "minLat": 50.60, "maxLat": 50.85, "minLon": 15.40, "maxLon": 15.95 }
  // ...19 regionů celkem (CZ pohoří + SK/PL/AT/DE jako fallback)
]
```

**Pořadí v souboru je důležité** — specifické regiony před obecnými (např. "Krkonoše" před "Polsko"), aby lookup matchnul přesněji.

⚠️ **Bounding boxy v ICON-SYSTEM/handoff dokumentech jsou orientační.** Před produkcí ověř proti reálným hranicím (OSM, Wikipedia). Některá pohoří jsou nepravidelná a obdélníkový bbox je hrubá aproximace.

---

## 4. Implementační plán

Plán je stoupavě: nejjednodušší → složitější. Každý krok = samostatný commit/PR, který je možné nasadit nezávisle.

### Krok 1 — Icon system (kosmetika, low risk)

**Cíl:** Sjednotit všechny ikony v `mapova-sbirka.html` na Material Symbols Outlined.

**Akce:**
1. Přidat `<link>` na Material Symbols font do `<head>`
2. Přidat `.icon` CSS class (viz `ICON-SYSTEM.md`)
3. Najít všechny současné ikony (emoji, Unicode symboly, inline SVG, Lucide jestli někde je)
4. Nahradit dle mapping table v `ICON-SYSTEM.md`

**Test:** Zkontrolovat každý pohled v aplikaci že ikony renderují správně. Pozor na FOUT (font loading flash).

**Reference:** `ICON-SYSTEM.md`, `my-trips.html` (jak má vypadat result)

---

### Krok 2 — Vizuální sjednocení současného `mapova-sbirka.html`

**Cíl:** Aplikovat na současný kód designové tokeny (paleta, radius, fonty, shadows) z mockupů.

**Akce:**
1. V `<style>` v `mapova-sbirka.html` přidat `:root` CSS variables (viz `my-trips.html`)
2. Postupně procházet existující styly a nahrazovat hard-coded hodnoty CSS proměnnými
3. Sjednotit border-radius (`8px` / `12px`)
4. Vyřadit `Fraunces` (pokud někde je) — držet jen Inter
5. Akcentní barva: lesní zelená `--forest` `#2d4a2b`

**Test:** Aplikace stále funguje. Vypadá konzistentně.

**Reference:** `my-trips.html` jako "design source of truth", `ICON-SYSTEM.md`

---

### Krok 3 — Nový modal "Nový výlet / Upravit výlet"

**Cíl:** Nahradit současný modal moderním z mockupu v4. Zachovat všechnu funkčnost (API volání, GPX upload, fotky, atd.).

**Akce:**
1. Vzít HTML strukturu + CSS z `modal-redesign-v4.html`
2. Integrovat do `mapova-sbirka.html` — JS handlery napojit na existující funkce (`saveTrip`, `uploadGpx`, `uploadPhoto`, `importTripFromZip`)
3. Implementovat **3 sekce** (Základ / Trasa / Doprava). Sekce Viditelnost (04) **až v Kroku 5** — zatím vynechat, default vše `unlisted`
4. Implementovat **collapsible etapy** s plným editorem uvnitř (název, GPX, mapa, popis, fotky)
5. **ZIP import jako primární CTA** v sekci etap (modré tlačítko nahoře)
6. **Rich text editor** pro popis výletu (stejný jako u etap — toolbar s B, I, ul, h2, h3)
7. **Date range picker** + toggle "jednodenní výlet"
8. **Validace povinných polí** (na blur + při pokusu o uložení)
9. **Autosave status** v footeru (Neuloženo → Ukládám → Uloženo). Implementace: localStorage debounce 1.5s

**Test:** Nový výlet projde celý flow až po uložení. Stávající výlety jdou editovat.

**Reference:** `modal-redesign-v4.html`

---

### Krok 4 — Stránka "Moje výlety"

**Cíl:** Nová route / pohled pro autora — seznam jeho výletů s tabs podle stavu a akcemi.

**Akce:**
1. Implementovat novou view `view-my-trips` (nebo route `#my-trips`)
2. Vložit do nav po loginu odkaz "Moje výlety" (s underline indikátorem aktuální stránky)
3. Tabs: Vše / Čekající / Zamítnuté / Veřejné / Sdílené / Soukromé (s počty)
4. Grid 3 sloupce karet, každá karta s:
   - Visibility badge vlevo nahoře
   - Style badge vpravo nahoře
   - Notice overlay přes spodek mapy (jen pending / rejected)
   - Akce v footeru: Upravit / Sdílet / Smazat
5. CTA "Přidat nový výlet" v hlavičce → otevírá modal z Kroku 3
6. Empty state pro prázdné taby
7. Pro `private` výlety: Sdílet button je disabled (Material `share` ikona, opacity 0.5, klik = alert "Soukromý výlet nelze sdílet")

**Backend:** žádné nové endpointy. Použít existující `GET /api/trips`.

**Test:** Uživatel se přihlásí, vidí své výlety. Tabs filtrují. Akce fungují.

**Reference:** `my-trips.html`

---

### Krok 5 — Sekce 04 Viditelnost v modalu

**Cíl:** Doplnit do modalu z Kroku 3 sekci 04 "Viditelnost" s 3-stavovým selektorem a metadaty pro public.

**Akce:**
1. Přidat sekci 04 dolů do modalu (po Dopravě)
2. 3 radio karty: Soukromý / Sdílený odkazem (default) / Veřejný
3. Po výběru "Veřejný" → rozbalit panel `public-meta` se sekcí "Informace pro úvodní stránku":
   - **Styl výletu** — 4 radio dlaždice (Pěší / Silniční / Gravel / MTB) s ikonami
   - **Region** — `<select>` s 19 regiony. Tlačítko/badge "automaticky z trasy" pokud GPX existuje (viz Krok 8 pro detekci)
   - **Sezóna** — 4 multi-select chips (jaro / léto / podzim / zima) s ikonami
4. Pod metadaty:
   - Pokud `user.whitelisted === true` → zelený hint "Ověřený přispěvatel, výlet půjde na úvodku automaticky"
   - Jinak → žlutý hint "Před zveřejněním projde kontrolou adminem (obvykle do 24 hodin)"
5. **Review status bar** — nahoru pod modal header (jen pokud editujem existující public výlet):
   - žlutý: "Čeká na schválení" (pending)
   - zelený: "Veřejný na úvodce, X zobrazení, Y× byl jsem tam" (approved)
   - červený: "Zamítnuto: [důvod]" (rejected)
6. **Save button text** se mění podle stavu:
   - Private/unlisted → "Uložit výlet"
   - Public + whitelisted → "Publikovat výlet"
   - Public + not whitelisted → "Odeslat ke schválení"
7. **Datový model update** — při uložení správně nastavit `visibility`, `reviewStatus`, metadata

**Backend update:**
- `POST /api/trips` musí přijmout a uložit nová pole (`visibility`, `reviewStatus`, `region`, `tripStyle`, `seasons`)
- Pokud `visibility === "public"`:
  - Pokud `user.whitelisted` → nastavit `reviewStatus: "approved"` + `publishedAt: now`
  - Jinak → nastavit `reviewStatus: "pending"`, do administrátorské fronty
- Pokud `visibility` se mění z `public → private/unlisted` → ponechat `reviewStatus` ale výlet zmizí z úvodky

**Test:** Vyzkoušet všechny scénáře (private save, unlisted save, public submit jako běžný uživatel, public submit jako whitelisted).

**Reference:** `modal-redesign-v4.html` (sekce 04, review-bar, panel public-meta)

---

### Krok 6 — Auto-detect regionu z GPX

**Cíl:** Při výběru `visibility: public` automaticky vyplnit `region` na základě GPX trackpointů.

**Akce:**

**Backend:**
1. Vytvořit `data/regions.json` s 19 bounding boxy. Seřadit od **specifických k obecnějším** (Krkonoše před Polskem).
2. Nový endpoint `POST /api/detect-region`:
   ```
   Body: { points: [[lat, lon], ...] }
   Response: { region: "Šumava" | null }
   ```
3. Algoritmus:
   - Pokud points.length === 0 → return null
   - Pro každý bod najít první matching region (iterace shora dolů v regions.json)
   - Hlasovat: vrátit region s nejvyšším počtem hlasů, jen pokud má ≥50 % bodů
   - Jinak return null (nejednoznačné, uživatel rozhodne)

**Frontend:**
1. Při kliknutí na "Veřejný" radio:
   - Sesbírat 20-50 vzorků trackpointů ze všech etap (downsample, ne všechny)
   - Pokud žádné GPX → ukázat hint "Region vyber ručně"
   - Pokud existují body → fetch `/api/detect-region`, naplnit `region` select, ukázat zelený badge "automaticky z trasy"
   - Pokud uživatel ručně změní region → odebrat auto-detected badge

**Test:** Vytvořit test výlet s GPX v Šumavě, ověřit že se region detect správně. Edge case: výlet napříč regiony (Šumava ↔ Bavorsko).

---

### Krok 7 — Úvodní stránka s galerií veřejných výletů

**Cíl:** Nová úvodní stránka, která se zobrazuje **přihlášeným i nepřihlášeným**.

**Akce:**

**Frontend:**
1. Nahradit současný `view-list` (nebo doplnit nový view) — pohled "úvodní galerie"
2. **Před loginem:**
   - Hero blok "Inspiruj se / Inspiruj ostatní"
   - 9 výletů v 3x3 gridu (random sample? nebo featured? Default: 9 nejnovějších public approved)
   - Filtry jako disabled pills (klik = registrační prompt)
   - Tutorial video sekce hned pod gridem
   - Ilustrace + footer brand
3. **Po loginu:**
   - Stejný hero (možná zvážit personalizaci později)
   - Filtry aktivní: lokalita (region) / styl pohybu / délka / + další (sezóna, převýšení)
   - 20+ výletů + paginace přes "více výletů" button
4. Karty výletů (stejný design jako my-trips, ale **bez akčního baru** a **bez visibility badge** — ty jsou jen v "Moje výlety"):
   - Thumbnail + style badge vpravo nahoře
   - Název
   - Meta: `N etap | X km | Y m` + been counter
   - Klik → detail výletu (current `renderDetail` rozšířený, viz Krok 9)

**Backend:**
1. Nový endpoint `GET /api/trips/public`:
   - Query params: `region`, `style`, `lengthBucket` (`short`/`mid`/`long`/`multi`), `season`, `sort` (`newest`/`popular`/`longest`), `offset`, `limit`
   - Vrátit pole public approved výletů + total count pro paginaci
   - Důležité: NIKDY nevracet email/private fields autora — jen displayName + userId pro link na profil

**Test:** Procházet bez přihlášení, vidět 9 výletů, klik na filter → prompt. Po loginu plná galerie.

**Reference:** `landing-page-v2.html` (oba stavy přes přepínač dole)

---

### Krok 8 — Sociální vrstva: "Byl jsem tam"

**Cíl:** Toggle button na detailu public výletu + zobrazení countu v kartách galerie.

**Akce:**

**Backend:**
1. Endpoint `POST /api/trips/:tripId/been-there` (idempotentní):
   - Pokud uživatel **není** v `beenThereUserIds` → přidat ho, return `{ been: true, count: N+1 }`
   - Pokud **je** → odebrat, return `{ been: false, count: N-1 }`
   - Vyžaduje auth
2. Endpoint `GET /api/trips/public/:tripId` (existující) rozšířit o:
   - `beenThereCount` (číslo)
   - `currentUserBeenThere` (true/false, jen pokud auth cookie)

**Frontend (na detailu výletu — `mapova-sbirka.html` `renderDetail`):**
1. Pod hlavičkou výletu (název, autor) přidat **Toggle button**:
   - Material ikona `check_circle` (outlined = neaktivní, filled = aktivní)
   - Text "Byl jsem tam" / "Byl jsem tam ✓"
   - Counter "23 lidí tu bylo"
2. Klik → POST `/been-there`, update UI optimisticky
3. Pokud nepřihlášený uživatel klikne → alert/modal "Pro označení se přihlas"

**Test:** Klikni, klikni znovu, refresh stránky — stav se zachová. Counter v galerii se synchronizuje.

---

### Krok 9 — Sociální vrstva: Komentáře

**Cíl:** Pod detailem výletu (public only) sekce s komentáři + formulář pro nový komentář.

**Akce:**

**Backend:**
1. Endpoint `POST /api/trips/:tripId/comments`:
   - Body: `{ text }` (max 1000 znaků)
   - Vyžaduje auth
   - Vytvoří komentář s `{ id: uuid, userId, displayName, text, createdAt: now }`
   - Připojit do `trip.comments[]`
2. Endpoint `PUT /api/trips/:tripId/comments/:commentId`:
   - Edit (jen autor komentáře, jen do 1 hodiny od vytvoření)
3. Endpoint `DELETE /api/trips/:tripId/comments/:commentId`:
   - Smazat (autor komentáře nebo autor výletu nebo admin)
4. Endpoint `GET /api/trips/public/:tripId` rozšířit o `comments` pole

**Frontend (detail výletu):**
1. Pod hlavičkou (po Byl jsem tam) sekce "Komentáře (N)"
2. Pokud přihlášený: formulář pro nový komentář (textarea max 1000 znaků, counter)
3. Seznam komentářů — `displayName · datum · text`
4. Akce u vlastního komentáře: Upravit (do 1h) / Smazat
5. Akce u cizího komentáře jen pro autora výletu/admina: Smazat

**Test:** Komentáře přidávat, editovat, mazat. Validace délky, autorizace.

---

### Krok 10 — Administrátorské schvalování

**Cíl:** Jednoduchý nástroj pro admina ke schválení pending výletů.

**Možnosti:**

**Možnost A: CLI příkaz (rychlé, jednorázové)**
```bash
node admin.mjs list-pending
node admin.mjs approve <tripId>
node admin.mjs reject <tripId> "důvod"
```
Tohle stačí pro start.

**Možnost B: Web admin obrazovka**
- Nová view `view-admin`, přístupná jen `user.role === "admin"`
- Seznam pending výletů + preview + Approve/Reject buttons
- Až jako iterace #2, zatím není potřeba

**Akce (možnost A):**
1. Vytvořit `admin.mjs` skript v root projektu
2. Implementovat list-pending: projít všechny `data/trips/*.json`, vypsat všechny `reviewStatus === "pending"` s autor a datem
3. Implementovat approve: nastavit `reviewStatus: "approved"`, `publishedAt: now`, `reviewedAt: now`, `reviewedBy: adminUserId`
4. Implementovat reject: nastavit `reviewStatus: "rejected"`, `rejectionReason: text`, `reviewedAt: now`
5. Po approval zkontrolovat: pokud má autor ≥3 approved → nastavit `user.whitelisted = true`

**Test:** Vyzkoušet jako admin schválit / zamítnout. Whitelist se aktivuje po 3 schválených.

---

### Krok 11 — Notifikace (e-mail)

⚠️ **Možná odložit.** Vyžaduje SMTP setup nebo službu jako Resend, Mailgun. Tohle není kritické pro launch.

**Cíl:** Autor dostane email při schválení / zamítnutí jeho výletu.

**Akce:** Když chceš jednoduše začít — `nodemailer` + Gmail App Password nebo SMTP, posílat z funkce v `admin.mjs` při approval/reject.

---

## 5. Reference na artefakty

Všechny mockupy a specifikace najdeš v `/_VISUALS` (nebo kdekoli, kam si je rozbalíš):

| Soubor | Co obsahuje | Použít pro |
|---|---|---|
| `ICON-SYSTEM.md` | Specifikace ikon, mapping table, integrace | Krok 1 + napříč |
| `my-trips.html` | "Moje výlety" stránka | Krok 2 (design source) + Krok 4 |
| `modal-redesign-v4.html` | Modal pro vytvoření/úpravu výletu | Krok 3 + Krok 5 |
| `landing-page-v2.html` | Úvodní galerie (before/after login switcher) | Krok 7 |
| `CLAUDE.md` (v repu) | Aktuální stav projektu | Kontext na start |

**Co mockupy jsou:** statické HTML s reálnými ukázkovými daty, demonstrují **vizuál a chování** finálního stavu. Nejsou produkční kód.

**Co mockupy nejsou:** funkční aplikace. Některé interakce jsou nasimulované (alert místo backend volání atd.).

---

## 6. Známé otevřené otázky

Tohle jsem **vědomě nechal nerozhodnuté** — Claude Code by neměl rozhodovat sám, ujasni si s autorem před implementací.

1. **Email notifikace** — bude vůbec teď? Pokud ano, který provider? (Krok 11)
2. **Region detect — produkční bounding boxy** — orientační hodnoty v dokumentu nestačí. Před produkcí ověřit proti OSM.
3. **Co se stane se zamítnutým výletem?** Zůstane viditelný v "Moje výlety / Zamítnuté", autor ho může upravit a znovu odeslat. Po opětovném submitu se vrací do pending. Ujasnit: má se uložit historie zamítnutí nebo se přepíše?
4. **Komentáře — moderace?** Aktuálně admin může smazat. Reportování od uživatelů jako další iterace.
5. **Detail veřejného výletu — má mít autor "X dalších výletů od tohoto autora" sekci?** Pro Krok 9 to vynechat, řeš později.
6. **Auth obrazovka redesign** — současná je funkční, nový vzhled by se sjednotil v rámci Kroku 2 (kosmetika). Není to samostatný krok.
7. **Mobil** — všechny mockupy jsou responzivní, ale jsou primárně desktop-first. Před launchem otestovat na reálných zařízeních.
8. **Existing data migration** — současné výlety v `data/trips/*.json` nemají `visibility`. Při prvním načtení po deployi Kroku 5 nastavit všem default `visibility: "unlisted"` (nepřejít na public bez vědomí autora).

---

## 7. Pracovní postup

**Doporučení:**
- **Po každém kroku commit** s jasnou zprávou (`step 1: icon system`, `step 2: visual tokens`, atd.)
- **Po každém kroku deploy** přes `./sync-to-pi.sh` a otestovat na produkci
- **Krok 5+ vyžaduje migraci dat** — všechny existující výlety dostanou default `visibility: "unlisted"`. Zkontroluj before/after.
- **Backupuj `data/`** před každým krokem co edituje JSON soubory.

**Nedělej:**
- Velký refaktor `mapova-sbirka.html` najednou — krok po kroku
- Nový framework / build tool / TypeScript — projekt si toho neříká
- Změny v existující auth — funguje, neřeš teď

**Až přijde čas na SQLite** (mimo tento dokument):
- Začni `better-sqlite3` (synchronní, jednoduché, na Pi v pohodě)
- Migrační skript: JSON → SQLite jednorázově
- Schema: users, trips, legs, photos, comments, been_there
- Endpointy upravit jeden po druhém, zachovat backwards compatibility

---

## 8. Když něco není jasné

Aleš je autor projektu. Při nejistotě:
- **U designu** — koukni na mockup
- **U logiky / backendu** — zeptej se Aleše
- **U "co je nejlepší řešení"** — Aleš preferuje **jednoduchost před elegancí**. Není to enterprise software, je to osobní projekt s budoucí komunitou. Nedělej over-engineering.

---

*Verze handoff dokumentu: 1.0 (25. 6. 2026)*
