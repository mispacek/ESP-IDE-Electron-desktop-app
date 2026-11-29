# Balíčky statických assetů ESP IDE

Tento dokument je autoritativní postup pro vytváření, nasazení a údržbu
statických `.pak` balíčků ESP IDE. Balíčky jsou pouze optimalizace počtu HTTP
requestů. Původní soubory musí vždy zůstat na serveru jako bezpečný fallback a
aplikace je nadále používá pod původními URL.

## Aktuální balíčky a výstupy

Build skript `tools/build-asset-packs.mjs` prochází zdrojové adresáře rekurzivně,
tedy včetně všech podadresářů:

| Výstup v kořeni `esp_ide_v2/` | Zdroj | Zahrnuté přípony |
| --- | --- | --- |
| `media.pak` | `media/` | `.png`, `.gif`, `.svg` |
| `display_designer.pak` | `js/display_designer/` | `.mfnt`, `.png` |

Build dále vytvoří `asset-packs.json`. Obsahuje seznam balíčků, SHA-256 každého
balíčku a úplný manifest souborů. V `sw.js` současně přegeneruje blok mezi
komentáři `BEGIN GENERATED ASSET PACK FALLBACKS` a
`END GENERATED ASSET PACK FALLBACKS`. Tento blok se nikdy neupravuje ručně;
umožňuje fallback na původní URL i tehdy, když nelze stáhnout samotný
`asset-packs.json`.

Původní assety se nemažou ani nepřejmenovávají. Jejich cesty používá aplikace i
fallback Service Workeru.

## Přesný build postup

Spouštěj z kořene checkoutu `C:\xampp\htdocs`:

```powershell
node esp_ide_v2\tools\build-asset-packs.mjs
```

Skript provede následující operace:

1. Rekurzivně najde soubory odpovídajících přípon.
2. Normalizuje relativní cesty na `/` a seřadí je deterministicky.
3. Načte každý soubor binárně; nedochází k textové konverzi PNG, GIF ani MFNT.
4. Vypočítá offsety a MIME typy a sestaví manifest balíčku.
5. Vytvoří `.pak`, vypočítá jeho SHA-256 a zapíše `asset-packs.json`.
6. Podle stejného seznamu aktualizuje generovaný fallback blok v `sw.js`.

Po buildu vždy ověř, že jsou všechny generované výstupy aktuální:

```powershell
node esp_ide_v2\tools\build-asset-packs.mjs --check
```

Režim `--check` nic nezapisuje. Přepočítá očekávaný obsah a skončí chybou,
pokud některý `.pak`, `asset-packs.json` nebo generovaný blok `sw.js` chybí či
neodpovídá zdrojovým souborům.

## Binární formát `.pak`

Formát má verzi `v1` a nevyžaduje ZIP knihovnu:

```text
[4 bajty: délka manifestu, uint32 little-endian]
[manifest JSON v UTF-8]
[data souboru 1][data souboru 2]...
```

Manifest má tvar:

```json
{
  "version": "v1",
  "files": [
    {
      "path": "media/example.png",
      "offset": 0,
      "length": 1234,
      "type": "image/png"
    }
  ]
}
```

`offset` se počítá od začátku datové části, nikoli od začátku `.pak`. Offsety
musí být navazující a poslední soubor musí končit přesně na konci balíčku.
Aktuální MIME mapování je:

- `.png` → `image/png`
- `.gif` → `image/gif`
- `.svg` → `image/svg+xml`
- `.mfnt` → `application/octet-stream`

## Jak probíhá instalace Service Workeru

1. `index.html` registruje `sw.js?v=<APP_VERSION>` a během aktualizace drží
   načítací obrazovku. Název verzované cache je
   `espide-static-<APP_VERSION>`.
2. Worker otevře novou cache, oddělenou od aktivní starší verze. Pokud v ní už
   existuje `.precache-complete`, stejnou verzi znovu nestahuje.
3. Stáhne `asset-packs.json?v=<APP_VERSION>` s limitem 5 sekund a zkontroluje
   formát, očekávané názvy balíčků, bezpečné relativní cesty, pořadí, offsety,
   délky, duplicity a maximální velikosti.
4. Každý `.pak?v=<APP_VERSION>` má vlastní limit 10 sekund. Worker ověří jeho
   SHA-256, interní manifest a přesnou shodu interního manifestu s
   `asset-packs.json`.
5. Binární data rozdělí podle offsetů a každý soubor uloží do Cache Storage pod
   jeho původní absolutní URL. Odpověď dostane správný `Content-Type` a
   `Content-Length`. Samotný `.pak` se do Cache Storage neukládá.
6. Zbývající nezabalené položky `PRECACHE_PATHS` se stahují běžným způsobem.
   Průběh je společný a klientovi se posílá pouze procento.
7. Teprve po úspěšném uložení všech požadovaných souborů vznikne
   `.precache-complete`. Instalace nové verze pak může být aktivována; starší
   cache se odstraní až v `activate` nové kompletní verze.

Nové menu čeká se svou inicializací na již existující Promise
`window.__espideSwStartupReady`. Jeho hromadné přednačtení ikon proto začne až
po naplnění cache, stále pod načítací obrazovkou. Promise se dokončí také při
chybě nebo timeoutu Service Workeru, takže menu nezůstane zablokované a použije
původní URL. V Electronu je Service Worker vypnutý a výchozí Promise je již
dokončená, proto se tam menu inicializuje bez čekání.

Za běhu používají statické soubory strategii cache-first. Přípona `.mfnt` je
výslovně zahrnuta mezi statické typy. Aplikace proto nadále žádá například
`media/new_menu/item_open_pc.png` nebo
`js/display_designer/default_fonts/font_3x6.mfnt`; o `.pak` nemusí nic vědět.

## Fallbacky a atomická bezpečnost aktualizace

Balíček nesmí být jediným bodem selhání:

- Chybějící, pomalý nebo neplatný `asset-packs.json` → worker použije seznam
  původních URL vygenerovaný přímo do `sw.js` a balíčky přeskočí.
- Chybějící, pomalý, poškozený nebo nevalidní `.pak` → všechny soubory daného
  balíčku se stáhnou z původních URL.
- Chyba při rozbalování nebo `cache.put()` → zkusí se původní URL; již bezpečně
  uložené položky stejné verze lze znovu použít.
- Nedostupný původní soubor nebo selhání jeho zápisu → instalace se odmítne a
  `.precache-complete` nevznikne. Předchozí kompletní Service Worker zůstává
  aktivní.
- Nedostupné Web Crypto nebo chyba SHA-256 → balíček se nepoužije a následuje
  stejný fallback na původní URL.

Globální limit instalace je 45 sekund. Kratší limity indexu a balíčků ponechávají
čas na stažení původních souborů. Fallback není výjimka z úplnosti: nová verze se
aktivuje pouze tehdy, když jsou v nové cache všechny požadované assety.

## Verzování a změny assetů

Po jakékoli změně souboru zahrnutého do balíčku:

1. Spusť build skript bez `--check`.
2. Zkontroluj změny `.pak`, `asset-packs.json` a generovaného bloku `sw.js`.
3. Zvyš `APP_VERSION` v `index.html`. Pevné názvy balíčků jsou bezpečné díky URL
   s `?v=<APP_VERSION>` a nové verzované Cache Storage.
4. Podle vydání aktualizuj `changelog_cs.txt` a `changelog_en.txt`.
5. Spusť níže uvedené testy a zahrň všechny generované soubory do commitu a
   nasazení.

Bez zvýšení `APP_VERSION` může existující `.precache-complete` správně zabránit
novému stahování stejné verze, takže změněný asset by se k uživateli nedostal.

Pokud se přidává nový typ balíčku nebo nová přípona, nestačí změnit jen
`packDefinitions` v build skriptu. Současně uprav:

- mapu MIME typů v `tools/build-asset-packs.mjs`,
- `EXPECTED_ASSET_PACKS` a povolené cesty/přípony v `sw.js`,
- regresní testy v `tests/js/asset_packs.test.cjs` a
  `tests/js/service_worker_startup.test.cjs`.

## Povinné ověření

Minimální kontrola po změně balíčků:

```powershell
node esp_ide_v2\tools\build-asset-packs.mjs --check
node --test esp_ide_v2\tests\js\asset_packs.test.cjs esp_ide_v2\tests\js\service_worker_startup.test.cjs
powershell -ExecutionPolicy Bypass -File esp_ide_v2\tools\test-local-ai.ps1
```

Testy ověřují úplný rekurzivní seznam, deterministický build, SHA-256, offsety,
binární shodu se zdroji, MIME typy, odstranění zabalených souborů z jednotlivého
precache, fallback při chybějícím nebo poškozeném balíčku, fallback při
chybějícím indexu a odmítnutí neúplné aktualizace.

Pro runtime ověření použij `http://127.0.0.1/esp_ide_v2/` a rozlišuj:

- první instalaci/aktualizaci až do zmizení načítací obrazovky,
- běžný reload stejné verze,
- offline reload po vypnutí sítě nebo serveru,
- kontrolu konzole a Cache Storage,
- fyzické zařízení, které s touto optimalizací přímo nesouvisí.

Statický test fallbacku není důkaz skutečného offline reloadu. V závěrečném
reportu vždy uveď, které z těchto úrovní byly opravdu provedeny.

## Nasazení

Do stejného vydání musí být nasazeny minimálně:

- `index.html` se zvýšenou `APP_VERSION`,
- `sw.js`,
- `asset-packs.json`,
- `media.pak`,
- `display_designer.pak`,
- všechny původní zabalené soubory,
- všechny ostatní změněné statické soubory.

Build skript je zdroj sestavení a patří do repozitáře, ale pro běh webu není
potřeba. Neoznačuj nasazení ani offline provoz za ověřené bez testu skutečného
cílového hostu.
