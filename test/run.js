#!/usr/bin/env node
/* DPF Figyelő – végponttól végpontig teszt szimulált iOS-Vlink adapterrel (mock.js), Playwright-tal.
   Használat:  node test/run.js [chromium|webkit|all] [forgatókönyvek, pl. fo,eu5]      (alapértelmezés: chromium, mind)
   A WebKit a Bluefy (iOS WKWebView) motorjához áll közelebb.
   Képernyőképek: test/shot-*.png · letöltött exportok: test/<böngésző>-*.csv|json (a .gitignore kizárja őket). */
const path = require('path'), fs = require('fs'), http = require('http');
let pw;
try { pw = require('playwright'); }
catch { console.error('Hiányzik a Playwright. Telepítés:\n  npm --prefix test i -D playwright\n  test/node_modules/.bin/playwright install chromium webkit'); process.exit(2); }

const INDEX = path.resolve(__dirname, '../index.html');
const MOCK = fs.readFileSync(path.join(__dirname, 'mock.js'), 'utf8');
const OUT = __dirname;
const SVC = 'e7810a71-73ae-499d-8c15-faa9aef0c3f2';
const ALLOWED = /^(AT|01|03|07|0A$|0902|0900|22|1902|1003|1001|3E00)/;   // amit az app egyáltalán küldhet (csak olvasás)

let url = '', bname = '', scen = '';
const results = [];
function check(name, ok, detail){
  results.push({b: bname, s: scen, name, ok: !!ok, detail});
  console.log((ok ? '  ✔ ' : '  ✘ ') + name + (!ok && detail != null ? '\n      → ' + String(detail).slice(0, 400) : ''));
  return !!ok;
}
function warn(name, detail){
  results.push({b: bname, s: scen, name, warn: true, detail});
  console.log('  ⚠ ' + name + (detail ? '\n      → ' + String(detail).slice(0, 400) : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function serve(){
  return new Promise(res => {
    const s = http.createServer((req, rsp) => {
      if (req.url === '/' || req.url.startsWith('/index.html') || req.url.startsWith('/?')) {
        rsp.writeHead(200, {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'}); rsp.end(fs.readFileSync(INDEX));
      } else { rsp.writeHead(204); rsp.end(); }
    });
    s.listen(0, '127.0.0.1', () => res(s));
  });
}

async function open(browser, cfg = {}){
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true, locale: 'hu-HU'});
  await ctx.addInitScript(`window.__mockCfg = ${JSON.stringify(cfg)};`);
  await ctx.addInitScript(MOCK);
  // A navigator.share helyett a letöltéses ágat használjuk (a teszt így meg tudja fogni a fájlt)
  await ctx.addInitScript(() => { for (const k of ['share', 'canShare']) try { Object.defineProperty(navigator, k, {value: undefined, configurable: true}); } catch {} });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.evaluate(() => window.__dpf && window.__dpf.bootP);
  return {ctx, page, errors};
}
const text = (page, sel) => page.$eval(sel, e => e.textContent);
async function until(page, fn, arg, timeout = 10000, polling = 200){
  try { await page.waitForFunction(fn, arg, {timeout, polling}); return true; } catch { return false; }
}
const statusIs = (page, re, timeout) => until(page, src => new RegExp(src).test(document.getElementById('status').textContent), re.source, timeout);
async function shot(page, name){ await page.screenshot({path: path.join(OUT, `shot-${bname}-${name}.png`), fullPage: true}); }
async function download(page, sel){
  const [d] = await Promise.all([page.waitForEvent('download', {timeout: 60000}), page.click(sel)]);
  const file = path.join(OUT, `${bname}-${d.suggestedFilename()}`);
  await d.saveAs(file);
  return {name: d.suggestedFilename(), file, text: fs.readFileSync(file, 'utf8')};
}
async function connectOk(page, timeout = 20000){
  await page.click('#btnConnect');
  return statusIs(page, /jel elérhető/, timeout);
}
const tab = (page, t) => page.click(`nav button[data-tab="${t}"]`);
const logOf = page => page.evaluate(() => window.__dpf.regen.log.map(e => ({id: e.id, status: e.status, dur: e.dur, interval: e.interval, maxT: e.maxT,
  sootCalc0: e.sootCalc0, sootCalc1: e.sootCalc1, partial: !!e.partial})));
async function readOnlyChecks(page){
  const m = await page.evaluate(() => ({cmds: window.__mock.cmds, forbidden: window.__mock.forbidden}));
  check('egyetlen tiltott parancs sem ment ki (04/14/2E/31/2F/27/11/1002…)', m.forbidden.length === 0, m.forbidden.join(' '));
  const odd = [...new Set(m.cmds.filter(c => !ALLOWED.test(c)))];
  check('minden kimenő parancs az olvasó engedélyezőlistán van', odd.length === 0, odd.join(' '));
}
function noErrors(errors){ check('nincs JavaScript-hiba a lapon', errors.length === 0, errors.join(' | ')); }

/* ---------- 1. Fő folyamat (újabb, EU6 DID-család) ---------- */
async function fo(browser){
  const {ctx, page, errors} = await open(browser);
  const st0 = await text(page, '#status');
  const ver = await page.evaluate(() => window.__dpf.VERSION);
  check(`betölt, a verzió (${ver}) látszik az állapotsorban`, st0.includes(`(${ver})`), st0);

  check('csatlakozás és DID-próbálás lefut', await connectOk(page), await text(page, '#status'));
  const st = await text(page, '#status');
  check('11/16 jel kap DID-et', /11\/16/.test(st), st);
  const req = await page.evaluate(() => window.__mock.requestOptions);
  check('requestDevice: acceptAllDevices + optionalServices tartalmazza a Vgate szolgáltatást', req && req.acceptAllDevices && (req.optionalServices || []).includes(SVC), JSON.stringify(req));
  const init = await page.evaluate(() => window.__mock.cmds.slice(0, 10));
  check('inicializálás: ATZ ATE0 ATL0 ATS0 ATH0 ATSP6 ATAT1 ATSH7E0 ATCRA7E8 0100', init.join(' ') === 'ATZ ATE0 ATL0 ATS0 ATH0 ATSP6 ATAT1 ATSH7E0 ATCRA7E8 0100', init.join(' '));
  const map = await page.evaluate(() => window.__dpf.mapping());
  check('hozzárendelés: 208B / 208C / 208D / 207D / 406C', map.sootCalc?.did === '208B' && map.sootMeas?.did === '208C' && map.distRegen?.did === '208D' && map.regenDur?.did === '207D' && map.ash?.did === '406C', JSON.stringify(map));
  check('7F 22 78 (válasz függőben) után újrapróbálja a DID-et', await page.evaluate(() => window.__mock.count(/^22406C$/)) >= 2);
  await until(page, () => window.__dpf.supported().includes('A6'), null, 5000);   // a felderítés a jel-próba után még fut
  const sup = await page.evaluate(() => window.__dpf.supported());
  check('támogatott PID-ek felderítése több blokkon át (0100…01A0)', sup.includes('8B') && sup.includes('A6') && sup.includes('7A'), sup.join(' '));

  check('élő értékek megjelennek', await until(page, () => { const v = window.__dpf.values; return v.rpm != null && v.ash != null && v.maf != null && v.dpfDp != null; }, null, 12000));
  check('hamu: 102,40 g', (await text(page, '#v-ash')).includes('102,40'), await text(page, '#v-ash'));
  check('km-óra: 350 123 km', /350\s123/.test(await text(page, '#v-odo')), await text(page, '#v-odo'));
  check('mért/számított arány: 1,40', (await text(page, '#v-ratio')).includes('1,40'), await text(page, '#v-ratio'));
  check('nyomáskülönbség az OBD 7A-ból: −5,0 hPa (többkeretes válasz)', await until(page, () => /[-−]5,0/.test(document.getElementById('v-dp').textContent), null, 4000), await text(page, '#v-dp'));
  const std = await text(page, '#stdTable');
  check('szabványos OBD-tábla (MAF, töltőnyomás, DPF-hőm.)', std.includes('Légtömeg (MAF)') && std.includes('Töltőnyomás') && std.includes('DPF bemenet hőm.'), std.slice(0, 200));
  check('banner: Normál üzem', (await text(page, '#banner')) === 'Normál üzem', await text(page, '#banner'));
  await shot(page, '1-elo');

  check('regenerálás felismerve (banner)', await until(page, () => document.getElementById('banner').textContent === 'Regenerálás folyamatban', null, 25000), await text(page, '#banner'));
  check('regen közben DPF előtt 625 °C', await until(page, () => document.getElementById('v-tBefore').textContent.includes('625'), null, 5000), await text(page, '#v-tBefore'));
  await shot(page, '2-regen');
  check('a regenerálás befejezettként zárul (km-nullázódás)', await until(page, () => window.__dpf.regen.log.some(e => e.status === 'befejezett'), null, 30000), JSON.stringify(await logOf(page)));
  let L = await logOf(page);
  const e = L[0] || {};
  check('egyetlen napló-bejegyzés', L.length === 1, JSON.stringify(L));
  check('időtartam ≈ 12 s', e.dur > 8 && e.dur < 17, e.dur);
  check('intervallum ≈ 31 km', e.interval > 31 && e.interval < 32, e.interval);
  check('max. hőmérséklet 625 °C', e.maxT === 625, e.maxT);
  check('korom előtte > utána', e.sootCalc0 > e.sootCalc1, `${e.sootCalc0} → ${e.sootCalc1}`);
  check('banner visszaáll: Normál üzem', await until(page, () => document.getElementById('banner').textContent === 'Normál üzem', null, 5000), await text(page, '#banner'));

  await tab(page, 'log');
  const lt = await text(page, '#logTable');
  check('Napló fül: befejezett sor, 31,x km', lt.includes('befejezett') && /31,\d km/.test(lt), lt.slice(0, 200));
  await shot(page, '3-naplo');

  await sleep(1500);   // a nullázódás utáni minta is kerüljön be
  const rep = await page.evaluate(async () => { const s = await window.__dpf.idbAll(); return {n: s.length, log: window.__dpf.replayRegen(s).log.map(e => e.status)}; });
  check('újraszámolás a mintákból ugyanazt adja (1 befejezett)', rep.log.length === 1 && rep.log[0] === 'befejezett', `${rep.n} minta → ${JSON.stringify(rep.log)}`);

  await page.click('#btnDtc');
  check('hibakódok kiolvasva', await until(page, () => /VAG motorvezérlő/.test(document.getElementById('dtcOut').textContent), null, 15000), await text(page, '#dtcOut'));
  const dtc = await text(page, '#dtcOut');
  check('OBD: P0673, P0401, hibalámpa ég', dtc.includes('P0673') && dtc.includes('P0401') && dtc.includes('Hibalámpa: ég'), dtc);
  check('VAG UDS: 04986 – P067300 izzítógyertya, 2 „nem hiba” bejegyzés', dtc.includes('04986') && dtc.includes('P067300') && dtc.includes('2 bejegyzés'), dtc);

  const c1 = await download(page, '#btnCsvRegen');
  check('regenerálások CSV: BOM, pontosvessző, tizedesvessző', c1.text.charCodeAt(0) === 0xFEFF && c1.text.includes('kezdes;vege;idotartam_s') && /;31,\d+;/.test(c1.text), c1.text.slice(0, 200));
  const c2 = await download(page, '#btnCsvSamples');
  const rows = c2.text.trim().split('\n');
  check('minták CSV: fejléc + legalább 5 sor', rows.length >= 6 && rows[0].includes('sootCalc') && rows[0].includes('distRegen'), `${rows.length} sor`);

  const ex = await download(page, '#btnExport');
  let j = null; try { j = JSON.parse(ex.text); } catch (err) { check('JSON export értelmezhető', false, err.message); }
  if (j) {
    check('export: verzió, kapcsolat', j.verzio === ver && j.kapcsolat === true, j.verzio);
    check('export: adapter AT-infók (ATI, ATRV)', /ELM327/.test(j.adapter?.ATI) && /12\.6V/.test(j.adapter?.ATRV), JSON.stringify(j.adapter));
    check('export: alvázszám OBD-ből és UDS-ből (többkeretes)', j.vin_obd_szoveg === 'TESZTVIN000000000' && j.vin_uds_szoveg === 'TESZTVIN000000000', `${j.vin_obd_szoveg} / ${j.vin_uds_szoveg}`);
    check('export: ECU-cikkszám és szoftver', j.ecu_szam_uds === '04L906000XX' && j.ecu_sw_uds === '9999', `${j.ecu_szam_uds} / ${j.ecu_sw_uds}`);
    check('export: OBD-pillanatkép (dpfDp = −5)', Math.abs(j.obd_pillanatkep?.dpfDp + 5) < 0.01, j.obd_pillanatkep?.dpfDp);
    check('export: DID-pillanatkép (hamu 102,4 g)', Math.abs(j.did_pillanatkep?.ash?.ertek - 102.4) < 0.01, JSON.stringify(j.did_pillanatkep?.ash));
    check('export: OBD 03/07/0A hibakódok', JSON.stringify(j.hibakodok?.tarolt?.codes) === '["P0673","P0401"]' && j.hibakodok?.fuggo?.codes?.length === 0 && JSON.stringify(j.hibakodok?.allando?.codes) === '["P0673"]', JSON.stringify(j.hibakodok));
    check('export: VAG UDS 1 hiba + 2 nem-hiba', j.hibakodok?.vag?.codes?.length === 1 && j.hibakodok.vag.nemHiba === 2, JSON.stringify(j.hibakodok?.vag));
    check('export: napló, összegzés, minták, regen-állapot', j.regeneralasi_naplo?.length === 1 && j.osszegzes?.befejezett === 1 && j.mintak?.length >= 5 && j.regen_allapot, JSON.stringify(j.osszegzes));
  }

  await tab(page, 'set');
  await page.fill('#scFrom', '20A0'); await page.fill('#scTo', '20B8'); await page.fill('#scTarget', '259'); await page.fill('#scTol', '2');
  await page.click('#btnScan');
  check('DID-kereső lefut', await until(page, () => /kész/.test(document.getElementById('scanInfo').textContent), null, 30000), await text(page, '#scanInfo'));
  const sc = await page.$$eval('#scanTable tbody tr', trs => trs.map(t => ({did: t.cells[0].textContent, hit: t.className === 'hit'})));
  check('kereső: 20A1 találat (259 °C, k10), 20B4 megtalálva', sc.length === 2 && sc[0].did === '20A1' && sc[0].hit && sc.some(r => r.did === '20B4' && !r.hit), JSON.stringify(sc));
  await shot(page, '4-kereso');
  const n0 = await page.evaluate(() => window.__mock.count(/^010C$/)); await sleep(3500);
  check('a lekérdezés a kereső után újraindul', await page.evaluate(() => window.__mock.count(/^010C$/)) > n0);

  await page.fill('#conCmd', 'ATRV'); await page.click('#btnCon');
  check('Konzol: ATRV → 12.6V', await until(page, () => document.getElementById('conLog').textContent.includes('ATRV → 12.6V'), null, 8000));

  await page.evaluate(() => window.__mock.failWrites(3000));
  check('BLE-írási hiba (Bluefy, puszta szám) → érthető üzenet a konzolban', await until(page, () => document.getElementById('conLog').textContent.includes('BLE-írás sikertelen, kód: 2'), null, 6000));
  await sleep(3500);
  const n1 = await page.evaluate(() => window.__mock.count(/^010C$/)); await sleep(3000);
  check('a hibák után a lekérdezés magától folytatódik', await page.evaluate(() => window.__mock.count(/^010C$/)) > n1 && await page.evaluate(() => document.getElementById('dot').classList.contains('on')));

  await readOnlyChecks(page);

  // Konzol-engedélyezőlista: tiltott parancs nem mehet ki, az olvasók igen (szóközökkel is)
  const BAD = ['14FFFFFF', '04', '0 4', '2EF19000', '2E F1 90 00', '3101FF00', '2F 0B 01 03', '2701', '1002', '1101', '2803', '8502', '3400', '3B00',
    '02 00 00', '05', '08 01', 'ATPP 0C SV 23', 'ATPP0CON', 'AT@3 ABCDEFGHIJKL', 'ATBRD 45', 'ATMA', 'ATLP', '22F190\r14FFFFFF', '22F190;14', '22F19', '', 'hello'];
  const GOOD = ['ATZ','ATE0','ATL0','ATS0','ATH0','ATSP6','ATAT1','ATSH7E0','ATCRA7E8','ATI','AT@1','ATRV','ATDP','at rv',
    '0100','010C','0105','017A','018B','03','07','0A','0902','22208B','22 20 8B','22F190','22F187','1902FF','1003','1001','3E00'];
  const cc = await page.evaluate(([bad, good]) => ({
    bad: bad.filter(c => window.__dpf.checkCmd(c).ok),
    good: good.filter(c => !window.__dpf.checkCmd(c).ok)
  }), [BAD, GOOD]);
  check('engedélyezőlista: minden tiltott/írás/rutin/törlés/AT-EEPROM parancsot elutasít', cc.bad.length === 0, cc.bad.join(' | '));
  check('engedélyezőlista: minden olvasó parancsot átenged (az app saját parancsait is)', cc.good.length === 0, cc.good.join(' | '));
  for (const c of ['14FFFFFF', '2E F1 90 00', 'ATPP 0C SV 23']) { await page.fill('#conCmd', c); await page.click('#btnCon'); }
  await sleep(800);
  const leaked = await page.evaluate(() => window.__mock.forbidden.slice().concat(window.__mock.cmds.filter(c => /^(14|2E|ATPP)/.test(c))));
  check('Konzol: tiltott parancs (14FFFFFF, 2E…, ATPP…) nem ment ki az adapterre', leaked.length === 0, leaked.join(' '));
  check('Konzol: a tiltásról érthető üzenet jelenik meg', await page.$eval('#conLog', p => (p.textContent.match(/TILTVA/g) || []).length >= 3));
  await page.fill('#conCmd', '22 20 8B'); await page.click('#btnCon');
  check('Konzol: szóközös olvasó parancs normalizálva kimegy (22 20 8B → 22208B)', await until(page, () => /22 20 8B → 62208B/.test(document.getElementById('conLog').textContent), null, 8000));

  await page.click('#btnConnect');
  check('bontás: „Kapcsolat bontva.”', await statusIs(page, /Kapcsolat bontva/, 5000), await text(page, '#status'));
  noErrors(errors);
  await ctx.close();
}

/* ---------- 2. Régi (EU5) DID-család: tartalék DID-ek, hőmérséklet-alapú felismerés ---------- */
async function eu5(browser){
  const {ctx, page, errors} = await open(browser, {family: 'eu5', regenStart: 8, regenEnd: 20});
  check('csatlakozás', await connectOk(page), await text(page, '#status'));
  const st = await text(page, '#status');
  check('9/16 jel (nincs 207D, 20D8)', /9\/16/.test(st), st);
  const map = await page.evaluate(() => window.__dpf.mapping());
  check('tartalék DID-ek: 114F / 114E / 1156 / 115E / 178C', map.sootCalc?.did === '114F' && map.sootMeas?.did === '114E' && map.distRegen?.did === '1156' && map.timeRegen?.did === '115E' && map.ash?.did === '178C' && !map.regenDur, JSON.stringify(map));
  check('hamu (178C, /10): 102,40 g', await until(page, () => document.getElementById('v-ash').textContent.includes('102,40'), null, 10000), await text(page, '#v-ash'));
  check('regen felismerve DPF előtti hőmérsékletből (≥ 520 °C)', await until(page, () => window.__dpf.regen.active, null, 20000));
  check('befejezett az 1156 nullázódásakor', await until(page, () => window.__dpf.regen.log.some(e => e.status === 'befejezett'), null, 25000), JSON.stringify(await logOf(page)));
  const L = await logOf(page);
  check('egy bejegyzés, intervallum ≈ 31 km', L.length === 1 && L[0].interval > 31 && L[0].interval < 32, JSON.stringify(L));
  await readOnlyChecks(page);
  noErrors(errors);
  await ctx.close();
}

/* ---------- 3. Bluetooth-kapcsolat megszakad regen közben → újracsatlakozás, ugyanaz a regen folytatódik ---------- */
async function megszakadas(browser){
  const {ctx, page, errors} = await open(browser, {regenStart: 6, regenEnd: 26});
  check('csatlakozás', await connectOk(page), await text(page, '#status'));
  check('regen indul', await until(page, () => window.__dpf.regen.active, null, 15000));
  await page.evaluate(() => window.__mock.drop());
  check('kapcsolat elveszett → banner „Nincs kapcsolat”', await until(page, () => document.getElementById('banner').textContent === 'Nincs kapcsolat', null, 3000), await text(page, '#banner'));
  check('a megszakadás nem zárja le a regent (adathézag ≠ motorleállás)', await page.evaluate(() => window.__dpf.regen.active && window.__dpf.regen.log.length === 1));
  check('automatikus újracsatlakozás', await statusIs(page, /Újra kapcsolódva/, 15000), await text(page, '#status'));
  await shot(page, '5-ujrakapcsolodas');
  check('a regen folytatódik, majd befejezett', await until(page, () => window.__dpf.regen.log.some(e => e.status === 'befejezett'), null, 30000), JSON.stringify(await logOf(page)));
  const L = await logOf(page);
  check('továbbra is egyetlen bejegyzés', L.length === 1, JSON.stringify(L));
  await readOnlyChecks(page);
  noErrors(errors);
  await ctx.close();
}

/* ---------- 4. Motorleállás regen közben, nullázódás nélkül → megszakadt ---------- */
async function motorleallas(browser){
  const {ctx, page, errors} = await open(browser, {regenStart: 6, regenEnd: 60, engineOffAt: 13});
  check('csatlakozás', await connectOk(page), await text(page, '#status'));
  check('regen indul', await until(page, () => window.__dpf.regen.active, null, 15000));
  check('motorleállás → „megszakadt (motor leállt, nem nullázódott)”', await until(page, () => window.__dpf.regen.log.some(e => /^megszakadt \(motor leállt/.test(e.status)), null, 20000), JSON.stringify(await logOf(page)));
  await tab(page, 'log');
  await shot(page, '6-megszakadt');
  noErrors(errors);
  await ctx.close();
}

/* ---------- 5. Csatlakozási hibák (Bluefy / adapter foglalt) ---------- */
async function hibak(browser){
  const cases = [
    [{gattError: 'network'}, /^Hiba \(Bluetooth-kapcsolat \(GATT\)\): Nem jött létre Bluetooth-kapcsolat/, 'GATT NetworkError (pl. a DPF Scan foglalja az adaptert)'],
    [{gattError: 'bare'}, /^Hiba \(Bluetooth-kapcsolat \(GATT\)\): ismeretlen hiba$/, 'üzenet nélküli hiba (v1: „Hiba: undefined”)'],
    [{requestError: 'number'}, /^Hiba \(eszköz kiválasztása\): Nem lett adapter kiválasztva/, 'Bluefy: puszta szám a requestDevice-ból'],
    [{requestError: 'cancel'}, /^Hiba \(eszköz kiválasztása\): Az eszközválasztás meg lett szakítva/, 'választó bezárva']
  ];
  for (const [cfg, re, label] of cases) {
    const {ctx, page, errors} = await open(browser, cfg);
    await page.click('#btnConnect');
    const ok = await statusIs(page, re, 5000), st = await text(page, '#status');
    check(label + ' → érthető hibasor', ok && !/undefined/.test(st), st);
    check('  …és a Csatlakozás gomb újra használható', await page.$eval('#btnConnect', b => !b.disabled && b.textContent === 'Csatlakozás'));
    noErrors(errors);
    await ctx.close();
  }
  {
    const {ctx, page} = await open(browser, {noBluetooth: true});
    const st = await text(page, '#status');
    check('nincs Web Bluetooth (Safari) → Bluefy-javaslat', /Bluefy/.test(st), st);
    await ctx.close();
  }
  {
    const {ctx, page, errors} = await open(browser, {writeWithoutResponse: true});
    check('writeWithoutResponse tulajdonságú karakterisztikával is működik', await connectOk(page), await text(page, '#status'));
    noErrors(errors);
    await ctx.close();
  }
}

/* ---------- 6. Robusztusság: kitöltő bájtok a többkeretes válasz végén ---------- */
async function kitoltes(browser){
  const {ctx, page} = await open(browser, {pad: 0xAA, regenStart: 999, regenEnd: 1000});
  check('csatlakozás', await connectOk(page), await text(page, '#status'));
  await tab(page, 'log');
  await page.click('#btnDtc');
  await until(page, () => /VAG motorvezérlő/.test(document.getElementById('dtcOut').textContent), null, 15000);
  const dtc = await text(page, '#dtcOut');
  check('kitöltő bájtok mellett nincs hamis VAG-kód (0xAAAAAA)', !/11184810|AAAAAA/.test(dtc), dtc);
  check('kitöltő bájtok mellett is megvan a valódi VAG-kód (04986)', /04986/.test(dtc), dtc);
  check('kitöltő bájtok mellett is helyes nyomáskülönbség (OBD 7A, többkeretes)', await until(page, () => Math.abs(window.__dpf.values.dpfDp + 5) < 0.01, null, 8000),
    String(await page.evaluate(() => window.__dpf.values.dpfDp)));
  /* parseHex közvetlenül: a hossz-fejléc szerint vág (a valódi IOS-Vlink 0x55-tel tölt ki, 12-15-i export) */
  const ph = await page.evaluate(() => { const p = window.__dpf.parseHex; return {
    pad: p('009\r0: 41 69 3F 35 35 80\r1: 56 56 80 55 55 55 55\r\r'),
    vag: p('00B\r0:5902FF001371\r1:4000137A275555\r'),
    nolen: p('0:5902FF001371\r1:400013\r'),
    two: p('7F2278\r009\r0:41693F353580\r1:56568055555555\r'),
    single: p('41 0C 1A F8\r\r'),
    nodata: p('SEARCHING...\rNO DATA\r') }; });
  check('parseHex: 9 bájtos válaszról levágja a 4 kitöltő bájtot', ph.pad === '41693F353580565680', ph.pad);
  check('parseHex: VAG 19 02 FF – két teljes DTC marad, a 5555 nem', ph.vag === '5902FF0013714000137A27', ph.vag);
  check('parseHex: hossz-fejléc nélkül nem vág (régi viselkedés)', ph.nolen === '5902FF001371400013', ph.nolen);
  check('parseHex: a 7F 22 78 sor után érkező többkeretes válasz', ph.two === '41693F353580565680', ph.two);
  check('parseHex: egykeretes válasz változatlan', ph.single === '410C1AF8', ph.single);
  check('parseHex: NO DATA felismerhető marad', ph.nodata === 'NODATA', ph.nodata);
  await ctx.close();
}

/* ---------- 7. Nyomáskülönbség (14F5, csak kiterjesztett munkamenetben), regen alatt nincs munkamenet-váltás, offset ---------- */
async function nyomas(browser){
  const {ctx, page, errors} = await open(browser, {family: 'eu5', dp14f5: 'ext', no7A: true, dpRun: 12, dpOff: 1, regenStart: 14, regenEnd: 26, engineOffAt: 36});
  await page.evaluate(() => localStorage.setItem('dpf.optExt', 'true'));
  await page.reload(); await page.evaluate(() => window.__dpf && window.__dpf.bootP);
  check('csatlakozás', await connectOk(page), await text(page, '#status'));
  const map = await page.evaluate(() => window.__dpf.mapping());
  check('Δp: 14F5 (s16, hPa), kiterjesztett munkamenetből', map.dp?.did === '14F5' && map.dp?.ext === true, JSON.stringify(map.dp));
  check('Δp kijelzés: 12,0 hPa', await until(page, () => /12,0/.test(document.getElementById('v-dp').textContent), null, 8000), await text(page, '#v-dp'));
  check('térfogatáram ≈ 29 l/s és ellenállás ≈ 0,41 hPa/(l/s)', await until(page, () => { const v = window.__dpf.values; return Math.abs(v.vflow - 29.0) < 1 && Math.abs(v.dpRes - 0.413) < 0.02; }, null, 8000),
    JSON.stringify(await page.evaluate(() => ({vflow: window.__dpf.values.vflow, dpRes: window.__dpf.values.dpRes}))));
  check('regen indul', await until(page, () => window.__dpf.regen.active, null, 20000));
  const i0 = await page.evaluate(() => window.__mock.cmds.length);
  check('regen alatt visszalép alap munkamenetbe (1001)', await until(page, i => window.__mock.cmds.slice(i - 3).includes('1001') && !window.__dpf.dpState().extSession, i0, 6000));
  check('regen befejezett', await until(page, () => window.__dpf.regen.log.some(e => e.status === 'befejezett'), null, 25000), JSON.stringify(await logOf(page)));
  const i1 = await page.evaluate(() => window.__mock.cmds.length);
  const during = await page.evaluate(([a, b]) => window.__mock.cmds.slice(a, b), [i0, i1]);
  check('regen alatt egyetlen 1003 sem ment ki, és 14F5 sem', !during.includes('1003') && !during.includes('2214F5'), during.filter(c => /^10|14F5/.test(c)).join(' '));
  check('regen után újra kiterjesztett munkamenet és Δp-olvasás', await until(page, i => { const c = window.__mock.cmds.slice(i); return c.includes('1003') && c.includes('2214F5') && window.__dpf.dpState().extSession; }, i1, 8000));
  check('álló motornál offset rögzítve: 1,0 hPa (rendben)', await until(page, () => { const o = window.__dpf.dpState().dpOffset; return o && Math.abs(o.v - 1) < 0.01; }, null, 25000), JSON.stringify(await page.evaluate(() => window.__dpf.dpState())));
  check('offset kijelzés: „rendben”', await until(page, () => /1,0 hPa.*rendben/.test(document.getElementById('v-dpInfo').textContent), null, 4000), await text(page, '#v-dpInfo'));
  await shot(page, 'nyomas');
  const smp = await page.evaluate(async () => (await window.__dpf.idbAll()).filter(s => s.vflow != null && s.dpRes != null).length);
  check('a mérési mintákban ott a térfogatáram és az ellenállás', smp > 0, smp);
  await readOnlyChecks(page);
  noErrors(errors);
  await ctx.close();
}

/* ---------- 8. A kiterjesztett munkamenet elvész (BLE-szakadás, iOS-felfüggesztés), illetve regen indul közben ---------- */
const extOpen = async (browser, cfg) => {
  const o = await open(browser, Object.assign({family: 'eu5', dp14f5: 'ext', no7A: true, dpRun: 12, regenStart: 9999, regenEnd: 99999}, cfg));
  await o.page.evaluate(() => localStorage.setItem('dpf.optExt', 'true'));
  await o.page.reload(); await o.page.evaluate(() => window.__dpf && window.__dpf.bootP);
  check('csatlakozás', await connectOk(o.page), await text(o.page, '#status'));
  return o;
};
const cmdCount = page => page.evaluate(() => window.__mock.cmds.length);
/* i után új 1003, utána 14F5, az ECU tényleg kiterjesztettben van, és a Δp friss */
const dpBack = (page, i, ms = 15000) => until(page, i => { const c = window.__mock.cmds.slice(i), k = c.indexOf('1003');
  return k >= 0 && c.indexOf('2214F5', k) > 0 && window.__mock.session === 3 && window.__dpf.dpState().extSession && window.__dpf.fresh('dp'); }, i, ms);
const dpInfo = async page => JSON.stringify([await page.evaluate(() => window.__dpf.dpState()), await text(page, '#v-dpInfo')]);
async function munkamenet(browser){
  const {ctx, page, errors} = await extOpen(browser, {});
  await until(page, () => window.__dpf.fresh('dp'));
  let i = await cmdCount(page); await page.evaluate(() => window.__mock.drop());
  check('BLE-szakadás után újra 1003 és friss Δp', await dpBack(page, i), await dpInfo(page));
  i = await cmdCount(page); await page.evaluate(() => window.__mock.failWrites(8000)); await sleep(8000);
  check('8 s iOS-felfüggesztés után újra 1003 és friss Δp', await dpBack(page, i), await dpInfo(page));
  await sleep(3000);
  const n = await page.evaluate(i => window.__mock.cmds.slice(i).filter(c => c === '1003').length, i);
  check('a helyreállítás egyetlen 1003-mal megy (nincs ismételgetés)', n === 1, n);
  await readOnlyChecks(page); noErrors(errors); await ctx.close();
}
async function regenSzakadasban(browser){
  const {ctx, page, errors} = await extOpen(browser, {regenStart: 12, regenEnd: 26});
  await until(page, () => window.__dpf.fresh('dp'));
  await until(page, () => window.__mock.t() > 10.5, null, 15000);
  const i = await cmdCount(page); await page.evaluate(() => window.__mock.drop());
  check('szakadás közben indult regen: felismeri', await until(page, () => window.__dpf.regen.active, null, 12000));
  await until(page, () => window.__mock.t() > 24, null, 15000);
  const c = await page.evaluate(i => window.__mock.cmds.slice(i), i);
  check('szakadás közben indult regen: nincs 1003 és 14F5, az ECU alap munkamenetben', !c.includes('1003') && !c.includes('2214F5') && await page.evaluate(() => window.__mock.session === 1), c.filter(x => /^10|14F5/.test(x)).join(' '));
  check('a kijelzés a regent írja a szünet okának', /Regenerálás.*szünetel/.test(await text(page, '#v-dpInfo')), await text(page, '#v-dpInfo'));
  check('a regen után újra 1003 és friss Δp', await dpBack(page, i, 20000), await dpInfo(page));
  await readOnlyChecks(page); noErrors(errors); await ctx.close();
}
async function regenCsatlakozaskor(browser){
  const {ctx, page, errors} = await extOpen(browser, {regenStart: 0, regenEnd: 14});
  const c = await page.evaluate(() => window.__mock.cmds.slice());
  check('csatlakozás futó regen közben: nem megy ki 1003', !c.includes('1003'), c.filter(x => /^10/.test(x)).join(' '));
  check('regen után pótolja a DID-próbát, és megvan a Δp', await dpBack(page, 0, 25000), await dpInfo(page));
  await readOnlyChecks(page); noErrors(errors); await ctx.close();
}

/* ---------- 9. Teljes átvilágítás ---------- */
const svCfg = {family: 'eu5', survey: true, parked: true, no7A: true, dp14f5: 'ext', regenStart: 9999, regenEnd: 99999};
const svDone = (page, ms = 40000) => until(page, () => window.__dpf.surveys().length > 0 && !document.getElementById('btnSurvey').disabled, null, ms);
const svLast = page => page.evaluate(() => window.__dpf.surveys()[0]);
const onEngine = page => page.evaluate(() => window.__mock.elm.sh === '7E0' && window.__mock.elm.cra === '7E8');
async function svStart(browser, cfg){
  const o = await open(browser, Object.assign({}, svCfg, cfg));
  check('csatlakozás', await connectOk(o.page), await text(o.page, '#status'));
  await until(o.page, () => window.__dpf.fresh('sootCalc'));
  await tab(o.page, 'log'); return o;
}
async function atvilagitas(browser){
  const {ctx, page, errors} = await svStart(browser, {});
  await page.click('#btnSurvey');
  check('átvilágítás közben az Export és a Konzol tiltva', await page.evaluate(() => ['btnExport', 'btnCon', 'btnScan'].every(i => document.getElementById(i).disabled)));
  check('lefut', await svDone(page), await text(page, '#svInfo'));
  const r = await svLast(page), by = src => r.tetelek.find(t => t.src === src) || {};
  check('állapot: kész', r.allapot === 'kész', r.allapot);
  check('AdBlue 47,8% (OBD 85)', Math.abs(by('OBD 85').v - 47.84) < 0.1, JSON.stringify(by('OBD 85')));
  check('lambda 2,69 a 4F skálájával', Math.abs(by('OBD 34/4F').v - 2.689) < 0.01, JSON.stringify(by('OBD 34/4F')));
  check('önellenőrzés: DPF, kipufogó-szenzor, NOx/SCR nem futott le', by('OBD 41').t === 'nem futott le: DPF, kipufogó-szenzor, NOx/SCR', by('OBD 41').t);
  check('hamuhatár 110 g, kiterjesztett munkamenetből', by('1793').v === 110 && by('1793').ses === '1003', JSON.stringify(by('1793')));
  check('hamu 102,5 g, alap munkamenetből', by('178C').v === 102.5 && !by('178C').ses, JSON.stringify(by('178C')));
  check('összegzés: hamu a határ 93%-án', /102,5 g.*110,0 g.*93%/.test(await text(page, '#svOut')), (await text(page, '#svOut')).slice(0, 300));
  check('3. porlasztó 1,80 mg/löket', Math.abs(by('1100').v - 1.8) < 1e-9, JSON.stringify(by('1100')));
  check('a porlasztók sorrendje 1–4', r.tetelek.filter(t => /henger eltérése/.test(t.n)).map(t => t.n[0]).join('') === '1234');
  check('hihetetlen érték (65 bar) nem számít találatnak, de a nyers válasz látszik', by('1057').ok === false && by('1057').raw === 'FDE8', JSON.stringify(by('1057')));
  check('nem támogatott DID: nincs válasz', by('162D').ok === false && !by('162D').raw, JSON.stringify(by('162D')));
  check('műszerfal: km-óra 346100', by('2203').v === 346100, JSON.stringify(by('2203')));
  check('néma vezérlők (710, 746) megjegyzésként', ['710', '746'].every(m => r.megjegyzes.some(x => x.includes('(' + m + ')'))), JSON.stringify(r.megjegyzes));
  const oth = await page.evaluate(() => window.__mock.other);
  check('más vezérlőnek csak 22-es olvasás ment, és csak 714/710/746', oth.length > 0 && oth.every(c => /^7(14|10|46):22/.test(c)), JSON.stringify(oth));
  check('utána a motorvezérlő címe és az élő olvasás visszaáll', await until(page, () => window.__mock.elm.sh === '7E0' && window.__mock.elm.cra === '7E8' && window.__dpf.fresh('sootCalc') && window.__dpf.fresh('rpm')), await text(page, '#status'));
  await sleep(1500);
  check('alap munkamenet az átvilágítás után (a beállítás ki van kapcsolva)', await page.evaluate(() => window.__mock.session === 1 && !window.__dpf.dpState().extSession));
  await shot(page, 'atvilagitas');
  const ex = JSON.parse((await download(page, '#btnExport')).text);
  check('az export tartalmazza az átvilágítást', ex.atvilagitas?.length === 1 && ex.atvilagitas[0].tetelek.length === r.tetelek.length);
  await page.reload();
  check('újratöltés után is látszik az eredmény', /110,0 g-os határhoz/.test(await text(page, '#svOut')));
  noErrors(errors); await ctx.close();
}
async function atvilagitasHibak(browser){
  { const {ctx, page, errors} = await svStart(browser, {parked: false});
    await page.click('#btnSurvey'); await svDone(page);
    const r = await svLast(page), c = await page.evaluate(() => window.__mock.cmds);
    check('mozgó autónál nem indul', /az autó mozog/.test(r.allapot) && r.tetelek.length === 0 && !c.includes('1003') && !c.includes('ATSH714'), r.allapot);
    check('élő olvasás folytatódik', await until(page, () => window.__dpf.fresh('rpm')));
    await readOnlyChecks(page); noErrors(errors); await ctx.close(); }
  { const {ctx, page, errors} = await svStart(browser, {});
    await page.click('#btnSurvey');
    check('eljut a műszerfalig', await until(page, () => window.__mock.elm.sh === '714' && (window.__mock.other || []).length > 0, null, 30000, 10));
    await page.evaluate(() => window.__mock.drop());
    check('szakadás más vezérlőn: megszakad, részeredmény megmarad', await svDone(page) && /megszakadt/.test((await svLast(page)).allapot) && (await svLast(page)).tetelek.length > 5, (await svLast(page))?.allapot);
    check('újracsatlakozás után a motorvezérlőt olvassa', await statusIs(page, /Újra kapcsolódva/, 15000) && await onEngine(page) && await until(page, n => window.__mock.cmds.lastIndexOf('010C') > n, await cmdCount(page)), await text(page, '#status'));
    await ctx.close(); }
  { const {ctx, page, errors} = await svStart(browser, {});
    await page.click('#btnSurvey');
    await until(page, () => window.__mock.elm.sh === '714' && (window.__mock.other || []).length > 0, null, 30000, 10)   /* rövid ablak: ~0,1 s */;
    await page.evaluate(() => { window.__i = window.__mock.cmds.length; window.__mock.failWrites(6000); });
    await svDone(page); await sleep(6000);
    check('iOS-felfüggesztés más vezérlőn: a cím helyreáll, mielőtt motoradatot olvasna', await until(page, () => window.__mock.cmds.lastIndexOf('010C') > window.__i && window.__dpf.fresh('rpm'), null, 20000) && await onEngine(page), await page.evaluate(() => window.__mock.elm.sh + ' ' + window.__mock.cmds.slice(-8).join(' ')));
    const oth = await page.evaluate(() => window.__mock.other.filter(c => !/:22/.test(c)));
    check('rossz címre nem ment motorlekérdezés', oth.length === 0, JSON.stringify(oth));
    noErrors(errors); await ctx.close(); }
}
async function atvilagitasRegen(browser){
  const {ctx, page, errors} = await svStart(browser, {regenStart: 0, regenEnd: 9999});
  await until(page, () => window.__dpf.regen.active);
  await page.click('#btnSurvey'); check('regen közben is lefut', await svDone(page));
  const r = await svLast(page), c = await page.evaluate(() => window.__mock.cmds);
  check('regen közben nincs 1003, és más vezérlőt sem kérdez', !c.includes('1003') && !c.includes('ATSH714'), c.filter(x => /^10|ATSH/.test(x)).join(' '));
  check('jelzi, mit hagyott ki', r.megjegyzes.length === 2 && r.tetelek.some(t => t.err === 'kihagyva (regen)'), JSON.stringify(r.megjegyzes));
  check('a regen követése nem szakad meg', await until(page, () => window.__dpf.regen.active && window.__dpf.fresh('tBefore')));
  await tab(page, 'log'); await page.click('#btnSurvey'); await sleep(300); await page.click('#btnSurveyStop');
  check('Leállítás gomb', await until(page, () => /leállítva/.test(window.__dpf.surveys()[0].allapot), null, 8000), (await svLast(page)).allapot);
  await readOnlyChecks(page); noErrors(errors); await ctx.close();
}

/* ---------- 14. Az autó nem válaszol (CAN ERROR) ---------- */
async function nema(browser){
  // a) csatlakozás gyújtás nélkül: a mentett hozzárendelés megmarad, gyújtás után magától indul
  let {ctx, page, errors} = await open(browser, {family: 'eu5', regenStart: 900, regenEnd: 950});
  await connectOk(page);
  const n = await page.evaluate(() => Object.keys(window.__dpf.mapping()).length);
  await page.click('#btnConnect'); await sleep(400);
  await page.evaluate(() => { window.__mock.canError = true; window.__mock.volts = 12.4; });
  await page.click('#btnConnect');
  check('gyújtás nélkül: „nem válaszol (CAN ERROR)”, feszültséggel', await statusIs(page, /nem válaszol \(CAN ERROR\).*12,4 V/, 15000), await text(page, '#status'));
  check('a mentett DID-hozzárendelés megmarad', await page.evaluate(() => Object.keys(window.__dpf.mapping()).length) === n);
  const [d] = [await (async () => { await page.click('nav button[data-tab="log"]'); return download(page, '#btnExport'); })()];
  const j = JSON.parse(d.text);
  check('export néma autónál: jelzi, nem kérdez végig mindent, a minták megvannak', j.auto_valaszol === false && !j.did_pillanatkep && Array.isArray(j.mintak), JSON.stringify(Object.keys(j)));
  await page.evaluate(() => { window.__mock.canError = false; window.__mock.volts = 14.6; });
  check('gyújtás után magától próbálja a DID-eket és olvas', await until(page, () => !window.__dpf.ecuState().ecuLost && window.__dpf.fresh('sootMeas'), null, 25000), await text(page, '#status'));
  await readOnlyChecks(page); noErrors(errors); await ctx.close();
  // b) regen közben elveszett busz: 12,4 V-on a motor bizonyítottan áll → megszakadt; 14 V-on nem tudható → a regen nyitva marad
  for (const [v, re] of [[12.4, /^megszakadt \(motor/], [14.4, /^folyamatban/]]) {
    ({ctx, page, errors} = await open(browser, {family: 'eu5', regenStart: 5, regenEnd: 900}));
    await connectOk(page);
    await until(page, () => window.__dpf.regen.active, null, 20000);
    await page.evaluate(x => { window.__mock.volts = x; window.__mock.canError = true; }, v);
    await until(page, () => window.__dpf.ecuState().ecuLost && window.__dpf.ecuState().adapterV != null, null, 15000); await sleep(7000);
    const l = await logOf(page);
    check(`CAN ERROR regen közben, ${v} V → ${re.source}`, l.length === 1 && re.test(l[0].status), JSON.stringify(l));
    noErrors(errors); await ctx.close();
  }
}
/* ---------- 15. Késve befutó válasz ---------- */
async function kesoValasz(browser){
  const {ctx, page, errors} = await open(browser, {regenStart: 900, regenEnd: 950});
  await connectOk(page); await tab(page, 'set'); await sleep(1500);
  const n0 = await page.evaluate(() => window.__mock.cmds.filter(c => c === 'ATZ').length);
  await page.evaluate(() => { window.__mock.slowNext = 2700; }); await sleep(6000);
  const v = await page.evaluate(() => ({z: window.__mock.cmds.filter(c => c === 'ATZ').length, sc: window.__dpf.values.sootCalc, tb: window.__dpf.values.tBefore, f: window.__dpf.fresh('sootCalc')}));
  check('egy késő válasz nem csúsztatja el a többit és nem indít adapter-újraindítást', v.z === n0 && v.f && Math.abs(v.sc - 18.4) < 0.001 && v.tb > 270 && v.tb < 290, JSON.stringify(v));
  noErrors(errors); await ctx.close();
}
/* ---------- 16. Állapotgép valós lefutásokkal (2026-12) ---------- */
async function allapotgep(browser){
  const {ctx, page, errors} = await open(browser);
  const run = steps => page.evaluate(steps => {
    const D = window.__dpf, st = D.newRegenState(), log = [], ev = [];
    let ts = 1.8e12;
    for (const [sec, n, o] of steps) for (let i = 0; i < n; i++) { ts += sec * 1000; for (const e of D.regenStep(st, log, {ts, tIn: null, dist: null, sootCalc: null, sootMeas: null, engine: null, durActive: null, odo: null, ...o})) ev.push(e.type); }
    return {ev, log: log.map(e => ({s: e.status, b: !!e.burned, r: !!e.distReset, i: e.interval})), prep: !!st.prep};
  }, steps);
  const on = {engine: true}, drive = {...on, tIn: 200, dist: 6.1, sootCalc: 7.6, sootMeas: 21, time: 13}, hot = {...on, tIn: 630, dist: 9.4, sootCalc: 20, sootMeas: 21.7, time: 24};
  const burnt = {...on, tIn: 300, dist: 9.4, sootCalc: 6.9, sootMeas: 8.9, time: 36}, off = {engine: false, tIn: 270, dist: 9.4, time: 36.7};
  let r = await run([[5, 5, drive], [5, 3, {...drive, sootCalc: 21}]]);
  check('felfűtés: a számított korom ugrása jelez', r.ev.join() === 'prep' && r.prep, JSON.stringify(r));
  r = await run([[5, 20, hot], [5, 14, burnt]]);
  check('kiégett 60 s után, még a nullázódás előtt', r.log[0].b && r.log[0].s === 'ellenőrzés…', JSON.stringify(r));
  r = await run([[5, 20, hot], [5, 14, burnt], [5, 3, off], [5, 3, {...off, dist: 0}]]);
  check('kiégett, leállítás, késői nullázódás → egy befejezett sor', r.log.length === 1 && r.log[0].s === 'befejezett' && r.log[0].r, JSON.stringify(r));
  r = await run([[5, 20, hot], [5, 3, {...off, tIn: 600}]]);
  check('forrón leállítva → megszakadt', r.log.length === 1 && /^megszakadt/.test(r.log[0].s), JSON.stringify(r));
  r = await run([[5, 20, hot], [5, 40, {...hot, tIn: 380, sootMeas: 18}]]);
  check('sok korommal hűlve nem számít kiégettnek', !r.log[0].b, JSON.stringify(r));
  r = await run([[5, 5, {...drive, dist: 9.6, time: 34}], [7200, 1, {...drive, dist: 14.7, time: 31}], [5, 3, {...drive, dist: 14.8, time: 31.2}]]);
  check('adathézagban nullázódott: az idő csökkenése elárulja', r.log.length === 1 && /nem figyelt/.test(r.log[0].s), JSON.stringify(r));
  // v12: túl hosszú, illetve elfogyott korom mellett tovább futó regen
  const pm = {...hot, sootCalc: 0.8, sootMeas: 10};
  r = await run([[5, 20, hot], [5, 280, {...hot, sootCalc: 8, sootMeas: 12}]]);
  check('25 percig forró regen előtt még nincs jelzés', !r.ev.includes('long'), JSON.stringify(r.ev));
  r = await run([[5, 20, hot], [5, 300, {...hot, sootCalc: 8, sootMeas: 12}]]);
  check('25 perc után egyszer jelez, korom-jelzés nélkül', r.ev.filter(x => x === 'long').length === 1 && !r.ev.includes('nosoot'), JSON.stringify(r.ev));
  r = await run([[5, 20, hot], [5, 30, pm]]);
  check('elfogyott korom: 3 perc előtt nem jelez', !r.ev.includes('nosoot'), JSON.stringify(r.ev));
  r = await run([[5, 20, hot], [5, 60, pm]]);
  check('elfogyott korom, magas mért érték: 3 perc után egyszer jelez', r.ev.filter(x => x === 'nosoot').length === 1, JSON.stringify(r.ev));
  r = await run([[5, 20, hot], [5, 100, {...pm, sootMeas: 5.3}]]);
  check('elfogyott korom, alacsony mért érték: nincs jelzés', !r.ev.includes('nosoot'), JSON.stringify(r.ev));
  r = await run([[5, 20, hot], [5, 5, pm], [1200, 1, pm]]);
  check('adathézag nem ad ki korom-jelzést', !r.ev.includes('nosoot'), JSON.stringify(r.ev));
  // v13: kimaradt és adathézagban véget ért regen (valós esetek, 2026-12-23…27)
  const full = steps => page.evaluate(steps => {
    const D = window.__dpf, st = D.newRegenState(), log = [], ev = []; let ts = 1.8e12;
    for (const [sec, n, o] of steps) for (let i = 0; i < n; i++) { ts += sec * 1000; for (const e of D.regenStep(st, log, {ts, tIn: null, dist: null, sootCalc: null, sootMeas: null, engine: null, durActive: null, odo: null, ...o})) ev.push(e.type); }
    return {ev, log, st, now: ts};
  }, steps);
  const cool = {...on, tIn: 250, sootCalc: 0.5, sootMeas: 5.2};
  r = await full([[5, 5, {...cool, dist: 0, time: 1.3, clr: 724, run: 1600}], [86400, 1, {...cool, dist: 0, run: 4654}], [5, 3, {...cool, dist: 0, time: 2.1, clr: 843, run: 4660}]]);
  check('km-számláló: 119 km ↔ 0 km → egy nem figyelt regen, ≤ 119 km', r.log.length === 1 && r.log[0].missed && r.log[0].intervalMax === 119 && r.log[0].clrAt === 843, JSON.stringify(r));
  check('a nem figyelt regen ideje az „idő a regen óta” értékéből', Math.abs(r.log[0]?.resetAt - (r.now - 10000 - 2.1 * 60000)) < 1000, JSON.stringify(r.log));
  r = await full([[5, 5, {...cool, dist: 1.2, time: 21, clr: 621, run: 140}], [86400, 5, {...cool, dist: 46.3, time: 49, clr: 701, run: 444}]]);
  check('a km és az idő is nőtt, mégis kimaradt egy regen (80 ↔ 45 km)', r.log.length === 1 && Math.abs(r.log[0].intervalMax - 34.9) < 0.01 && r.log[0].resetAt == null, JSON.stringify(r.log));
  r = await full([[5, 5, {...cool, dist: 5.2, time: 21, clr: 621, run: 140}], [86400, 5, {...cool, dist: 25.9, time: 49, clr: 643, run: 444}]]);
  check('kerekítési eltérésből nem lesz regen', r.log.length === 0, JSON.stringify(r.log));
  r = await full([[5, 5, {...cool, dist: 5.2, time: 21, clr: 621, run: 140}], [86400, 5, {...cool, dist: 25.9, time: 49, clr: 12, run: 444}]]);
  check('hibakódtörlés (a számláló visszaugrik) nem regen', r.log.length === 0, JSON.stringify(r.log));
  const hd = {...on, tIn: 620, dist: 47.5, sootCalc: 14.6, sootMeas: 19, time: 50, clr: 703, run: 520};
  r = await full([[5, 5, {...hd, tIn: 490}], [5, 6, hd], [1030, 1, {...cool, tIn: 480, dist: 0, clr: 724, run: 1590}], [5, 3, {...cool, tIn: 450, dist: 0, time: 0.5, clr: 724, run: 1600}]]);
  check('adathézagban véget ért regen: visszaszámolt időtartam (~17 perc)', r.log.length === 1 && r.log[0].est && r.log[0].dur > 960 && r.log[0].dur < 1080 && !r.log[0].durMin, JSON.stringify(r.log));
  r = await full([[5, 5, {...hd, tIn: 490}], [5, 6, hd], [9000, 4, {...cool, dist: 0, time: 0.5, clr: 724, run: 300}]]);
  check('közben leállt a motor: az időtartam csak alsó korlát', r.log.length === 1 && r.log[0].durMin && !r.log[0].est, JSON.stringify(r.log));
  r = await full([[5, 3, {...cool, dist: 0, time: 0.6, clr: 381, run: 900}], [86400, 1, {...cool, tIn: 640, dist: 0, time: 0.1, clr: 422, run: 2449}], [5, 5, {...cool, tIn: 640, dist: 0, time: 0.1, clr: 422, run: 2470}], [5, 60, {...cool, tIn: 300, dist: 0, time: 2, clr: 422, run: 2700}]]);
  check('csatlakozáskor még forró, már nullázott regen nem kétszer szerepel', r.log.length === 1 && r.log[0].intervalMax === 41, JSON.stringify(r.log));
  const id = await page.evaluate(() => {
    const D = window.__dpf, m = (i, tAfter, dp) => ({ts: 1.8e12 + i * 5000, dp, vflow: 9.5, speed: 0, rpm: 980, coolant: 88, tBefore: 250, tAfter, sootMeas: 7});
    return [D.idleFromSamples([...Array(12)].map((_, i) => m(i, i < 6 ? 490 : 420, i < 6 ? 52 : 38))), D.idleFromSamples([...Array(6)].map((_, i) => m(i, 500, 53)))];
  });
  check('alapjárat: a regen utáni forró szakasz nem keveredik a mérésbe', id[0][0].v === 38 && !id[0][0].hot && id[1][0].v === 53 && id[1][0].hot === true, JSON.stringify(id));
  const dr = await page.evaluate(() => {
    const D = window.__dpf, m = (i, active, dpRes) => ({ts: 1.8e12 + i * 5000, active, dpRes, vflow: 60, speed: 80, sootMeas: 15});
    return [D.driveFromSamples([...Array(30)].map((_, i) => m(i, i < 20 ? 1 : 0, i < 20 ? 3.6 : 5))), D.driveFromSamples([...Array(30)].map((_, i) => m(i, 1, 3.6)))];
  });
  check('menet közbeni ellenállás: a regen alatti minták kimaradnak', dr[0].length === 1 && dr[0][0].v === 5 && dr[0][0].n === 10 && dr[1].length === 0, JSON.stringify(dr));
  // Állapot fül: az olajszint-érzékelő nem minősít, a korom-jelzés igen
  const h = await page.evaluate(() => {
    const D = window.__dpf, t = Date.now() - 3600000;
    D.values.oilLevel = 30.3; D.values.oilMin = 32;
    const a = D.health();
    D.regen.log.unshift({id: t, start: t, end: t + 2700000, dur: 2700, status: 'befejezett', hotMs: 2700000, longTs: t + 1500000, noSoot: {ts: t, calc: 0.4, meas: 10}, sootMeas0: 21, sootMeas1: 5.2, sootCalc0: 21, sootCalc1: 0.4, interval: 24.3, dist0: 24.3, maxT: 640});
    const b = D.health(); D.regen.persist(true);
    return {a, b, rep: D.reportText()};
  });
  const oil = h.a.items.find(i => i.k === 'oil');
  check('olajszint: nyers érték, minősítés nélkül, pálcára utal', oil.c === '' && /pálcával/.test(oil.h) && !/min/.test(oil.v), JSON.stringify(oil));
  check('az olajszint nem befolyásolja az értékelést', /kevés az adat/.test(h.a.verdict), h.a.verdict);
  check('korom-jelzés bekerül az értékelésbe és a szerviz-összefoglalóba', /elfogyása után/.test(h.b.verdict) && /túl hosszú, korom nélkül is futott/.test(h.rep) && /pálcával/.test(h.rep), h.b.verdict + ' | ' + h.rep);
  await tab(page, 'state');
  await page.click('#btnDip_high'); await page.click('#btnOil');
  check('olajcsere: az első koppintás még nem rögzít', /még nincs rögzítve/.test(await text(page, '#hOil')) && /Koppints újra/.test(await text(page, '#btnOil')), await text(page, '#hOil'));
  await page.click('#btnOil');
  check('olajcsere után a régi pálcás érték nem számít', !(await page.evaluate(() => window.__dpf.health().items.some(i => i.k === 'dip'))));
  await page.click('#btnDip_high');
  check('max fölötti pálca bekerül az értékelésbe', /max fölött/.test(await text(page, '#hVerdict')), await text(page, '#hVerdict'));
  await page.click('#btnDip_ok');
  check('két percen belül javítható elkoppintás', !/max fölött/.test(await text(page, '#hVerdict') + await text(page, '#hOil')), await text(page, '#hOil'));
  await page.reload(); await page.evaluate(() => window.__dpf.bootP); await tab(page, 'state');
  check('az olajcsere és a pálca újratöltés után megmarad', /Utolsó olajcsere/.test(await text(page, '#hOil')) && /min\. és max/.test(await text(page, '#hOil')), await text(page, '#hOil'));
  await shot(page, 'allapot');
  noErrors(errors); await ctx.close();
}
/* ---------- 17. Félbehagyott regen utáni indulás, korábban megbukott teszt ---------- */
async function esedekes(browser){
  const {ctx, page, errors} = await open(browser, {regenStart: 900, regenEnd: 950, soot0: 21, glowPast: true});
  await connectOk(page);
  check('banner: regenerálás esedékes, ha a számított és a mért korom is a küszöbnél van', await until(page, () => /esedékes/.test(document.getElementById('banner').textContent), null, 8000), await text(page, '#banner'));
  await tab(page, 'log'); await page.click('#btnDtc');
  check('0x60 státusz: korábban megbukott, most nem aktív', await until(page, () => /Korábban megbukott, most nem aktív:.*P067300/.test(document.getElementById('dtcOut').textContent), null, 15000), await text(page, '#dtcOut'));
  check('a korábban megbukott teszt nincs a „nem futott le” számban', /2 bejegyzés/.test(await text(page, '#dtcOut')) && /VAG motorvezérlő \(UDS 19\): nincs/.test(await text(page, '#dtcOut')), await text(page, '#dtcOut'));
  check('bekerül a szerviz-összefoglalóba', /Korábban megbukott.*P067300/.test(await page.evaluate(() => window.__dpf.reportText())));
  await readOnlyChecks(page); noErrors(errors); await ctx.close();
}

(async () => {
  const only = (process.argv[3] || '').split(',').filter(Boolean);   // pl. „fo,eu5”: csak ezek a forgatókönyvek
  const which = (process.argv[2] || process.env.BROWSER || 'chromium').toLowerCase();
  const list = which === 'all' ? ['chromium', 'webkit'] : [which];
  const server = await serve(); url = `http://127.0.0.1:${server.address().port}/`;
  const t0 = Date.now();
  for (const name of list) {
    bname = name;
    let browser;
    try { browser = await pw[name].launch(process.env.PW_EXECUTABLE ? {executablePath: process.env.PW_EXECUTABLE} : {}); }
    catch (e) { scen = 'indítás'; check(`${name} indítása`, false, e.message.split('\n')[0] + ` – telepítés: test/node_modules/.bin/playwright install ${name}`); continue; }
    for (const [fn, label] of [[fo, 'Fő folyamat: csatlakozás, élő adatok, regenerálás, exportok, hibakódok, kereső'], [eu5, 'Régi (EU5) DID-család, hőmérséklet-alapú felismerés'],
      [megszakadas, 'Kapcsolatvesztés regen közben'], [motorleallas, 'Motorleállás regen közben'], [hibak, 'Csatlakozási hibák'], [kitoltes, 'Kitöltő bájtok (robusztusság)'],
      [nyomas, 'Nyomáskülönbség (14F5), regen-védelem, offset'], [munkamenet, 'Kiterjesztett munkamenet elvesztése és helyreállítása'],
      [regenSzakadasban, 'BLE-szakadás közben indult regen: nincs munkamenet-váltás'], [regenCsatlakozaskor, 'Csatlakozás futó regen közben, utána pótolt DID-próba'],
      [atvilagitas, 'Teljes átvilágítás'], [atvilagitasHibak, 'Átvilágítás: mozgó autó, szakadás, felfüggesztés'], [atvilagitasRegen, 'Átvilágítás regen közben, leállítás'],
      [nema, 'Az autó nem válaszol (CAN ERROR)'], [kesoValasz, 'Késve befutó válasz'], [allapotgep, 'Állapotgép: felfűtés, kiégés, késői nullázódás'], [esedekes, 'Esedékes regen, korábban megbukott teszt']]) {
      if (only.length && !only.includes(fn.name)) continue;
      scen = fn.name; console.log(`\n▶ [${name}] ${label}`);
      try { await fn(browser); } catch (e) { check('a forgatókönyv hiba nélkül lefut', false, e.stack); }
    }
    await browser.close();
  }
  server.close();
  const fail = results.filter(r => r.ok === false), warns = results.filter(r => r.warn), pass = results.filter(r => r.ok);
  console.log(`\n${fail.length ? '✘' : '✔'} ${pass.length} sikeres, ${fail.length} sikertelen, ${warns.length} figyelmeztetés · ${Math.round((Date.now() - t0) / 1000)} s`);
  for (const f of fail) console.log(`  ✘ [${f.b}/${f.s}] ${f.name}`);
  for (const w of warns) console.log(`  ⚠ [${w.b}/${w.s}] ${w.name}`);
  process.exit(fail.length ? 1 : 0);
})();
