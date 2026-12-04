# Identify the wires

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
