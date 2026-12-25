import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {RawRepl, crc32, parseProgress} from '../repl.js';
import * as device from '../device.js';
import {FakeRepl} from '../fake-device.js';

const script = readFileSync(new URL('../app.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '');

function page(overrides = {}) {
  const elements = new Map();
  let tick;
  function el(id) {
    if (!elements.has(id)) elements.set(id, {
      checked: false, value: id === 'family' ? 'Brightway' : '', focus() {}, select() {},
    });
    return elements.get(id);
  }
  const document = {getElementById: el, title: 'ESP32 scooter flasher',
    createElement: () => ({}), head: {append() {}}};
  runInNewContext(script, {
    document, window: {isSecureContext: true, addEventListener() {}}, URLSearchParams, Uint8Array,
    setInterval(callback) { tick = callback; }, RawRepl, crc32, parseProgress, FakeRepl, ...device,
    fetch: async () => ({ok: false}), ...overrides,
  });
  return {el, document, tick: () => tick()};
}

test('USB page can reconnect after a failed raw exit closes the port', async () => {
  let closed = 0, selected = 0;
  const serial = {
    addEventListener() {},
    async requestPort() {
      selected++;
      let rx;
      return {
        readable: new ReadableStream({start: controller => { rx = controller; }}),
        writable: new WritableStream({write(bytes) {
          const value = new TextDecoder().decode(bytes);
          if (value === '\r\x01') rx.enqueue(new TextEncoder().encode('raw REPL; CTRL-B to exit\r\n>'));
          if (value === '\x04') rx.enqueue(new TextEncoder().encode('OK## {"ssid":"test","password":"fake"}\n\x04\x04>'));
          if (value === '\r\x02') throw Error('cannot exit raw REPL');
        }}),
        async open() {},
        async close() { closed++; },
      };
    },
  };
  const {el} = page({navigator: {serial, userAgent: 'Desktop'}});
  await el('connect').onclick();
  await el('disconnect').onclick();
  assert.equal(closed, 1);
  assert.match(el('error').textContent, /cannot exit raw REPL/);
  assert.equal(el('connect').disabled, false);
  await el('connect').onclick();
  assert.equal(selected, 2);
  await el('disconnect').onclick();
});

test('USB report includes the failed stage but omits IDs, credentials and response content', async () => {
  let copied;
  const {el} = page({
    navigator: {userAgent: 'Desktop', serial: {addEventListener() {}, requestPort() {}},
      clipboard: {writeText: async report => { copied = report; }}},
    RawRepl: class {
      async open() { this.raw = true; }
      async exec(code) {
        if (code === device.wifiCode()) return '## {"ssid":"FAKE-SSID","password":"FAKE-WIFI","micropython":[1,29,0],"pins":[5,16,17]}';
        if (code === device.infoCode('Brightway')) return '## {"family":"Brightway","uid":"FAKE-UID","version":"0015"}';
        if (code === device.dataCode(true)) return '## {"battery_percent":81,"event":1,"esc_serial":"FAKE-SERIAL"}';
        throw Error('Traceback\nFlashError: connect/UID: FAKE-UID FAKE-SERIAL FAKE-WIFI FAKE-TOKEN 203.0.113.1 aa112233');
      }
    },
  });
  await el('connect').onclick();
  await el('check').onclick();
  await el('copyReport').onclick();
  assert.match(copied, /Connection replies matched: Yes/);
  await el('refresh').onclick();
  el('probeSafe').checked = true;
  el('pins').value = '16,17';
  await el('probe').onclick();
  await el('copyReport').onclick();
  assert.match(copied, /Last operation: probe\nStage: connect\/UID\nError: Controller UID read failed\./);
  assert.match(copied, /Battery percent: 81/);
  assert.match(copied, /MicroPython: 1\.29\.0/);
  assert.match(copied, /GPIO \(TX\/RX\/keep-alive\): 5\/16\/17/);
  assert.doesNotMatch(copied, /FAKE-(UID|SERIAL|WIFI|SSID|TOKEN)|203\.0\.113\.1|aa112233/);
  assert.ok(Buffer.byteLength(copied) < 2048);
  assert.equal(el('reportStatus').textContent, 'Diagnostic report copied.');
});

test('USB check rejects four inconsistent replies and reports the mismatch', async () => {
  let rounds = 0;
  const {el} = page({
    navigator: {userAgent: 'Desktop', serial: {addEventListener() {}, requestPort() {}}},
    RawRepl: class {
      async open() { this.raw = true; }
      async exec(code) {
        if (code === device.wifiCode()) return '## {}';
        return '## ' + JSON.stringify({family: 'Brightway', uid: 'SYNTHETIC-' + ++rounds, version: '0015'});
      }
    },
  });
  await el('connect').onclick();
  await el('check').onclick();
  await el('copyReport').onclick();
  assert.equal(rounds, 4);
  assert.match(el('device').textContent, /No stable controller reply/);
  assert.match(el('reportText').value, /Connection replies matched: No/);
  assert.doesNotMatch(el('reportText').value, /SYNTHETIC-/);
  assert.equal(el('review').disabled, true);
});

test('demo completes the controller workflow without any serial access or installer request', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout']});
  let serialAccess = 0, requests = 0;
  const forbid = () => { throw Error('Demo attempted hardware or network access'); };
  const {el, document} = page({
    window: {location: {search: '?demo=1'}, isSecureContext: true, addEventListener() {}},
    navigator: {get serial() { serialAccess++; return {requestPort: forbid, addEventListener: forbid}; }},
    fetch: () => { requests++; return forbid(); },
    RawRepl: class { constructor() { forbid(); } },
  });
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /href="\?demo=1">Try without hardware/);
  assert.match(html, /id="demoBanner" hidden>DEMO · No hardware<\/p>/);
  assert.doesNotMatch(html, /<script[^>]+https?:/);
  assert.equal(el('demoBanner').hidden, false);
  assert.match(document.title, /\(demo\)$/);
  assert.equal(el('installSection').hidden, true);
  assert.equal(el('unsupported').hidden, true);

  await el('connect').onclick();
  assert.match(el('status').textContent, /Simulated ESP32 connected/);
  el('probeSafe').checked = true;
  el('pins').value = '16,17';
  await el('probe').onclick();
  assert.match(el('probeResult').textContent, /ESC TX → GPIO16/);
  await el('check').onclick();
  assert.match(el('device').textContent, /Brightway.*9999/);
  await el('refresh').onclick();
  assert.equal(el('batteryGauge').textContent, '84 %');
  const light = el('light').onclick();
  assert.equal(el('lightOff').disabled, false);
  el('lightOff').onclick();
  await light;
  assert.match(el('result').textContent, /Simulated tail light switched off/);

  await el('demoSample').onclick();
  assert.match(el('image').textContent, /8192 bytes · Model ID: DEMO/);
  el('file').files = [{name: 'test.bin', size: 4096, arrayBuffer: forbid}];
  el('file').onchange();
  await el('upload').onclick();
  assert.match(el('image').textContent, /4096 bytes · Model ID: DEMO/);
  await el('review').onclick();
  assert.equal(el('confirmBox').hidden, false);
  assert.equal(el('flash').onclick(), undefined);
  el('agree').checked = true;
  el('agree').onchange();
  const start = Date.now(), flash = el('flash').onclick();
  for (let step = 0; step < 69; step++) {
    t.mock.timers.tick(290);
    await new Promise(resolve => setImmediate(resolve));
    if (step === 9) assert.equal(el('progress').value, 10);
  }
  t.mock.timers.tick(1);
  await flash;
  assert.ok(Date.now() - start < 30000);
  assert.equal(el('progress').value, 69);
  assert.match(el('result').textContent, /Simulated firmware update completed successfully/);
  assert.equal(el('demoBanner').hidden, false);
  assert.equal(serialAccess, 0);
  assert.equal(requests, 0);
});

test('desktop auto-refresh keeps the error of another operation on screen', async () => {
  const {el, tick} = page({navigator: {userAgent: 'Desktop'}, window: {
    isSecureContext: true, addEventListener() {}, location: {search: '?demo=1'}}});
  await el('connect').onclick();
  el('autoRefresh').checked = true;
  el('file').files = [];
  await el('upload').onclick();
  assert.match(el('error').textContent, /4 KiB/);
  tick();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.match(el('error').textContent, /4 KiB/);
  assert.equal(el('refreshPaused').hidden, false);
  await el('refresh').onclick();
  assert.equal(el('error').textContent, '');
});

async function usbTimeouts(family) {
  const timeouts = {};
  const {el} = page({
    navigator: {userAgent: 'Desktop', serial: {addEventListener() {}, requestPort() {}}},
    RawRepl: class {
      async open() { this.raw = true; }
      async writeFile() {}
      async exec(code, {timeout} = {}) {
        if (code === device.wifiCode()) return '## {}';
        if (code === device.infoCode(family)) {
          timeouts.info = timeout;
          return '## ' + JSON.stringify({family, version: '0015'});
        }
        if (code === device.inspectCode()) return '## ' + JSON.stringify({family, size: 4096});
        if (code === device.batteryCode()) return '## {"warning":null,"percent":80}';
        timeouts.flash = timeout;
        return '## "done"';
      }
    },
  });
  el('family').value = family;
  await el('connect').onclick();
  await el('check').onclick();
  el('file').files = [{name: 'a.bin', size: 4096, arrayBuffer: async () => new ArrayBuffer(4096)}];
  await el('upload').onclick();
  await el('review').onclick();
  el('agree').checked = true;
  await el('flash').onclick();
  return timeouts;
}

test('USB flash of a LEQI image outlasts the slowest board-side transfer', async () => {
  // 512 chunks, each with a 2 s reply window plus pacing.
  assert.ok((await usbTimeouts('LEQI')).flash > 512 * 2100);
  assert.equal((await usbTimeouts('Brightway')).flash, 600000);
});

test('USB check connection outlasts both silent Brightway retry loops', async () => {
  // bwflash retries the UID and the version 200 times with a 100 ms window each.
  assert.ok((await usbTimeouts('Brightway')).info > 2 * 200 * 100);
});

function usbPage(replies) {
  return page({
    navigator: {userAgent: 'Desktop', serial: {addEventListener() {}, requestPort() {}}},
    RawRepl: class {
      async open() { this.raw = true; }
      async close() { this.raw = false; this.closed = true; }
      async writeFile(bytes, progress) { progress(bytes.length, bytes.length); }
      async exec(code, options) {
        if (code === device.wifiCode()) return '## {}';
        if (code === device.infoCode('Brightway')) return replies.info();
        if (code === device.inspectCode()) return '## {"family":"Brightway","size":4096}';
        if (code === device.batteryCode()) return '## {"warning":null,"percent":80}';
        if (code.includes("flasher.flash('fw.bin'")) return replies.flash(options);
        throw Error('Unexpected command');
      }
    },
  });
}
const controllerReply = () => '## {"family":"Brightway","uid":"FAKE-UID","version":"0015"}';
async function flashOnce(el) {
  await el('connect').onclick();
  await el('check').onclick();
  el('file').files = [{name: 'a.bin', size: 4096, arrayBuffer: async () => new ArrayBuffer(4096)}];
  await el('upload').onclick();
  await el('review').onclick();
  el('agree').checked = true;
  await el('flash').onclick();
}

test('desktop shows the finalization warning only while a flash is running', async () => {
  for (const [outcome, field, text] of [[() => '## "Firmware update completed"', 'result', /completed/],
    [() => { throw Error('verify/dfu_verify: rejected'); }, 'error', /rejected/]]) {
    let during;
    const {el} = usbPage({info: controllerReply, flash: ({onLine}) => {
      onLine('@@ {"done":69,"total":69}');
      during = el('packets').textContent;
      return outcome();
    }});
    await flashOnce(el);
    assert.match(during, /69\/69 · finalizing, keep power on/);
    assert.equal(el('packets').textContent, 'Packet 69/69');
    assert.match(el(field).textContent, text);
  }
});

test('desktop drops the previous transfer result on a new upload and on a new connection', async () => {
  const {el} = usbPage({info: controllerReply, flash: () => '## "Firmware update completed"'});
  await flashOnce(el);
  assert.match(el('result').textContent, /completed/);
  el('file').files = [];
  await el('upload').onclick();
  assert.match(el('error').textContent, /Choose a raw .bin/);
  assert.equal(el('result').textContent, '');

  const second = usbPage({info: controllerReply, flash: () => '## "Firmware update completed"'});
  await flashOnce(second.el);
  await second.el('disconnect').onclick();
  assert.match(second.el('result').textContent, /completed/);
  await second.el('connect').onclick();
  assert.equal(second.el('result').textContent, '');
  assert.equal(second.el('packets').textContent, 'No transfer running.');
  assert.equal(second.el('progress').value, 0);
});

test('desktop drops the old controller identity when a connection check fails', async () => {
  let info = controllerReply;
  const {el} = usbPage({info: () => info()});
  await el('connect').onclick();
  await el('check').onclick();
  el('showSerials').checked = true;
  el('showSerials').onchange();
  assert.match(el('serials').textContent, /FAKE-UID/);
  info = () => { throw Error('connect/UID: no reply; check wiring'); };
  await el('check').onclick();
  assert.match(el('error').textContent, /check wiring/);
  assert.equal(el('device').textContent, 'Controller read failed.');
  assert.doesNotMatch(el('serials').textContent, /FAKE-UID/);
});

test('desktop hides private identifiers again after a new connection', async () => {
  const {el} = usbPage({info: controllerReply});
  await el('connect').onclick();
  el('showSerials').checked = true;
  await el('disconnect').onclick();
  await el('connect').onclick();
  await el('check').onclick();
  assert.equal(el('serials').hidden, true);
  assert.equal(el('serials').textContent, '');
});
