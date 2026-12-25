# C. Phone only (Wi-Fi)

After a one-time USB installation, the ESP32 needs only power. The phone connects directly
to its access point; no internet, app, CDN or desktop computer is needed during use.
Tested on a real ESP32 and Xiaomi 5 with a PC as the Wi-Fi client: 141 KB upload in 3.4 s, preflight,
connection check and a full flash (69/69 packets, verify OK). **The page has not been tried on Android
Chrome or iPhone Safari yet.**

<p align="center"><img src="screenshot-phone.png" width="320" alt="Phone page with wiring table, connection check, light on/off buttons and live data showing 86 % battery"></p>
<p align="center"><sub>The ESP32 phone page shows wiring, connection checks, light on/off controls and battery data; private serial numbers are hidden by default.</sub></p>

**The board turns its Wi-Fi off while it flashes (about 4 minutes).** With the radio on, about 1 in 20
replies from the ESC lost a byte in our measurements, and the first Wi-Fi flash attempt was
rejected by the ESC at packet 1. With the radio off, every read and both full flashes were clean.
Your phone may switch to another network meanwhile: rejoin `bw-flasher-XXXX` afterwards to see the result.
The connection check reads the ESC until two replies agree, for the same reason.

1. Install **MicroPython 1.29.0 / ESP32_GENERIC** once (see [setup A](setup-usb-micropython.md#a-esp32-alone)). Copy all files:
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
