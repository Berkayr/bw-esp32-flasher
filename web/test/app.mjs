import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {RawRepl} from '../repl.js';
import {resultFrom, wifiCode} from '../device.js';

const script = readFileSync(new URL('../app.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '');

test('USB page can reconnect after a failed raw exit closes the port', async () => {
  const elements = new Map();
  function el(id) {
    if (!elements.has(id)) elements.set(id, {checked: false, value: 'Brightway'});
    return elements.get(id);
  }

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
  runInNewContext(script, {
    document: {getElementById: el}, window: {isSecureContext: true, addEventListener() {}},
    navigator: {serial, userAgent: 'Desktop'}, setInterval() {}, RawRepl, resultFrom, wifiCode,
    fetch: async () => ({ok: false}),
  });
  await el('connect').onclick();
  await el('disconnect').onclick();
  assert.equal(closed, 1);
  assert.match(el('error').textContent, /cannot exit raw REPL/);
  assert.equal(el('connect').disabled, false);
  await el('connect').onclick();
  assert.equal(selected, 2);
  await el('disconnect').onclick();
});
