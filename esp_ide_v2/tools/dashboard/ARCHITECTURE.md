# Jeden dashboard pro ESP IDE i samostatné HMI

Stav návrhu: 24. 10. 2026. Export/import a volitelná historie jsou hotové.
Ukládání konfigurací do zařízení při spuštění a klient pro jejich stažení
popisuje [FILES.md](FILES.md). První samostatné HMI se společným panelem
je hotové; použití a hranice ověření jsou v [HMI.md](HMI.md).

## Společný zdroj

Obě varianty budou ve stejném repozitáři a budou importovat stejné soubory.
Samostatná stránka dostane pouze vlastní vstupní HTML a adaptér prostředí.
Případný distribuční ZIP se sestaví z těchto zdrojů; nebude další ručně
udržovanou kopií dashboardu.

| Součást | Odpovědnost |
| --- | --- |
| `js/dashboard_model.js` | Validace konfigurace, identita protokolu, formát souboru |
| `js/dashboard_history.js` | Omezená historie signálů bez závislosti na DOM |
| `js/dashboard_controls.js` | Pravidla číselných ovládacích prvků |
| `js/dashboard_panel.js` a `.css` | Společný editor, widgety a vykreslení |
| `js/dashboard_session.js` | Relace, příkazy a obsluha protokolu |
| `js/dashboard_protocol.js` | Společné kódování přenosu |
| `js/dashboard_host.js` | Adaptér ESP IDE: Blockly, uložení a spuštění projektu |
| `js/dashboard_repl.js` | Převzetí existujícího připojení v ESP IDE |

## Nejbližší refaktor: adaptér prostředí

Panel dnes čte API a vzhled z nadřazeného okna. Tyto vazby se soustředí do
jednoho adaptéru: načtení/uložení konfigurace, překlady, téma a jeho změny,
připojení a dostupné akce okna. Blockly zůstane výhradně v adaptéru IDE.
Společný panel nebude rozhodovat podle názvu aplikace, ale podle schopností
adaptéru, například možnosti spustit projekt nebo přepnout plovoucí okno.
Samostatná stránka dostane vlastní zdroj tématu; nebude napodobovat rodičovské
okno ani sledovat styl, který sama přepisuje.

Protokolová relace už používá rozhraní
`acquire({onData, onLost, onStop}) -> {send, release}`. IDE si přes něj
pronajímá stávající driver. Samostatný adaptér bude vlastníkem připojení
USB/BLE/WebREPL a poskytne stejné rozhraní. Ovládání připojení se oddělí od
kreslení widgetů. Jeden port či proud dat bude mít vždy jediného vlastníka;
ukončení relace musí počkat na dokončení uvolnění připojení.

Samostatné HMI se nejprve připojí k programu, který už na desce běží.
Nepotřebuje Blockly ani nahrávání projektu. Knihovna zařízení a přenosový
protokol zůstávají společné. Podporu konkrétního transportu a prohlížeče
potvrdí až skutečné ověření na cílové platformě.

## Přenosný soubor a identita programu

Soubor `.espdash.json` má obálku `format: espide-dashboard`, `version: 1`,
konfiguraci `dashboard` ve verzi 2 a volitelné
`wire: {protocol, schema}`. Obsahuje pořadí a typy datových bodů, widgety,
rozložení, periodu a délku historie. Historická naměřená data se neexportují.
JSON slouží pouze pro soubor v počítači; přenos do procesoru se nemění.

Identitu `schema` nelze později odvodit jen z názvů signálů. Dnešní výpočet
zahrnuje vazby programu a při více dashboardech také identitu bloku.
Export proto ukládá přesnou identitu vypočtenou hostitelem. Budoucí HMI ji
použije při navázání relace s odpovídajícím programem a ověří kompatibilitu.
`wire: null` znamená návrh bez platného propojení, který ještě nelze přímo
použít k připojení HMI. Změna vazeb nebo složení dashboardů v programu může
vyžadovat nový export a nové spuštění programu.

Při importu do IDE se identita přepočítá podle skutečných vstupů bloku.
U shodných ID signálů zůstanou místní vazby zachované; nové signály je nutné
připojit. Cizí Blockly XML ani kód soubor nepřenáší. Import se nejprve
validuje a otevře jako návrh, který uživatel uloží nebo zruší.

## Historie

Každý graf určuje vlastní počet bodů 2–10 000, výchozí hodnota je 250.
Grafy stejného signálu sdílejí kruhový buffer podle nejvyššího požadovaného
počtu. Každý vykreslí vlastní poslední úsek; časová osa používá skutečné
časy příjmu. Historie je pouze v paměti prohlížeče a nepřežije nové načtení.
Delší historie nezvyšuje počet přenášených vzorků ani paměť na zařízení.

## Samostatně ověřitelné další kroky

První samostatný hostitel se společným panelem a pasivními drivery je nyní
implementovaný a ověřený proti lokálnímu modelu zařízení. Z následujícího
původního plánu zbývá hlavně fyzické ověření třetího bodu a distribuce ve čtvrtém.

1. Vyjmout adaptér prostředí a ověřit stejné chování uvnitř ESP IDE.
2. Přidat samostatnou vstupní stránku s načtením souboru a simulovaným
   transportem. Musí použít stejné widgety, historii, editor a relaci.
3. Zapojit transportní adaptéry postupně USB, BLE a WebREPL. Ověřit
   připojení, zápis, odpojení a znovupřipojení na skutečných deskách včetně
   více dashboardů a dlouhých prodlev mezi daty.
4. Ze společných zdrojů generovat distribuční balíček s potřebnými překlady,
   tématy a závislostmi. Ověřit první spuštění, aktualizaci, offline režim
   a malé displeje. Obě varianty budou mít stejnou verzi zdrojů.

Nové typy widgetů a opravy se budou nadále dělat jen jednou ve společném
panelu. Samostatné zůstanou pouze funkce prostředí: práce s projektem v IDE
a výběr připojení či lokálního souboru v HMI.
