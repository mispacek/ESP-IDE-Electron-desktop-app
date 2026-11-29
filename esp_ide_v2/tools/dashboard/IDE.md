# Uživatelský Dashboard v ESP IDE

V kategorii **Program** je blok **Dashboard**. Vlož ho do smyčky a klikni
na jeho tlačítko **Otevřít dashboard**. Nový panel je prázdný; není vázaný
na konkrétní demo ani regulátor.

1. V režimu Upravit otevři tlačítkem **Datové body** jejich správu. Pro každý bod nastav název,
   typ a přístup: zobrazovat, ovládat nebo obojí. Každý bod vytvoří právě
   jeden vnější vstup na bloku Dashboard.
2. Přetáhni prvky z palety nebo je přidej kliknutím. Vpravo přiřaď každému
   prvku datový bod. Jeden bod může současně používat například posuvník,
   graf a číselný displej. Další widget nevytváří další vstup bloku.
3. V dalších nastaveních jsou rozsahy, krok, počet desetinných míst,
   jednotka a hodnota tlačítka. Prvky lze přesouvat za záhlaví, měnit jejich
   velikost za pravý dolní roh a odebírat. Poloha i velikost se ukládají do `.blk`.
4. Zvol obnovu **50 / 100 / 250 / 500 / 1000 ms** a ulož. Pro samostatné HMI
   lze zapnout **Uložit pro samostatné HMI**; výchozí stav je vypnutý.
   Povolené dashboardy se při spuštění projektu uloží do jediného `dashboard.json`. Konfigurace
   je součástí bloku a uloží se do `.blk`; přejmenování proměnné zachová vazbu.
5. Do vnějších vstupů připoj hodnoty. Pro zobrazení lze použít přímo výraz,
   například hodnotu joysticku. Pro ovládání musí být připojen blok proměnné,
   do které se zapíše přijatá hodnota. Před prvním průchodem nastav proměnným
   počáteční hodnoty v programu. Každý vstup se vyhodnotí jednou za průchod.
   Jediná knihovna `espide_dashboard.py` musí být ve firmware nebo ručně
   nahraná v `/lib`. IDE nahrává konfigurace, knihovnu nepřepisuje.
   Podrobnosti jsou v [FILES.md](FILES.md).
6. Připoj desku běžným ovládáním IDE. Otevřený dashboard se k již připojené
   desce připojí automaticky, bez přerušení programu. **Spustit projekt** použije
   obvyklé spuštění projektu a připojí panel. Po ručním odpojení lze znovu použít
   **Připojit k programu**.

Panel odešle jediný požadavek na aktivaci a čeká, až program projde blokem.
Čekání nemá časový limit a lze je zrušit tlačítkem **Odpojit panel**.
Procesor potom posílá hodnoty automaticky podle periody a průchodů blokem.
Ani minutová prodleva mezi daty není chybou; panel ponechá poslední hodnoty
a zobrazuje čas jejich aktualizace.

Zavření nebo **Odpojit panel** pozastaví telemetrii; program běží dál.
Tlačítko **Stop** v IDE přeruší program. Terminál a přenosové operace jsou
během připojeného panelu vyhrazené dashboardu. Používá se původní driver
USB/BLE/WebREPL, neotevírá se druhé spojení.

Změna vazeb, typů, přístupu nebo periody vyžaduje nové spuštění programu.
Změny popisků a zobrazení nemění protokol. Projekt může obsahovat více bloků,
každý s nejvýše 32 body a 64 widgety. Graf zobrazuje jednu veličinu; ve vlastnostech grafu lze nastavit **Počet bodů v grafu**
od 2 do 10 000 (výchozí 250). Dva grafy stejného signálu mohou zobrazovat různě
dlouhou historii. Časová osa vychází ze skutečných časů přijetí dat. Historie
je v paměti prohlížeče, po opětovném načtení se plní znovu.

Tlačítkem **Exportovat** uložíš konfiguraci do `.espdash.json`. Obsahuje datové
body, widgety, jejich nastavení a rozmístění; naměřená historie se neukládá.
**Importovat** načte soubor do návrhu, který lze uložit nebo zrušit. Místní
vazby shodných signálů zůstanou zachované, nové vstupy je potřeba připojit
v bloku. Pro sdílení celého programu dál používej `.blk`.

Plán společného kódu pro budoucí samostatné HMI je v [ARCHITECTURE.md](ARCHITECTURE.md).
Vícekanálové grafy zatím zbývají.

## Rozdělení implementace

- `js/dashboard_model.js`: konfigurace, kontrola typů, identita vazeb.
- `js/dashboard_host.js`: vazba na Blockly, uložení a spuštění projektu.
- `js/dashboard_panel.*`: obecný editor a prvky bez pevného seznamu proměnných.
- `js/dashboard_session.js`: společný protokol a správa připojení panelu.
- `js/dashboard_repl.js`: výhradní přístup přes stávající driver, obnovení
  jeho metod a bufferů při zavření nebo ztrátě spojení.
- Blockly zdroje: `blocks/mpy_blocks.js`, `generators/python/mpy.js`.
  Inicializace knihovny proběhne až při prvním vykonání bloku.
- PWA `2026-10-23-v2.1.42_beta`: nové runtime soubory v precache,
  iframe má vlastní navigační cache. Balíčky `.pak` se nemění.

Starý pevný diagnostický panel zůstává pouze ve vývojovém
[USB demu](usb-demo.html); hlavní blok ani menu jej již nepoužívají.

## Ověření této verze

- **Static/local: prošlo.** Blockly build a dvě cílené kontroly skutečného
  generovaného Pythonu, jmen proměnných a XML roundtripu. Spuštění generovaného
  kódu uvnitř `exec` ve funkci, čtyři Python kontroly knihovny, JS kontrola
  relace všech čtyř typů, lokalizace a základní `test-local-ai.ps1`.
- **Live browser/MCP: prošlo.** Tlačítko přímo na bloku, vytvoření vlastní
  proměnné a posuvníku, obnova 50 ms, uložení a opětovné otevření konfigurace.
  Skutečný Python i XML obsahují nastavené vazby a periodu.
  [Náhled](results/dashboard-configurable.png).
- **Physical device/host: prošlo pro ESP32-C3 / COM15 / USB.** Aktuální knihovna
  nahrána s ověřením SHA-256 a zálohou předchozího souboru. Skutečně vygenerovaný
  program se čtyřmi typy odeslal 69 snímků za přibližně 4 s při 50 ms,
  včetně zápisů čísla, boolean a textu. Pozastavení/obnovení telemetrie
  zachovalo běh programu. [Výsledek](results/2026-10-23-generated-device.json).

Celý nový tok **Spustit projekt** z panelu dosud nebyl fyzicky ověřen;
krátký test použil stejný generovaný Python přes hostitelský USB nástroj.
BLE/WebREPL mají lokální testy skutečných tříd driverů z předchozího milníku,
ale fyzický přenos, ostatní desky, offline běh a dlouhodobá zátěž zbývají.

## Vizuální editor (v2.1.42)

Kompaktní paleta, 12sloupcová pracovní plocha a vlastnosti jediného vybraného
prvku. Přesun/velikost zajišťuje stejný GridStack 12.6.0 jako v Cloud,
kopie a MIT licence jsou v `js/dashboard_vendor/`; cloudová služba se nevolá.
Paleta obsahuje hodnotu, stav, číselné a textové zadání, posuvník, přepínač,
tlačítko, graf, ručičku a kruhový ukazatel. Alt+šipky přesouvají,
Alt+Shift+šipky mění velikost. Témata a písmo přebírá z editoru,
texty jsou ve standardních CS/EN/DE/ES balíčcích. Všechny dashboardové
JavaScript soubory mají příponu `.js`. Knihovna pro MCU zůstává 9 832 B.

Ověřeno lokálně: 10 cílených kontrol, XML roundtrip s rozložením,
platný Python, nezměněná identita protokolu při změně vzhledu, lokalizace
a základní test-local-ai. V prohlížeči: 10 typů prvků, přidání z palety,
přetažení mezi sloupci, změna velikosti 3×3 → 4×4 a uložení souřadnic
`x=3,y=0,w=4,h=4` do projektu. Fyzická deska se v tomto kroku netestovala.
[Náhled](results/dashboard-visual-editor.png).

Vizuální směr: uživatelovy příklady Blynk/Arduino Cloud, místní ESP IDE Cloud
a editorové tokeny; principy z https://github.com/miqdadbadjuber/anti-slop
a https://github.com/mah-claude/anti-slop-website-prompts .

## Oprava přesouvání (v2.1.43)

Volné rozmístění používá GridStack float=true. V editaci lze přetahovat
celou kartu; vstupy widgetů během editace nepohlcují tah. Mřížka leží
přímo na GridStack kontejneru a používá jeho --gs-column-width a
--gs-cell-height, tedy správný rastr i při změně šířky a rolování.
Ověřeno v prohlížeči: přesun za tělo karty do volného řádku y=3,
změna velikosti na 7×4 a zachování polohy po uložení. Lokální základní
kontroly prošly; fyzická deska se netestovala.

## Sdílené datové body (v2.1.45)

Konfigurace verze 2 odděluje `points` (vstupy bloku, typ a přístup) od
`widgets` (rozložení, zobrazení a `signalId`). Starší konfigurace se převedou
se zachováním ID vstupů a zapojených bloků. Přidání dalšího widgetu ke stejnému
bodu nemění schéma protokolu ani počet přenášených hodnot. Po přechodu z předchozí
verze spusť projekt znovu; knihovna na procesoru zůstává nezměněná (9 832 B).

Telemetrie nemá časový limit nečinnosti. I vzorek jednou za minutu je platný;
panel uchová poslední hodnoty, ukazuje čas a stáří posledního vzorku a při
příjmu krátce rozsvítí zelený bod. Potvrzení příkazů a skutečná ztráta spojení
se nadále vyhodnocují samostatně.

Ověřeno lokálně: migrace, XML roundtrip, tři widgety nad jedním signálem,
vyhodnocení výrazu jednou za průchod, návrat zápisu do proměnné, relace bez
telemetrie po simulované minutě, lokalizace a základní test-local-ai.
V prohlížeči: převedený projekt, graf + posuvník + hodnota nad JAS_LED,
přepnutí přiřazení bodu, uložení 4 widgetů při zachování pouze 2 vstupů bloku.
Fyzická deska se v tomto kroku netestovala.

## Samostatná správa bodů (v2.1.46)

Tlačítko **Datové body** v horní liště editoru otevírá samostatné okno se
seznamem bodů a vlastnostmi vybraného bodu. **Použít** převezme změny do
rozpracovaného dashboardu; **Zrušit** nebo Escape vrátí stav před otevřením
správce, včetně případně odebraných widgetů. Do projektu se vše uloží hlavním
tlačítkem **Uložit**. U prázdného dashboardu se správce nabídne automaticky.

V hlavním editoru jsou zleva paleta prvků, vlastnosti vybraného widgetu
a plocha dashboardu. Pravý okraj plochy je volný. Na úzké obrazovce jsou
vlastnosti pod plochou. Barvy i překlady dál používají ESP IDE.

Ověřeno: syntaxe, lokalizace, základní test-local-ai a skutečné otevření
správce v prohlížeči. Zrušení přejmenování obnovilo původní bod; použití
a následné uložení změnilo název při zachování tří sdílených widgetů
a původních dvou vstupů bloku. Fyzická deska se netestovala.
[Náhled](results/dashboard-signal-manager.png).

## Více bloků Dashboard (v2.1.48)

Každý blok má vlastní název, body, widgety a periodu. Tlačítko na bloku
otvírá právě jeho panel. Mimo režim úprav je v horní liště výběr dashboardu;
při přepnutí připojeného panelu se předchozí relace ukončí a nová připojí
přes stejný driver. V režimu úprav nejdříve změny ulož nebo zruš.

Na procesoru běží jedna společná komunikace. Kterýkoli vykonávaný blok ji
obsluhuje; pouze vybraný dashboard čte své vstupy a připravuje snímek.
Pokud program do jeho části zrovna nevstupuje, panel uchovává poslední data
a ukazuje jejich stáří. Přijatý zápis se předá do příslušné proměnné při
vykonání jejího bloku. Přidání nebo odebrání bloků vyžaduje nové spuštění.

Je nutné aktualizovat `/lib/espide_dashboard.py` na novou knihovnu (9 993 B).
Protokol 3 a délka běžných rámců zůstávají stejné; podrobnosti správy
přenosu a čekajících zápisů jsou v [MODULE.md](MODULE.md).

Staticky/lokálně ověřeno: sestavení generátoru, skutečné spuštění
vygenerovaného programu se dvěma panely, izolace zápisů, společný transport,
čtení jen aktivních vstupů, odložené zápisy, opakované příkazy, staré tickety
a dokončení rozpracovaných rámců. Jednoblokový projekt zůstává kompatibilní.
V prohlížeči ověřeno: otevření a přepínání dvou panelů, oddělené názvy
a periody, uložení druhého panelu bez změny prvního. Fyzická deska se
v tomto kroku netestovala; připojené přepínání USB/BLE/WebREPL čeká na
pozdější kontrolu s hardwarem.

## Převody a ovládání (v2.1.49)

Při čtení se hodnoty převádějí na typ datového bodu; například číslo i bool
lze zobrazit jako text. Proměnná programu si při tomto čtení zachová svůj typ.
Nepřevoditelná nebo příliš dlouhá hodnota program nezastaví, pouze odloží
snímek do doby, kdy jsou data opět platná. Vyžaduje novou knihovnu v `/lib`
(9 974 B); podrobnosti převodů jsou v [MODULE.md](MODULE.md).

Vedle **Spustit projekt** je **Zastavit projekt**. Používá standardní
zastavení ESP IDE po uvolnění komunikace dashboardu; panel zůstane otevřený.
Bez připojené desky je zastavení zakázané.

V úpravách lze vybraný widget smazat klávesou **Delete** nebo malou
popelnicí v pravém horním rohu. Datový bod ani jeho vstup na bloku se
nesmaže. Delete v textových a číselných polích dál upravuje obsah pole.
Prázdná plocha zobrazuje návod na neprůhledném podkladu s rámečkem.

Lokálně ověřeny převody, obnovení po neplatných datech a uvolnění relace
před zastavením. V prohlížeči ověřeny Delete, ochrana psaní v poli, popelnice,
zachování datového bodu po smazání widgetů, přesun karty do řádku 3 a čitelnost
návodu. Skutečné zastavení na fyzické desce se v tomto kroku netestovalo.

## Plovoucí okno (v2.1.55)

V záhlaví dashboardu přepíná tlačítko **Plovoucí okno / Zvětšit okno**
mezi velkým panelem a menším oknem nad bloky. Přetahuje se za název,
velikost se mění úchopem vpravo dole. Obojí lze ovládat i šipkami po
zaměření úchopu klávesou Tab. Okno se drží uvnitř viditelné plochy
a po opětovném zmenšení si během otevřeného editoru pamatuje polohu.

Plovoucí režim dovoluje práci s Blockly v pozadí. Ovladače se řadí
do dvou sloupců, graf zabírá celou šířku; původní konfigurace rozložení
se tím nepřepisuje. Spuštění a zastavení projektu zůstává v hlavní
liště ESP IDE. **Upravit** otevře plnou editaci dashboardu.

Při přepínání se iframe znovu nenačítá ani se nevolá zastavení spojení;
živé hodnoty, historie grafů a fronta zápisů zůstávají ve stejném panelu.
Zavření panelu nadále uvolní transport. Popisky jsou přeložené do cs/en/de/es
a okno používá stejné barevné proměnné jako ESP IDE.

Ověřeno v lokálním prohlížeči: přepínání, přesun, změna velikosti,
přesun Blockly bloku v pozadí a návrat k původní plné editaci.
Živý přenos s deskou během přepínání nebyl v tomto kroku zkoušen.

## Malé widgety a slider (v2.1.57)

Velikost textu se počítá z prostoru ve widgetu a šířky zobrazované hodnoty.
Nízké karty mají menší mezery a ovladače; přizpůsobení platí i při změně
velikosti plovoucího okna. Slider má minimální šířku dvou buněk.

Slider podporuje přetažení, tlačítka −/+ podle nastaveného kroku a přímé
zadání po kliknutí do čísla. Enter nebo opuštění pole zadání potvrdí,
Escape vrátí původní hodnotu. Vstup se zaokrouhlí na krok od minima
a omezí na rozsah; nečíselné a prázdné zadání se neodesílá.
Příchozí vzorky nepřepisují právě upravované pole ani tažený posuvník.
Všechny zápisy používají stávající společný signál a frontu dashboardu.

Ověření: lokální numerické kontroly zahrnují desetinný krok, záporné
minimum, hranice rozsahu a neplatné hodnoty. V prohlížeči byl použit
izolovaný model zařízení `results/controls-fixture.html` s reálným
protokolem a komponentami panelu, nikoliv fyzická deska. Ověřeno −/+,
číselné zadání a promítnutí do dalších widgetů stejného signálu.

## Ikony a stáří zprávy (v2.1.58)

Tlačítka Spustit projekt a Zastavit projekt obsahují nové rastrové ikony
vytvořené generátorem obrázků podle původního menu: zelené Play a červenou
osmiúhelníkovou značku STOP. Export používá rozlišení původních ikon
130×84 a 84×84 px; v tlačítku jsou vysoké 20 CSS px. Play používá původní
průhlednou obrysovou masku kvůli shodným rohům. Textové popisky zůstávají
překládané a obrázky jsou dekorativní pro čtečky obrazovky. Assety jsou
zahrnuté do přegenerovaného media.pak a fallback manifestu.

Stáří poslední zprávy pod jednu sekundu je v celých milisekundách;
od jedné sekundy dál v celých sekundách. Popisek se obnovuje po 100 ms,
nikoliv pouze jednou za sekundu. Nemění se perioda komunikace s procesorem.

## Úzké plovoucí okno a ikona menu (v2.1.60)

Minimální šířka plovoucího okna je 160 px místo 320 px. Časový údaj
ve spodní liště má při úzkém okně omezenou šířku; celý text je v tooltipu.
Položka Zařízení → Dashboard má vlastní ikonu `item_dashboard.png`,
ve stejném rozlišení 84×84 px a zobrazení 28×28 px jako sousední ikony.
Ikona je vytvořená generátorem obrázků a přednačítá se s ostatními ikonami menu.
