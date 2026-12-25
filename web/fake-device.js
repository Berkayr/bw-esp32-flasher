import {crc32} from './repl.js';
import {wifiCode, infoCode, dataCode, lightCode, batteryCode, inspectCode, flashCode} from './device.js';

const reply = value => '## ' + JSON.stringify(value);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const demoData = {battery_percent: 84, voltage: 37.6, battery_temperature: 24,
  esc_temperature: 29, event: 1, esc_version: '9999'};

export class FakeRepl {
  constructor(family) {
    this.family = family;
    this.closed = true;
    this.raw = false;
    this.image = null;
  }

  async open() { this.closed = false; this.raw = true; }
  async close() { this.closed = true; this.raw = false; }

  async writeFile(bytes, progress) {
    this.image = {family: this.family(), size: bytes.length, model_id: 'DEMO',
      crc: crc32(bytes)};
    progress(bytes.length, bytes.length);
  }

  poke() { this.stopLight?.(); }

  async exec(code, {onLine} = {}) {
    if (!this.raw) throw Error('Connect the simulated ESP32 first');
    if (code === wifiCode()) return reply({micropython: [1, 29, 0], pins: [5, 16, 17]});
    if (code === infoCode('Brightway')) return reply({family: 'Brightway', version: '9999', uid: 'DEMO0000'});
    if (code === infoCode('LEQI')) return reply({family: 'LEQI', version: '9999'});
    if (code === dataCode(true) || code === dataCode(false)) return reply(demoData);
    if (code === batteryCode()) return reply({warning: null, percent: demoData.battery_percent});
    if (code === lightCode()) {
      await new Promise(resolve => {
        const timer = setTimeout(() => this.poke(), 2000);
        this.stopLight = () => { clearTimeout(timer); this.stopLight = null; resolve(); };
      });
      return reply('Simulated tail light switched off.');
    }
    if (code.includes('probe.run(')) return reply(['Demo wiring: ESC TX → GPIO16, ESC RX → GPIO5, keep-alive → GPIO17.']);
    if (this.image && code === inspectCode()) return reply(this.image);
    if (this.image && (code === flashCode(this.image, false) || code === flashCode(this.image, true))) {
      const total = 69;
      const started = Date.now();
      for (let done = 1; done <= total; done++) {
        await wait(Math.max(0, started + (done * 20000 / total) - Date.now()));
        onLine('@@ ' + JSON.stringify({done, total}));
      }
      return reply('Simulated firmware update completed successfully.');
    }
    throw Error('Unsupported simulated operation');
  }
}
