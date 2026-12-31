/* DPF Figyelő – szimulált Vgate iOS-Vlink (ELM327 BLE) + VW EA288 motorvezérlő a böngészőben.
   A run.js Playwright addInitScript-tel tölti be; lecseréli a navigator.bluetooth-t.
   Beállítás: window.__mockCfg = {...} a mock előtt (lásd DEFAULTS).
   Vezérlés / megfigyelés a tesztből: window.__mock (cmds, forbidden, drop(), failWrites(ms), t()).
   Az alvázszám és a cikkszám szándékosan hamis. */
(() => {
  const DEFAULTS = {
    name: 'IOS-Vlink',
    family: 'eu6',            // 'eu6': 208B/208C/208D/2089/207D/406C/20D8 · 'eu5': 114F/114E/1156/115E/178C (207D, 406C, 20D8 nincs)
    regenStart: 10,           // s a requestDevice-tól: regenerálás indul
    regenEnd: 22,             // s: regenerálás vége, a km-számláló nullázódik
    engineOffAt: null,        // s: a motor leáll (fordulat 0), nullázódás nélkül
    latency: 8,               // ms válaszkésleltetés
    pad: null,                // pl. 0xAA: a többkeretes válasz utolsó sorát kitöltő bájtokkal írja ki
    dp14f5: null,             // null: nincs 14F5 · 'default': alap munkamenetben is válaszol · 'ext': csak 1003 után (alapban 7F 22 31)
    no7A: false,              // a valódi autóhoz hasonlóan nincs OBD 7A (DPF nyomás) PID
    dpRun: -5,                // nyomáskülönbség járó motornál, regen nélkül (hPa)
    dpOff: 0.5,               // nyomáskülönbség álló motornál (érzékelő-offset, hPa)
    survey: false,            // az átvilágítás többlet-adatai (DID-ek, OBD 34/41/4F/77/85, műszerfal a 714-en; a 710 és a 746 néma)
    parked: false,            // álló autó (sebesség 0)
    gattError: null,          // 'network' | 'bare' → gatt.connect() hibával tér vissza
    requestError: null,       // 'number' | 'cancel' → requestDevice() hibával tér vissza
    writeWithoutResponse: false,  // a Vgate karakterisztika tulajdonságai: write + notify
    noBluetooth: false,       // Safari-szerű környezet: nincs navigator.bluetooth
    requireActivation: true   // requestDevice csak felhasználói gesztusból (mint a valódi Web Bluetooth)
  };
  const cfg = Object.assign({}, DEFAULTS, window.__mockCfg || {});
  if (cfg.noBluetooth) { try { Object.defineProperty(navigator, 'bluetooth', {value: undefined, configurable: true}); } catch {} return; }

  const SVC = 'e7810a71-73ae-499d-8c15-faa9aef0c3f2';
  const CHR = 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f';
  const FAKE_VIN = 'TESZTVIN000000000';
  const FAKE_PART = '04L906000XX';

  /* Tiltott szolgáltatások (írás, rutin, hibatörlés, security access, programozás, reset, I/O vezérlés, memóriaírás) */
  const FORBIDDEN = [/^04/, /^14/, /^2E/, /^31/, /^2F/, /^27/, /^11/, /^1002/, /^28/, /^85/, /^3B/, /^3D/, /^34/, /^35/, /^36/, /^37/];

  const wait = ms => new Promise(r => setTimeout(r, ms));
  const dom = (msg, name) => new DOMException(msg, name);
  const hx = (n, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');
  const u16 = v => { v = Math.round(v) & 0xFFFF; return [v >> 8, v & 255]; };
  const s16 = v => u16(Math.round(v) & 0xFFFF);
  const u24 = v => [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  const u32 = v => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  const k10 = T => u16(T * 10 + 2731);
  const ascii = s => [...s].map(c => c.charCodeAt(0));
  const norm = u => typeof u === 'number' ? '0000' + hx(u, 4).toLowerCase() + '-0000-1000-8000-00805f9b34fb'
    : (/^[0-9a-f]{4}$/i.test(u) ? '0000' + u.toLowerCase() + '-0000-1000-8000-00805f9b34fb' : String(u).toLowerCase());

  const mock = window.__mock = {
    cfg, cmds: [], forbidden: [], t0: null, session: 1, sessionTs: 0, requestOptions: null, writeFailUntil: 0,
    t(){ return this.t0 == null ? 0 : (Date.now() - this.t0) / 1000; },
    count(re){ return this.cmds.filter(c => re.test(c)).length; },
    drop(){ device.gatt._remoteDisconnect(); },
    failWrites(ms){ this.writeFailUntil = Date.now() + ms; }   // iOS-felfüggesztés utáni állapot: a BLE-írás puszta számmal hibázik
  };

  /* ---------- Szimulált motor ---------- */
  function sim(){
    const t = mock.t();
    const off = cfg.engineOffAt != null && t >= cfg.engineOffAt;
    const R = !off && t >= cfg.regenStart && t < cfg.regenEnd;
    const done = t >= cfg.regenEnd && !(cfg.engineOffAt != null && cfg.engineOffAt < cfg.regenEnd);
    const span = cfg.regenEnd - cfg.regenStart;
    const sootCalc = t < cfg.regenStart ? (cfg.soot0 ?? 18.4) : (R || off) ? Math.max(4, 18.4 - (Math.min(t, cfg.engineOffAt ?? t) - cfg.regenStart) * 14.4 / span) : 4.0;
    return {
      t, R, off, regenSeen: t >= cfg.regenStart,
      regenDur: R ? Math.floor(t - cfg.regenStart) + 1 : 0,
      dist: done ? (t - cfg.regenEnd) * 0.02 : 31.2 + t * 0.02,
      minutes: done ? 0 : 42,
      sootCalc, sootMeas: done ? 5.3 + (t - cfg.regenEnd) * 0.01 : sootCalc * 1.4,
      tBefore: R ? 625 : off ? 430 : 280, tAfter: R ? 510 : off ? 400 : 255, tSurface: R ? 601 : 259, oil: 92,
      dp: off ? cfg.dpOff : R ? 75 : cfg.dpRun,
      rpm: off ? 0 : 1700 + Math.round(Math.sin(t) * 50), speed: off || cfg.parked || (cfg.parkUntil && t < cfg.parkUntil) ? 0 : 62
    };
  }

  /* ---------- UDS 22: DID-ek ---------- */
  const DIDS_COMMON = {
    '11B2': s => k10(s.tBefore),
    '10F9': s => k10(s.tAfter),
    '11BE': s => k10(s.oil),
    '295A': () => u24(350123),
    '20A1': s => k10(s.tSurface),   // „ismeretlen” – a DID-keresőnek (DPF felület, k10)
    '20B4': s => s16(s.dp),          // „ismeretlen” – a DID-keresőnek (nyomáskülönbség, s16 hPa)
    'F187': () => ascii(FAKE_PART),
    'F189': () => ascii('9999'),
    'F190': () => ascii(FAKE_VIN)
  };
  const DIDS_EU6 = {
    '208B': s => u16(s.sootCalc * 100),
    '208C': s => s16(s.sootMeas * 100),
    '208D': s => u16(s.dist * 10),
    '2089': s => u16(s.minutes),
    '207D': s => u16(s.regenDur),
    '406C': () => u16(10240),
    '20D8': () => u16(315)
  };
  const DIDS_EU5 = {
    '114F': s => u16(s.sootCalc * 100),
    '114E': s => s16(s.sootMeas * 100),
    '1156': s => u32(Math.round(s.dist * 1000)),
    '115E': s => u32(s.minutes * 60),
    '178C': () => u16(1024)
  };
  const DIDS = Object.assign({}, DIDS_COMMON, cfg.family === 'eu5' ? DIDS_EU5 : DIDS_EU6, cfg.dp14f5 ? {'14F5': s => s16(s.dp)} : {});
  const SURVEY = {'1793': () => u16(11000), '178C': () => u16(1025), '10FF': () => s16(35), '1105': () => s16(-20), '1100': () => s16(180), '1104': () => s16(-195),
    '1057': () => u16(65000), '11C1': () => [0]};   // 1057: hihetetlen érték (65 bar)
  const CLUSTER = {'2203': () => u24(346100), '2206': () => [38]};
  if (cfg.survey) Object.assign(DIDS, SURVEY);
  const EXT_ONLY = new Set([...(cfg.dp14f5 === 'ext' ? ['14F5'] : []), ...(cfg.survey ? ['1793','1100'] : [])]);
  const pendingOnce = new Set([cfg.family === 'eu5' ? '178C' : '406C']);   // első kérésre 7F 22 78 (válasz függőben)

  /* ---------- OBD mode 01 ---------- */
  const SUPPORTED = ['01','04','05','0B','0C','0D','0F','10','11','1C','1F','20','21','23','2C','2D','31','33','40','42','46','49','5C','5E','60',
    '62','69','6B','70','73','78','7A','7C','80','83','8B','A0','A6', ...(cfg.survey ? ['34','41','4F','77','85'] : [])].filter(p => !(cfg.no7A && p === '7A'));
  function mask(base){
    let m = 0;
    for (const p of SUPPORTED) { const n = parseInt(p, 16) - base; if (n >= 1 && n <= 32) m |= 1 << (32 - n); }
    return u32(m >>> 0);
  }
  function pid01(pid, s){
    const p = parseInt(pid, 16);
    if (p % 0x20 === 0) return (p === 0 || SUPPORTED.includes(pid)) ? mask(p) : null;
    if (!SUPPORTED.includes(pid)) return null;
    switch (pid) {
      case '01': return [0x82, 0x07, 0x61, 0x00];          // MIL ég, 2 kód
      case '04': return [s.off ? 0 : 89];
      case '05': return [126];
      case '0B': return [s.R ? 135 : 105];
      case '0C': return u16(s.rpm * 4);
      case '0D': return [s.speed];
      case '0F': return [60];
      case '10': return u16(s.off ? 0 : 1850);
      case '11': return [40];
      case '1C': return [0x06];
      case '1F': return u16(s.t);
      case '21': return u16(120);
      case '23': return u16(9000);
      case '2C': return [64];
      case '2D': return [128];
      case '31': return u16(4520);
      case '33': return [100];
      case '34': return [0x15, 0x83, 0x81, 0x6F];   // valódi válaszok (2026-12-08)
      case '41': return [0x00, 0x0E, 0xEB, 0x62];
      case '4F': return [0x20, 0, 0, 0];
      case '77': return [0x03, 0x60, 0x49, 0, 0];
      case '85': return [0x07, 0, 4, 0, 4, 0x7A, 0, 0, 0, 0];
      case '42': return u16(14100);
      case '46': return [45];
      case '49': return [50];
      case '5C': return [132];
      case '5E': return u16(64);
      case '62': return [165];
      case '69': return [0x07, 64, 60, 120, 0, 0];
      case '6B': return [0x01, 140, 0, 0, 0];
      case '70': return [0x03, ...u16(180 / 0.03125), ...u16(172 / 0.03125), 0, 0, 0, 0, 0];
      case '73': return [0x01, ...u16(11500), 0, 0];
      case '78': return [0x0F, ...u16((s.tBefore + 40) * 10), ...u16((s.tBefore - 30 + 40) * 10), ...u16((s.tAfter + 40) * 10), ...u16((s.tAfter - 20 + 40) * 10)];
      case '7A': return [0x07, ...s16(s.dp * 10), ...u16(10150), ...u16(10080)];
      case '7C': return [0x03, ...u16((s.tBefore + 40) * 10), ...u16((s.tAfter + 40) * 10), 0, 0, 0, 0];
      case '83': return [0x01, ...u16(85), 0, 0];
      case '8B': return [0x07, s.regenSeen ? 0x01 : 0x00, s.R ? 255 : 128, ...u16(1900), ...u16(32)];   // bit0 a regen után 1-en ragad (mint az autón)
      case 'A6': return u32(3501230);
    }
    return null;
  }

  /* ---------- ELM327 ---------- */
  const elm = {echo: true, spaces: true, lf: false, headers: false, sh: '7DF', cra: ''};
  mock.elm = elm;
  const bytes = b => b.map(x => hx(x)).join(elm.spaces ? ' ' : '');
  function frames(payload){
    if (payload.length <= 7) return [bytes(payload)];
    const sp = elm.spaces ? ' ' : '';
    const lines = [hx(payload.length, 3), '0:' + sp + bytes(payload.slice(0, 6))];
    for (let i = 6, n = 1; i < payload.length; i += 7, n++) {
      let chunk = payload.slice(i, i + 7);
      if (cfg.pad != null) while (chunk.length < 7) chunk.push(cfg.pad);
      lines.push(hx(n % 16, 1) + ':' + sp + bytes(chunk));
    }
    return lines;
  }
  const neg = (sid, nrc) => frames([0x7F, sid, nrc]);
  const reply = lines => { const eol = elm.lf ? '\r\n' : '\r'; return lines.join(eol) + eol + eol + '>'; };

  function at(c){
    const a = c.slice(2);
    if (a === 'Z' || a === 'WS') { Object.assign(elm, {echo: true, spaces: true, lf: false, headers: false, sh: '7DF', cra: ''}); return reply(['', '', 'ELM327 v2.2']); }
    if (a === 'D') { Object.assign(elm, {echo: true, spaces: true, headers: false}); return reply(['OK']); }
    const flag = {E: 'echo', S: 'spaces', L: 'lf', H: 'headers'}[a[0]];
    if (flag && /^[01]$/.test(a.slice(1))) { elm[flag] = a[1] === '1'; return reply(['OK']); }
    if (a === 'I') return reply(['ELM327 v2.2']);
    if (a === '@1') return reply(['OBDII to RS232 Interpreter']);
    if (a === 'RV') return reply([(mock.volts || 12.6).toFixed(1) + 'V']);
    if (a === 'DP') return reply(['ISO 15765-4 (CAN 11/500)']);
    if (a === 'DPN') return reply(['A6']);
    if (/^SH[0-9A-F]{3}$/.test(a)) elm.sh = a.slice(2);
    if (/^CRA/.test(a)) elm.cra = a.slice(3);
    if (/^(SPA?[0-9A-C]|TPA?[0-9A-C]|AT[0-2]|SH[0-9A-F]{3,8}|CRA[0-9A-FX]{0,8}|ST[0-9A-F]{2}|CAF[01]|CFC[01]|M[01]|AL|NL|R[01]|PC)$/.test(a)) return reply(['OK']);
    return reply(['?']);
  }

  const DTC_VAG = [[0x00, 0x13, 0x7A, cfg.glowPast ? 0x60 : 0xAF], [0x00, 0x12, 0x34, 0x50], [0x00, 0x45, 0x67, 0x10]];   // 1 aktív (P067300), 2 „teszt nem futott le”
  function ecu(c){
    const s = sim(), sid = parseInt(c.slice(0, 2), 16), now = Date.now();
    if (!/^7(E0|DF)$/.test(elm.sh) || (elm.cra && elm.cra !== '7E8')) {   // más vezérlő (vagy rossz szűrő)
      (mock.other = mock.other || []).push(elm.sh + ':' + c);
      if (!cfg.survey || elm.sh !== '714' || elm.cra !== '77E' || c.slice(0, 2) !== '22') return ['NO DATA'];
      const f = CLUSTER[c.slice(2, 6)]; return f ? frames([0x62, parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16), ...f()]) : neg(0x22, 0x31);
    }
    if (mock.session === 3 && now - mock.sessionTs > 5000) mock.session = 1;   // S3-időzítő: kérés nélkül 5 s után vissza alapba
    mock.sessionTs = now;
    switch (c.slice(0, 2)) {
      case '01': { const d = pid01(c.slice(2, 4), s); return d ? frames([0x41, parseInt(c.slice(2, 4), 16), ...d]) : ['NO DATA']; }
      case '03': return frames([0x43, 2, 0x06, 0x73, 0x04, 0x01]);
      case '07': return frames([0x47, 0]);
      case '0A': return frames([0x4A, 1, 0x06, 0x73]);
      case '09':
        if (c === '0902') return frames([0x49, 0x02, 0x01, ...ascii(FAKE_VIN)]);
        if (c === '0900') return frames([0x49, 0x00, 0x54, 0x40, 0x00, 0x00]);
        return ['NO DATA'];
      case '22': {
        const did = c.slice(2, 6), f = DIDS[did];
        if (c.length !== 6 || !f) return neg(0x22, 0x31);
        if (EXT_ONLY.has(did) && mock.session !== 3) return neg(0x22, 0x31);
        if (pendingOnce.delete(did)) return neg(0x22, 0x78);
        return frames([0x62, parseInt(did.slice(0, 2), 16), parseInt(did.slice(2), 16), ...f(s)]);
      }
      case '10':
        if (c === '1003') { mock.session = 3; return frames([0x50, 0x03, 0x00, 0x32, 0x01, 0xF4]); }
        if (c === '1001') { mock.session = 1; return frames([0x50, 0x01, 0x00, 0x32, 0x01, 0xF4]); }
        return neg(0x10, 0x12);
      case '3E': return frames([0x7E, 0x00]);
      case '19':
        if (c === '1902FF') return frames([0x59, 0x02, 0xFF, ...DTC_VAG.flat()]);
        return neg(0x19, 0x12);
    }
    return neg(sid, 0x11);
  }

  function handle(raw){
    const c = raw.replace(/\s+/g, '').toUpperCase();
    if (!c) return reply([]);
    mock.cmds.push(c);
    if (c.startsWith('AT')) return at(c);
    if (!/^[0-9A-F]+$/.test(c) || c.length % 2) return reply(['?']);
    if (FORBIDDEN.some(r => r.test(c))) { mock.forbidden.push(c); return reply(neg(parseInt(c.slice(0, 2), 16), 0x11)); }
    if (mock.canError) return reply(['CAN ERROR']);   // az autó alszik / nincs gyújtás: az adapter él, a busz nem nyugtáz
    return reply(ecu(c));
  }

  /* ---------- Web Bluetooth ---------- */
  class Characteristic extends EventTarget {
    constructor(service){
      super(); this.service = service; this.uuid = CHR; this.value = null; this._notifying = false; this._in = ''; this._q = Promise.resolve();
      this.properties = {broadcast: false, read: false, writeWithoutResponse: !!cfg.writeWithoutResponse, write: true, notify: true, indicate: false,
        authenticatedSignedWrites: false, reliableWrite: false, writableAuxiliaries: false};
    }
    async startNotifications(){ if (!device.gatt.connected) throw dom('GATT Server is disconnected. Cannot perform GATT operations.', 'NetworkError'); this._notifying = true; return this; }
    async stopNotifications(){ this._notifying = false; return this; }
    async writeValue(v){ return this._write(v); }
    async writeValueWithResponse(v){ return this._write(v); }
    async writeValueWithoutResponse(v){ if (!this.properties.writeWithoutResponse) throw dom('GATT operation not permitted.', 'NotSupportedError'); return this._write(v); }
    async _write(v){
      if (!device.gatt.connected) throw dom('GATT Server is disconnected. Cannot perform GATT operations.', 'NetworkError');
      if (Date.now() < mock.writeFailUntil) throw 2;   // így viselkedik a Bluefy iOS-felfüggesztés után
      const u8 = v instanceof Uint8Array ? v : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v);
      if (u8.length > 20) throw dom('Value is longer than the negotiated MTU.', 'InvalidModificationError');
      await wait(1);
      this._in += new TextDecoder().decode(u8);
      let i;
      while ((i = this._in.indexOf('\r')) >= 0) { const cmd = this._in.slice(0, i); this._in = this._in.slice(i + 1); this._respond(cmd); }
    }
    _respond(cmd){
      const echo = elm.echo ? cmd + '\r' : '';
      const lat = mock.slowNext ? mock.slowNext : cfg.latency; mock.slowNext = 0;   // egyszeri késő válasz (időtúllépés-próba)
      const out = echo + handle(cmd), gen = device.gatt._gen;
      this._q = this._q.then(async () => {
        await wait(lat);
        for (let i = 0; i < out.length; i += 20) {   // 20 bájtos BLE-értesítésekben, mint a valódi adapter
          if (!device.gatt.connected || device.gatt._gen !== gen) return;
          this._notify(out.slice(i, i + 20));
          await wait(1);
        }
      });
    }
    _notify(str){
      if (!this._notifying) return;
      const b = new TextEncoder().encode(str);
      this.value = new DataView(b.buffer);
      this.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }
  class Service {
    constructor(dev){ this.device = dev; this.uuid = SVC; this.isPrimary = true; this._c = new Characteristic(this); }
    async getCharacteristics(){ return [this._c]; }
    async getCharacteristic(u){ if (norm(u) !== CHR) throw dom('No Characteristics matching UUID ' + u + ' found in Service.', 'NotFoundError'); return this._c; }
  }
  class Gatt {
    constructor(dev){ this.device = dev; this.connected = false; this._gen = 0; this._allowed = new Set(); }
    async connect(){
      await wait(30);
      if (cfg.gattError === 'network') throw dom('Connection attempt failed.', 'NetworkError');
      if (cfg.gattError === 'bare') throw undefined;
      this.connected = true; this._gen++; return this;
    }
    disconnect(){ this._remoteDisconnect(); }
    _remoteDisconnect(){
      if (!this.connected) return;
      this.connected = false; this._gen++; service._c._notifying = false; service._c._in = '';
      this.device.dispatchEvent(new Event('gattserverdisconnected'));
    }
    async getPrimaryService(u){
      if (!this.connected) throw dom('GATT Server is disconnected. Cannot retrieve services.', 'NetworkError');
      const n = norm(u);
      if (!this._allowed.has(n)) throw dom('Origin is not allowed to access the service. Add it to optionalServices.', 'SecurityError');
      if (n !== SVC) throw dom('No Services matching UUID ' + u + ' found in Device.', 'NotFoundError');
      return service;
    }
    async getPrimaryServices(){ if (!this.connected) throw dom('GATT Server is disconnected.', 'NetworkError'); return this._allowed.has(SVC) ? [service] : []; }
  }
  class Device extends EventTarget {
    constructor(){ super(); this.id = 'mock-ios-vlink'; this.name = cfg.name; this.gatt = new Gatt(this); }
  }
  const device = new Device(), service = new Service(device);

  const bluetooth = {
    async getAvailability(){ return true; },
    async requestDevice(opts){
      if (cfg.requireActivation && navigator.userActivation && !navigator.userActivation.isActive)
        throw dom('Must be handling a user gesture to show a permission request.', 'SecurityError');
      if (!opts || (!opts.acceptAllDevices && !(opts.filters && opts.filters.length)))
        throw new TypeError("Either 'filters' should be present or 'acceptAllDevices' should be true.");
      mock.requestOptions = JSON.parse(JSON.stringify(opts));
      await wait(50);
      if (cfg.requestError === 'number') throw 2;
      if (cfg.requestError === 'cancel') throw dom('User cancelled the requestDevice() chooser.', 'NotFoundError');
      for (const u of (opts.optionalServices || [])) device.gatt._allowed.add(norm(u));
      for (const f of (opts.filters || [])) for (const u of (f.services || [])) device.gatt._allowed.add(norm(u));
      if (mock.t0 == null) mock.t0 = Date.now();
      return device;
    }
  };
  Object.defineProperty(navigator, 'bluetooth', {value: bluetooth, configurable: true});
})();
