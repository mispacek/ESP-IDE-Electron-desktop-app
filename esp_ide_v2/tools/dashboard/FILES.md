# Volitelné uložení konfigurací do zařízení

Od verze IDE 2.1.66 je ukládání do desky **výchozně vypnuté**, včetně
starších projektů. Dashboard uvnitř IDE má konfiguraci v projektu `.blk`
a nepotřebuje další soubor na zařízení. Nastavení zálohy projektu se nemění.

## Nastavení a nahrávání

V režimu Upravit je volba **Uložit pro samostatné HMI**. Platí pro právě
otevřený dashboard a uloží se do bloku společně s ostatním nastavením.

- Žádný dashboard není povolený: IDE nepřenáší žádnou konfiguraci HMI.
- Alespoň jeden je povolený: před nahráním programu se uloží jediný úsporný
  soubor `dashboard.json` se všemi povolenými neprázdnými dashboardy.
- Nepovolené dashboardy dál fungují v IDE. Do identity programu se započítávají
  všechny jeho dashboardy; výběr pro uložení jejich identitu nemění.
- Změna volby ani rozložení se do zařízení nepropíše samotným uložením editoru.
  Projekt je potřeba znovu spustit.
- Vypnutí ukládání automaticky nemaže dříve uložený `dashboard.json`.
  Případný starý soubor lze odstranit ve správci souborů. Když je povolený
  jiný dashboard, nový společný soubor zahrne už jen aktuálně povolené položky.

Knihovna je jediný soubor `lib/espide_dashboard.py`, určený pro firmware nebo
ruční nahrání do `/lib`. IDE ji nepřenáší ani nepřepisuje. Po ruční výměně
již načtené knihovny restartuj MicroPython.

## Obsah souboru

Obálka `format: espide-dashboards`, `version: 1` obsahuje pole `dashboards`.
Každá položka je běžný export `espide-dashboard` včetně konfigurace a přesné
identity `wire: {protocol, schema}`. Historická data, Blockly XML, program
ani přihlašovací údaje neobsahuje. Samostatný textový seznam odpadá.

Ruční import/export jednotlivého dashboardu `.espdash.json` zůstává zachovaný.
Volba ukládání je místní vlastnost projektu; import souboru ji sám nezapíná
ani nepřepisuje aktuální nastavení cílového bloku.

## Přenos

Původní zprávy hodnot a verze protokolu 3 se nemění. Obsluha konfigurace
nyní používá pouze jeden požadavek:

| Rámec | Význam |
| --- | --- |
| `<debC>Boooooooo<end>` | Část `dashboard.json` od bajtového offsetu v osmi velkých hexadecimálních číslicích |
| `<debc>Boooooooo:Dbase64<end>` | Nejvýše 64 bajtů souboru, kódovaných Base64 |
| `<debc>Boooooooo:E<end>` | Soubor chybí nebo požadavek není platný |

Poslední část obsahuje méně než 64 bajtů; přesný násobek 64 ukončí prázdná
část. Maximální délka je 1 MiB. Procesor JSON vůbec nezpracovává: otevře
pevný soubor, posune pozici, přečte nejvýše 64 bajtů a soubor zavře. Odpověď
má nejvýše 110 ASCII bajtů a odesílá se stávající cestou po nejvýše 32 bajtech
za průchod. Čtení souboru není tvrdě časově omezené; časování ověří fyzický test.

`DashboardFiles.list()` stáhne a ověří celý soubor jednou a sestaví seznam
v prohlížeči. `download(schema)` vybere položku z této paměťové kopie;
přepnutí dashboardu další konfiguraci nepřenáší. Nové načtení seznamu cache
obnoví. Transportní lease je vždy výhradní a uvolní se i při chybě.

## Přechod a ověření

Je potřeba aktualizovat HMI i sloučenou knihovnu společně. Staré rozšíření
pro `dashboard_index.txt` a `dashboard_XXXXXXXX.json` se už nepoužívá;
staré soubory se automaticky nemažou a nová knihovna je nečte.

Lokálně ověřeno vypnuté nastavení, výběr dashboardů do jediného souboru,
identita více dashboardů, XML roundtrip nastavení, fragmentace a Unicode,
stažení bez opakovaného přenosu při přepnutí, chybějící soubor a zachování
zápisů hodnot. Prohlížeč, desky a nasazení testuje uživatel ručně.
