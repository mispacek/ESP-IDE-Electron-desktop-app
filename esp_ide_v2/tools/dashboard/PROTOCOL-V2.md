# Dashboard – protokol 2

Referenční kodeky: `protocol.py` (MicroPython/CPython) a `protocol.js`
(prohlížeč). Periodický runtime je v `periodic_runtime.py`. Řízení fyzických bufferů a
neblokující adaptéry jsou předmětem milníku 3. Verze 2 nahrazuje desetinné
formátování floatů přesnými bajty a číselné hodnoty snímku balí společně.
Verze 1 byla pouze experimentální; rozdílné verze se odmítnou při handshake.

## Jeden formát rámce

```text
~<příkaz><obsah>*<CRC8>\n
```

Všechny bajty jsou ASCII. CRC tvoří dvě velké hexadecimální číslice;
CRC-8, polynom `07`, počáteční hodnota `00`, bez reflexe a závěrečného XOR.
Počítá se přes příkaz a obsah. Kontrolní vektor `123456789` má CRC `F4`.
Přijímač připouští také CRLF, protože skutečný USB výstup C3 takto upravuje
LF. Žádné řídicí znaky REPL se neposílají uvnitř obsahu.

| Směr | Obsah rámce bez obálky | Význam |
| --- | --- | --- |
| IDE → MCU | `H02ssssssss` | Verze 02 a identifikátor schématu |
| MCU → IDE | `h02sssssssstttttttt` | Potvrzení připojení nebo zápisu; další ticket |
| IDE → MCU | `=ttttttttii:hodnota` | Zapsat jeden bod, index od nuly |
| MCU → IDE | `!tttttttt:cisla,text0,text1` | Periodický snímek; ticket platný v okamžiku přípravy |
| MCU → IDE | `-ttttttttX` | Chyba s jednopísmenným kódem |

`s` a `t` představují osm velkých hexadecimálních číslic, index `ii` dvě.
Názvy bodů, typy, směry a nastavení widgetů se nepřenášejí při každé obnově.
Existují v konfiguraci na obou stranách. Schéma má nový 32bitový identifikátor
při změně pořadí, vazby proměnných, typu, směru nebo povolených mezí.
Pouhá změna vzhledu schéma nemění. Export identifikátor zachovává.

Skutečný dotaz má **14 B**, zápis **17 B + hodnota**, snímek
**15 B + délky polí + počet čárek**. Deset float32 bez dalších bodů zabere
71 B (40 číselných bajtů, 56 B Base64, 15 B obálka). Příklad:

```text
~=1234567800:42*17
```

## Hodnoty

| Typ v konfiguraci | Zápis na drátu |
| --- | --- |
| `i` | Celé číslo −2147483648 až 2147483647, desítkově |
| `f` | IEEE-754 little-endian, Base64 bez koncového `=`: float32 má 6 znaků, float64 má 11 |
| `b` | Přesně `0` nebo `1` |
| `s` | Kanonické Base64 z UTF-8; prázdný text má prázdné pole |

Čísla nemají mezery ani počáteční plus. Celá čísla nemají nadbytečné úvodní
nuly. Uvedené zápisy hodnot platí pro jednotlivé zápisy `=`. `NaN` a
nekonečna jsou nepřípustné. Přijímač floatu rozpozná šířku podle délky.
Přesnost závisí na nativním floatu daného firmwaru; C3 v tomto měření používá
nižší přesnost než JavaScript. Přijetí neznamená zachování přesnosti nad
možnosti MCU. Rozsahové a widgetové limity patří do konfigurace.

Text má nejvýše 64 Unicode skalárních hodnot, tedy nejvýše 256 B UTF-8 a
344 B Base64. Neplatné UTF-8, náhradní surrogate znaky a nekanonické Base64
se odmítají. Text tím může obsahovat i čárky, hvězdičky nebo nové řádky bez
dalšího escapování. Běžné krátké texty jsou výrazně menší.

Formát připouští nejvýše 32 bodů; cílový dashboard má 5–15. Absolutní
syntaktický strop 11054 B není doporučená velikost MCU bufferu. Buffery se
dimenzují podle skutečných typů. Číselný blok snímku obsahuje všechny
netextové body v pořadí konfigurace: `i` jako signed int32 (4 B), `b` jako
0/1 (1 B) a `f` jako nativní float32/64 (4/8 B), vše little-endian bez
zarovnání. Celý blok se jedním voláním zabalí a zakóduje do kanonického
Base64 včetně paddingu. Za ním následují samostatná Base64 pole textů
v pořadí konfigurace. Pokud nejsou žádná čísla, číselné pole se vynechá.

Přijímač odvodí šířku floatů z délky dekódovaného číselného bloku; ve snímku
mají všechny floaty stejnou šířku. Pro `ni` celých čísel, `nf` floatů a `nb`
booleanů je velikost bloku `B = 4*ni + 8*nf + nb` při rezervaci na float64.
Pole Base64 zabere `4*ceil(B/3)` bajtů; přičtou se texty (nejvýše 344 B
každý), čárky mezi přítomnými poli a 15 B obálky snímku.
Přijímací buffer MCU potřebuje pouze největší povolený příkaz, nikoli celý
odchozí snímek. Referenční `Decoder(limit)` přijímá explicitní kapacitu.
Pro jednotlivé příkazy platí maxima hodnot `i=11`, `f=11`, `b=1`, `s=344`.

## Potvrzení a opakování

Runtime při novém spuštění vytvoří čerstvý náhodný 32bitový ticket. IDE ho
získá příkazem H. Každý přijatý zápis spotřebuje ticket; další je
o jednu větší modulo 2³². Úspěšný zápis potvrzuje rámec `h` s dalším ticketem.
Periodické snímky ticket nespotřebovávají a nepotvrzují jednotlivé zápisy.
IDE má vždy jen jeden nepotvrzený zápis.
Timeout opakuje **přesně původní požadavek se stejným ticketem**.

MCU drží poslední požadavek a hotovou odpověď. Shodné opakování vrátí
uloženou odpověď bez dalšího zápisu. Stejný ticket s jiným obsahem se odmítne.
To chrání tlačítko: když program mezitím vynuluje příznak akce, ztracené
potvrzení a následný retry ho znovu nenastaví. Odpověď na zápis potvrzuje
použití hodnoty, nikoli dokončení akce v programu.

Handshake H neruší uloženou odpověď. Neodpovídající verze/schéma zakáže
datové požadavky do správného H. Restart vytvoří nový ticket; IDE při stopu,
restartu nebo novém spojení zahodí staré čekající změny a obnoví handshake.
32bitová náhodná hodnota omezuje náhodnou záměnu relací, není autentizací.

| Kód | Význam | Spotřebuje očekávaný ticket |
| --- | --- | --- |
| V | Jiná verze při H | Ne |
| C | Jiné schéma / chybí platný handshake | Ne |
| Q | Neočekávaný ticket | Ne |
| D | Změněný obsah opakovaného ticketu | Ne |
| P | Neplatný tvar požadavku | Ano |
| I | Neexistující index | Ano |
| R | Bod není zapisovatelný | Ano |
| T | Neplatný typ/hodnota zápisu | Ano |

P/I/R/T se ukládají stejně jako úspěšná odpověď. Špatný CRC, neúplný rámec
nebo nečitelné číslo ticketu se zahodí bez odpovědi. Nová `~` vždy obnoví
čtení od začátku. Klient kontroluje ticket odpovědi a ignoruje staré odpovědi.

## Hranice runtime a transportu

Příchozí zápis se použije v místě vykonání dashboard bloku. Celý konzistentní
snímek včetně CRC vzniká v jednom průchodu, když uplyne perioda a předchozí
TX skončil. Příjem zprávy a příprava snímku se nesčítají v témže průchodu;
při příjmu se snímek krátce odloží a potom zachytí čerstvé hodnoty najednou.
Přenos hotového snímku se smí
rozdělit na malé dávky; příprava hodnot se mezi průchody nerozděluje.
Python kodek vrací `bytearray`: vlastník ji po dobu odesílání a opakování
nesmí měnit. Při obsazeném TX nevzniká fronta dalších snímků.

Periodu 100/250/500/1000 ms má runtime v konfiguraci a hlídá ji hodinami MCU.
Klient pouze přijímá telemetrii a odesílá změny. Mezi obnovami MCU krátce
obslouží příjem a rozpracovaný TX. Žádné čekání na nový požadavek ani potvrzení.
Nevyhovující aplikační hodnoty snímek vynechají a zvýší čítač chyb; již
přijatý platný zápis tím není odvolán. `ReferenceDevice` a helper `read()`
zůstávají testovacím modelem původní transakční varianty; periodický runtime
dotazy `?` nepoužívá ani nevyžaduje.
Samotné `stdout.write` však nezaručuje neblokující chování. USB, BLE a
WebREPL potřebují adaptéry se zjištěnou kapacitou, omezenými dávkami a
zpětným tlakem. Ani jediný dlouhý příkaz se nesmí bez kontroly vejít do
menšího vstupního ringbufferu. Toto uzavírá až fyzický transportní milník.

Referenční dekodér není směrovač terminálu. Integrace musí obyčejné výpisy
předat terminálu, protokolové rámce klientovi a zachovat Ctrl+C i existující
přenos souborů. Poškozená zpráva nesmí spustit Python: protokol nepoužívá
`eval` ani příkazy REPL k jednotlivým změnám hodnot.
