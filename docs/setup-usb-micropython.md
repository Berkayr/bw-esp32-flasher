# A. ESP32 alone

![ESP32 wiring](wiring-esp32.svg)

1. **Install MicroPython on the ESP32** (once). Download
   [ESP32_GENERIC-20260824-v1.29.0.bin](https://micropython.org/resources/firmware/ESP32_GENERIC-20260824-v1.29.0.bin)
   into the current directory. These commands erase the ESP32's existing files:
   ```
   python -m pip install "esptool>=5,<6" mpremote
   esptool --chip esp32 erase-flash
   esptool --chip esp32 write-flash -z 0x1000 ESP32_GENERIC-20260824-v1.29.0.bin
   ```
2. **Select USB-only mode** (the Wi-Fi UI is the default with the full installation in [setup C](setup-phone-wifi.md#c-phone-only-wi-fi)):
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
   Not sure which wire is which? See [Identify the wires](identify-wires.md#identify-the-wires).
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

![Arduino Uno wiring](wiring-uno-bridge.svg)

An Uno has too little memory to hold the firmware (32 KB, while the image is ~140 KB). But its USB
chip is a USB-UART adapter. Connect **RESET to GND** to keep the ATmega silent. Pins 0 and 1 then go
straight to the USB chip, and bw-flasher on your PC uses the Uno's serial port like any dongle.

1. Wire as in the picture: RESET–GND jumper, ESC TX → level shifter → `TX→1`, ESC RX ← level shifter ← `RX←0`, keep-alive → 3.3V, verified GND.
   Set the UART converter's ESC side to 3.3 V and Uno/Nano side to 5 V; verify both directions.
   On a Nano, use the pins labelled TX1 / RX0.
2. Plug the Uno into the PC and run bw-flasher on its port (`/dev/ttyACM0`, `/dev/ttyUSB0` or `COMx`).

**This setup has not been tested yet.** If you try it, please open an issue with the result.
