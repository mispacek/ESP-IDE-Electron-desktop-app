# Jazykové balíčky ESP IDE

Španělština používá kód `es` a označení **Español**. Regionální varianty
`es-ES`, `es-MX` apod. načítají stejný neutrální španělský překlad.

## Soubory

- `es.json`: UI aplikace, dialogy, menu, správce souborů, názvy příkladů
  a kategorie toolboxu. Struktura a parametry odpovídají `cs.json` a `en.json`.
- `../js/es.js`: samostatný čitelný balíček Blockly včetně vlastních ESP bloků,
  návrháře displeje a editoru fontů. Standardní zprávy vycházejí z oficiálního
  [Blockly 6.20210701.0](https://github.com/google/blockly/blob/6.20210701.0/msg/js/es.js)
  pod licencí Apache-2.0; významové a stylistické opravy jsou součástí tohoto souboru.
- `../img_editor_es.html`: španělská varianta samostatného editoru obrázků.
- `../index.html`: rozpoznání jazyka, počáteční texty a výběr jazyků.
- `../sw.js`: precache nových souborů a verzované URL JSON/Blockly balíčků.

Španělský balíček je v tomto produktu udržován přímo, bez přestavby Blockly.
Při budoucím kopírování jazykových souborů ze sourozenečného zdrojového stromu
Blockly je nutné zachovat tento balíček i významové opravy `../js/en.js` z verze
2.1.32. V tomto úkolu nebyl zdrojový strom mimo `esp_ide_v2` upravován.

## Význam a terminologie

Hlavní významový zdroj je **čeština**, angličtina slouží jako druhý kontext.
Pokud si významy odporují, ověřuje se použití zprávy v bloku nebo generátoru.
Nehromadně nahrazovat slova bez znalosti celého bloku.

| Kontext | Španělsky | Poznámka |
| --- | --- | --- |
| pravý joystick / pravé oko | derecho | Strana, nikoli správnost. |
| vpravo / zarovnat vpravo | a la derecha | Směr nebo zarovnání. |
| barevná složka RGB | componente | Anglické `folders` bylo chybně. |
| osa Z | Z | Anglické `FROM` bylo chybně; identifikátor klíče zůstává. |
| cyklus | bucle | Odlišit od jednorázového časovače. |
| font | fuente | Zdroj dat je naopak `origen`. |
| budič motoru | controlador | Odlišit od softwarového ovladače. |
| seznam dat grafu | lista de datos | Odpovídá Python seznamu. |
| pull-up / pull-down | pull-up / pull-down | Zavedené technické názvy. |

U bloku ESP:Bit pro rychlost otáčení vrací generátor `imu.gyro[...]`.
Anglická a španělská nápověda proto uvádí úhlovou rychlost z gyroskopu;
původní česká nápověda zde nepřesně zmiňuje úhlové zrychlení z akcelerometru.

Klíče, `%1`, `{name}`, značky NEWBLK, cesty, GPIO, názvy čipů a Python API
se nepřekládají. Zachovat i doslovné escape sekvence a potřebné nové řádky.

## Rozsah

Přeloženo je rozhraní a vestavěné Blockly zprávy vlastněné `esp_ide_v2`.
Soubory příkladů nadále používají existující anglickou větev; jejich komentáře
a uživatelský obsah se automaticky nepřekládají. Stejně jako v němčině se
externí firmware instalátor, katalog a samotné externí doplňky řídí svým
dosavadním anglickým fallbackem. Obsah samostatného simulátoru mimo tento
adresář ani externí dokumentace nejsou součástí tohoto balíčku.

## Kontrola

Z adresáře `esp_ide_v2`:

```powershell
node --test tests/js/spanish_locale.test.cjs tests/js/blockly_startup.test.cjs
powershell -ExecutionPolicy Bypass -File tools/test-local-ai.ps1
```

Kontrola porovnává všechny klíče UI/Blockly v CS/EN/DE/ES, parametry, technické
značky, nové řádky, směry, osy, počáteční výběr jazyka i precache.
V prohlížeči otevřít `http://127.0.0.1/esp_ide_v2/?lang=es` a ověřit také
přepnutí jazyka v menu, načtení existujícího projektu, menu kategorií,
dialog připojení a grafické editory. Překlad nemění generátory ani transporty.
