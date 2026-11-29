# DPF Figyelő

Webapp VAG 2.0 TDI (EA288) dízelek részecskeszűrőjének figyelésére ELM327 BLE adapterrel (pl. Vgate IOS-Vlink).

Megnyitás iPhone-on a Bluefy böngészőben (a Safari nem támogatja a Web Bluetooth-t): https://valace.github.io/dpf-figyelo/

Funkciók: élő korom (számított/mért), hamu, km/idő az utolsó regenerálás óta, hőmérsékletek, fordulat; regenerálás-napló automatikus felismeréssel; CSV-export; hang- és beszédriasztás; DID-kereső ismeretlen mérőértékekhez.

A DID-ek közösségi forrásokból származnak (t6forum.com, tx-board.de, tdiclub), nem gyári dokumentációból. Az app csak olvasó lekérdezéseket küld (UDS 0x22, OBD 0x01).
