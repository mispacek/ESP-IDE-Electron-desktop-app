# Automatické testy ESP IDE

Adresář `js/` v kořeni aplikace obsahuje provozní JavaScript. Automatické
Node.js testy jsou zde v `tests/js/`; podadresář `display_designer/` zachovává
členění grafického editoru. Soubory `.test.cjs` a `.test.js` nejsou potřeba
pro běh webu a nemusí se nahrávat na produkční hosting.

Z kořene repozitáře:

```powershell
powershell -ExecutionPolicy Bypass -File esp_ide_v2/tools/test-local-ai.ps1
node --test esp_ide_v2/tests/js/*.test.cjs esp_ide_v2/tests/js/*.test.js esp_ide_v2/tests/js/display_designer/*.test.cjs
```

Samostatný test například:

```powershell
node --test esp_ide_v2/tests/js/dashboard_host.test.cjs
```

Soubory testů obsahují pouze změny cest potřebné pro přesun. `sourceDir`
označuje adresář testovaného provozního kódu, nikoli adresář testu.
Další specializované testy zůstávají u příslušných vývojových nástrojů
v `tools/`; toto je společné místo pro testy přesunuté z provozního `js/`.
