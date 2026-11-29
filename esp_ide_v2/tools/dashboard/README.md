# Vestavěný Dashboard: vývoj a měření

Tato složka obsahuje vývojové nástroje pro vestavěný Dashboard ESP IDE.
Nejde o `.newblk` ani nový transport. První samostatná knihovna je popsaná
v [MODULE.md](MODULE.md); její časové omezení je stále otevřené. Uživatelský
blok s konfigurovatelným panelem nyní běží přímo v editoru; podrobnosti
a oddělené výsledky USB/BLE/WebREPL jsou v [IDE.md](IDE.md). Potřebné runtime
soubory jsou součástí precache, vývojové testy a reporty nikoliv.

Aktuální sloučená knihovna má **10 453 B**, protokol 3 bez CRC se značkami
`<debX>…<end>`. Starší kodeky/prototypy a výsledky níže jsou zachované
pro srovnání; aktuální pravidla určuje [PROTOCOL.md](PROTOCOL.md).

## Dohodnuté hranice

- Více dashboardů na projekt, každý otevřený tlačítkem na svém Blockly bloku.
  Jedna společná obsluha REPLu, právě jeden připojený panel.
- Konfigurace se uloží s `.blk`; samostatný verzovaný export/import připraví
  pozdější použití bez editoru. Uživatelské rozhraní se oddělí od Blockly a
  konkrétního spojení. Vizuálním směrem je `cloud/` a stávající IDE; návrh se
  kontroluje podle účelnosti, přístupnosti a mobilních pravidel anti-slop.
- Modul se bude dodávat jako soubor v `/lib` spolu s instalací firmwaru.
- ESP32, ESP32-S3, ESP32-C3, RP2040, RP2350; USB, BLE, WebREPL na vybavených deskách.
  Podpora se potvrzuje pro konkrétní firmware a fyzický transport, nikoliv jen
  pro název procesoru. Rozdíly řeší transportní adaptéry.
- Celá čísla, konečná desetinná čísla, ano/ne a text do 64 Unicode znaků.
  Číselné rozsahy, přesnost, bajtový limit UTF-8 a chybové kódy určí milník 2.
- Obvykle 5–15 bodů, až přibližně 10 veličin v grafech. Obnova 50, 100, 250, 500,
  1 000 ms, nezávislá na periodě regulace.
- Tlačítko zapisuje hodnotu. Pro jednorázovou akci program přečte `1` a po
  dokončení nastaví `0`. Odpověď potvrzující zápis není potvrzením dokončení.
- Minimalistický protokol, bez JSONu a názvů bodů v provozních zprávách.
  Krátké tisknutelné rámce respektují řídicí bajty REPL. Zatím projednané
  příklady nejsou finální specifikací. Pořadí, relace, potvrzení zápisů,
  deduplikace a opětovná synchronizace se uzavřou v milníku 2.
- Příchozí změny se použijí v místě vykonání bloku. Všechna odchozí data
  a celý rámec bez kontrolního součtu se připraví v jednom průchodu.
  Hotový snímek zůstává během postupného přenosu neměnný. Jeden rozpracovaný
  přenos, žádná rostoucí fronta historických snímků.
- Při připojení je zatím přípustné přerušení programu. Za běhu dashboardu
  nesmí komunikace čekat na data, uvolnění plného bufferu ani potvrzení.

## Milníky a stav

| Milník | Samostatně ověřitelný výstup | Stav |
| --- | --- | --- |
| 1. Zadání a baseline | Tato matice, měřicí program a fyzická výchozí měření | Splněno pro první desku: ESP32-C3, USB, 3× idle + 3× PID; viz výsledky níže |
| 2. Protokol | Specifikace, referenční kodeky a chybové testy | Verze 3 bez CRC; všechny typy lokálně, pět floatů fyzicky na C3/USB |
| 3. Transporty | Fyzický prototyp, plné buffery, výpadky a vliv na 5ms smyčku | Verze 3: průměr obsluhy 0,247 ms, maximum 3,424 ms; krátký běh C3/USB bez zmeškaného termínu, další transporty neověřené |
| 4. `/lib` modul | Ruční MicroPython příklad s 5 a 15 body | Soubor a příklad pěti skutečných proměnných hotové a importované na C3; 15 bodů a úplné splnění časování zbývají |
| 5. Rozhraní IDE | Diagnostický klient přes aktivní USB/BLE/WebREPL | Integrované okno a společný adaptér hotové; C3/USB fyzicky ověřené v editoru, BLE/WebREPL lokálně s drivery |
| 6. Blockly blok | Generování Pythonu, vazby proměnných a uložení `.blk` | Hotovo; XML a skutečný generovaný program ověřeny lokálně, v editoru a na C3/USB |
| 7. Editor a widgety | Hodnota, číslo, text, stav, slider, přepínač, tlačítko | Základní editor a prvky hotové, vlastní posuvník ověřen v prohlížeči; úplné interakční ověření zbývá |
| 8. Grafy a periody | Deset veličin a všech pět period | Jednotlivé grafy hotové, 50 ms ověřeno na C3/USB; vícekanálové grafy a zátěž zbývají |
| 9. Přenos konfigurace | Export/import, jádro připravené pro samostatné HMI | Nezahájeno |
| 10. Zátěž a ovládání | Dlouhý běh, výpadky, RAM, mobil, dotyk, klávesnice | Nezahájeno |
| 11. Distribuce | Čistá instalace, CZ/EN seznamy, verze, PWA, příklad | Nezahájeno |

## Matice fyzických testů

Každé políčko zůstává neověřené do uložení skutečného výsledku. Windows může
vidět USB-UART převodník i nativní USB CDC/JTAG jako sériový port; jde o různé
cesty a ve výsledku musí být uvedeno použití konkrétního konektoru/převodníku.

| Procesor / deska | USB sériový port | BLE | WebREPL |
| --- | --- | --- | --- |
| ESP32 | Neověřeno; běžně přes USB-UART | Neověřeno; IDE nabízí | Neověřeno; nutná Wi-Fi a WebREPL |
| ESP32-S3 | Neověřeno; rozlišit USB-UART / CDC / JTAG | Neověřeno; IDE nabízí | Neověřeno; nutná Wi-Fi a WebREPL |
| ESP32-C3 | COM15, nativní USB Serial/JTAG; dashboard protokolu 3 i přenos přes driver editoru ověřen | Neověřeno; IDE nabízí | Neověřeno; nutná Wi-Fi a WebREPL |
| RP2040 | Neověřeno | Nutná deska s rádiem a driver; IDE nyní BLE skrývá | Nutná síť a WebREPL firmware |
| RP2350 | Neověřeno | Nutná deska s rádiem a driver; IDE nyní BLE skrývá | Nutná síť a WebREPL firmware |

Současné mapování je v `esp_ide_v2/index.html` (`TOOLBOX_MAP`, `BOARD_CAPS`).
Příjem a odesílání vlastní `js/repl_web_usb_serial.js`,
`js/repl_web_bluetooth_serial.js`, `js/repl_web_websocket.js`.
Instalátor má několik různých generací BLE driveru; jejich časování a chování
bufferů se nesmí zaměnit. Nové rozhraní nesmí změnit existující REPL, joystick
ani přenos souborů jako vedlejší efekt. Přidání `/lib` modulu samo nezaručuje,
že nízkoúrovňový zápis přes USB nebude blokovat.

## Milník 1: program `baseline.py`

Samostatný MicroPython program nepoužívá piny, nespouští rádio a nezapisuje
soubory. Připojení vytvoří IDE nebo hostitelský sériový klient. `LINK_LABEL` je ručně zadaný popis spojení;
program transport nerozpoznává a tento popis není důkazem jeho použití.

Výchozí běh má 200 zahřívacích a 6 000 měřených průchodů při 5 000 us, tedy
přibližně 31 sekund. Pokud se přeskakují termíny, může trvat déle. Během
měřené části se nic netiskne. Po skončení se vypíše označený textový report.
Knihovna `time` se používá přímo, takže IDE nepřepíše import na `bletime`.
Srovnávané běhy musí používat stejné čekání `time.sleep_us` a stejné nastavení.

1. Připoj testovanou desku přes USB a otevři lokální IDE přes Apache/XAMPP.
2. Ulož si rozpracovaný projekt. Otevři nový textový projekt a načti
   `baseline.py` jako hlavní soubor. Nepoužívej automatické spouštění po bootu.
3. Zkontroluj `LINK_LABEL = "usb"`, `WORKLOAD = "idle"`, ostatní hodnoty
   ponech. Spusť a počkej na `DASHBOARD_BASELINE_END`.
4. Ulož celý report včetně firmware, CPU frekvence a popisu USB cesty.
5. Opakuj se `WORKLOAD = "pid"`. Je to syntetická početní zátěž, ne skutečný
   regulátor nebo ověření připojeného zařízení.
6. Oba režimy proveď alespoň třikrát. Potom stejný postup pro BLE s
   `LINK_LABEL = "ble"`. Zaznamenej, zda USB zůstalo fyzicky zapojené; výstup
   REPL může být duplikován a ovlivňovat i neaktivní transport.
7. Ctrl+C měření přeruší a vypíše částečný report. `interrupted=True` nebo
   `completed != requested` se nepovažuje za dokončené měření.

Při spuštění přes IDE předchází zprávě `DASHBOARD_BASELINE_START` běžná
operace Spustit včetně nahrávání souborů. RAM se vztahuje na tento způsob
spuštění. Alternativou je přímý raw REPL klient, který program vloží jen
do izolovaného namespace v RAM a zavolá `run()`. Způsob musí být zapsaný
u výsledku a zachovaný při srovnávání; RAM mezi různými způsoby spuštění
není přímo srovnatelná.
Po vytištění výsledků se program vrátí do REPL. Program lze také importovat
jako modul a zavolat `run()`; pouhý import měření nespustí.

### Jak číst výsledky

| Položka | Význam |
| --- | --- |
| `interval_us` | Skutečné intervaly mezi začátky průchodů; první průchod nemá předchozí vzorek |
| `lateness_us` | Zpoždění začátku vůči plánovanému termínu; zahrnuje probouzení i callbacky |
| `work_us` | Doba od zachycení začátku do konce pracovních funkcí, včetně měřicích volání hodin |
| `service_us` | Doba budoucí dashboard obsluhy; v této baseline bez obsluhy je nulová |
| `busy_us` | Pracovní doba a většina evidence statistik; nezahrnuje vlastní zápis do histogramu a závěrečný plánovací kód |
| `deadline_misses` | Průchody dokončené až po termínu následujícího průchodu; zachycení dokončení je až po evidenci histogramů |
| `skipped_slots` | Vynechané termíny; program je nedohání rychlými dávkami |
| `ram_before`, `ram_after`, `ram_after_gc` | Volná RAM po alokaci měřicích struktur a GC, po běhu před GC a po závěrečném GC; nejde o špičkovou spotřebu |
| `p50_upper`, `p99_upper` | Horní hranice histogramového intervalu, nikoliv přesný percentil; `>50000` je přetečení posledního intervalu |

Měření je instrumentované: jeho vlastní režie je součástí baseline.
Funkce `measure(..., control=..., service=...)` umožní později srovnat tutéž
smyčku s dashboardem a bez něj. Celá příprava snímku bude součástí `service`.
Měření používá absolutní termíny a `ticks_diff`/`ticks_add` kvůli přetečení
časovače. Nominální délka se omezuje na méně než polovinu rozsahu časovače;
dlouhé nečekané zablokování přes tuto hranici není platný časový vzorek.

### Přijímací podmínky a záznam

- Milník 1 je uzavřen až po třech kompletních fyzických bězích obou režimů
  pro první dostupnou desku. Uživatel pro první měření připojil ESP32-C3
  na COM15 místo původně plánovaného ESP32-S3.
  Ostatní kombinace zůstávají výslovně neověřené.
- Zaznamenáme přesné minimum, průměr a maximum, histogramový odhad p99,
  překročení termínu a RAM. Jedno hladké měření nepotvrzuje univerzální
  garanci 5 ms. Skutečná PID aplikace potřebuje vlastní kontrolní běh.
- Konkrétní limit režie dashboardu stanovíme před milníkem 3 z naměřené
  rezervy skutečné pracovní smyčky. Zpoždění probuzení se nesmí mylně vydávat
  za čas přípravy dat nebo čekání při odesílání.
- Milník 3 se ověří také při plném TX, pomalém klientovi, přerušení přenosu,
  změně spojení a souběžných terminálových výpisech. Přenos nesmí blokovat
  regulaci; nemožnost splnit limit znamená potřebu opravit příslušný adaptér.

Ke každému výsledku ulož: označení desky, firmware a jeho původ, frekvenci
CPU, verzi IDE, spojení, USB cestu, zapojené další kabely, režim, pořadí běhu
a celý report. Skutečné reporty se přidají do `results/` až po měření.
Nulové hodnoty z falešných hodin místních testů nejsou výsledky na procesoru.

### První fyzický výsledek: ESP32-C3 / COM15 / USB

Dne 2026-10-23 proběhlo šest úplných běhů, tři prázdné smyčky a tři se
syntetickým PID, po 6 000 měřených průchodech. Všechny mají nulový počet
zmeškaných termínů i vynechaných slotů. Samotná práce měla maximum 43 us
v idle a 2 664 us v PID; `busy_us` včetně většiny měřicí režie měl maximum
947 us / 3 317 us. Intervaly začátků se přesto pohybovaly mezi 4 692 a
5 315 us: nominální 5ms perioda není garancí přesného probouzení.

Použit byl MicroPython 1.29.0, ESP32_GENERIC_C3, CPU 160 MHz, nativní USB
Serial/JTAG. BLE rádio bylo aktivní, Wi-Fi STA/AP vypnutá. Program běžel
v RAM přes přímý raw REPL klient; firmware ani uložené projekty jsme
nenahrávali. Testovací namespace byl odstraněn a ověřen návrat do friendly
REPL. BLE přenos, WebREPL ani další desky tento výsledek nepotvrzuje.

Úplný [protokol a reporty](results/2026-10-23-esp32c3-com15-usb/README.md)
obsahují jednotlivé běhy, RAM, původ programu a omezení měření. Konkrétní
rozpočet dashboardu pro skutečný regulátor se stanoví po jeho vlastním
kontrolním běhu; syntetický PID jeho časování nenahrazuje.

## Místní ověření nástroje

### Aktuální USB prototyp: periodické odesílání pěti hodnot

Aktuální stránka používá již nainstalovanou knihovnu z `/lib` a spouští
[příklad se skutečnými proměnnými](examples/five_variables.py). Knihovna je
na COM15 nainstalovaná. Použití, zdrojový soubor a aktuální fyzické výsledky
jsou v [MODULE.md](MODULE.md). Níže zůstává historie vývojových prototypů.

Otevři v desktopovém Chrome/Edge přes Apache:
`http://127.0.0.1/esp_ide_v2/tools/dashboard/usb-demo.html`.
Uvolni port v IDE a dalších aplikacích, klikni **Připojit a spustit ukázku**
a vyber COM15. Stránka nahraje ukázku pouze do RAM, přeruší aktuální program
a nabídne graf pěti čísel, Kp/Ki/Kd a slider. Žádné piny neovládá.
Tlačítko **Odpojit** obnoví REPL a odstraní testovací namespace. Program se
sám ukončí po 10 minutách. Před zavřením stránky použij Odpojit.

Obnovu 50/100/250/500/1000 ms zvol před připojením. Periodu hlídá procesor;
dashboard po úvodním handshake neposílá žádné požadavky na čtení. Odesílá
pouze změny. Historický `periodic_runtime.py` má předem připravený formát, číselný
buffer a rámec. Celý snímek včetně CRC vzniká najednou; buffer se nemění,
dokud neskončí přenos. Při plném TX nevzniká fronta historických snímků.

Starší [fyzický výsledek verze 2](results/2026-10-23-esp32c3-com15-push-five-staged.txt):
za 10 sekund 100 snímků pěti float32 (43 B každý), dva potvrzené zápisy,
žádné dotazy na čtení. Průměr obsluhy 295,5 us, příprava měla maximum
2 101 us, TX 896 us, celá obsluha 6 098 us. Tři průchody překročily
5ms termín: **cíl 1 ms i úplné splnění 5ms smyčky zatím zůstávají otevřené**.
Příjem má limit 4 B na průchod a dokončená zpráva se použije v dalším
vykonání bloku. Příprava snímku se na více průchodů nerozděluje.
Paměťové fake-adaptéry ověřují retry a plný TX; fyzicky plný USB buffer,
BLE, WebREPL a 15bodová periodická varianta dosud ověřené nejsou.

Jde o pevnou diagnostickou konfiguraci, dosud oddělenou od běžícího IDE.
Nejde ještě o Blockly blok ani editor bodů. V původní verzi bylo po výběru portu přímo
v živém prohlížeči pozorováno přes 1 100 přijatých snímků, Kd potvrzené
deskou jako 0,5, žádaná hodnota 0,78 a jedna dokončená akce. Zachycený
[náhled skutečného běhu](results/usb-dashboard-live.png) ukazuje také graf.
Tento náhled zachycuje první verzi. Následující prototyp používal protokol 2,
aktuální knihovna používá protokol 3. Poslední přímé měření skončilo
návratem do REPL a uvolněním portu COM15.

Historický runtime verze 2 lze spustit přes Python host bez `--module`:

```powershell
python -B esp_ide_v2/tools/dashboard/usb_demo_host.py COM15
```

Historické srovnání: v první variantě s 15 body za 10 sekund prošlo
91 snímků po 100 ms a dva zápisy. Deska potvrdila změnu
floatu i jednu provedenou a vynulovanou akci. Referenční příprava rámce má
ale špičku obsluhy 27,4 ms a 94 překročení termínu: **5ms podmínka zatím
neprošla**. Další práce musí zrychlit přípravu čísel v jednom průchodu a
ověřit plné buffery. Tento prototyp nepoužívej pro skutečný časově citlivý PID.
Původní [záznam](results/2026-10-23-esp32c3-com15-usb-prototype.txt) odděluje
funkční výsledek od nesplněného časování. Novější
[měření protokolu 2](results/2026-10-23-esp32c3-com15-usb-v2-packed.txt)
má 94 snímků a dva potvrzené zápisy. Špička obsluhy klesla na 13 550 us;
příprava měla maximum 10 848 us, TX 861 us. Počet překročení termínu 95
znamená, že **5ms podmínka stále neprošla**. Používá se přenosný Python,
bez závislosti na nativním emitoru konkrétního procesoru. Časy této starší
15bodové varianty nelze přímo srovnávat s nynějšími pěti body.

### Kodeky a kontroly

Starý protokol je popsán v [PROTOCOL-V2.md](PROTOCOL-V2.md). Referenční implementace
`protocol.py` a `protocol.js` sdílejí kontrolní vektory `vectors.tsv`.
[Fyzické ověření kodeku](results/2026-10-23-esp32c3-com15-protocol/README.md)
zahrnuje USB výstup, všechny typy a ochranu proti opakovanému provedení akce.
Nejde ještě o produkční transportní adaptér ani dashboard.

Z kořene checkoutu:

```powershell
python -B -m unittest discover -s esp_ide_v2/tools/dashboard -p "test_*.py" -v
node --test esp_ide_v2/tools/dashboard/protocol.test.js
powershell -ExecutionPolicy Bypass -File esp_ide_v2/tools/test-local-ai.ps1
```

Jednotkové testy ověřují přetečení časovače, absolutní plánování, zpoždění
probuzení, překročení periody, samostatné měření obsluhy a částečný výsledek
po Ctrl+C. Falešné hodiny ověřují logiku; neposkytují výkonnostní důkaz.
Přímé spuštění `baseline.py` pod CPythonem selže na chybějících hodinách
MicroPythonu, aby výsledek Windows nemohl být zaměněn za měření desky.
