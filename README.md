# bw-esp32-flasher

Repair, recover and diagnose Brightway and LEQI scooter controllers with a classic ESP32. Use a computer over USB with Web Serial or a phone over offline Wi-Fi. The built-in wire probe helps identify signals without a separate USB-UART dongle.

[![Host tests](https://github.com/Berkayr/bw-esp32-flasher/actions/workflows/test.yml/badge.svg?branch=main)](.github/workflows/test.yml)
[![Release v0.1.0](https://img.shields.io/badge/release-v0.1.0-blue)](https://github.com/Berkayr/bw-esp32-flasher/releases/tag/v0.1.0)
[![Licence CC BY-NC-SA 4.0](https://img.shields.io/badge/licence-CC%20BY--NC--SA%204.0-lightgrey)](LICENSE)
[![Web Serial · ESP32 · MicroPython](https://img.shields.io/badge/Web%20Serial-ESP32%20%2F%20MicroPython-3178a5)](docs/setup-pc-browser.md)

**[Try the demo](https://berkayr.github.io/bw-esp32-flasher/?demo=1)** · **[Install from browser](https://berkayr.github.io/bw-esp32-flasher/)**

**Hardware verified:** Xiaomi Electric Scooter 5 (Brightway), classic ESP32-WROOM-32 with 4 MiB flash, Windows 11 + Edge over USB, and a PC as the ESP32's Wi-Fi client. Desktop Chrome supports Web Serial. Android and iPhone browsers, other scooter models and LEQI hardware remain untested here.

## Quick start

1. **Install.** Use a classic **ESP32-WROOM-32 with exactly 4 MiB flash** and a USB data cable. Disconnect the scooter wires and open the [browser flasher](https://berkayr.github.io/bw-esp32-flasher/) in desktop Chrome or Edge.
   Click **Install ESP32 flasher**, select the board's USB port and choose erase when prompted. This removes existing ESP32 files. Already installed? Skip to **Connect ESP32**.
2. **Connect.** Close the installer dialog and click **Connect ESP32**. Follow the [PC browser guide](docs/setup-pc-browser.md) for wiring and controller checks, or [switch to offline Wi-Fi](docs/setup-phone-wifi.md).
3. **Flash.** Upload a compatible raw `.bin`, check the controller connection, review the firmware and stable power, then confirm. Wait for final success.

Flashing can brick the scooter controller. Use firmware for your exact model and read the [legal disclaimer](LEGAL_DISCLAIMER.md).

<a href="docs/screenshot-pc.png"><img src="docs/screenshot-pc.png" width="180" alt="Desktop flasher showing ESP32 install, USB connect, wiring and connection checks"></a>

## Pick your setup

| Setup | You need | Status |
|---|---|---|
| [**E. PC browser (no install)**](docs/setup-pc-browser.md) | ESP32-WROOM-32 (4 MiB), desktop Chrome/Edge | Hardware tested on Windows 11 + Edge with a Xiaomi 5: one-click install, connect, data, light, full flash in 256 s |
| [**C. Phone only (Wi-Fi)**](docs/setup-phone-wifi.md) | ESP32-WROOM-32, powerbank, phone | Hardware tested with a PC as the Wi-Fi client: full flash on a Xiaomi 5; phone browsers untested |
| [**A. ESP32 alone**](docs/setup-usb-micropython.md) (this repo) | classic ESP32-WROOM-32 dev board (MicroPython 1.29.0) | Hardware tested: Xiaomi Scooter 5, full flash in 251 s |
| [**B. Arduino Uno / Nano as adapter**](docs/setup-usb-micropython.md#b-arduino-uno--nano-as-the-adapter) + bw-flasher | Uno or Nano, RESET jumper, **3.3 V level shifter required** | Untested |
| D. USB-UART dongle + bw-flasher | **3.3 V logic** CH340/CP2102 adapter | Standard upstream setup; not retested here |

All setups need a cable to the ESC's dashboard connector and some Dupont jumper wires.

| Feature | Availability |
|---|---|
| Computer installer and flasher | Classic 4 MiB ESP32 with desktop Chrome or Edge |
| Phone flasher | Direct, offline Wi-Fi after the ESP32 is installed |
| Wire probe, telemetry and tail light | Wire probe for troubleshooting; live data and tail light on Brightway |
| Firmware image | Bring a raw image made for your exact scooter |

See [Identify the wires](docs/identify-wires.md), [Supported models](docs/identify-wires.md#supported-models)
and [How it works](docs/how-it-works.md), including [live data and the light test](docs/how-it-works.md#live-data-and-light-test).

## Disclaimer

Provided **as-is, without warranty**. Firmware modification may void your warranty and can
**brick the controller**. You are responsible for applicable local laws, including speed limits
(typically 20–25 km/h in EU countries; check your jurisdiction). This project is unofficial and
not affiliated with Xiaomi, Brightway, LEQI or ScooterTeam. Trademarks belong to their owners.
Read the full [legal disclaimer](LEGAL_DISCLAIMER.md) before use.

Create a compatible patched image with [bw-patcher](https://github.com/scooterteam/bw-patcher).

## Troubleshooting

After a problem, click **Copy diagnostic report** on the PC or phone page and paste the block into
the [bug report template](.github/ISSUE_TEMPLATE/bug_report.md). If the browser blocks clipboard
access, copy it from the text box that appears. The report includes the last operation, known error
stage and measurements. It omits identifiers, credentials, firmware data and raw frame payloads.
On the phone page, wait for the ESP32 to bring Wi-Fi back after flashing before copying the report.

| Symptom | Likely cause |
|---|---|
| `connect/UID: no valid reply` / empty responses to `53 2A 7D AC` | Wrong wire on ESC RX or GND. Run the probe. |
| Scooter switches off when you connect the cable | Keep-alive (blue on our cable) is floating. Hold it high. |
| RX gets only zeros or broken frames | No pull-up on the ESC TX line. Use GPIO16 (pull-up set by the code) or add 4.7–10 kΩ to 3.3 V. |
| `BLE_KEY does not match` | The image is not for this ESC. |
| Sparks between two wires | You shorted power to ground. Stop: red is not a signal wire. |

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
