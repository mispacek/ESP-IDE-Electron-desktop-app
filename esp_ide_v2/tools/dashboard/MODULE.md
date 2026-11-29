# Malá knihovna do `/lib`

Na desku patří jediný soubor [lib/espide_dashboard.py](lib/espide_dashboard.py),
**10 453 B**, včetně obsluhy stažení konfigurace HMI. Jde o čitelný
samostatný zdroj bez druhé pomocné knihovny. Je určen také k začlenění do
výchozího firmware; IDE jej při spuštění programu automaticky nenahrává.
Velikost souboru není údaj o spotřebě RAM. Níže uvedená starší měření
se vztahují k tehdejším verzím knihovny.

CRC a původní vrstvy generátoru/codec/runtime jsou pryč. Rámce mají
tvar `<deb!>obsah<end>`; obsah zůstává kompaktní. Přehled je v
[PROTOCOL.md](PROTOCOL.md). Aktuální verze protokolu je 3, předchozí
knihovna a předchozí klient se s ní nemají kombinovat.

1. Nahraj soubor do `/lib/espide_dashboard.py` přes správce souborů IDE.
2. Spusť [examples/five_variables.py](examples/five_variables.py).
3. Místní [USB dashboard](http://127.0.0.1/esp_ide_v2/tools/dashboard/usb-demo.html)
   může příklad spustit v RAM sám, použije již nainstalovanou knihovnu.
   V ESP IDE lze také použít **Zařízení → Dashboard** nad již připojeným
   driverem; viz [IDE.md](IDE.md). Knihovna na desce je pro obě varianty stejná.

## Použití

```python
from espide_dashboard import Dashboard

measured, gain = 0.0, 1.0
dashboard = Dashboard(globals(), (
    ("measured", "f", "out"),
    ("gain", "f", "inout"),
), schema=123, period_ms=100)

try:
    while True:
        # Výpočet programu...
        dashboard.update()
finally:
    dashboard.close()
```

Typy: `i` int32, `f` konečný float, `b` boolean, `s` text do 64 Unicode
znaků. Směry z pohledu programu: `in` zápis z dashboardu, `out` čtení,
`inout` obojí. Snímky vracejí stav všech bodů. `schema` musí souhlasit
s klientem a změnit se při změně vazeb, typů nebo pořadí bodů.

Proměnné musí existovat ve slovníku předaném jako `globals()`. Uvnitř
funkce deklaruj měněné globální proměnné pomocí `global`, viz úplný příklad.
Perioda je 50, 100, 250, 500 nebo 1000 ms. `update()` nečeká na odpověď;
vrací přijatou změnu `(index, hodnota)` nebo `None`. Změna je před návratem
zapsaná do proměnné. Opakování posledního příkazu ji znovu nenastaví.

Celý snímek se připraví v jednom průchodu. Příjem zpracuje nejvýše jeden úplný příkaz a maximálně 128 dostupných bajtů,
výstup na 32 bajtů na volání. Jeden rozpracovaný rámec, žádná rostoucí
fronta. Prostý `print()` by mohl čekat při plném výstupu, proto zůstala
krátká obsluha dostupnosti RX/TX. USB klient zápisy posílá po malých dávkách.

Výchozí `Stdio` využívá existující REPL, nemění rádia ani UART.
Volitelný `transport=` má metody `read_byte()` a `try_write(data)`;
při nedostupnosti ihned vrátí `None` / `0`. Vlastnosti systémového stdout
je nutné fyzicky ověřit na každém firmware/transportu. `close()` pouze
zastaví obsluhu, nezavírá systémové streamy.

## Ověření

Aktuální blok, konfigurace a fyzický test čtyř typů při 50 ms jsou
v [IDE.md](IDE.md). Následující výsledky patří k předchozímu milníku.

- **Static/local: prošlo.** Tři cílené Python kontroly a dvě JS kontroly:
  hodnoty všech typů, UTF-8 včetně 64 emoji, retry po resetu příznaku,
  oprávnění, synchronizace značek a neměnný snímek při plném výstupu.
  Základní `test-local-ai.ps1` prošel včetně HTTP po spuštění Apache.
- **Physical device/host: prošlo pro ESP32-C3 / COM15 / USB.** Skutečný
  import z `/lib`, 100 snímků za 10 s, dvě změny globálních proměnných,
  žádné požadavky na čtení. Na konci `kp=0.75`, `target=0.25`, chyba 0.
  Celé `update()` průměrně 246,90 us, maximum 3424 us; žádné překročení
  5ms termínu v tomto krátkém běhu. [Výsledek](results/2026-10-23-esp32c3-com15-small-module.txt).
- **Live browser/MCP: prošlo.** Stovky přijatých snímků při 100 ms a
  změna Kp z 1 na 0,75 potvrzená deskou. [Náhled](results/usb-dashboard-small-live.png).

Úplné dodržení 5ms smyčky tím není prokázané. BLE, WebREPL a ostatní
desky nebyly touto verzí fyzicky ověřeny.

Nová knihovna byla instalována na COM15 se SHA256 ověřením; předchozí
soubor zůstal v `/lib/espide_dashboard.py.bak-1792776957120359900`.
Firmware, `boot.py` a `main.py` se neměnily.

## Vývoj a opakování

Upravuj přímo soubor v `lib/`. Staré `protocol.py`, `periodic_runtime.py`,
`runtime_prototype.py` a `module_api.py` jsou historické prototypy.
Knihovna je neimportuje a nebalí. `build_module.py --check` nyní pouze
kontroluje syntaxi a limit pod 10 000 B, žádný zdroj nepřepisuje.

```powershell
python -B esp_ide_v2/tools/dashboard/build_module.py --check
python -B -m unittest discover -s esp_ide_v2/tools/dashboard -p test_dashboard_module.py
node --test esp_ide_v2/tools/dashboard/debug_protocol.test.js
python -B esp_ide_v2/tools/dashboard/usb_demo_host.py COM15 --module
```

Přidáním `--install` se aktualizuje jediný soubor v `/lib` se zálohou
odlišné předchozí knihovny. Příklad běží v RAM. Hostitelský běh potom
obnoví friendly REPL a uvolní port. V prohlížeči port uvolní tlačítko Odpojit.

## Více dashboardů v projektu

Generátor použije jeden společný `Bus` pro všechny neprázdné aktivní bloky.
Ten vlastní jediný REPL stream, dekodér a odesílací buffer. Registrace všech
panelů vznikne při prvním vykonání některého bloku; čtení skutečných vstupů
a příprava snímku probíhají až v místě právě vybraného dashboardu.

Identita konfigurace obsahuje ID bloku. Existující pole `schema` v příkazu
`H` tedy zároveň vybírá dashboard; běžné rámce se neprodlužují a protokol
zůstává ve verzi 3. Při přepnutí se změní ticket, staré zápisy se odmítnou
a editor ignoruje staré snímky. Rozpracovaný rámec se nejprve dokončí.

Přijaté zápisy mají nejvýše jednu čekající hodnotu na datový bod. Potvrzení
znamená přijetí; do programové proměnné se hodnota vrátí při vykonání jejího
bloku, nejvýše jeden bod za průchod. Poslední zápis stejného bodu nahradí
předchozí dosud neprovedený zápis. Odesílané hodnoty se potvrzují snímkem.

Pro více bloků aktualizuj soubor v `/lib`; starší knihovna ještě neobsahuje
třídu `Bus`. Samostatné použití `Dashboard(...)` zůstává podporováno.

## Převody hodnot (v2.1.49)

Typ datového bodu určuje přenášenou reprezentaci. Pro zobrazení se používá
`str`, `int`, `float` nebo `bool`; původní proměnná programu se při čtení
nemění. Převod na celé číslo odstraní desetinnou část směrem k nule.
Textové ano/ne rozpozná také true/false, yes/no, ano/ne, on/off a čísla.

Neplatná aktuální hodnota ani při prvním průchodu neukončí program.
Nepodaří-li se převod nebo hodnota překročí int32, konečný float či limit
64 znaků, daný snímek se neodešle; poslední platná data zůstanou v panelu.
Po opravě hodnoty se přenos automaticky obnoví. Typ a oprávnění příkazů
z editoru se nadále kontrolují.

## Optimalizace příjmu a snímků (24. 10. 2026)

Příjem nečeká na periodu odesílání ani na chybějící bajty. Zpracuje
nejvýše jeden příkaz a 128 dostupných bajtů. Každých osm bajtů zkontroluje
čas; při změně milisekundy se příjem přeruší a rozpracovaný příkaz
pokračuje příště. Jde o měkký rozpočet čtení, nikoliv časovou záruku
pro dekódování hotového příkazu, přípravu snímku, zápis a garbage collector.

Pracovní seznam čísel pro snímek se vytvoří při inicializaci a znovu používá.
Hotový odesílaný rámec zůstává neměnný i při plném výstupu. Převody typů,
kontrola UTF-8 a protokol 3 zůstávají zachované. Výrazy připojené k bloku
generátor nadále vyhodnocuje při každém průchodu aktivním blokem.

Lokální regresní kontroly zahrnují okamžité přijetí čísla, hranice příkazů,
částečný příjem a limit práce při šumu, vyčerpání časového rozpočtu
i dlouhém UTF-8 textu. Aktuálně prošlo 12 lokálních regresních testů.

### Fyzické ověření COM15 (24. 10. 2026)

ESP32-C3, MicroPython 1.29.0, přímé USB přes pyserial (bez prohlížeče).
Na zařízení je nahrána knihovna 9 998 B, SHA256
`0af743f7d8949c27ead41c9f7ed9f530bcdece7408fe22730dbebaa6f9c77212`.
Původní knihovna před první aktualizací zůstala v
`/lib/espide_dashboard.py.bak-1792843731831427400`; meziverze mají vlastní zálohy.
Test odhalil nepodporované mazání výřezu `bytearray`; finální verze
používá kompatibilní reset dekodéru.

- Desetisekundový běh: 100 snímků pěti čísel při periodě 100 ms, oba
  zápisy potvrzené hodnotami ze zařízení, žádná chyba knihovny.
  Celé `update()` průměrně 399 us, maximum 5 194 us; tři překročení
  termínu 5ms smyčky. Viz [záznam](results/2026-10-24-com15-optimized-usb.txt).
- Smíšený běh: 18 zápisů int/float/bool/text při periodě snímků 1 s
  a průchodu blokem po 5 ms. Všech 18 změn použito, žádná chyba.
  USB RTT od odeslání do potvrzení: čísla a bool přibližně 10–25 ms,
  krátký text 15–21 ms, 64 ASCII znaků 42–71 ms, 64 emoji 234 ms.
  Zpracování dokončené změny mělo maximum 9 186 us a příprava snímku
  7 205 us; celý smíšený běh devět překročení termínu.
  Viz [záznam](results/2026-10-24-com15-rx-latency.txt).

Nejde o měření kliknutí v dashboardu ani o garanci 5ms smyčky.
RAM nebyla měřena; BLE, WebREPL a jiné procesory nebyly tímto během ověřeny.
Testovací programy běžely pouze v RAM, `boot.py` a `main.py` se neměnily.
Po testu byl obnoven friendly REPL a port uvolněn.

## Profilování a rychlejší kontrola textu (v2.1.53)

Aktuální knihovna má 9 943 B; SHA256
`8020f39ed285b86b3680f2e3f018d6bbd3ed1ce98f01123ab746ee79b24a3015`.
Je nahraná a hash ověřený na COM15, ESP32-C3, MicroPython 1.29.0, CPU 160 MHz.
Předchozí soubor je v `/lib/espide_dashboard.py.bak-1792845362019187400`.

Hlavní zjištěnou výpočetní brzdou byla ruční kontrola každého bajtu UTF-8,
nikoli převod čísel. Nová kontrola používá délku Unicode řetězce, vestavěný
dekodér a nativní hledání výjimečných prefixů. Doplňkové kontroly zachovávají
odmítnutí overlong UTF-8, surrogátů a hodnot nad U+10FFFF: zdejší vestavěný
MicroPython dekodér je sám neodmítá. ASCII má rychlou větev.

Poslední validní text a jeho bajty se uchovají v jednopoložkové cache.
Neměnný text se nevaliduje a nekóduje znovu; změněný vždy ano. Cache neroste,
uchovává nejvýše jeden řetězec do 64 znaků a jeho UTF-8 bajty do 256 B.
Střídání více textů její přínos omezuje. Protokol, příjem a perioda se neměnily.

### Naměřeno přímo na procesoru

Profil metod používá pro čisté výpočty paměťový transport, čas v us,
50 vzorků se zapnutým GC a pět vzorků bez GC s ručním úklidem mezi případy.
Časy zahrnují instrumentaci a nejsou USB RTT. První pokus s příliš dlouhou
sekvencí bez GC vyčerpal RAM; deska byla obnovena soft resetem a finální
profil používá omezený počet vzorků. Uživatelské soubory se neměnily.

| Průměr se zapnutým GC | Před úpravou | Po úpravě |
| --- | ---: | ---: |
| float cast | 38 us | 40 us |
| 64 ASCII znaků, stejný text | 1 966 us | 286 us |
| 64 emoji, stejný text | 4 921 us | 338 us |
| pět floatů: sestavení snímku | 1 319 us | 1 317 us |
| smíšený snímek s opakovaným textem | 7 235 us | 2 364 us |

Nový měnící se text 64 emoji: průměr 4 164 us, maximum 4 606 us
v samostatném profilu. Maximum smíšeného snímku se zapnutým GC bylo
4 512 us. Výhoda cache neplatí při každé změně textu.

- [Profil před](results/2026-10-24-com15-profile-before.txt) a
  [profil po](results/2026-10-24-com15-profile-after.txt).
- [Běžný USB běh](results/2026-10-24-com15-profile-optimized-usb.txt):
  100 snímků za 10 s, dvě změny potvrzené, 2 000 průchodů, žádná chyba
  ani překročení termínu 5 ms; obsluha průměr 374 us, maximum 3 929 us.
- [Smíšený USB běh](results/2026-10-24-com15-profile-optimized-rx.txt):
  všech 18 změn použito, žádná chyba, tři překročení 5ms termínu.
  Sestavení snímku maximum 2 599 us, zpracování přijaté změny maximum
  8 649 us. Čísla a bool měly USB ACK obvykle 9–25 ms, jeden int
  odlehlý vzorek 65 ms; 64 ASCII znaků asi 40 ms, 64 emoji asi 124 ms.
  ACK RTT není přímý čas použití proměnné a ovlivňuje ho Windows i USB.
- [Kontrola Unicode na desce](results/2026-10-24-com15-profile-utf8.txt):
  sedm platných případů, 11 neplatných UTF-8 odmítnuto a dvě překročení
  délky odmítnuta, včetně kontrol po zahřátí cache. Lokálně 13 testů.

### Další zjištěná hranice

`Stdio.try_write()` při sérii 32B zápisů skutečným USB proudem vykázalo
maximum 9 948 us i po předchozím `POLLOUT`; při vypnutém GC maximum
5 521 us. Samotné `POLLOUT` tedy není důkaz neblokujícího zápisu celé dávky.
Jde o zátěžový profil s hostem čtoucím raw REPL po bajtech, ne o měření
kliknutí v dashboardu. Přísnou hranici 5 ms nelze z těchto výsledků zaručit.
Další cílená práce má řešit dostupnou výstupní kapacitu a velikost dávky
transportu při zachování rychlé aplikace příkazů. BLE, WebREPL a jiné čipy
zůstávají bez fyzického ověření této verze. Port COM15 je po testech zavřený.
