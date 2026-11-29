# Samostatný dashboard

Vstupní stránka je `/esp_ide_v2/dashboard.html`, lokálně
<http://127.0.0.1/esp_ide_v2/dashboard.html>. Načítá jen malý hostitel,
sdílené drivery a `dashboard_panel.html`. Blockly ani hlavní editor se nenačítají.

## Použití

1. V ESP IDE vytvoř dashboard, připoj vstupy bloku, v režimu Upravit zapni
   **Uložit pro samostatné HMI**, ulož a spusť projekt na desce.
   Aktuální IDE spolu s programem uloží konfigurace dashboardů. Jediná knihovna
   `espide_dashboard.py` musí být ve firmware nebo ručně nahraná v `/lib`.
2. Uvolni připojení v IDE a otevři samostatnou stránku. Vyber USB, Bluetooth
   nebo WebREPL a klikni na připojení. Pro WebREPL zadej adresu a heslo.
3. HMI načte seznam ze zařízení a zobrazí první dashboard. Pokud je jich více,
   přepínej je výběrem v horní liště. Tlačítko „Načíst z desky“ seznam obnoví.
4. Pro zařízení bez automatického načtení použij „Otevřít soubor“ a export
   `.espdash.json` z IDE. Soubor bez platné identity programu lze zobrazit,
   ale nelze podle něj navázat ovládací relaci.

HMI pracuje s již běžícím programem. Nemá tlačítka pro jeho spuštění,
zastavení ani nahrávání. Odpojení panelu pozastaví telemetrii, odpojení
desky zavře transport. Připojení v HMI nepoužívá příkazy REPL ani Ctrl+C/B.
Transport a zařízení nesmějí současně vlastnit dva editory či monitory.
Chování konkrétního USB zařízení při otevření portu je nutné fyzicky ověřit.

Rozložení a datové body se v této etapě upravují v ESP IDE. HMI umožňuje
ovládat hodnoty widgetů, přepínat světlo/tmu a češtinu, angličtinu, němčinu
či španělštinu. Export zachovává identitu programu pro pozdější opětovné použití.
Heslo WebREPL se neposílá do žádné služby ani neukládá do konfigurace.

## Společné soubory

- `js/dashboard_hmi.js`: samostatný hostitel; přes malou sadu API předá panelu
  konfiguraci, připojení, překlady a dostupné akce.
- `js/dashboard_panel.*`, `dashboard_model.js`, `dashboard_history.js`,
  `dashboard_controls.js`, `dashboard_session.js`, `dashboard_files.js`
  a protokol jsou stejné jako v IDE. Žádné kopie widgetů.
- `js/repl_web_*.js`: stejné drivery. Volba `connect({passive:true})` přeskočí
  přípravu REPL; u BLE také zjišťování schopností přenosu souborů. Výchozí
  volání bez této volby zachovává původní chování IDE.
- `css/ui_theme_tokens.css`: společný zdroj barev pro IDE i HMI, vyjmutý
  z původního stylu hlavní stránky.

Zdroj i distribuce zůstávají ve stejném repozitáři. Samostatná stránka
zatím používá stejnou instalaci webových souborů. Přenosný distribuční ZIP
a samostatná instalace/offline ověření jsou další etapa.

## Ověření této etapy

- Lokální baseline IDE, překlady, původní driverové a dashboardové kontroly prošly.
- Mock testy pasivního USB/BLE/WebREPL ověřují připojení bez řídicích znaků
  pro přerušení programu; WebREPL odesílá jen potřebné přihlášení.
- Skutečný prohlížeč a skutečný WebSocket driver proti lokálnímu modelu
  používajícímu Python knihovnu: stažení konfigurace, dva dashboardy,
  čtení a zápis z posuvníku, graf, číselný displej, jazyk a změna tématu prošly.
- Fyzická deska, skutečné USB/BLE/WebREPL a offline režim ověřeny nejsou.
