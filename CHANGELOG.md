# Changelog

Changes follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- The computer page refuses controller operations while an operation started from the phone is still running on the board. Before, connecting USB during a phone flash let both write to the controller at once.
- Live data auto-refresh no longer clears flash and probe results or the errors of other operations on the phone page, or errors on the computer page. It pauses until you refresh by hand.
- The computer page no longer waits forever when a USB serial write stalls; it reports the stall and lets you disconnect.
- The computer page waits long enough for a LEQI update from a silent controller to finish. Before, it gave up after 10 minutes while the board was still sending.
- A failure while restarting Wi-Fi after a phone flash no longer replaces the flash result or the flash error.
- A phone upload is no longer refused for lack of space because of a temporary file left by an earlier upload.
- **Check connection** on the computer page waits for the controller read to finish, so a silent line reports the wiring error instead of a USB timeout.
- The computer page stops showing "finalizing, keep power on" once a flash has ended, and clears the previous result when you upload another file or connect again.
- A failed connection check or a wire probe on the computer page no longer leaves the previous controller UID on screen, and a new connection hides private serial numbers again.

### Changed

- Shortened the README and moved setup, wiring and protocol details into linked guides.

## [0.1.0] - 2026-11-17

### Added

- Streaming Brightway and LEQI MicroPython ports with upstream protocol comparison tests.
- ESP32 keep-alive, wire probe and Xiaomi 5 telemetry with private serial display controls.
- Offline phone Wi-Fi UI with bounded uploads, preflight, progress and battery risk guards.
- Desktop Web Serial UI and a classic 4 MiB ESP32 installer image builder.
- Installer licence notices, attribution and community reporting templates.

### Fixed

- Keep-alive restoration after every probe, including failed classifications and callbacks.
- Arduino bridge instructions require 3.3 V level conversion; hardware remains untested.

### Security

- Random per-board AP password generated on first boot and persisted locally.
- USB setup displays phone credentials without sending them to a server.
