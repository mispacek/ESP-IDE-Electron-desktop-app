# Výchozí měření ESP32-C3 přes USB

Milník 1: fyzické měření bez knihovny dashboardu a bez jejího datového přenosu.
Proběhlo 2026-10-23 mezi 12:59 a 13:03 CEST (UTC+02:00).
Krátký předběžný smoke test v 12:58 sloužil k ověření spuštění.

## Prostředí a reprodukovatelnost

- Uživatel připojil ESP32-C3 na COM15 místo původně plánovaného ESP32-S3.
- MicroPython 1.29.0, build ESP32_GENERIC_C3, `4de8506787 on 2026-10-21`.
  Přesný distribuční původ obrazu firmwaru nebyl nezávisle ověřen.
- CPU 160 MHz, USB VID:PID `303A:1001`, nativní USB Serial/JTAG,
  identifikátor `AC:A7:04:AF:C3:60`. Nešlo o test USB-UART převodníku.
- BLE rádio bylo při identifikaci aktivní, Wi-Fi STA/AP vypnutá. Aktivní
  rádio neznamená, že byl dashboard nebo test připojený přes BLE.
- Host: Windows, pyserial 3.5, 115 200 baud, DTR/RTS vypnuté.
- Pro spojení byl použit existující hostitelský `Board` z
  `BLE_new_driver/tests/hardware_support.py`: raw REPL a dávkování vstupu.
  Jeho souborové a resetovací funkce nebyly použity.
- [`baseline.py`](../../baseline.py) byl vložen pomocí `exec` do izolovaného
  `__espide_dashboard_bench_ns` v RAM s `__name__='dashboard_baseline'`.
  Potom se nastavily `SAMPLES=6000`, `WARMUP_SAMPLES=200`, `PERIOD_US=5000`
  a střídavě `WORKLOAD='idle'` / `'pid'`. Každý běh zavolal `run()`.
- Pořadí: idle-1, pid-1, idle-2, pid-2, idle-3, pid-3.
- SHA-256 zdrojového souboru:
  `c853dd99cbc43f34d4f9a4bf1e011ce400fe758eaaef39e2141b342ee05afc5e`.
- Během měřené smyčky nebyly výpisy. Report se přenášel až po měření.
  Na desku nebyly zapisovány soubory ani nový firmware. Deska nebyla
  softwarově resetována; původní běžící program byl při připojení přerušen.
- Po měření byl testovací namespace odstraněn. Nové připojení potvrdilo
  jeho nepřítomnost a návrat do friendly REPL; COM15 byl následně zavřen.

## Výsledky

Všechny časy jsou v mikrosekundách. Každý plný běh dokončil všech 6 000
průchodů bez přerušení; má 5 999 intervalů mezi začátky.

| Běh | Práce průměr | Práce maximum | Busy průměr | Busy maximum | Interval min–max | Zmeškané termíny / vynechané sloty |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [idle-1](idle-1.txt) | 8,23 | 30 | 338,97 | 865 | 4 715–5 275 | 0 / 0 |
| [idle-2](idle-2.txt) | 8,21 | 32 | 337,85 | 947 | 4 786–5 226 | 0 / 0 |
| [idle-3](idle-3.txt) | 8,36 | 43 | 338,52 | 903 | 4 692–5 315 | 0 / 0 |
| [pid-1](pid-1.txt) | 78,06 | 2 263 | 462,05 | 2 893 | 4 967–5 041 | 0 / 0 |
| [pid-2](pid-2.txt) | 78,08 | 2 664 | 458,50 | 3 317 | 4 974–5 026 | 0 / 0 |
| [pid-3](pid-3.txt) | 79,38 | 2 210 | 458,72 | 2 735 | 4 832–5 157 | 0 / 0 |

`work_us` měří pracovní část a její odečty hodin. `busy_us` navíc obsahuje
většinu evidence statistik; nezahrnuje vlastní zápis do busy histogramu a
závěrečný plánovací kód. Oproti tomu čítač zmeškaných termínů kontroluje
dokončení až po evidenci histogramů. Pro srovnávání jsou nutné stejné
hodiny, čekání, instrumentace a způsob spuštění.

Histogramový p99 práce byl nejvýše 25 us pro všechny idle běhy a 200,
200, 500 us pro jednotlivé PID běhy. Jde o horní hranice intervalů,
nikoliv o přesné percentily. P99 `busy_us` byl v každém běhu nejvýše
1 000 us. Jednotlivé špičky jsou podstatně vyšší než průměr; jejich
konkrétní příčina nebyla tímto měřením určena.

| Běh | Volná RAM před měřením | Volná RAM po závěrečném GC |
| --- | ---: | ---: |
| idle-1 | 107 008 B | 107 008 B |
| idle-2 | 106 960 B | 106 960 B |
| idle-3 | 106 960 B | 106 960 B |
| pid-1 | 106 848 B | 106 848 B |
| pid-2 | 106 848 B | 106 848 B |
| pid-3 | 106 848 B | 106 848 B |

RAM se po GC vrátila na hodnotu před každým jednotlivým během. Tento
údaj není špičková spotřeba a není důkazem paměťových nároků budoucího
dashboardu. Paměť samotného měřicího programu je již alokována před
hodnotou `ram_before`.

## Závěr a hranice důkazu

Výchozí fyzické měření pro první dostupnou desku splňuje milník 1:
šest úplných opakování, souhrn časování, RAM a konkrétní prostředí.
Průměrný interval byl v reportech 5 000,00 us, ale jednotlivé začátky
kolísaly. Absence zmeškaného termínu proto neznamená přesně 5ms rozestupy.

Z těchto výsledků nelze potvrdit režii dashboardu, neblokující odesílání,
latenci příkazů, skutečný PID regulátor, přenos BLE/WebREPL ani jinou desku.
Obdobné měření přes IDE může mít jinou RAM; tato série používala přímý
raw REPL klient. Časový rozpočet pro skutečnou aplikaci se musí odvodit
z jejího vlastního kontrolního běhu.

## Podklady

- [Kontext, firmware, rádio a hash zdroje](context.txt)
- [Předběžný 100průchodový smoke test](smoke.txt)
- [Ověření odstranění namespace a obnovení REPL](cleanup.txt)
- Šest jednotlivých reportů je odkazováno v tabulce výsledků. Jsou to
  skutečně přijaté textové výstupy, pouze se sjednocenými konci řádků.
