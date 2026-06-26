# Icon System — kam–kudy

Jednotná specifikace ikon napříč celou aplikací. Slouží jako single source of truth pro vývojáře (Claude Code) i pro designové iterace.

---

## Knihovna

**Google Material Symbols Outlined** — variabilní font od Google s ~3 000 ikonami v jednom souboru.

**Proč:**
- Velký a kvalitní katalog (od outdoor po UI)
- Variabilní tloušťka, fill, optická velikost — jeden font, mnoho variant
- Stabilní a aktivně udržované
- Dobře čitelné v malých velikostech
- Konzistentní geometrie napříč ikonami

**Proč ne emoji:**
- Renderují se různě na různých OS (Apple, Windows, Android)
- Nedají se obarvit (mají vlastní barvy)
- Mixují různé estetiky v jedné stránce

---

## Integrace

### V HTML `<head>`

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@24,400,0,0" rel="stylesheet">
```

### CSS

```css
.icon {
  font-family: 'Material Symbols Outlined';
  font-weight: normal;
  font-style: normal;
  line-height: 1;
  letter-spacing: normal;
  text-transform: none;
  display: inline-block;
  white-space: nowrap;
  word-wrap: normal;
  direction: ltr;
  -webkit-font-feature-settings: 'liga';
  -webkit-font-smoothing: antialiased;
  font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 20;
  font-size: 1.05rem;
  user-select: none;
  /* Skryj text ligatury dokud font není ready — odstraní FOUT */
  visibility: visible;
}
.fonts-loading .icon { visibility: hidden; }

/* Velikostní varianty */
.icon.sm { font-size: 0.92rem; }
.icon.md { font-size: 1.05rem; }  /* default */
.icon.lg { font-size: 1.25rem; }
.icon.xl { font-size: 1.5rem; }

/* Filled varianta — pro důraz (např. aktivní stav) */
.icon.filled { font-variation-settings: 'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 20; }
```

### JS helper

```js
function icon(name, extraClass = '') {
  return `<span class="icon ${extraClass}">${name}</span>`;
}

// Použití
icon('lock')              // <span class="icon">lock</span>
icon('lock', 'sm')        // <span class="icon sm">lock</span>
icon('favorite', 'filled') // <span class="icon filled">favorite</span>
```

### Anti-FOUT (optional, pro produkci)

```js
// Při loadu schovat ikony, dokud font není ready
document.documentElement.classList.add('fonts-loading');
document.fonts.ready.then(() => {
  document.documentElement.classList.remove('fonts-loading');
});
```

---

## Mapping table — co kde použít

### Styl výletu

| Kontext | Material name | Poznámka |
|---|---|---|
| Pěší | `hiking` | |
| Silniční cyklo | `directions_bike` | |
| Gravel | `directions_bike` | Stejné jako silniční, rozlišuje text label |
| MTB | `terrain` | Alternativa: `landscape` |

### Viditelnost výletu

| Stav | Material name |
|---|---|
| Soukromý | `lock` |
| Sdílený odkazem (unlisted) | `link` |
| Veřejný (approved) | `public` |
| Čeká na schválení (pending) | `schedule` |
| Zamítnutý (rejected) | `close` |

### Akce na kartě / v modalu

| Akce | Material name |
|---|---|
| Upravit | `edit` |
| Sdílet (kopírovat odkaz) | `share` |
| Smazat | `delete` |
| Přidat / Nový | `add` |
| Zavřít / X | `close` |
| Stáhnout | `download` |
| Nahrát | `upload` |
| Zpět | `arrow_back` |
| Vpřed | `arrow_forward` |
| Hore (collapse) | `expand_less` |
| Dolů (expand) | `expand_more` |
| Rozbalit napravo | `chevron_right` |
| Sbalit vlevo | `chevron_left` |

### Sociální / komunita

| Akce | Material name |
|---|---|
| "Byl jsem tam" | `check_circle` (filled pro aktivní) nebo `check` |
| Komentáře | `chat_bubble_outline` |
| Zobrazení | `visibility` |
| Nahlásit | `flag` |

### Trip metadata

| Údaj | Material name |
|---|---|
| Kalendář / datum | `calendar_today` |
| Délka trasy (km) | `route` — pro statistiky etap; v jednoduchém meta řádku karty lze vynechat |
| Převýšení (m) | `trending_up` — pro statistiky etap; v jednoduchém meta řádku karty lze vynechat |
| Trvání | `schedule` |
| Region / pohoří | `landscape` |
| GPX soubor | `route` |
| Mapa | `map` |
| Fotografie | `photo_camera` |

**Poznámka:** V seznamu karet (`my-trips`, `landing-page`) se km a převýšení píšou jako prostý text bez ikony pro čistotu — kontext je zřejmý z jednotky. **V detailním rozpise etap v modalu** (`leg-stat`) se ikona použije, protože ve sloupci stats potřebuje uživatel rychle rozpoznat, co je co.

### Doprava

| Typ | Material name |
|---|---|
| Vlak | `train` |
| Autobus | `directions_bus` |
| Tramvaj | `tram` |
| MHD obecně | `directions_transit` |
| Auto | `directions_car` |
| Spoj / link na IDOS | `commute` |

### Stavové / notifikační

| Typ | Material name |
|---|---|
| Info | `info` |
| Warning / pozor | `warning` (filled) nebo `error_outline` |
| Error / chyba | `error` |
| Úspěch | `check_circle` (filled) |
| Pending / čeká | `schedule` |

### Roční období (sezóna)

⚠️ **Material Symbols nemá přesné ikony pro roční období jako emoji 🌱☀️🍂❄️.** Doporučení:

**Možnost A — odstranit ikony, jen text:**
```
[Jaro] [Léto] [Podzim] [Zima]
```
Nejjednodušší a čisté. Pokud potřebuješ vizuální rozlišení, použij barvy chipů.

**Možnost B — abstraktní symboly:**
| Sezóna | Material name |
|---|---|
| Jaro | `local_florist` (kvítek) |
| Léto | `wb_sunny` |
| Podzim | `eco` nebo `nature` |
| Zima | `ac_unit` (sněhová vločka) |

**Doporučení:** A pro čistotu, B pokud chceš grafickou různorodost. Vyber jedno a drž se.

### Filtry / navigace

| Akce | Material name |
|---|---|
| Filtrovat | `filter_list` |
| Hledat | `search` |
| Třídit | `sort` |
| Menu | `menu` |
| Více možností | `more_vert` (3 tečky vertikálně) nebo `more_horiz` |
| Tab navigace | žádná ikona, jen text |

### Uživatel / účet

| Akce | Material name |
|---|---|
| Profil | `person` |
| Odhlásit | `logout` |
| Přihlásit | `login` |
| Nastavení | `settings` |

---

## Velikosti — kdy co použít

| Velikost | rem | Kdy |
|---|---|---|
| `.icon.sm` | 0.92rem | Badge, chip, inline v textu |
| `.icon.md` (default) | 1.05rem | Tlačítka, akce v kartě |
| `.icon.lg` | 1.25rem | Nadpisy sekcí, větší CTA |
| `.icon.xl` | 1.5rem | Hero, prázdné stavy, kde ikona je primární vizuál |

---

## Barvy

Ikony **dědí barvu** z rodičovského CSS (`color` property), nemají vlastní `fill`. To znamená:

```css
.error-bar { color: var(--danger); }
.error-bar .icon { /* automaticky červená */ }
```

**Filled varianta** se používá střídmě — jen pro:
- Aktivní stav (např. "byl jsem tam" = `check_circle` filled)
- Vyšší vizuální váha (warning v notice baru)

---

## Pravidla použití

### Ikona + text vs jen ikona

**Vždy ikona + text** pokud:
- Akce je primární (Upravit, Sdílet, Smazat)
- Uživatel je nový a kontext není jasný

**Jen ikona** lze pokud:
- Akce je sekundární a opakuje se mnohokrát (16 karet × Smazat = nevadí jen ikona)
- Je doprovozená tooltipem (`title="..."`)
- Význam je zcela univerzální (`add`, `close`, `search`)

### Akcesibilita

- Ikona sama o sobě nemá smysl pro screen readery
- Pokud ikona nahrazuje text, přidej `aria-label`:
  ```html
  <button aria-label="Smazat výlet">${icon('delete')}</button>
  ```
- Pokud je ikona dekorativní (vedle textu), přidej `aria-hidden`:
  ```html
  <button>${icon('edit')} <span>Upravit</span></button>
  <!-- Lepší: -->
  <button><span class="icon" aria-hidden="true">edit</span> Upravit</button>
  ```

### Co nedělat

- ❌ Nepoužívat emoji jako fallback (`🔒` vedle `lock` ikony — vypadá dvojí estetika)
- ❌ Nemíchat outlined a filled v jedné řadě (jen filled pro aktivní stav)
- ❌ Nevybrat custom Material ikonu mimo tento spec — pokud potřebuješ něco, co tu není, **přidat to do speca** a pak teprve použít
- ❌ Nepoužívat `<img>` pro ikony — vždy `<span class="icon">name</span>`

---

## Migrace existujícího kódu

### Při implementaci v Claude Code

**Krok 1:** Najít všechny ikony v existujících souborech
```bash
# Emoji v HTML/JS
grep -rn '[🔒🔗🌐🥾🚴🚵⛰️📷🗺️📅⏳✕✓🌱☀️🍂❄️]' . --include='*.html' --include='*.js'

# Inline SVG ikony
grep -rn '<svg' . --include='*.html' --include='*.js'
```

**Krok 2:** Mapovat dle tohoto spec dokumentu

**Krok 3:** Aplikovat přes `icon('name')` helper

**Krok 4:** Otestovat, že žádná ikona nezůstala "rozbitá" (zobrazí text ligatury, fontkonflikty atd.)

### Aktuální mockupy

- ✅ `my-trips.html` — Material Symbols sjednoceně
- ⏳ `modal-redesign-v4.html` — má emoji v selektoru viditelnosti, stylu, sezóně, plus SVG ikony pro ZIP/GPX upload
- ⏳ `landing-page-v2.html` — má emoji v style badge, SVG pro "byl jsem tam"

---

## Co tento spec neřeší

- **Pravidla pro vlastní ilustrace** — pokud někdy budeš mít maskoty, ilustrované scény, postavičky, ty jsou mimo Material set
- **Mapové ikony** (markery, pins na mapě) — řeší se v Mapbox/Mapy.cz API zvlášť
- **Brand logo** — to není ikona, je to typografický element

---

## Verzování

Verze: **1.0** (2026-06-25)

Při změně specu zvýšit verzi a poznamenat změny. Při větším refaktoru ikon updatovat všechny soubory podle aktuální verze.
