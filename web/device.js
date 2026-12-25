// Fixed MicroPython programs. Only validated enums, booleans and integers enter code.
export const SAFE_PINS = [4, 5, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33];
// A phone operation survives the Ctrl-C that opens USB; two writers on one UART can brick the ESC.
const guard = `import sys
active=getattr(sys.modules.get('webui'),'active_job',None)
if active and active(): raise OSError('A phone Wi-Fi operation ('+active()+') is still running. Keep power connected, wait until it ends (a flash takes about 4 minutes), then try again.')
`;
const prefix = guard + `import network, time, json, bwflash, flasher, telemetry, binascii, os
network.WLAN(network.WLAN.IF_AP).active(False)
time.sleep_ms(300)
`;
const emit = expression => `print('## '+json.dumps(${expression}))`;
function moduleFor(family) {
  if (!['Brightway', 'LEQI'].includes(family)) throw Error('Unknown controller family');
  return family === 'Brightway' ? 'bwflash' : 'leqiflash';
}
export const wifiCode = () => guard + `import network, json, webui, bwflash
network.WLAN(network.WLAN.IF_AP).active(False)
d=webui.wifi_credentials()
d.update(micropython=list(sys.implementation.version[:3]), pins=[bwflash.TX_PIN,bwflash.RX_PIN,bwflash.KEEP_PIN])
` + emit('d');
export function infoCode(family) {
  const module = moduleFor(family);
  return prefix + `import ${module}\nr=${module}.info()\n` + emit(family === 'Brightway' ?
    "{'family':'Brightway','uid':binascii.hexlify(r[0]).decode(),'version':r[1]}" :
    "{'family':'LEQI','version':r[0],'region':r[1]}");
}
export function dataCode(full = false) {
  return prefix + 'd=telemetry.read_status()\n' + (full ? 'd.update(telemetry.read_info())\n' : '') + emit('d');
}
export const lightCode = () => prefix + `import select, sys
p=select.poll()
p.register(sys.stdin, select.POLLIN)
def stop():
 if p.poll(0):
  sys.stdin.read(1)
  return True
 return False
` + emit('telemetry.light_test(telemetry.LIGHT_MAX_SECONDS, stop)');
export const batteryCode = () => prefix + `try:
 d=telemetry.read_status()
except Exception:
 d={}
` + emit("{'warning':telemetry.battery_warning(d),'percent':d.get('battery_percent')}");

export function probeCode(pins) {
  if (!Array.isArray(pins) || !pins.length || pins.length > 6 || new Set(pins).size !== pins.length ||
    pins.some(p => !Number.isInteger(p) || !SAFE_PINS.includes(p))) throw Error('Choose 1–6 distinct allowed GPIOs');
  return prefix + `import probe
from machine import Pin
r=[]
try:
 probe.run((${pins.join(',')},), report=lambda pin,text:r.append('GPIO%d: %s' % (pin,text)))
finally:
 if bwflash.KEEP_PIN is not None: Pin(bwflash.KEEP_PIN,Pin.OUT,value=1)
` + emit('r');
}

const inspect = path => `family=flasher.detect_firmware_type('${path}')
if family == 'Brightway':
 fw=bwflash.Firmware('${path}')
elif family == 'LEQI':
 import leqiflash
 fw=leqiflash.Firmware('${path}')
else:
 raise ValueError('Select a complete raw Brightway or LEQI .bin')
`;
export const inspectCode = () => prefix + inspect('usb-upload.tmp') +
  "image={'family':family,'size':os.stat('usb-upload.tmp')[6],'model_id':getattr(fw,'model_id',None)}\nos.rename('usb-upload.tmp','fw.bin')\n" + emit('image');

export function flashCode(image, override) {
  moduleFor(image.family);
  if (!Number.isInteger(image.size) || image.size < 4096 || image.size > 524288 ||
      !Number.isInteger(image.crc) || image.crc < 0 || image.crc > 0xffffffff) throw Error('Upload and inspect the image again');
  return prefix + `c=0
f=open('fw.bin','rb')
try:
 while True:
  b=f.read(256)
  if not b: break
  c=binascii.crc32(b,c)
finally:
 f.close()
if os.stat('fw.bin')[6] != ${image.size} or c & 0xffffffff != ${image.crc}: raise ValueError('Image changed; upload again')
` + inspect('fw.bin') + `if family != '${image.family}': raise ValueError('Image family changed')
if family == 'Brightway':
 try:
  d=telemetry.read_status()
 except Exception:
  d={}
 warning=telemetry.battery_warning(d)
 if warning and ${override === true ? 'False' : 'True'}: raise ValueError(warning+'. Review flash and check the override box.')
def progress(done,total):
 print('@@ '+json.dumps({'done':done,'total':total}))
warning=flasher.flash('fw.bin',progress=progress)
result='Firmware update completed (Brightway: verify OK; LEQI: no separate verify command).'
` + emit("result + (' ' + warning if warning else '')");
}

export function resultFrom(output) {
  const lines = output.split(/\r?\n/).filter(line => line.startsWith('## '));
  if (!lines.length) throw Error('No structured reply from board');
  return JSON.parse(lines.at(-1).slice(3));
}

const reportStages = {
  'connect': 'Controller replies did not match.',
  'connect/UID': 'Controller UID read failed.',
  'connect/UART': 'Controller UART connection failed.',
  'version/get_ver': 'Controller version read failed.',
  'info/DeviceInfo': 'LEQI device information read failed.',
  'handshake/rd_info': 'Controller handshake failed.',
  'handshake/ble_rand': 'Controller handshake failed.',
  'handshake/mcu_rand': 'Controller handshake failed.',
  'handshake/mcu_key': 'Controller handshake failed.',
  'start/update': 'LEQI update could not start.',
  'transfer': 'Firmware transfer failed.',
  'verify/dfu_verify': 'Controller verification failed.',
  'activate/dfu_active': 'Controller activation failed.',
  'finalize/end': 'LEQI update could not finalize.',
  'preflight': 'Firmware preflight failed.',
};

function reportFailure(error, operation) {
  if (!error) return ['-', '-'];
  // Match known failure kinds without copying board output or browser errors.
  const cause = error.trim().split('\n').at(-1).replace(/^(?:[\w.]+Error): /, '');
  if (/^Battery (below |could not be read:)/.test(cause)) return ['battery', 'Battery guard blocked flashing.'];
  if (cause.startsWith('BLE_KEY does not match')) return ['handshake/ble_rand', 'Firmware key mismatch.'];
  if (cause.startsWith('Choose a raw .bin')) return ['preflight', 'Choose a raw .bin between 4 KiB and 512 KiB.'];
  const stage = Object.keys(reportStages).find(key => cause.startsWith(key + ':') ||
    (key === 'transfer' && cause.startsWith('transfer ')));
  if (!stage) return [operation, 'Operation failed; see the error on the device.'];
  const label = stage === 'verify/dfu_verify' || stage === 'activate/dfu_active' ? stage.split('/')[1] : stage;
  return [label, reportStages[stage]];
}

export function diagnosticReport({demo, operation, error, done, total, board, family, info, data, override, repliesMatch}) {
  const unavailable = 'Unavailable';
  const bounded = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
  const runtime = board.micropython;
  const pins = board.pins;
  const version = (info?.family === family ? info.version : null) ?? (family === 'Brightway' ? data.esc_version : null);
  const versionPattern = family === 'LEQI' ? /^[0-9]{1,12}$/ : /^[0-9]{1,4}$/;
  const [stage, description] = reportFailure(error, operation);
  return [
    'bw-esp32-flasher diagnostic report',
    'Application: 0.1.0',
    'MicroPython: ' + (Array.isArray(runtime) && runtime.length === 3 && runtime.every(v => bounded(v, 999)) ? runtime.join('.') : unavailable),
    'Mode: ' + (demo ? 'Demo (no hardware)' : 'Computer USB'),
    'Controller family: ' + (['Brightway', 'LEQI'].includes(family) ? family : unavailable),
    'Last operation: ' + operation,
    'Stage: ' + stage,
    'Error: ' + description,
    'Packet: ' + done + '/' + total,
    'Connection replies matched: ' + (repliesMatch === true ? 'Yes' : repliesMatch === false ? 'No' : unavailable),
    'ESC version: ' + (typeof version === 'string' && versionPattern.test(version) ? version : unavailable),
    'Battery percent: ' + (family === 'Brightway' && bounded(data.battery_percent, 100) ? data.battery_percent : unavailable),
    'Event code: ' + (family === 'Brightway' && bounded(data.event, 255) ? data.event : unavailable),
    'Failed frame bytes: Withheld for privacy',
    'GPIO (TX/RX/keep-alive): ' + (Array.isArray(pins) && pins.length === 3 &&
      bounded(pins[0], 39) && bounded(pins[1], 39) && (pins[2] === null || bounded(pins[2], 39)) ?
      pins.map(v => v ?? 'Disabled').join('/') : unavailable),
    'Battery override: ' + (override ? 'Yes' : 'No'),
  ].join('\n');
}
