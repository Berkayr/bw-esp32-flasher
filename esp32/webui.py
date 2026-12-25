# Offline, bounded HTTP UI for classic ESP32 / MicroPython 1.29.
# CC BY-NC-SA 4.0; see LICENSE.
import asyncio
import binascii
import gc
import json
import os
import sys
import time
import _thread

import bwflash
import flasher
import telemetry

WIFI_PATH = 'wifi.txt'
PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'  # gitleaks:allow (alphabet, not a secret)
IP = '192.168.4.1'
MAX_UPLOAD = 512 * 1024
CHUNK = 1024
TEMP_PATH = 'webui-upload.tmp'
IMAGE_PATH = 'webui-fw.bin'
PAGE_PATH = 'webui.html'
RADIO_OFF_DELAY = 1.5  # seconds: lets the flash request's reply reach the phone first
SAFE_PINS = (4, 5, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33)
ROUTES = {'/': 'GET', '/api/status': 'GET', '/api/report': 'GET', '/api/upload': 'POST',
          '/api/info': 'POST', '/api/review': 'POST', '/api/flash': 'POST', '/api/probe': 'POST',
          '/api/data': 'POST', '/api/battery': 'POST', '/api/light': 'POST',
          '/api/light_off': 'POST'}
APP_VERSION = '0.1.0'
REPORT_ERRORS = (
    ('connect: replies differ', 'connect', 'Controller replies did not match.'),
    ('connect/UID:', 'connect/UID', 'Controller UID read failed.'),
    ('connect/UART:', 'connect/UART', 'Controller UART connection failed.'),
    ('version/get_ver:', 'version/get_ver', 'Controller version read failed.'),
    ('info/DeviceInfo:', 'info/DeviceInfo', 'LEQI device information read failed.'),
    ('handshake/rd_info:', 'handshake/rd_info', 'Controller handshake failed.'),
    ('handshake/ble_rand:', 'handshake/ble_rand', 'Controller handshake failed.'),
    ('handshake/mcu_rand:', 'handshake/mcu_rand', 'Controller handshake failed.'),
    ('handshake/mcu_key:', 'handshake/mcu_key', 'Controller handshake failed.'),
    ('BLE_KEY does not match', 'handshake/ble_rand', 'Firmware key mismatch.'),
    ('start/update:', 'start/update', 'LEQI update could not start.'),
    ('transfer', 'transfer', 'Firmware transfer failed.'),
    ('verify/dfu_verify:', 'dfu_verify', 'Controller verification failed.'),
    ('activate/dfu_active:', 'dfu_active', 'Controller activation failed.'),
    ('finalize/end:', 'finalize/end', 'LEQI update could not finalize.'),
    ('preflight:', 'preflight', 'Firmware preflight failed.'),
    ('Battery below ', 'battery', 'Battery guard blocked flashing.'),
    ('Battery could not be read:', 'battery', 'Battery guard blocked flashing.'),
)


def report_error(error, job):
    if not error:
        return '-', '-'
    for prefix, stage, message in REPORT_ERRORS:
        if error.startswith(prefix):
            return stage, message
    return job or '-', 'Operation failed; see the error on the device.'


class HTTPError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def remove_temp():
    try:
        os.remove(TEMP_PATH)
    except OSError as exc:
        if exc.args[0] != 2:
            raise


async def parse_request(reader):
    # Read no further than the terminator; never use unbounded readline().
    raw = bytearray()
    line_size = 0
    while not raw.endswith(b'\r\n\r\n'):
        value = await reader.read(1)
        if not value:
            raise HTTPError(400, 'Incomplete headers')
        raw.extend(value)
        line_size = 0 if value == b'\n' else line_size + 1
        if len(raw) > 2048 or line_size > 512:
            raise HTTPError(431, 'Headers too large')
    try:
        lines = bytes(raw).decode('ascii').split('\r\n')
        method, path, version = lines[0].split(' ')
        if version not in ('HTTP/1.0', 'HTTP/1.1'):
            raise ValueError()
        headers = {}
        if len(lines) > 27:
            raise ValueError()
        for line in lines[1:-2]:
            key, value = line.split(':', 1)
            if not key or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-' for c in key):
                raise ValueError()
            key = key.lower()
            if key in headers or any(ord(c) < 32 or ord(c) == 127 for c in value):
                raise ValueError()
            headers[key] = value.strip()
        length = headers.get('content-length', '0')
        if not length or len(length) > 9 or not all('0' <= c <= '9' for c in length):
            raise ValueError()
        length = int(length)
    except (ValueError, UnicodeError):
        raise HTTPError(400, 'Malformed HTTP request')
    if path not in ROUTES:
        raise HTTPError(404, 'Unknown path')
    if method != ROUTES[path]:
        raise HTTPError(405, 'Unexpected method')
    if 'transfer-encoding' in headers or 'expect' in headers:
        raise HTTPError(400, 'Chunked transfer and Expect are unsupported')
    if headers.get('host') not in (IP, IP + ':80'):
        raise HTTPError(403, 'Unexpected Host')
    if method == 'GET' and length:
        raise HTTPError(400, 'GET body is unsupported')
    if method == 'POST' and 'content-length' not in headers:
        raise HTTPError(411, 'Content-Length is required')
    limit = MAX_UPLOAD if path == '/api/upload' else 512
    if length > limit:
        raise HTTPError(413, 'Body too large (firmware limit: 512 KiB)')
    return path, headers, length


async def read_body(reader, length):
    data = bytearray()
    while len(data) < length:
        part = await asyncio.wait_for(reader.read(min(CHUNK, length - len(data))), 15)
        if not part:
            raise HTTPError(400, 'Upload/body interrupted; send it again')
        data.extend(part)
    return data


async def stream_upload(reader, length):
    if not 4096 <= length <= MAX_UPLOAD:
        raise HTTPError(413, 'Select a complete raw .bin (4 KiB to 512 KiB)')
    # A leftover from a job that never started must not count against free space.
    remove_temp()
    fs = os.statvfs('.')
    if fs[0] * fs[4] < length + 8192:
        raise HTTPError(507, 'Not enough free filesystem space; remove unused files via USB')
    try:
        with open(TEMP_PATH, 'wb') as target:
            left = length
            while left:
                part = await asyncio.wait_for(reader.read(min(CHUNK, left)), 15)
                if not part:
                    raise HTTPError(400, 'Upload interrupted; send the .bin again')
                if target.write(part) != len(part):
                    raise OSError('Short filesystem write')
                left -= len(part)
    except BaseException:
        remove_temp()
        raise


class Jobs:
    def __init__(self):
        self.gate = _thread.allocate_lock()
        self.mutex = _thread.allocate_lock()
        self.worker = False
        self.state = dict(busy=False, job=None, done=0, total=0, image=None,
                          info=None, data=None, confirmation=None, battery_warning=None,
                          error=None, result=None, report_family=None, replies_match=None,
                          battery_percent=None, battery_override=False)

    def update(self, **values):
        with self.mutex:
            self.state.update(values)

    def snapshot(self):
        with self.mutex:
            return self.state.copy()

    def acquire(self):
        if not self.gate.acquire(0):
            raise HTTPError(409, 'Busy: wait for the current upload or ESC operation')

    def claim(self, name):
        self.acquire()
        self.begin(name)

    def begin(self, name, **details):
        self.update(busy=True, job=name, done=0, total=0, error=None, result=None, **details)

    def report(self):
        state = self.snapshot()
        info, data = state['info'] or {}, state['data'] or {}
        job = state['job']
        stage, error = report_error(state['error'], job)
        family = state['report_family'] or info.get('family') or 'Unavailable'
        version = info.get('version') if info.get('family') == family else None
        if not version and family == 'Brightway':
            version = data.get('esc_version')
        # Controller-supplied strings and failed frame payloads may contain identifiers.
        if not (isinstance(version, str) and 1 <= len(version) <= (12 if family == 'LEQI' else 4) and
                all('0' <= c <= '9' for c in version)):
            version = 'Unavailable'
        battery = state['battery_percent']
        event = data.get('event') if family == 'Brightway' else None
        matched = state['replies_match']
        runtime = '.'.join(str(part) for part in sys.implementation.version[:3]) if sys.implementation.name == 'micropython' else 'Unavailable'
        return '\n'.join((
            'bw-esp32-flasher diagnostic report',
            'Application: ' + APP_VERSION,
            'MicroPython: ' + runtime,
            'Mode: Phone Wi-Fi',
            'Controller family: ' + family,
            'Last operation: ' + (job or '-'),
            'Stage: ' + stage,
            'Error: ' + error,
            'Packet: %d/%d' % (state['done'], state['total']),
            'Connection replies matched: ' + ('Yes' if matched is True else 'No' if matched is False else 'Unavailable'),
            'ESC version: ' + version,
            'Battery percent: ' + (str(battery) if family == 'Brightway' and type(battery) is int and 0 <= battery <= 100 else 'Unavailable'),
            'Event code: ' + (str(event) if type(event) is int and 0 <= event <= 255 else 'Unavailable'),
            'Failed frame bytes: Withheld for privacy',
            'GPIO (TX/RX/keep-alive): %s/%s/%s' % (bwflash.TX_PIN, bwflash.RX_PIN, bwflash.KEEP_PIN),
            'Battery override: ' + ('Yes' if state['battery_override'] else 'No'),
        ))

    def release(self):
        self.update(busy=False)
        self.gate.release()

    def progress(self, done, total):
        self.update(done=done, total=total)

    def start_owned(self, function, args=()):
        self.worker = True
        try:
            _thread.start_new_thread(self._work, (function, args))
        except Exception as exc:
            self.worker = False
            self.update(error=str(exc), result='Job could not start')
            self.release()
            raise

    def _work(self, function, args):
        try:
            self.update(result=function(*args))
        except Exception as exc:
            self.update(error=str(exc), result='Failed; read the error before retrying')
        finally:
            gc.collect()
            self.worker = False
            self.release()

    def validate(self, image_id):
        try:
            family = flasher.detect_firmware_type(TEMP_PATH)
            module = self.module(family)
            fw = module.Firmware(TEMP_PATH)
            image = dict(family=family, size=os.stat(TEMP_PATH)[6],
                         model_id=getattr(fw, 'model_id', None),
                         id=image_id)
            os.rename(TEMP_PATH, IMAGE_PATH)
            self.update(image=image)
            return 'Image preflight passed. Check the model before flashing.'
        finally:
            remove_temp()

    @staticmethod
    def module(family):
        if family == 'Brightway':
            return bwflash
        if family == 'LEQI':
            import leqiflash
            return leqiflash
        raise HTTPError(400, 'Unknown firmware family; select a raw Brightway or LEQI .bin')

    def info(self, family):
        # Wi-Fi activity drops occasional UART bytes (measured ~5%), so read until two replies agree.
        read = self.module(family).info
        values = read()
        for _ in range(3):
            again = read()
            if again == values:
                break
            values = again
        else:
            self.update(replies_match=False)
            raise bwflash.FlashError('connect: replies differ between reads; check wiring and try again')
        result = dict(family=family, uid=None, version=None)
        if family == 'Brightway':
            result.update(uid=binascii.hexlify(values[0]).decode(), version=values[1])
        else:
            result.update(version=values[0], region=values[1])
        self.update(info=result, replies_match=True)
        return 'Connection checked (read-only).'

    def data(self, full=False):
        previous = self.snapshot()['data'] or {}
        self.update(data=None, battery_percent=None)
        values = telemetry.read_status()
        if full:
            values.update(telemetry.read_info())
        else:
            # Never preserve live readings after a failed refresh.
            for key in ('esc_version', 'esc_date', 'bms_version', 'bms_date',
                        'battery_date', 'cycles',
                        'battery_serial', 'esc_serial', 'scooter_serial', 'unavailable'):
                if key in previous:
                    values[key] = previous[key]
        self.update(data=values, battery_percent=values.get('battery_percent'))
        return 'Data refreshed (Xiaomi 5 verified; other Brightway models unverified).'

    def battery(self):
        self.update(battery_warning=telemetry.battery_warning({}))
        try:
            values = telemetry.read_status()
        except OSError:
            values = {}
        self.update(battery_warning=telemetry.battery_warning(values),
                    battery_percent=values.get('battery_percent'))
        return 'Battery checked for flash review.'

    def review(self, family, confirmation):
        if family == 'Brightway':
            self.battery()
        else:
            self.update(battery_warning=None)
        self.update(confirmation=confirmation)
        return 'Flash review ready.'

    def flash(self, family, battery_override=False):
        # The radio corrupts UART traffic, so the AP is off for the whole flash.
        time.sleep(RADIO_OFF_DELAY)
        radio(False)
        radio_warning = None
        try:
            if family == 'Brightway':
                self.battery()
                warning = self.snapshot()['battery_warning']
                if warning and battery_override is not True:
                    raise bwflash.FlashError(warning + '. Review flash and check the override box.')
            warning = self.module(family).flash(IMAGE_PATH, progress=self.progress)
        finally:
            # A failed AP restart must not replace the flash outcome.
            try:
                radio(True)
            except Exception as exc:
                radio_warning = 'Wi-Fi did not restart cleanly: %s' % exc
                print(radio_warning)
        result = ('Brightway: verify OK; firmware update completed.' if family == 'Brightway'
                  else 'LEQI firmware update completed (no separate verify command).')
        for extra in (warning, radio_warning):
            if extra:
                result += ' ' + extra
        return result

    def probe(self, pins):
        import probe
        from machine import Pin
        verdicts = []
        try:
            probe.run(pins, report=lambda pin, text: verdicts.append('GPIO%d: %s' % (pin, text)))
            return verdicts
        finally:
            if bwflash.KEEP_PIN is not None:
                Pin(bwflash.KEEP_PIN, Pin.OUT, value=1)


jobs = None


def active_job():
    # USB programs ask this: Ctrl-C stops the web server but not the thread talking to the ESC.
    return jobs.snapshot()['job'] if jobs and jobs.worker else None


class WebUI:
    def __init__(self):
        global jobs
        self.jobs = jobs = Jobs()
        self.token = binascii.hexlify(os.urandom(16)).decode()
        self.clients = 0
        self.light_stop = False

    async def dispatch(self, reader):
        path, headers, length = await asyncio.wait_for(parse_request(reader), 10)
        if path == '/':
            return 200, None
        if path == '/api/status':
            data = self.jobs.snapshot()
            data['token'] = self.token
            data['pins'] = [bwflash.TX_PIN, bwflash.RX_PIN, bwflash.KEEP_PIN]
            return 200, data
        if path == '/api/report':
            return 200, {'report': self.jobs.report()}
        if headers.get('origin', 'http://' + IP) not in ('http://' + IP, 'http://' + IP + ':80'):
            raise HTTPError(403, 'Unexpected Origin')
        if headers.get('x-flasher-token') != self.token:
            raise HTTPError(403, 'Reload the page before starting an operation')
        if path == '/api/upload':
            if headers.get('content-type') != 'application/octet-stream':
                raise HTTPError(415, 'Send the raw .bin as application/octet-stream')
            return await self.upload(reader, length)
        if headers.get('content-type') != 'application/json':
            raise HTTPError(415, 'Expected application/json')
        try:
            data = json.loads(bytes(await read_body(reader, length)))
            if not isinstance(data, dict):
                raise ValueError()
        except (ValueError, UnicodeError):
            raise HTTPError(400, 'Expected a JSON object')
        if path == '/api/light_off':
            # Not a job: the running light job holds the lock and polls this flag.
            self.light_stop = True
            return 200, {'accepted': True}
        return self.operation(path, data)

    async def upload(self, reader, length):
        self.jobs.claim('upload/preflight')
        owned = True
        try:
            self.jobs.update(image=None, confirmation=None)
            image_id = binascii.hexlify(os.urandom(8)).decode()
            await asyncio.wait_for(stream_upload(reader, length), 180)
            owned = False
            self.jobs.start_owned(self.jobs.validate, (image_id,))
            return 202, {'accepted': True, 'image': image_id}
        except Exception as exc:
            self.jobs.update(error=str(exc) or 'Upload timed out; send it again')
            raise
        finally:
            if owned:
                self.jobs.release()

    def operation(self, path, data):
        self.jobs.acquire()
        owned = True
        try:
            state = self.jobs.snapshot()
            reply = {'accepted': True}
            if path == '/api/info':
                family = data.get('family')
                self.jobs.module(family)
                function, args = self.jobs.info, (family,)
            elif path in ('/api/review', '/api/flash'):
                image, info = state['image'], state['info']
                if not image or not info or info['family'] != image['family']:
                    raise HTTPError(409, 'Check the connection for the image family first')
                if path == '/api/review':
                    if data.get('image') != image['id']:
                        raise HTTPError(409, 'Image changed; review the current image')
                    confirmation = binascii.hexlify(os.urandom(16)).decode()
                    reply['review'] = confirmation
                    function, args = self.jobs.review, (image['family'], confirmation)
                else:
                    confirmation = state['confirmation']
                    if not confirmation or data.get('confirm') != confirmation:
                        raise HTTPError(409, 'This approval is missing, expired or already used. Review flash again.')
                    function, args = self.jobs.flash, (image['family'], data.get('battery_override') is True)
            elif path in ('/api/data', '/api/light', '/api/battery'):
                if data.get('family') != 'Brightway':
                    raise HTTPError(400, 'Data and light test: not supported for LEQI yet')
                if path == '/api/data':
                    function, args = self.jobs.data, (data.get('full') is True,)
                elif path == '/api/battery':
                    function, args = self.jobs.battery, ()
                else:
                    self.light_stop = False
                    function, args = telemetry.light_test, (telemetry.LIGHT_MAX_SECONDS, lambda: self.light_stop)
            else:
                pins = data.get('pins')
                if (not isinstance(pins, list) or not 1 <= len(pins) <= 6 or
                        any(type(p) is not int or p not in SAFE_PINS for p in pins) or
                        len(set(pins)) != len(pins)):
                    raise HTTPError(400, 'Choose 1 to 6 distinct safe GPIOs: ' + str(SAFE_PINS))
                function, args = self.jobs.probe, (tuple(pins),)
            # Validate under the gate before clearing the previous result or consuming approval.
            details = {}
            if path in ('/api/info', '/api/data', '/api/light', '/api/battery'):
                details['report_family'] = data['family']
            elif path in ('/api/review', '/api/flash'):
                details['report_family'] = image['family']
            if path == '/api/flash':
                details['battery_override'] = image['family'] == 'Brightway' and args[1]
            self.jobs.begin(path.rsplit('/', 1)[1], **details)
            if path in ('/api/info', '/api/probe'):
                self.jobs.update(info=None, confirmation=None, replies_match=None)
            elif path in ('/api/review', '/api/flash'):
                self.jobs.update(confirmation=None)
            owned = False
            self.jobs.start_owned(function, args)
            return 202, reply
        finally:
            if owned:
                self.jobs.release()

    async def respond(self, writer, status, data):
        page = status == 200 and data is None
        body = b'' if page else json.dumps(data).encode()
        size = os.stat(PAGE_PATH)[6] if page else len(body)
        kind = 'text/html; charset=utf-8' if page else 'application/json'
        writer.write(('HTTP/1.1 %d Response\r\nContent-Type: %s\r\nContent-Length: %d\r\n'
                      'Connection: close\r\nCache-Control: no-store\r\n'
                      'X-Content-Type-Options: nosniff\r\n'
                      'Content-Security-Policy: default-src \'self\'; script-src \'unsafe-inline\'; '
                      'style-src \'unsafe-inline\'; connect-src \'self\'; frame-ancestors \'none\'\r\n\r\n'
                      % (status, kind, size)).encode())
        await asyncio.wait_for(writer.drain(), 10)
        if page:
            with open(PAGE_PATH, 'rb') as source:
                while True:
                    part = source.read(CHUNK)
                    if not part:
                        break
                    writer.write(part)
                    await asyncio.wait_for(writer.drain(), 10)
        else:
            writer.write(body)
            await asyncio.wait_for(writer.drain(), 10)

    async def handle(self, reader, writer):
        if self.clients >= 3:
            writer.close()
            return
        self.clients += 1
        try:
            try:
                status, data = await self.dispatch(reader)
            except HTTPError as exc:
                status, data = exc.status, {'error': exc.message}
            except asyncio.TimeoutError:
                status, data = 408, {'error': 'Request timed out; reconnect and check status'}
            except Exception as exc:
                status, data = 500, {'error': str(exc)}
            await self.respond(writer, status, data)
        except OSError:
            # A socket failure must never cancel the independent ESC worker.
            return
        except asyncio.TimeoutError:
            return
        finally:
            self.clients -= 1
            writer.close()
            try:
                await writer.wait_closed()
            except OSError as exc:
                # Peer may already have disappeared from the AP.
                print('HTTP close:', exc)


_ap = None


def wifi_password():
    try:
        with open(WIFI_PATH) as source:
            password = source.read(65)
    except OSError as exc:
        if exc.args[0] != 2:
            raise
        password = ''.join(PASSWORD_ALPHABET[b & 31] for b in os.urandom(16))
        with open(WIFI_PATH + '.tmp', 'w') as target:
            if target.write(password) != len(password):
                raise OSError('Short Wi-Fi password write')
        os.rename(WIFI_PATH + '.tmp', WIFI_PATH)
    if not 12 <= len(password) <= 63 or any(c not in PASSWORD_ALPHABET for c in password):
        raise ValueError('Invalid wifi.txt; delete it via USB and restart to reset Wi-Fi')
    return password


def wifi_credentials():
    import network
    ap = network.WLAN(network.WLAN.IF_AP)
    suffix = binascii.hexlify(ap.config('mac')[-2:]).decode().upper()
    return {'ssid': 'bw-flasher-' + suffix, 'password': wifi_password()}


def start_ap():
    global _ap
    import network
    network.WLAN(network.WLAN.IF_STA).active(False)
    ap = network.WLAN(network.WLAN.IF_AP)
    credentials = wifi_credentials()
    ap.active(True)
    try:
        # authmode/password are the ESP32 aliases retained in MicroPython 1.29.
        ap.config(essid=credentials['ssid'], authmode=3, password=credentials['password'], max_clients=2)
        ap.ifconfig((IP, '255.255.255.0', IP, IP))
    except Exception:
        ap.active(False)
        raise
    _ap = ap
    return ap


def radio(on):
    if _ap is None:
        return
    if on:
        start_ap()
    else:
        _ap.active(False)


def disabled():
    from machine import Pin
    try:
        os.stat('webui.disabled')
        return True
    except OSError as exc:
        if exc.args[0] != 2:
            raise
    return Pin(0, Pin.IN, Pin.PULL_UP).value() == 0


async def serve(ui):
    server = await asyncio.start_server(ui.handle, '0.0.0.0', 80, backlog=3)
    try:
        while True:
            await asyncio.sleep(3600)
    finally:
        server.close()
        await server.wait_closed()


def run():
    if disabled():
        print('Wi-Fi UI disabled; plain USB REPL mode')
        return
    remove_temp()
    ap = start_ap()
    print('Connect to', ap.config('essid'), 'and open http://' + IP)
    print('Wi-Fi password:', wifi_password())
    gc.collect()
    asyncio.run(serve(WebUI()))
