# Tesztek

Szimulált Vgate IOS-Vlink (ELM327 BLE) + EA288 motorvezérlő a böngészőben (`mock.js`), Playwright-tal futtatva (`run.js`).

```bash
npm --prefix test i -D playwright                      # egyszer (a test/node_modules a .gitignore-ban van)
test/node_modules/.bin/playwright install chromium webkit
node test/run.js            # Chromium
node test/run.js webkit     # WebKit – a Bluefy (iOS WKWebView) motorjához közelebb
node test/run.js all        # mindkettő (~4 perc)
```

## Mit szimulál a mock

- Web Bluetooth: `e7810a71…` szolgáltatás, `bef8d6c9…` karakterisztika (write + notify), 20 bájtos értesítések,
  `optionalServices` nélkül SecurityError, `requestDevice` csak felhasználói gesztusból.
- ELM327: AT-parancsok, visszhang/szóköz/sorvég állapot, többkeretes (`0:`, `1:`) válaszok.
- Motorvezérlő: Mode 01 PID-ek bitmaszkokkal (0100…01A0), 03/07/0A hibakódok (P0673, P0401), 0902 alvázszám (hamis),
  UDS 22 DID-ek (EU6: 208x/207D/406C, vagy `family:'eu5'`: 114F/114E/1156/115E/178C), 7F 22 78 egyszer, 1902FF (VAG, 3 bájtos DTC),
  két „ismeretlen” DID a keresőhöz (20A1 = DPF felület k10, 20B4 = nyomáskülönbség s16); `dp14f5:'ext'` esetén a 14F5 (Δp) csak 1003 után válaszol
  (alapban 7F 22 31), a munkamenet 5 s kérés nélkül visszaesik alapba; `no7A` = nincs OBD 7A (mint a valódi autón).
- Időzítés a `requestDevice`-tól: regen 10–22 s között, utána a km-számláló nullázódik.
- Hibák: kapcsolatvesztés (`__mock.drop()`), Bluefy-szerű számkódos írási hiba (`__mock.failWrites(ms)`), GATT NetworkError,
  üzenet nélküli hiba, motorleállás regen közben, kitöltő bájtok a többkeretes válaszban.
- Minden kimenő parancsot naplóz (`__mock.cmds`); a tiltott szolgáltatásokat (04, 14, 2E, 31, 2F, 27, 11, 1002 …) **nem hajtja végre**, hanem `__mock.forbidden`-be rögzíti.

## Forgatókönyvek

1. Fő folyamat: csatlakozás, DID-próbálás, élő értékek, regen-felismerés és napló, újraszámolás a mintákból, hibakódok, CSV- és JSON-export, DID-kereső, Konzol és parancs-engedélyezőlista (tiltott parancs nem mehet ki), BLE-írási hiba utáni helyreállás, bontás.
2. Régi (EU5) DID-család: tartalék DID-ek, hőmérséklet-alapú felismerés.
3. Kapcsolatvesztés regen közben: újracsatlakozás, ugyanaz a regen folytatódik.
4. Motorleállás regen közben: „megszakadt”.
5. Csatlakozási hibák: érthető hibasor, nincs „undefined”.
6. Kitöltő bájtok: a többkeretes válaszok a hossz-fejléc szerint vágódnak (VAG DTC, OBD 7A, parseHex-egységpróbák a valódi IOS-Vlink 0x55-ös kitöltésével).
7. Nyomáskülönbség: 14F5 kiterjesztett munkamenetből, térfogatáram és ellenállás, regen alatt visszalépés alapba (1001) és se 1003, se 14F5, regen után újra belépés, álló motoros offset.
8. Munkamenet-vesztés: BLE-szakadás és iOS-felfüggesztés után a kiterjesztett munkamenet és a Δp helyreáll; szakadás közben indult vagy csatlakozáskor már futó regen alatt nem megy ki 1003.
9. Teljes átvilágítás: OBD- és DID-értékek, hihetetlen és hiányzó válasz, más vezérlők (csak 22-es olvasás), mozgó autó, szakadás / felfüggesztés idegen címen (a motorvezérlő címe visszaáll), regen közben nincs 1003 és címváltás.
10. Néma autó (`__mock.canError`): CAN ERROR-nál a DID-hozzárendelés megmarad, gyújtás után magától folytatja, az export jelzi; regen közben csak 13,2 V alatt számít motorleállásnak.
11. Késve befutó válasz (`__mock.slowNext`): nem csúsznak el a válaszok, nincs fölösleges ATZ.
12. Állapotgép valós lefutásokkal: felfűtés, kiégés, késői nullázódás, adathézagban történt nullázódás, túl hosszú és elfogyott korom mellett tovább futó regenerálás; az olajszint-érzékelő nem minősít. v13: kimaradt regen a km-számlálóból, visszaszámolt időtartam, forró/lehűlt alapjárat, pálca és olajcsere.
13. Esedékes regen (`soot0`) és korábban megbukott, most nem aktív teszt (`glowPast`).

Telepített böngésző útvonala megadható: `PW_EXECUTABLE=/út/chrome-headless-shell node test/run.js`.

Külön is futtathatók, párhuzamosan: `node test/run.js webkit nyomas,munkamenet` (nevek: fo, eu5, megszakadas, motorleallas, hibak, kitoltes, nyomas, munkamenet, regenSzakadasban, regenCsatlakozaskor, atvilagitas, atvilagitasHibak, atvilagitasRegen, nema, kesoValasz, allapotgep, esedekes).

A ⚠ figyelmeztetések ismert kockázatok, nem buktatják a tesztet. Képernyőképeket (`shot-*.png`) és exportokat (`*.csv`, `*.json`) ír a `test/` mappába – ezeket a `.gitignore` kizárja, ne commitold.
