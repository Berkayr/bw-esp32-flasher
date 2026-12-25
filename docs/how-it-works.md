# How it works

`esp32/bwflash.py` is a port of bw-flasher's `brightway_flasher.py`, `keygen.py` and `xmodem.py` to
MicroPython. The steps are:

1. UID, then `get_ver`, then `rd_info`.
2. The `ble_rand` / `mcu_rand` / `mcu_key` challenge.
3. 2 KiB `nvm_write` packets, sent as 128-byte XMODEM-CRC frames.
4. `wr_info` with a CRC-32, then `dfu_verify` and `dfu_active`.

`esp32/leqiflash.py` ports upstream's LEQI binary protocol: 19200 baud, 8N1, `5A 12`
packets with CRC-16/XMODEM, start (0x03), 128-byte data (0x04), and end (0x05).
The EU1 header's little-endian uint16 at 0x0E selects the body at 0x80. Embedded firmware CRC
uses reflected polynomial 0xA001, initial 0xFFFF, stored big-endian. XOR-0xAA bodies and
plaintext bodies are sent unchanged, including the embedded CRC; no extra XOR is applied.
The last wire chunk is padded with 0xFF.

Upstream quirks are preserved: reply CRCs are ignored; start/end do not check status;
failed data chunks are counted while remaining chunks continue, then prevent finalization.
There are no start/data retries; end gets 10 attempts at 400 ms (other replies: 2 s).
Polling and delays match upstream: 50 ms after TX, 10 ms poll, 20 ms short-reply grace,
44 ms per chunk, 690 ms before end, 60 ms before each end retry.

The image is streamed from the ESP32's filesystem, so it doesn't have to fit in RAM.
LEQI validation reads at most 1024 bytes at a time (density sample at most 896 bytes),
transfer reads 128 bytes, and detection scans in 4096-byte blocks. No new runtime dependency
is required. Hardware heap use on MicroPython 1.29.0 with a classic ESP32 remains unmeasured.

## Live data and light test

Install `telemetry.py` together with the other ESP32 files. The **Data** section's Refresh
reads live status and device information; optional auto-refresh reads live status every 2 s
only while idle. All UART jobs share the existing operation lock. Missing live fields become
Unavailable rather than retaining an old battery reading. Device information remains from
the last manual refresh. **LEQI data and light test are not supported yet.**

The following map was checked against the Xiaomi app on **Xiaomi 5, Brightway ESC 0015**;
other Brightway models remain unverified. Frames are used only after length, SUM8 and
complement-tail validation. Bad or partial frames are discarded/resynchronized.

| Field | Source / units | Verification |
|---|---|---|
| Battery charge, voltage, temperature | Status 0x31; %, V (wire mV), °C | Xiaomi 5 verified |
| ESC temperature | Status 0x30; °C | Xiaomi 5 verified |
| Event code | Status 0x30; 0x01 normal, 0x10 no dashboard / host timeout | Known protocol meanings; other events shown numerically |
| ESC and BMS firmware / dates | Info 0x21 / 0x23 | Xiaomi 5 verified |
| Battery manufacture date | Info 0x24 | Xiaomi 5 verified |
| Charge cycles | Info 0x50, byte 7 | Xiaomi 5 verified. Bytes 0–4 matched the app's energy (Wh) and capacity (Ah) throughput once, then read 0 while the dashboard was unplugged, so they are not shown |
| Battery, ESC and scooter serials | Info 0x27 / 0x28 / 0x29; hidden behind Show | Device page only; never logged by the telemetry reader |

Speed scaling and current are unverified and omitted. Unknown info bytes have no labels.
Each get-info field requires two identical valid replies in at most three requests; unavailable
or inconsistent fields are marked unavailable without discarding successful fields. No real
serial numbers are included in documentation or tests.

**Light on / Light off** in the connection area is a wiring check. Light on sends the stock frame
`51 10 06 32 01 88 00 00 1E 40 AE` every 20 ms and the tail light comes on (verified on a Xiaomi 5).
The ESC keeps the light on only while these frames arrive, so **Light off** simply stops them.
**If you forget, the light turns off by itself after 60 seconds.** Throttle and brake are always
zero and cannot be set by the API. `telemetry.light_test(seconds, stop)` is limited to 60 s.

The Brightway web flash guard uses `telemetry.LOW_BATTERY` (20%) as its sole threshold.
Below it the UI warns: "Battery below 20%: flashing is not recommended (a power loss during
flashing can brick the controller)" and requires an extra checkbox. An unreadable battery
requires the same override. At 20% or above the usual compatibility/power confirmation applies.
A direct API request must carry JSON `battery_override: true` if the fresh server-side read
is low or unavailable; strings and numbers do not qualify. A refused worker reports its error
through `/api/status` and restores Wi-Fi. This guard covers the web UI, not the existing USB
`bwflash.flash()` / `flasher.flash()` APIs. It cannot guarantee stable power or prevent a brick.

Telemetry uses 64-byte UART reads and at most a 69-byte splitter buffer, bounded request
windows, and at most three retained replies per info field. No dependencies were added.
Actual MicroPython heap headroom remains unmeasured. Phone-mode flows were tested with a PC Wi-Fi client; the desktop page was tested on Windows 11 + Edge and its modules via a Node bridge on Linux. Real phone browsers remain untested.
