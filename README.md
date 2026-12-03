# bw-esp32-flasher

An ESP32 firmware flasher for scooter owners and repairers working with Brightway or LEQI controllers over USB or offline Wi-Fi.

[![Host tests](https://github.com/Berkayr/bw-esp32-flasher/actions/workflows/test.yml/badge.svg?branch=main)](.github/workflows/test.yml)
[![Release v0.1.0](https://img.shields.io/badge/release-v0.1.0-blue)](https://github.com/Berkayr/bw-esp32-flasher/releases/tag/v0.1.0)
[![Licence CC BY-NC-SA 4.0](https://img.shields.io/badge/licence-CC%20BY--NC--SA%204.0-lightgrey)](LICENSE)

**Hardware verified:** Xiaomi Electric Scooter 5 (Brightway), classic ESP32-WROOM-32 with 4 MiB flash, Windows 11 + Edge over USB, and a PC as the ESP32's Wi-Fi client. Desktop Chrome supports Web Serial. Android and iPhone browsers, other scooter models and LEQI hardware remain untested here.

## Quick start

1. Use a classic **ESP32-WROOM-32 with exactly 4 MiB flash** and a USB data cable. Disconnect the scooter wires and open the [browser flasher](https://berkayr.github.io/bw-esp32-flasher/) in desktop Chrome or Edge.
2. Click **Install ESP32 flasher**, select the board's USB port and choose erase when prompted. This removes existing ESP32 files. Already installed? Skip to **Connect ESP32**.
3. Close the installer dialog and click **Connect ESP32**. Follow the [PC browser guide](#e-pc-browser-no-install) for wiring and controller checks, or [switch to offline Wi-Fi](#c-phone-only-wi-fi).

Flashing can brick the scooter controller. Use firmware for your exact model and read the [legal disclaimer](LEGAL_DISCLAIMER.md).

<a href="docs/screenshot-pc.png"><img src="docs/screenshot-pc.png" width="180" alt="Desktop flasher showing ESP32 install, USB connect, wiring and connection checks"></a>

## Pick your setup

| Setup | You need | Status |
|---|---|---|
| **A. ESP32 alone** (this repo) | classic ESP32-WROOM-32 dev board (MicroPython 1.29.0) | Hardware tested: Xiaomi Scooter 5, full flash in 251 s |
| **B. Arduino Uno / Nano as adapter** + bw-flasher | Uno or Nano, RESET jumper, **3.3 V level shifter required** | Untested |
| **C. Phone only (Wi-Fi)** | ESP32-WROOM-32, powerbank, phone | Hardware tested with a PC as the Wi-Fi client: full flash on a Xiaomi 5; phone browsers untested |
| D. USB-UART dongle + bw-flasher | **3.3 V logic** CH340/CP2102 adapter | Standard upstream setup; not retested here |
| **E. PC browser (no install)** | ESP32-WROOM-32 (4 MiB), desktop Chrome/Edge | Hardware tested on Windows 11 + Edge with a Xiaomi 5: one-click install, connect, data, light, full flash in 256 s |

All setups need a cable to the ESC's dashboard connector and some Dupont jumper wires.

## Disclaimer

Provided **as-is, without warranty**. Firmware modification may void your warranty and can
**brick the controller**. You are responsible for applicable local laws, including speed limits
(typically 20–25 km/h in EU countries; check your jurisdiction). This project is unofficial and
not affiliated with Xiaomi, Brightway, LEQI or ScooterTeam. Trademarks belong to their owners.
Read the full [legal disclaimer](LEGAL_DISCLAIMER.md) before use.

Create a compatible patched image with [bw-patcher](https://github.com/scooterteam/bw-patcher).

## E. PC browser (no install)

Hosted page: <https://berkayr.github.io/bw-esp32-flasher/> (desktop Chrome/Edge). Or run it locally:

```sh
git clone https://github.com/Berkayr/bw-esp32-flasher.git
cd bw-esp32-flasher
python3 -m http.server --bind 127.0.0.1 --directory web
# Open http://localhost:8000 in desktop Chrome/Edge.
```

Use Python 3 (on Windows, `py -3` can replace `python3`). If you downloaded a source ZIP,
extract it and open a terminal in that folder instead of cloning. Installed boards can connect
immediately; the installer needs the image built below.
Plug in a classic **ESP32-WROOM-32 with exactly 4 MiB flash** using a USB data cable.
The hosted flow needs no Python, mpremote or app installation; local preview uses Python as above.

1. Disconnect the scooter wires. Click **Install ESP32 flasher** once, select the USB port,
   and choose erase when prompted. This replaces the board's files and installs MicroPython
   plus all flasher modules. Driver links for CP210x and CH340 are on the page.
2. Close the installer's dialog to release the port. Click **Connect ESP32** on the same page.
   An already installed board can skip installation. Connecting stops the phone web server;
   Wi-Fi is switched off before every scooter operation to avoid UART corruption.
3. Follow **Wire**, choose the controller family, **Check connection**, and optionally run
   the **Light on/off**, **Wire probe** and **Data** tools. Private serials/UID stay hidden until
   toggled; no controller data is logged, stored or sent to a server.
4. Upload a patched raw `.bin` for your exact scooter. Upload is chunked, size/CRC checked
   and family-preflight validated before replacing `fw.bin`. Review compatibility and power,
   then explicitly confirm flashing. Brightway battery is read for review and again on the
   board immediately before flash. Below `telemetry.LOW_BATTERY` (20%), or unreadable,
   requires the same explicit risk override as the phone page. LEQI telemetry is unsupported.
5. Keep the tab and both power supplies connected until final success. Packet N/N still
   requires finalization. On timeout or USB loss, the board may continue: keep power on,
   wait at least 10 minutes before reconnecting, and inspect the controller before retrying.
   **Never connect another client, reset, reinstall or interrupt during a flash.**

Firefox, Safari and mobile browsers show guidance to desktop Chrome/Edge or phone Wi-Fi mode.
After disconnecting USB control, press ESP32 RESET to restart phone Wi-Fi mode, once no flash
is running. Phone mode remains available from the same installed image.

Localhost is a secure context for Web Serial. Remote hosting requires HTTPS.
The [installer build guide](tools/README.md) shows how to build
`web/firmware/bw-esp32-flasher.bin` (4 MiB, flash offset 0) from a SHA-256-verified
**MicroPython ESP32_GENERIC 1.29.0** image using the [pinned build tools](tools/requirements-build.txt).
The generated binary is ignored. Keep `NOTICE.txt` with the published image.
Publish the **contents of `web/`**, including the generated `firmware/` directory, as the Pages
artifact so that `index.html` is at the site's root. The [Pages workflow](.github/workflows/pages.yml)
runs on published releases and supports manual dispatch.
Without the built image, installation is disabled with an explanation; installed boards can
still connect. To update modules, rebuild and reinstall; installation erases previous files.

ESP Web Tools **10.5.2** is the sole external script, loaded from an exact-version CDN URL.
Its installer dependencies also come from the CDN; runtime USB controls are local ES modules.
No analytics or remote controller API is used. This desktop flow has automated fake-USB and
host-side checks. The page's own USB modules (`repl.js`, `device.js`) were also run against a
real ESP32 and Xiaomi 5 through a Node serial bridge: connect, connection check, data, light
on/off and a 141 KB upload with CRC and preflight all worked. On Windows 11 with Edge (CH340
driver installed automatically by Windows), the page installed the image with ESP Web Tools,
then connected, read the controller, showed live data, switched the light on and off, and ran a
full flash of a Xiaomi 5 (69/69 packets, verify OK, 256 s; the controller answered normally after).
**Still untested: the wire probe from this page.**

<p align="center"><img src="docs/screenshot-pc.png" width="420" alt="Desktop page with install, connect, wiring and connection check steps"></p>
<p align="center"><sub>The desktop page in Chrome before connecting: install once, then connect over USB.</sub></p>

## C. Phone only (Wi-Fi)

After a one-time USB installation, the ESP32 needs only power. The phone connects directly
to its access point; no internet, app, CDN or desktop computer is needed during use.
Tested on a real ESP32 and Xiaomi 5 with a PC as the Wi-Fi client: 141 KB upload in 3.4 s, preflight,
connection check and a full flash (69/69 packets, verify OK). **The page has not been tried on Android
Chrome or iPhone Safari yet.**

<p align="center"><img src="docs/screenshot-phone.png" width="320" alt="Phone page with wiring table, connection check, light on/off buttons and live data showing 86 % battery"></p>
<p align="center"><sub>The ESP32 phone page shows wiring, connection checks, light on/off controls and battery data; private serial numbers are hidden by default.</sub></p>

**The board turns its Wi-Fi off while it flashes (about 4 minutes).** With the radio on, about 1 in 20
replies from the ESC lost a byte in our measurements, and the first Wi-Fi flash attempt was
rejected by the ESC at packet 1. With the radio off, every read and both full flashes were clean.
Your phone may switch to another network meanwhile: rejoin `bw-flasher-XXXX` afterwards to see the result.
The connection check reads the ESC until two replies agree, for the same reason.

1. Install **MicroPython 1.29.0 / ESP32_GENERIC** once (see [setup A](#a-esp32-alone)). Copy all files:
   ```
   mpremote cp esp32/bwflash.py :bwflash.py + cp esp32/leqiflash.py :leqiflash.py + cp esp32/flasher.py :flasher.py + cp esp32/probe.py :probe.py + cp esp32/telemetry.py :telemetry.py + cp esp32/webui.py :webui.py + cp esp32/webui.html :webui.html + cp esp32/main.py :main.py
   mpremote reset
   ```
   If previously using USB-only mode, remove `webui.disabled` via the REPL before resetting.
   An out-of-box ESP32 needs this initial installation; the PC browser installer above can do it without command-line tools.
2. Power the board from a powerbank. Join **`bw-flasher-XXXX`** (last two AP MAC bytes).
   A random 16-character WPA2 password is generated on first boot and saved as `wifi.txt`
   on that board. During the one-time USB setup, click **Connect ESP32** on the desktop page
   to see SSID and password (read locally via raw REPL). Alternatively read the USB boot console
   or run `mpremote exec "import webui; print(webui.wifi_credentials())"` while idle.
   Save the password before moving to powerbank-only use; it survives restarts.
   To reset it, run `mpremote exec "import os; os.remove('wifi.txt')"` and reset the ESP32;
   a new password is generated. Never reset or interrupt a running flash. Stay on this Wi-Fi when the phone warns
   that it has no internet, then open **http://192.168.4.1** in the regular browser.
3. Follow the page's wiring guide. Select **Brightway** or **LEQI** for your controller and
   tap **Check connection**. It reads Brightway UID/version or LEQI version/region.
   LEQI does not supply a UID through this command. No invented fault-code interpretations are shown.
4. Select your patched raw **`.bin`** from the phone and tap **Upload and inspect**.
   The board streams it to disk in chunks of at most 1024 bytes and checks free space first.
   Limit: **4 KiB–512 KiB**; ZIP/TEA containers are unsupported. Family preflight runs before
   promotion from the temporary file. Read family, size and model ID (when present).
   A model ID is informational: it does **not** prove compatibility with your scooter.
5. Tap **Review flash**, check compatibility and stable power, then **Confirm and flash controller**.
   For Brightway, review reads battery charge. Below 20%, or if charge cannot be read,
   an additional explicit battery-risk override is required. The server reads charge again immediately
   before flashing and enforces the override, including for direct API requests.
   Only one upload, connection check, data read, light test, probe or flash runs at a time. The page shows packet n/N;
   reaching N/N still requires finalization. Wait for the final success or actionable error.
   **Keep both power supplies connected and do not touch the wires or scooter power button.**
   The Wi-Fi goes off during the flash and the board continues on its own. Rejoin Wi-Fi and reopen the page to read
   progress/result. State lasts until the next operation or ESP32 restart, not across power loss.
6. If the connection fails, use the **wire probe wizard**. Measure wires first: never connect
   power/battery voltage to GPIOs. Select 1–6 supported GPIOs. The page explains each verdict;
   an ambiguous high/floating/activity reading is not a definitive wire identification.
   Probing can interrupt keep-alive and switch off the scooter. GPIO17 is restored high afterward;
   restore normal wiring and check the connection again before flashing.

**USB-only opt-out:** create a flag before reset:
```
mpremote exec "open('webui.disabled', 'w').close()"
mpremote reset
```
Delete it with `mpremote exec "import os; os.remove('webui.disabled')"` and reset to enable Wi-Fi.
Alternatively hold BOOT/GPIO0 low when `main.py` starts after reset; on classic ESP32, holding
BOOT throughout a power-on reset enters the ROM downloader instead, so the flag is the reliable
REPL opt-out. GPIO17 is held high before starting the UI. Ctrl-C over USB can interrupt the server;
use the flag for routine USB work. Never reset or interrupt the board during a flash.

The HTTP API exposes only fixed paths, with bounded headers/control bodies and raw uploads;
it accepts no client-supplied filesystem path. Browser writes require a per-boot token and same-origin
requests. WPA2 protects the radio link; HTTP is local and has no separate user accounts or TLS.
Anyone with the AP password can control the board. There is no upstream Wi-Fi connection or telemetry.
Interrupted uploads are discarded; a previous image is never overwritten by a partial/invalid upload.
After reboot, upload and check the controller again before flashing (old on-disk images are not auto-selected).
If disk space is exhausted, remove unused files via USB; the phone does not offer arbitrary file deletion.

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

## Supported models

Families and required dashboard cables follow the
[ScooterTeam guide](https://wiki.bastelpichi.de/brightway.html#supported-models) and its
[connector table](https://wiki.bastelpichi.de/brightway.html#step-1-check-your-scooters-connector-type).
Connector gender below describes the required cable. All models are Xiaomi Electric Scooters.
Upstream compatibility does not establish ESP32 hardware compatibility.

| Model | Family | Dashboard cable | ESP32 status |
|---|---|---|---|
| 3 Lite | Brightway | male M7 5-pin | untested with ESP32 |
| 4 | Brightway | male M7 5-pin | untested with ESP32 |
| 4 Lite | Brightway | male M7 5-pin | untested with ESP32 |
| 4 Ultra | Brightway | male M7 5-pin | untested with ESP32 |
| 4 Pro 2nd Gen | Brightway | female M7 5-pin | untested with ESP32 |
| 5 | Brightway | female M7 5-pin | tested |
| 5 Pro | Brightway | male M7 5-pin | untested with ESP32 |
| 5 Max | Brightway | male M7 5-pin | untested with ESP32 |
| 4 Lite 2nd Gen | LEQI | male M8 5-pin | untested with ESP32 |
| 5 Plus | LEQI | male M8 7-pin | untested with ESP32 |
| 5 Elite | LEQI | male M8 5-pin | untested with ESP32 |
| 6 | LEQI | male M8 5-pin | untested with ESP32 |
| 6 Lite | LEQI | male M8 5-pin | untested with ESP32 |

LEQI has only synthetic host-side verification against upstream; no LEQI hardware or real
LEQI image has been tested here. The guide marks 4 Lite 2nd Gen and 5 Plus as TBA;
listing a family and cable does not guarantee an available or compatible patched image.

## A. ESP32 alone

![ESP32 wiring](docs/wiring-esp32.svg)

1. **Install MicroPython on the ESP32** (once). Download
   [ESP32_GENERIC-20260824-v1.29.0.bin](https://micropython.org/resources/firmware/ESP32_GENERIC-20260824-v1.29.0.bin)
   into the current directory. These commands erase the ESP32's existing files:
   ```
   python -m pip install "esptool>=5,<6" mpremote
   esptool --chip esp32 erase-flash
   esptool --chip esp32 write-flash -z 0x1000 ESP32_GENERIC-20260824-v1.29.0.bin
   ```
2. **Select USB-only mode** (the Wi-Fi UI is the default with the full installation above):
   ```
   mpremote exec "open('webui.disabled', 'w').close()"
   ```
   **Copy the files**, together with your patched firmware renamed to `fw.bin`:
   ```
   mpremote cp esp32/bwflash.py :bwflash.py + cp esp32/leqiflash.py :leqiflash.py + cp esp32/flasher.py :flasher.py + cp esp32/probe.py :probe.py + cp esp32/telemetry.py :telemetry.py + cp esp32/webui.py :webui.py + cp esp32/webui.html :webui.html + cp esp32/main.py :main.py + cp patched.bin :fw.bin
   mpremote reset
   ```
   `main.py` holds GPIO17 high from power-up, so the ESC doesn't switch off when you connect the blue wire.
3. **Wire it up** as in the picture. Unplug the dashboard and switch the scooter on.
   Not sure which wire is which? See [Identify the wires](#identify-the-wires).
4. **Check the connection.** For Brightway, this only reads from the ESC:
   ```
   mpremote exec "import bwflash; print(bwflash.info())"
   ```
   The command prints the controller's UID and version, for example firmware version `0015`.
   For LEQI use `mpremote exec "import leqiflash; print(leqiflash.info())"`;
   it returns `(version, region)` from the read-only DeviceInfo command.
5. **Flash.** The image selects the family automatically. Brightway on our Xiaomi 5 takes about 4 minutes. Don't touch the cable or the power button while it runs.
   ```
   mpremote exec "import flasher; flasher.flash('fw.bin')"
   ```
   Brightway reports `verify OK` and `firmware update completed` after verification and
   activation. If the new version cannot be read, it shows a warning to check the connection again.
   LEQI ends with `LEQI firmware update completed`; it has no separate verify command.

Pins can be changed at the top of `esp32/bwflash.py` (`TX_PIN`, `RX_PIN`, `KEEP_PIN`). The ESP32
needs no extra parts: the pull-up for the ESC's open-collector TX line is switched on inside the chip.

## B. Arduino Uno / Nano as the adapter

> **Electrical warning — untested:** Uno/Nano USB-serial lines use **5 V logic**.
> The ESC UART's 5 V tolerance is unverified. **Do not connect UART lines directly.**
> A suitable **3.3 V level shifter is required** on the UART connection, or use a
> **3.3 V USB-UART adapter** instead. Verify signal voltages and common ground with
> a multimeter. Holding RESET low does not change USB-serial logic voltage.

![Arduino Uno wiring](docs/wiring-uno-bridge.svg)

An Uno has too little memory to hold the firmware (32 KB, while the image is ~140 KB). But its USB
chip is a USB-UART adapter. Connect **RESET to GND** to keep the ATmega silent. Pins 0 and 1 then go
straight to the USB chip, and bw-flasher on your PC uses the Uno's serial port like any dongle.

1. Wire as in the picture: RESET–GND jumper, ESC TX → level shifter → `TX→1`, ESC RX ← level shifter ← `RX←0`, keep-alive → 3.3V, verified GND.
   Set the UART converter's ESC side to 3.3 V and Uno/Nano side to 5 V; verify both directions.
   On a Nano, use the pins labelled TX1 / RX0.
2. Plug the Uno into the PC and run bw-flasher on its port (`/dev/ttyACM0`, `/dev/ttyUSB0` or `COMx`).

**This setup has not been tested yet.** If you try it, please open an issue with the result.

## Identify the wires

We used a female M7 5-pin cable sold for the 3 Lite / 4 Lite. Its colours did **not** match the M7
table in the ScooterTeam guide:

| | ScooterTeam M7 table | our cable (measured) |
|---|---|---|
| GND | yellow | **black** |
| ESC RX | white | **yellow** |
| ESC TX | green | green |
| BTN / keep-alive | black | **blue**: if it floats, the ESC switches off |
| power | red 5V | red: **never connect** |

Before opening UART, `flasher.flash(path)` detects Brightway first (signature or unique signing
pattern), then LEQI (valid EU1 header and body size), following upstream detection order.
Brightway checks size and signing tables and prints a 12-digit model ID when found. Check this
ID against your scooter; it is informational and does not prove model compatibility.
LEQI checks the embedded CRC over the stored body; as upstream does, low-AA-density plaintext
images may pass without a matching embedded CRC. Only raw `.bin` input is supported; ZIP/TEA
container processing from the desktop utility is not included.
`bwflash.flash(path)` remains a Brightway-only API; use `flasher.flash(path)` for either family.

With the wrong mapping the ESC never answers. The flasher shows empty responses to `53 2A 7D AC`
([bw-flasher #32](https://github.com/scooterteam/bw-flasher/issues/32) shows the same symptom).
So probe the wires first, using an ESP32 with MicroPython and `probe.py`, `bwflash.py`
and `telemetry.py` copied to it:

1. **Verify ground with a multimeter before connecting anything.** Do not guess from colours
   or a probe reading. Then connect ESP32 GND to that verified ground.
2. Measure every candidate signal relative to verified ground before connecting it to a GPIO,
   e.g. 4, 16, 17, 18. **Never connect supply wires or any signal above 3.3 V.**
3. Run:
   ```
   mpremote exec "import probe; probe.run((4, 16, 17, 18))"
   ```

Probe verdicts are **hints, not proof** of identity or safe voltage. Verify the mapping before wiring.
`probe.run()` restores the configured keep-alive pin high even if classification or reporting fails.

| Probe says | Possible interpretation | Candidate connection after verification |
|---|---|---|
| `ESC TX (… status frames)` | Likely ESC TX | ESP32 RX pin (GPIO16) |
| `held high even with pull-down` | Possible ESC RX or a supply | ESP32 TX pin (GPIO5), only after voltage verification |
| `held low even with pull-up` | Driven low or possible ground | GND only after independent multimeter verification |
| `floating` and the scooter switches off | Possible keep-alive line | GPIO17 (held high), after verification |

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `connect/UID: no valid reply` / empty responses to `53 2A 7D AC` | Wrong wire on ESC RX or GND. Run the probe. |
| Scooter switches off when you connect the cable | Keep-alive (blue on our cable) is floating. Hold it high. |
| RX gets only zeros or broken frames | No pull-up on the ESC TX line. Use GPIO16 (pull-up set by the code) or add 4.7–10 kΩ to 3.3 V. |
| `BLE_KEY does not match` | The image is not for this ESC. |
| Sparks between two wires | You shorted power to ground. Stop: red is not a signal wire. |

## How it works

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

## Host tests

`tests/test_webui.py` covers bounded HTTP parsing, streaming uploads, preflight, job locking,
GPIO restrictions, progress callbacks, and a disconnected phone during a fake flash.

`tests/test_bwflash.py` and `tests/test_leqiflash.py` run both this port and the original bw-flasher against a fake ESC. It checks
that the image arrives byte for byte and that both flashers send identical traffic. Tests generate a small synthetic image by default;
no real firmware is included or required. LEQI tests cover both body variants, byte-identical TX,
reconstructed firmware, virtual-clock delays, retries, malformed replies and bounded reads.

Use Python 3.12, Git and **Node.js >= 20**. Run from the repository root.
The [Host tests workflow](.github/workflows/test.yml) compiles the Python sources, builds
the browser installer and runs both suites with Python 3.12 and Node.js 20.

```sh
python3 -m venv .venv
# POSIX:
. .venv/bin/activate
# Windows PowerShell instead: .venv\Scripts\Activate.ps1
python -m pip install pytest==8.4.2 -r tools/requirements-build.txt
git clone https://github.com/scooterteam/bw-flasher.git upstream-bw-flasher
git -C upstream-bw-flasher checkout 8baeea1362494dd233ad993b1bfd27367d7dbdcb
# POSIX:
export BW_FLASHER_SRC="$PWD/upstream-bw-flasher"
# Windows PowerShell instead: $env:BW_FLASHER_SRC = "$PWD/upstream-bw-flasher"
python -m compileall -q esp32 tools tests
python -m pytest -q tests
node --test web/test/*.mjs
```

Keep `upstream-bw-flasher/` out of commits (or clone it outside this checkout and set the path).
No upstream dependencies are needed: tests stub the desktop serial interface. To test your own
image, set `BW_FIRMWARE` to its `.bin` path using your shell's environment syntax; never commit it.

## Public interfaces

The public interfaces are `flasher.flash(path)`, Brightway `bwflash.info()` / `bwflash.flash(path)`,
LEQI `leqiflash.info()` / `leqiflash.flash(path)`, GPIO constants in `bwflash.py`, and the browser UIs.
`wifi.txt` stores the local AP password; `webui.disabled` opts out of Wi-Fi. The HTTP API and raw
REPL programs are internal to the paired pages and may change before 1.0.

## Risks

Flashing ESC firmware can brick the controller. Use only images made for your exact model and keep
the stock image. Recovery from an interrupted flash has not been tested with this project.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for tests and hardware reports,
[SECURITY.md](SECURITY.md) for private vulnerability reports, and
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community expectations.
Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Licences and credits

This port is a derivative of [ScooterTeam bw-flasher](https://github.com/scooterteam/bw-flasher)
(commit `8baeea1362494dd233ad993b1bfd27367d7dbdcb`). Copyright (C) 2024-2025 ScooterTeam.
Modified: ported to MicroPython by Berkayr, 2026. The port remains **CC BY-NC-SA 4.0**:
see [LICENSE](LICENSE). Non-commercial use, attribution and share-alike terms apply.
Changes include streaming Brightway/LEQI ports, ESP32 UART handling, keep-alive/probe,
telemetry, battery guards, offline Wi-Fi UI, USB browser UI and installer tooling.

The installer also contains **unmodified MicroPython 1.29.0 (MIT)** and ESP-IDF/third-party
components under their own licences; CC BY-NC-SA does not relicense them. The builder writes
`web/firmware/NOTICE.txt` beside the image with attribution, the pinned MicroPython licence text
and ESP-IDF licence pointers, and embeds a short `NOTICE.txt` with the full MIT grant in LittleFS.
See [MicroPython's licence inventory](https://github.com/micropython/micropython/blob/v1.29.0/LICENSE)
and [ESP-IDF's component licences](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/COPYRIGHT.html).
**ESP Web Tools 10.5.2 (Apache-2.0)** is loaded from the CDN, rather than embedded in the image.
**esptool and littlefs-python are build tools only**, not runtime dependencies of this port.
