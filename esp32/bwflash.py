# bw-esp32-flasher: flash Brightway ESC firmware from an ESP32 (MicroPython).
#
# Port of the DFU logic and key generation of ScooterTeam bw-flasher
# (https://github.com/scooterteam/bw-flasher, commit 8baeea1).
# Copyright (C) 2024-2025 ScooterTeam
# Modified: ported to MicroPython by Berkayr, 2026
# Licensed under CC BY-NC-SA 4.0, same as the original.
#
# Usage on the ESP32 REPL:
#   import bwflash
#   bwflash.info()                 # UID + version, writes nothing
#   bwflash.flash('fw.bin')        # full DFU flash

import binascii
import time

try:
    import machine
    from machine import UART, Pin
except ImportError:  # running under CPython for tests
    machine = None

TX_PIN = 5      # to ESC RX
RX_PIN = 16     # from ESC TX (open collector, needs pull-up)
KEEP_PIN = 17   # line that must stay high or the ESC powers off; None to skip

PACKET_SIZE = 0x800
CHUNK_SIZE = 0x80
CHUNKS_PER_PACKET = PACKET_SIZE // CHUNK_SIZE
MAX_REPEATS = 20
MAX_STATE_TRIES = 200
READ_TIMEOUT_MS = 100   # pyserial timeout=0.1 in bw-flasher

# IO_MUX register per GPIO (ESP32 TRM); bit 8 = FUN_PU.
# Pull-up via Pin() after UART init would detach the UART input, so use the register.
IO_MUX = {0: 0x44, 2: 0x40, 4: 0x48, 5: 0x6C, 12: 0x34, 13: 0x38, 14: 0x30, 15: 0x3C,
          16: 0x4C, 17: 0x50, 18: 0x70, 19: 0x74, 21: 0x7C, 22: 0x80, 23: 0x8C,
          25: 0x24, 26: 0x28, 27: 0x2C, 32: 0x1C, 33: 0x20}


class FlashError(Exception):
    pass


# ---- CRC -------------------------------------------------------------------

def _crc16_table():
    t = []
    for i in range(256):
        c = i << 8
        for _ in range(8):
            c = ((c << 1) ^ 0x1021) if c & 0x8000 else (c << 1)
        t.append(c & 0xFFFF)
    return t


_CRC16 = _crc16_table()


def crc16_xmodem(data):
    crc = 0
    for b in data:
        crc = ((crc << 8) & 0xFFFF) ^ _CRC16[(crc >> 8) ^ b]
    return crc


def build_frame(seq, payload):
    if not 1 <= seq <= 0xFF or len(payload) > CHUNK_SIZE:
        raise ValueError('invalid XMODEM sequence or payload length')
    body = bytes(payload) + b'\xFF' * (CHUNK_SIZE - len(payload))
    crc = crc16_xmodem(body)
    return bytes([0x01, seq, seq ^ 0xFF]) + body + bytes([crc >> 8, crc & 0xFF])


# ---- key generation (bw-flasher keygen.py) ---------------------------------

def _gen_key(dst, src, lt0, lt1):
    for i in range(16):
        dst[i] = src[i]
    local = bytearray(4)
    for j in range(16, 176, 4):
        for i in range(4):
            dst[j + i] = dst[j - 16 + i]
        if j % 16:
            for i in range(4):
                local[i] = dst[j - 4 + i]
        else:
            local[0] = lt0[dst[j - 3]] ^ lt1[j // 16]
            local[1] = lt0[dst[j - 2]]
            local[2] = lt0[dst[j - 1]]
            local[3] = lt0[dst[j - 4]]
        for i in range(4):
            dst[j + i] ^= local[i]


def _xor_block(dst, src, block):
    for j in range(block * 16, (block + 1) * 16):
        dst[j % 16] ^= src[j]


def _manipulate(d):
    for o in range(0, 16, 4):
        l0 = d[o] ^ d[o + 1]
        l1 = d[o + 1] ^ d[o + 2]
        l2 = d[o + 2] ^ d[o + 3]
        l3 = d[o + 3] ^ d[o]
        l4 = l0 ^ l2
        for i, li in enumerate((l0, l1, l2, l3)):
            v = d[o + i] ^ ((li << 1) & 0xFF)
            if li & 0x80:
                v ^= 0x1B
            d[o + i] = v ^ l4


def _roll(b, idx):
    first = b[idx[0]]
    for k in range(len(idx) - 1):
        b[idx[k]] = b[idx[k + 1]]
    b[idx[-1]] = first


def sign_rand(uid, rand, lt0, lt1):
    key = bytearray(176)
    _gen_key(key, uid, lt0, lt1)
    d = bytearray(rand)
    for blk in range(10):
        if blk:
            _manipulate(d)
        _xor_block(d, key, blk)
        for i in range(16):
            d[i] = lt0[d[i]]
        _roll(d, (1, 5, 9, 13))
        _roll(d, (2, 10))
        _roll(d, (3, 15, 11, 7))
        _roll(d, (6, 14))
    _xor_block(d, key, 10)
    return bytes(d)


# ---- firmware file (streamed: the ESP32 has less RAM than the image) --------

def _find_all(path, pat, start=0):
    # Only uniqueness matters; stop at two matches to bound heap use on bad files.
    hits = []
    with open(path, 'rb') as f:
        f.seek(start)
        pos = start
        tail = b''
        while True:
            blk = f.read(4096)
            if not blk:
                break
            buf = tail + blk
            base = pos - len(tail)
            i = buf.find(pat)
            while i != -1:
                hits.append(base + i)
                if len(hits) == 2:
                    return hits
                i = buf.find(pat, i + 1)
            pos += len(blk)
            tail = buf[-(len(pat) - 1):] if len(pat) > 1 else b''
    return hits


def _model_id(path):
    # Brightway images include a 12-digit ASCII model ID (e.g. at 0x22).
    with open(path, 'rb') as f:
        digits = b''
        while True:
            block = f.read(4096)
            for value in block:
                if 48 <= value <= 57:
                    if len(digits) <= 12:
                        digits += bytes([value])
                else:
                    if len(digits) == 12:
                        return digits.decode()
                    digits = b''
            if not block:
                return digits.decode() if len(digits) == 12 else None


class Firmware:
    def __init__(self, path):
        self.path = path
        try:
            self._load(path)
        except OSError as exc:
            raise FlashError('preflight: cannot read image; check file path and filesystem: ' + str(exc))

    def _load(self, path):
        with open(path, 'rb') as f:
            f.seek(0, 2)
            self.size = f.tell()
            f.seek(0x0A)
            leqi = f.read(4) == b'EU1\x00'
            f.seek(0x800)
            sig = f.read(8)
        if leqi:
            raise FlashError('preflight: LEQI image; use a LEQI flasher, not Brightway DFU')
        # Reserve a 32-bit address for the upstream empty final packet as well.
        if not 0x1000 <= self.size <= 0xFFFFF800:
            raise FlashError('preflight: invalid image size; file is truncated or exceeds DFU addressing')
        o0 = _find_all(path, b'\x63\x7C')
        # Same rule as upstream detect_firmware_type: signature, or a unique table past 0x1000.
        if sig != b'DEPRD5C\x00' and not (len(o0) == 1 and o0[0] > 0x1000):
            raise FlashError('preflight: not a Brightway image; select the raw .bin for this ESC')
        if len(o0) != 1 or o0[0] + 256 > self.size:
            raise FlashError('preflight: invalid signing table; image is truncated or unsupported')
        o1 = _find_all(path, b'\x01\x02', o0[0])
        if len(o1) != 1 or o1[0] - 1 < o0[0] + 256 or o1[0] + 10 > self.size:
            raise FlashError('preflight: invalid round constants; image is truncated or unsupported')
        with open(path, 'rb') as f:
            f.seek(o0[0])
            self.lt0 = f.read(256)
            f.seek(o1[0] - 1)
            self.lt1 = f.read(11)
        self.model_id = _model_id(path)
        self.total_packets = (self.size + PACKET_SIZE - 1) // PACKET_SIZE

    def packet(self, n):
        try:
            with open(self.path, 'rb') as f:
                f.seek(n * PACKET_SIZE)
                data = f.read(PACKET_SIZE)
        except OSError as exc:
            raise FlashError('transfer packet %d: cannot read image; check filesystem: %s' % (n + 1, exc))
        expected = min(PACKET_SIZE, max(0, self.size - n * PACKET_SIZE))
        if len(data) != expected:
            raise FlashError('transfer packet %d: image size changed; recopy firmware before retrying' % (n + 1))
        return data


# ---- serial ----------------------------------------------------------------

def open_uart(tx=TX_PIN, rx=RX_PIN, keep=KEEP_PIN):
    if keep is not None:
        Pin(keep, Pin.OUT, value=1)
    u = UART(2, baudrate=19200, bits=8, parity=None, stop=1, tx=tx, rx=rx, rxbuf=4096)
    if rx in IO_MUX:
        a = 0x3FF49000 + IO_MUX[rx]
        machine.mem32[a] = machine.mem32[a] | 0x100
    return u


class Link:
    def __init__(self, uart, log=print, debug=False):
        self.u = uart
        self.log = log
        self.debug = debug

    def send(self, data):
        if self.debug:
            self.log('TX', binascii.hexlify(data, ' '))
        self.u.write(data)

    def read_until(self, n, end=None, timeout_ms=READ_TIMEOUT_MS, prefix=None):
        """Read until `end` or timeout and keep the last n bytes.

        end=None reads the whole window: bw-flasher passes '\\r' as str to pyserial,
        which never matches bytes, so its text replies always wait the full timeout.
        With a prefix, match only a complete n-byte frame.
        """
        buf = b''
        t0 = time.ticks_ms()
        while time.ticks_diff(time.ticks_ms(), t0) < timeout_ms:
            if self.u.any():
                buf = (buf + (self.u.read(1) or b''))[-n:]
                if end is not None and buf.endswith(end):
                    if prefix is None or (len(buf) == n and buf.startswith(prefix)):
                        break
        buf = buf[-n:]
        if self.debug:
            self.log('RX', binascii.hexlify(buf, ' '))
        return buf


# ---- DFU state machine (bw-flasher brightway_flasher.py) ---------------------

class Flasher:
    BLE_RAND = bytes(range(1, 17))

    def __init__(self, link, fw=None, progress=None):
        self.k = link
        self.fw = fw
        self.progress = progress
        self.uid = None
        self.version = None
        self.mcu_rand = None
        self.n_sent = 0
        self.packet = None
        self.crc = 0

    def _get_uid(self):
        cmd = b'\x53\x2A\x7D\xAC'
        self.k.send(cmd)
        # UID and metadata are binary and may themselves contain the end byte.
        r = self.k.read_until(21, b'\x9B', prefix=b'\x64\x2A\x10')
        if (len(r) == 21 and r[:3] == b'\x64\x2A\x10' and
                r[-1:] == b'\x9B'):
            self.uid = r[3:19]
            return True
        return False

    def _get_ver(self):
        self.k.send(b'down get_ver\r')
        r = self.k.read_until(5)
        if b'\r' in r[-2:]:
            try:
                self.version = r.split(b'\r')[0].decode()
            except UnicodeError:
                return False
            return bool(self.version)
        return False

    def _cmd_ok(self, cmd, n=3, ok=b'k\r'):
        self.k.send(cmd)
        r = self.k.read_until(n)
        if ok in r:
            return True
        if b'r\r' in r:
            raise FlashError('ESC rejected ' + repr(cmd) + '; image or ESC state is incompatible')
        return False

    def _retry(self, step, name):
        for _ in range(MAX_STATE_TRIES):
            try:
                if step():
                    return
            except FlashError as exc:
                raise FlashError(name + ': ' + str(exc))
        raise FlashError(name + ': no valid reply after %d attempts; check wiring, power and image compatibility' % MAX_STATE_TRIES)

    def connect(self):
        self._retry(self._get_uid, 'connect/UID')
        self.k.log('UID:', binascii.hexlify(self.uid).decode())
        self._retry(self._get_ver, 'version/get_ver')
        self.k.log('MCU version:', self.version)

    def _rd_info(self):
        self.k.send(b'down rd_info\r\x00\x00\x00')
        return self.k.read_until(26).startswith(b'ok')

    def _ble_rand(self):
        self.k.send(b'down ble_rand ' + self.BLE_RAND + b'\r')
        r = self.k.read_until(20)
        if len(r) != 20 or not r.startswith(b'ok ') or not r.endswith(b'\r'):
            return False
        if r[3:19] != sign_rand(self.uid, self.BLE_RAND, self.fw.lt0, self.fw.lt1):
            raise FlashError('BLE_KEY does not match: wrong firmware for this ESC?')
        return True

    def _mcu_rand(self):
        self.k.send(b'down mcu_rand\r')
        r = self.k.read_until(20)
        if len(r) == 20 and r.startswith(b'ok ') and r.endswith(b'\r'):
            self.mcu_rand = r[3:19]
            return True
        return False

    def _mcu_key(self):
        key = sign_rand(self.uid, self.mcu_rand, self.fw.lt0, self.fw.lt1)
        self.k.send(b'down mcu_key ' + key + b'\r')
        return self.k.read_until(3) == b'ok\r'

    def _nvm_write(self):
        self.packet = self.fw.packet(self.n_sent)
        loc = self.n_sent * PACKET_SIZE
        self.k.send(('down nvm_write %08X' % loc).encode() + b'\r')
        return b'k\r' in self.k.read_until(3)

    def _send_packet(self):
        if self.packet:
            self.packet += b'\xFF' * (PACKET_SIZE - len(self.packet))
            for n in range(CHUNKS_PER_PACKET):
                frame = build_frame(n + 1, self.packet[n * CHUNK_SIZE:(n + 1) * CHUNK_SIZE])
                for _ in range(MAX_REPEATS):
                    self.k.send(frame)
                    r = self.k.read_until(1, b'\x06')
                    if r == b'\x06':
                        break
                    if r == b'\x15':
                        raise FlashError('transfer packet %d chunk %d: CRC rejected; check signal quality and wiring' % (self.n_sent + 1, n + 1))
                else:
                    raise FlashError('transfer packet %d chunk %d: no ACK after %d attempts; check ESC power and wiring' % (self.n_sent + 1, n + 1, MAX_REPEATS))
        self.k.send(b'\x04\x04\x04')
        self.k.read_until(3, b'\x06')
        self.n_sent += 1
        self.crc = binascii.crc32(self.packet, self.crc)

    def _wr_info(self):
        cmd = 'down wr_info %d %08x %d\r' % (self.n_sent, self.crc & 0xFFFFFFFF, self.n_sent * PACKET_SIZE)
        return self._cmd_ok(cmd.encode())

    def flash(self):
        self.connect()
        self._retry(self._rd_info, 'handshake/rd_info')
        self._retry(self._ble_rand, 'handshake/ble_rand')
        self._retry(self._mcu_rand, 'handshake/mcu_rand')
        self._retry(self._mcu_key, 'handshake/mcu_key')
        while True:
            self._retry(self._nvm_write, 'transfer packet %d/nvm_write' % (self.n_sent + 1))
            self._send_packet()
            if self.progress and self.packet:
                self.progress(min(self.n_sent, self.fw.total_packets), self.fw.total_packets)
            self._retry(self._wr_info, 'transfer packet %d/wr_info' % self.n_sent)
            if not self.packet:
                break
        self._retry(lambda: self._cmd_ok(b'down dfu_verify\r'), 'verify/dfu_verify')
        self.k.log('verify OK')
        self._retry(lambda: self._cmd_ok(b'down dfu_active\r'), 'activate/dfu_active')
        self.k.log('firmware update completed')
        try:
            self._retry(self._get_ver, 'version/get_ver')
        except (FlashError, OSError):
            warning = 'The new firmware version could not be read after activation. Check the connection again.'
            self.k.log('Warning:', warning)
            return warning
        self.k.log('MCU version now:', self.version)


def _progress(done, total):
    print('packet %d/%d (%d%%)' % (done, total, done * 100 // total))


def info(debug=False, log=print):
    """Read UID and version only. Safe: writes nothing to the ESC."""
    uart = open_uart()
    try:
        f = Flasher(Link(uart, log=log, debug=debug))
        f.connect()
        return f.uid, f.version
    finally:
        uart.deinit()


def flash(path, debug=False, progress=None, log=print):
    """Flash and return an optional warning if the final version read fails."""
    fw = Firmware(path)
    log('firmware', path, fw.size, 'bytes,', fw.total_packets, 'packets')
    if fw.model_id:
        log('model ID:', fw.model_id)
    uart = open_uart()
    try:
        f = Flasher(Link(uart, log=log, debug=debug), fw,
                    progress if progress is not None else _progress)
        t0 = time.time()
        warning = f.flash()
        log('done in %d s' % (time.time() - t0))
        return warning
    finally:
        uart.deinit()
