import {RawRepl, parseProgress, crc32} from './repl.js';
import {wifiCode, infoCode, dataCode, lightCode, batteryCode, probeCode, inspectCode, flashCode, resultFrom, diagnosticReport} from './device.js';
import {FakeRepl} from './fake-device.js';
const el = id => document.getElementById(id);
const demo = new URLSearchParams(window.location?.search).get('demo') === '1';
const supported = !demo && window.isSecureContext && 'serial' in navigator &&
  !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) &&
  !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let repl = null, busy = false, lightOn = false, info = null, image = null, data = {}, reviewing = false, installerReady = false;
let board = {}, operation = '-', error = '', packet = {done: 0, total: 0}, override = false;
let repliesMatch = null, reportFamily, transfer = '';
const family = () => el('family').value;
const ready = () => !!repl?.raw && !repl.fault && !busy;
function clearReview() {
  reviewing = false;
  el('confirmBox').hidden = true;
  el('agree').checked = el('batteryOverride').checked = false;
}
const unreadError = () => !!error && operation !== 'data';
function controls() {
  const idle = ready();
  el('refreshPaused').hidden = !idle || !el('autoRefresh').checked || !unreadError();
  for (const id of ['check', 'upload', 'probe', 'family', 'file', 'pins', 'probeSafe']) el(id).disabled = !idle;
  for (const id of ['light', 'refresh', 'autoRefresh']) el(id).disabled = !idle || family() !== 'Brightway';
  el('lightOff').disabled = !lightOn;
  el('connect').disabled = !(demo || supported) || busy || !!repl;
  el('disconnect').disabled = busy || !repl;
  el('demoSample').disabled = !idle;
  el('install').disabled = !supported || busy || !!repl || !installerReady;
  el('installer').hidden = !!repl || busy || !supported;
  el('review').disabled = !idle || !image || info?.family !== image.family;
  el('flash').disabled = !idle || !reviewing || !el('agree').checked ||
    (!el('overrideLabel').hidden && !el('batteryOverride').checked);
}
function renderData() {
  const value = (key, unit = '') => data[key] == null ? 'Unavailable' : data[key] + unit;
  el('batteryGauge').textContent = value('battery_percent', ' %');
  el('batteryMeter').hidden = data.battery_percent == null;
  el('batteryMeter').value = data.battery_percent ?? 0;
  el('liveData').textContent = 'Voltage: ' + value('voltage', ' V') + '\nBattery temperature: ' + value('battery_temperature', ' °C') +
    '\nESC temperature: ' + value('esc_temperature', ' °C') + '\nEvent: ' + (data.event === 1 ? 'Normal' : data.event === 16 ? 'No dashboard / host timeout' : value('event'));
  el('deviceData').textContent = 'ESC firmware: ' + value('esc_version') + ' (' + value('esc_date') + ')\nBMS firmware: ' +
    value('bms_version') + ' (' + value('bms_date') + ')\nBattery manufacture date: ' + value('battery_date') + '\nCharge cycles: ' + value('cycles');
  el('serials').hidden = !el('showSerials').checked;
  el('serials').textContent = el('showSerials').checked ? 'Battery: ' + value('battery_serial') + '\nESC: ' + value('esc_serial') +
    '\nScooter: ' + value('scooter_serial') + '\nUID: ' + (info?.uid ?? 'Unavailable') : '';
}
async function job(name, label, action) {
  if (busy) return;
  busy = true;
  operation = name;
  reportFamily = family();
  error = '';
  packet = {done: 0, total: 0};
  el('error').textContent = '';
  el('status').textContent = label + (demo ? '' : ' · keep power connected');
  controls();
  try { await action(); }
  catch (e) { error = el('error').textContent = e.message; }
  finally {
    busy = false;
    if (transfer) el('packets').textContent = transfer;
    el('status').textContent = demo ? (repl ? 'Simulated ESP32 connected' : 'Simulated ESP32 disconnected') :
      repl?.fault ? 'USB connection lost or timed out. Keep power on; read the error before reconnecting.' :
      repl ? 'USB connected · Wi-Fi off · ready' : 'USB disconnected';
    controls();
  }
}
const execute = async (code, options) => resultFrom(await repl.exec(code, options));
function progress(done, total, text) {
  el('progress').max = total;
  el('progress').value = done;
  transfer = `${text} ${done}/${total}`;
  el('packets').textContent = transfer +
    (done === total ? (demo ? ' · simulation' : ' · finalizing, keep power on') : '');
}
function clearTransfer() {
  transfer = el('result').textContent = '';
  el('progress').max = 1;
  el('progress').value = 0;
  el('packets').textContent = 'No transfer running.';
}
el('connect').onclick = () => job('connect', 'Connecting to ESP32', async () => {
  const connection = demo ? new FakeRepl(family) : new RawRepl(await navigator.serial.requestPort());
  await connection.open();
  repl = connection;
  board = {}; override = false; repliesMatch = null;
  el('showSerials').checked = false;
  info = image = null; data = {}; clearReview(); clearTransfer(); renderData();
  el('device').textContent = 'No controller read yet.';
  el('image').textContent = 'No validated image.';
  // No ESC access until the radio is off, including after every reconnect.
  el('wifi').textContent = '';
  const wifi = resultFrom(await repl.exec(wifiCode()));
  board = {micropython: wifi.micropython, pins: wifi.pins};
  if (!demo) el('wifi').textContent = `Phone Wi-Fi: ${wifi.ssid} · Password: ${wifi.password}. After USB disconnect, reset the ESP32 to enable Wi-Fi.`;
});
el('disconnect').onclick = () => job('disconnect', demo ? 'Disconnecting simulated ESP32' : 'Disconnecting USB', async () => {
  try { await repl.close(); }
  finally {
    if (repl.closed) {
      repl = null; info = image = null; data = {}; clearReview(); renderData();
    }
  }
});
el('check').onclick = () => job('info', 'Checking controller', async () => {
  info = null; repliesMatch = null; clearReview(); renderData();
  el('device').textContent = 'Reading controller…';
  const code = infoCode(family());
  // A silent Brightway line takes over 20 s to report its wiring error; allow for both retry loops.
  const read = () => execute(code, {timeout: 60000}).catch(e => {
    el('device').textContent = 'Controller read failed.';
    throw e;
  });
  let previous = await read();
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await read();
    if (['family', 'uid', 'version', 'region'].every(key => previous[key] === current[key])) {
      info = current; break;
    }
    previous = current;
  }
  repliesMatch = !!info;
  if (!info) {
    el('device').textContent = 'No stable controller reply.';
    throw Error('connect: replies differ between reads; check wiring and try again');
  }
  el('device').textContent = `${info.family} · Version: ${info.version}` + (info.region ? ' · Region: ' + info.region : '');
  renderData();
});
el('light').onclick = () => job('light', demo ? 'Simulated tail light on' : 'Tail light on (max 60 s)', async () => {
  clearReview(); lightOn = true; controls();
  try { el('result').textContent = await execute(lightCode(), {timeout: 70000}); }
  finally { lightOn = false; }
});
// A failed write is reported by the pending light command.
el('lightOff').onclick = async () => { try { await repl?.poke(); } catch {} };
async function readData(full) {
  const saved = Object.fromEntries(Object.entries(data).filter(([key]) =>
    !['battery_percent', 'voltage', 'battery_temperature', 'esc_temperature', 'event'].includes(key)));
  data = full ? {} : saved; renderData();
  data = {...(full ? {} : saved), ...await execute(dataCode(full))}; renderData();
}
el('refresh').onclick = () => job('data', 'Reading data', () => readData(true));
el('showSerials').onchange = renderData;
el('autoRefresh').onchange = controls;
el('family').onchange = () => {
  info = null; data = {}; repliesMatch = null; clearReview(); el('showSerials').checked = false;
  el('device').textContent = 'Check connection for the selected family.'; renderData(); controls();
};
el('file').onchange = () => { image = null; clearReview(); el('image').textContent = 'Upload and inspect the selected file.'; controls(); };
const upload = (sample = false) => job('upload/preflight', 'Uploading firmware', async () => {
  image = null; clearReview(); clearTransfer(); el('image').textContent = 'No validated image.';
  const file = sample ? {name: 'demo.bin', size: 8192} : el('file').files[0];
  if (!file || !file.name.toLowerCase().endsWith('.bin') || file.size < 4096 || file.size > 524288)
    throw Error('Choose a raw .bin between 4 KiB and 512 KiB');
  const bytes = new Uint8Array(demo ? file.size : await file.arrayBuffer());
  await repl.writeFile(bytes, (done, total) => progress(done, total, 'Uploaded bytes'));
  try { image = {...await execute(inspectCode()), crc: crc32(bytes)}; }
  catch (e) {
    if (repl.raw && !repl.fault) await repl.exec("import os\ntry:\n os.remove('usb-upload.tmp')\nexcept OSError:\n pass");
    throw e;
  }
  el('image').textContent = `${image.family} · ${image.size} bytes · Model ID: ${image.model_id ?? 'not available'}. An ID does not prove compatibility.`;
  el('result').textContent = demo ? 'Simulated upload and image review ready.' :
    'Upload CRC verified and family preflight passed. Check the model before flashing.';
});
el('upload').onclick = () => upload();
el('demoSample').onclick = () => { if (demo && ready()) return upload(true); };
el('review').onclick = () => job('review', 'Reading battery for review', async () => {
  clearReview();
  if (!image || image.family !== info?.family) throw Error('Upload firmware and check the matching controller family first');
  const battery = image.family === 'Brightway' ? await execute(batteryCode()) : {};
  const warning = battery.warning;
  if (image.family === 'Brightway') data.battery_percent = battery.percent;
  el('batteryWarning').textContent = warning || (image.family === 'Brightway' ? 'Battery check passed; it will be read again immediately before flash.' : 'Battery check is not supported for LEQI.');
  el('overrideLabel').hidden = !warning;
  el('reviewText').textContent = `Flash ${image.family}, ${image.size} bytes, model ${image.model_id ?? 'unknown'} to the connected controller?`;
  reviewing = true; el('confirmBox').hidden = false;
});
for (const id of ['agree', 'batteryOverride']) el(id).onchange = controls;
el('cancel').onclick = () => { clearReview(); controls(); };
el('flash').onclick = () => {
  if (!ready() || !reviewing || !image || info?.family !== image.family || !el('agree').checked ||
      (!el('overrideLabel').hidden && !el('batteryOverride').checked)) return;
  const code = flashCode(image, el('batteryOverride').checked);
  return job('flash', demo ? 'Simulating firmware update' : 'Flashing controller — do not interrupt', async () => {
    override = image.family === 'Brightway' && el('batteryOverride').checked;
    clearReview(); el('result').textContent = ''; progress(0, 1, 'Packet');
    // LEQI waits about 2 s for each of up to 512 chunks, so a silent controller takes about 18 minutes.
    const timeout = image.family === 'LEQI' ? 1500000 : 600000;
    el('result').textContent = await execute(code, {timeout, onLine: line => {
      const update = parseProgress(line);
      if (update) {
        packet = update;
        progress(update.done, update.total, 'Packet');
      }
    }});
  });
};
el('probe').onclick = () => job('probe', 'Probing measured wires', async () => {
  info = null; repliesMatch = null; clearReview(); renderData(); el('device').textContent = 'Restore wiring and check connection after probing.';
  if (!el('probeSafe').checked) throw Error('Measure the wires and confirm none exceeds 3.3 V first');
  const parts = el('pins').value.split(',').map(v => v.trim());
  if (parts.some(v => !/^\d+$/.test(v))) throw Error('Enter comma-separated GPIO numbers');
  el('probeResult').textContent = (await execute(probeCode(parts.map(Number)), {timeout: 30000})).join('\n');
});
el('copyReport').onclick = async () => {
  const output = el('reportText'), message = el('reportStatus');
  const report = diagnosticReport({demo, operation, error, ...packet, board,
    family: reportFamily, info, data, override, repliesMatch});
  output.hidden = true;
  output.value = report;
  try {
    await navigator.clipboard.writeText(report);
    message.textContent = 'Diagnostic report copied.';
  } catch {
    output.hidden = false;
    output.focus(); output.select();
    message.textContent = 'Select and copy the diagnostic report below.';
  }
};
setInterval(() => {
  if (ready() && !reviewing && !unreadError() && el('autoRefresh').checked && family() === 'Brightway') job('data', 'Reading live data', () => readData(false));
}, 2000);
window.addEventListener('beforeunload', event => { if (busy) { event.preventDefault(); event.returnValue = ''; } });
if (supported) navigator.serial.addEventListener('disconnect', event => {
  if (repl && (event.target === repl.port || repl.fault || !repl.port.readable)) {
    repl.fault ||= Error('USB disconnected. Keep power connected: a running flash may continue.');
    repl.raw = false;
    error = repl.fault.message;
    clearReview(); info = image = null; data = {}; renderData();
    el('status').textContent = 'USB disconnected. Keep power on: a running flash may continue. Wait before reconnecting.';
    controls();
  }
});
el('unsupported').hidden = supported || demo;
if (demo) {
  document.title += ' (demo)';
  el('demoBanner').hidden = false;
  el('demoLink').hidden = true;
  el('installSection').hidden = true;
  el('connectionNote').hidden = true;
  el('connectHeading').textContent = 'Connect to the simulator';
  el('connectIntro').textContent = 'Connect the simulated ESP32 to explore wiring and controller checks.';
  el('connect').textContent = 'Connect simulated ESP32';
  el('disconnect').textContent = 'Disconnect simulator';
  el('pageMode').textContent = 'Computer · simulated ESP32 and controller';
  el('status').textContent = 'Connect the simulated ESP32 to start.';
  el('demoSample').hidden = false;
  el('flash').textContent = 'Confirm and simulate flash';
}
controls();
// Missing artifacts must not lead beginners into an installer that cannot complete.
if (!demo) {
  const installerScript = document.createElement('script');
  installerScript.type = 'module';
  installerScript.src = 'https://unpkg.com/esp-web-tools@10.5.2/dist/web/install-button.js?module';
  document.head.append(installerScript);
  el('installSection').hidden = false;
  fetch('firmware/bw-esp32-flasher.bin', {method: 'HEAD'}).then(response => {
    installerReady = response.ok;
    el('installHelp').textContent = response.ok ? 'Installer image is available. Skip installation if this board already has the flasher.' :
      'Installer image is not published yet. A maintainer must run tools/build_image.py and include web/firmware in the Pages deployment. Existing boards can still connect below.';
    controls();
  }).catch(() => { el('installHelp').textContent = 'Cannot check installer image availability. Reload when the page is online.'; });
}
