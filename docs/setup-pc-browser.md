# E. PC browser (no install)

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
   wait at least 10 minutes (20 for LEQI) before reconnecting, and inspect the controller before retrying.
   **Never connect another client, reset, reinstall or interrupt during a flash.**

Firefox, Safari and mobile browsers show guidance to desktop Chrome/Edge or phone Wi-Fi mode.
After disconnecting USB control, press ESP32 RESET to restart phone Wi-Fi mode, once no flash
is running. Phone mode remains available from the same installed image.

Localhost is a secure context for Web Serial. Remote hosting requires HTTPS.
The [installer build guide](../tools/README.md) shows how to build
`web/firmware/bw-esp32-flasher.bin` (4 MiB, flash offset 0) from a SHA-256-verified
**MicroPython ESP32_GENERIC 1.29.0** image using the [pinned build tools](../tools/requirements-build.txt).
The generated binary is ignored. Keep `NOTICE.txt` with the published image.
Publish the **contents of `web/`**, including the generated `firmware/` directory, as the Pages
artifact so that `index.html` is at the site's root. The [Pages workflow](../.github/workflows/pages.yml)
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

<p align="center"><img src="screenshot-pc.png" width="420" alt="Desktop page with install, connect, wiring and connection check steps"></p>
<p align="center"><sub>The desktop page in Chrome before connecting: install once, then connect over USB.</sub></p>
