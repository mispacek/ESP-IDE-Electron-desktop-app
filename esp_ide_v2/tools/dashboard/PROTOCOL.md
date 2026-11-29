# Dashboard – jednoduchý protokol 3

Aktuální knihovna: [lib/espide_dashboard.py](lib/espide_dashboard.py).
Prohlížeč: [dashboard_protocol.js](../../js/dashboard_protocol.js). Hostitelské Python pomůcky:
[debug_protocol.py](debug_protocol.py). Starý prototyp s CRC je zachovaný
v [PROTOCOL-V2.md](PROTOCOL-V2.md), `protocol.py` a `protocol.js`.
S aktuální knihovnou se nekombinuje.

## Rámec

```text
<debX>obsah<end>
```

`X` je jeden znak operace. Žádné CRC, JSON, délka ani povinný konec řádku.
Přijímač hledá značky; další hlavička zahodí nedokončený předchozí rámec.
Paměť příjmu má limit. Běžný výpis mimo rámce se ignoruje. Při proložení
výpisu dovnitř přenosu se snímek může zahodit; další snímek přijde automaticky.
Bez CRC se nezjistí poškození, které stále tvoří platnou hodnotu.

Datový obsah zachovává kompaktní rozložení předchozí verze. Obsahuje pouze
tisknutelné ASCII; text je UTF-8 v Base64, takže ani text `<end>` nemůže
ukončit rámec. Názvy a konfigurace bodů se během obnovy neposílají.

| Operace | Obsah | Význam |
| --- | --- | --- |
| `H` IDE → MCU | `03ssssssss` | Verze a identifikátor konfigurace |
| `H` IDE → MCU | prázdný obsah | Pozastavit snímky bez přerušení programu; vrací `h` |
| `h` MCU → IDE | `03sssssssstttttttt` | Potvrzení spojení nebo zápisu, další ID |
| `=` IDE → MCU | `ttttttttii:hodnota` | Zápis bodu s indexem od nuly |
| `!` MCU → IDE | `tttttttt:cisla,text0,text1` | Periodický snímek všech bodů |
| `-` MCU → IDE | `ttttttttX` | Odmítnutí zápisu |

`s`, `t` jsou osm velkých hexadecimálních číslic, index `ii` dvě.
Připojení se ověří jednou pomocí `H`. Pak deska snímky posílá sama,
klient neposílá žádné požadavky na čtení. Obnovu určuje program.

## Hodnoty

- `i`: int32. V zápisu desetinný text, ve snímku čtyři bajty little-endian.
- `f`: konečný float. Ve snímku nativní čtyři nebo osm bajtů little-endian;
  klient velikost pozná z délky číselného pole. Zápis používá Base64 těchto
  bajtů bez výplně, přijímač přijímá obě přesnosti.
- `b`: boolean. Zápis `0`/`1`, ve snímku jeden bajt.
- `s`: nejvýše 64 Unicode znaků / 256 UTF-8 bajtů, samostatně v Base64.

Čísla jsou v jednom společném binárním poli v pořadí bodů, zakódovaném
jedním Base64. Následují textová pole oddělená čárkou v pořadí textových
bodů. Když nejsou žádná čísla, začíná se prvním textovým polem.
Pět float32 má dohromady **48 bajtů včetně obou značek a ID**.

## Potvrzení zápisu

Počáteční ID je náhodné pro každou instanci. Úspěšný zápis ID zvýší a vrátí
`h`. Přesná kopie posledního přijatého zápisu vrátí potvrzení znovu,
hodnotu znovu nenastaví. Program tedy může příznak akce resetovat na nulu.
Starší zápis nebo stejné ID s jiným obsahem se odmítne. Klient má vždy
nejvýše jeden nepotvrzený zápis; při timeoutu zopakuje tentýž rámec.

Chyba ID nespotřebuje. Kódy: `C` konfigurace/spojení, `Q` nesprávné ID,
`I` index, `R` pouze pro čtení, `T` hodnota nebo typ. Neplatný tvar se
ignoruje, knihovna nepoužívá `eval`.

## Obsluha

Celý snímek se odebere a připraví v jediném `update()`. Hotový rámec je
neměnný do dokončení přenosu, nevzniká fronta starých snímků.
Jedno volání zpracuje maximálně dva vstupní bajty a nabídne maximálně
32 bajtů výstupu. Klient dlouhé zápisy dávkuje po dvou bajtech / 5 ms,
aby při 5ms pracovní smyčce nepřeplnil malé vstupní buffery REPL.

Adaptér nesmí čekat na volná data ani místo. Výchozí `Stdio` používá
`poll(0)`/`ipoll(0)` nad existujícím REPL. Samotné `POLLOUT` není zárukou
neblokujícího zápisu na všech firmwarech; fyzická ověření zůstávají
samostatná pro USB, BLE, WebREPL a jednotlivé desky.

## Více panelů na jednom REPLu

Pole `ssssssss` zahrnuje identitu Blockly bloku i konfigurace. `H` vybere
právě jeden panel ze společného správce `Bus`; další identifikátor se
do snímků ani zápisů nepřidává. Každé nové připojení/přepnutí dostane nový
ticket; opakované `H` téže otevřené relace zachová ticket pro bezpečný retry.
Editor přijímá snímky až po odpovídajícím `h` a jen se současným ticketem.
Při přepnutí správce nejdříve dokončí rozpracovaný rámec, pak odešle
potvrzení nového výběru. Prázdné `H` pozastaví aktuální panel.

Potvrzený zápis může čekat na vykonání svého bloku; neznamená dokončení
akce programu. Čeká nejvýše poslední hodnota každého bodu. Nové snímky
vznikají pouze v místě aktivního bloku, nikdy z výchozích hodnot registrace.
