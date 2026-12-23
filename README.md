# DPF Figyelő

Webapp VAG 2.0 TDI (EA288) dízelek részecskeszűrőjének figyelésére ELM327 BLE adapterrel (pl. Vgate IOS-Vlink).

Megnyitás iPhone-on a Bluefy böngészőben (a Safari nem támogatja a Web Bluetooth-t): https://valace.github.io/dpf-figyelo/

Funkciók: élő korom (számított/mért), hamu, km/idő az utolsó regenerálás óta, hőmérsékletek, fordulat; regenerálás-napló automatikus felismeréssel; CSV-export; hang- és beszédriasztás; DID-kereső ismeretlen mérőértékekhez.

A DID-ek közösségi forrásokból származnak (t6forum.com, tx-board.de, tdiclub), nem gyári dokumentációból. Az app csak olvasó lekérdezéseket küld (UDS 0x22, OBD 0x01).

Az **Állapot** fül a mért adatokból értékeli a szűrőt (hamu a határhoz képest, meleg alapjárati nyomáskülönbség, regenek közti táv, az ellenállás csökkenése a korom kiégésekor, érzékelő-nullpont), összeveti a tisztítás előtti és utáni értékeket, és szerviznek küldhető összefoglalót készít. A határok műhely- és fórumértékek, nem gyári előírások.
