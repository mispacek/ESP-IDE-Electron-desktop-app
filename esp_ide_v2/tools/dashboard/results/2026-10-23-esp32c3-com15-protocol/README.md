# Milník 2 – ESP32-C3, COM15

MicroPython 1.29.0, ESP32_GENERIC_C3, 160 MHz, nativní USB Serial/JTAG.
Kodek i kontrolní program byly vloženy pouze do RAM přes raw REPL. Nebyl
změněn firmware, soubory ani GPIO. Přesné hashe jsou v `context.txt`.

`device-checks.txt` potvrzuje společné Python/JS vektory, všechny čtyři typy,
Unicode, poškozené vstupy, fragmentaci, opakovaný zápis po vynulování akce
programem a odmítnutí ticketu z jiného běhu. Scénář má 15 bodů: 10 floatů,
3 celá čísla, boolean a text 64 čtyřbajtových znaků. Snímek měl 430 B,
dekodér kapacitu 647 B. Není to měření režie průběžného přenosu při PID.

`wire-stdout.txt` zachycuje skutečné USB bajty: LF se změnilo na CRLF.
Oba kodeky tento tvar přijímají. `cleanup.txt` potvrzuje odstranění
testovacího namespace a návrat do friendly REPL; port byl uvolněn.

Předchozí záměrně krajní případ 32 maximálních Unicode textů narazil na
souvislou alokaci přibližně 11 kB. První diagnostika zůstává zachována v
`failed-reference-copy.txt`. Kodek nyní nevytváří druhou úplnou kopii TX.
Na MCU se použijí buffery podle konfigurace. Úspěšný smíšený scénář
nepotvrzuje dostupnost maximálního 11kB bufferu na této desce.

Ověřen byl kodek na skutečném MCU a USB výstup, nikoli živý dashboard,
neblokující obousměrný provoz, BLE, WebREPL ani ostatní procesory.
