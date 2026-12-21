"""Execute the browser's actual generated Python against isolated fake device APIs."""
import binascii
import json
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time
import types

import pytest
import telemetry

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope='module')
def programs():
    if not shutil.which('node'):
        pytest.skip('Node is needed to generate browser device programs')
    source = """
      import * as d from './web/device.js';
      const image={family:'Brightway',size:4096,crc:3340501009};
      console.log(JSON.stringify({normal:d.flashCode(image,false),override:d.flashCode(image,true),
        leqi:d.flashCode({...image,family:'LEQI'},false),inspect:d.inspectCode(),
        wifi:d.wifiCode(),probe:d.probeCode([17]),info:d.infoCode('Brightway'),data:d.dataCode(true),light:d.lightCode(),battery:d.batteryCode()}));
    """
    result = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', source], cwd=ROOT))
    for code in result.values():
        compile(code, '<usb-browser>', 'exec')
    return result


@pytest.fixture
def device(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    data = b'x' * 4096
    Path('fw.bin').write_bytes(data)
    events = []
    def wlan(mode):
        return types.SimpleNamespace(active=lambda enabled: events.append(('radio', enabled)))
    wlan.IF_AP = 1
    monkeypatch.setitem(sys.modules, 'network', types.SimpleNamespace(WLAN=wlan))
    monkeypatch.setitem(sys.modules, 'time', types.SimpleNamespace(sleep_ms=lambda ms: None))
    bw = types.SimpleNamespace(Firmware=lambda path: types.SimpleNamespace(model_id='FAKE'),
                               TX_PIN=5, RX_PIN=16, KEEP_PIN=17)
    monkeypatch.setitem(sys.modules, 'bwflash', bw)
    monkeypatch.setitem(sys.modules, 'leqiflash', bw)
    state = dict(family='Brightway', battery={'battery_percent': 80}, fail_read=False)
    def read():
        events.append('battery')
        if state['fail_read']:
            raise OSError('UART failed')
        return state['battery']
    monkeypatch.setitem(sys.modules, 'telemetry', types.SimpleNamespace(
        read_status=read, battery_warning=telemetry.battery_warning))
    def flash(path, progress):
        events.append('flash')
        progress(1, 1)
    monkeypatch.setitem(sys.modules, 'flasher', types.SimpleNamespace(
        detect_firmware_type=lambda path: state['family'], flash=flash))
    return state, events, binascii.crc32(data) & 0xffffffff


@pytest.mark.parametrize('battery,override,allowed', [
    ({'battery_percent': 19}, False, False), ({'battery_percent': 20}, False, True),
    ({'battery_percent': 80}, False, True), ({}, False, False), ({}, True, True),
    ({'battery_percent': 1}, True, True), ({'battery_percent': True}, False, False),
    ({'battery_percent': 101}, False, False),
])
def test_fresh_battery_guard_on_device(programs, device, battery, override, allowed):
    state, events, crc = device
    state['battery'] = battery
    code = programs['override' if override else 'normal'].replace('3340501009', str(crc))
    if allowed:
        exec(code, {})
    else:
        with pytest.raises(ValueError, match='brick the controller'):
            exec(code, {})
    assert ('flash' in events) is allowed
    assert events[0] == ('radio', False)
    assert events.index('battery') > 0


@pytest.mark.parametrize('override', [True, False])
def test_unreadable_battery_requires_override(programs, device, override):
    state, events, crc = device
    state['fail_read'] = True
    code = programs['override' if override else 'normal'].replace('3340501009', str(crc))
    if override:
        exec(code, {})
    else:
        with pytest.raises(ValueError, match='could not be read'):
            exec(code, {})
    assert ('flash' in events) is override


def test_changed_image_crc_or_family_prevents_flash(programs, device):
    state, events, crc = device
    with pytest.raises(ValueError, match='Image changed'):
        exec(programs['normal'].replace('3340501009', str(crc ^ 1)), {})
    state['family'] = 'LEQI'
    with pytest.raises(ValueError, match='family changed'):
        exec(programs['normal'].replace('3340501009', str(crc)), {})
    assert 'flash' not in events


def test_leqi_does_not_use_brightway_battery(programs, device):
    state, events, crc = device
    state['family'] = 'LEQI'
    exec(programs['leqi'].replace('3340501009', str(crc)), {})
    assert 'battery' not in events
    assert 'flash' in events


def test_bad_preflight_keeps_previous_firmware(programs, device):
    state, events, _ = device
    Path('usb-upload.tmp').write_bytes(b'invalid')
    state['family'] = 'Unknown'
    with pytest.raises(ValueError, match='complete raw'):
        exec(programs['inspect'], {})
    assert Path('fw.bin').read_bytes() == b'x' * 4096


def test_probe_restores_keepalive_on_error(programs, device, monkeypatch):
    _, events, _ = device
    def fail(*args, **kwargs):
        raise OSError('probe failed')
    def pin(*args, **kwargs):
        events.append(('keep', args, kwargs))
    pin.OUT = 1
    monkeypatch.setitem(sys.modules, 'probe', types.SimpleNamespace(run=fail))
    monkeypatch.setitem(sys.modules, 'machine', types.SimpleNamespace(Pin=pin))
    with pytest.raises(OSError, match='probe failed'):
        exec(programs['probe'], {})
    assert events[-1] == ('keep', (17, 1), {'value': 1})


@pytest.mark.parametrize('name', ['wifi', 'info', 'data', 'light', 'battery', 'probe', 'inspect', 'normal'])
def test_usb_refuses_while_phone_worker_uses_the_controller(programs, device, monkeypatch, name):
    import webui
    _, events, _ = device
    jobs = webui.Jobs()
    monkeypatch.setattr(webui, 'jobs', jobs, raising=False)
    running, finish = threading.Event(), threading.Event()
    def flash():
        running.set()
        finish.wait(5)
        return 'done'
    jobs.claim('flash')
    jobs.start_owned(flash)
    assert running.wait(5)
    try:
        # Ctrl-C from the desktop page stops the web server but not this worker.
        with pytest.raises(OSError, match='flash.*still running'):
            exec(programs[name], {})
        assert events == []
    finally:
        finish.set()
        deadline = time.monotonic() + 5
        while jobs.gate.locked() and time.monotonic() < deadline:
            time.sleep(0.01)
    assert webui.active_job() is None


def test_usb_is_not_blocked_by_an_upload_that_ctrl_c_interrupted(monkeypatch):
    import webui
    jobs = webui.Jobs()
    monkeypatch.setattr(webui, 'jobs', jobs, raising=False)
    jobs.claim('upload/preflight')  # the server task holding this lock is gone
    assert webui.active_job() is None


def test_usb_works_with_an_older_board_image(programs, device, monkeypatch, capsys):
    monkeypatch.setitem(sys.modules, 'webui', types.SimpleNamespace(
        wifi_credentials=lambda: {'ssid': 'bw-flasher-TEST', 'password': 'ABCDEFGHJKLMNPQR'}))
    exec(programs['wifi'], {})
    assert 'bw-flasher-TEST' in capsys.readouterr().out


def test_usb_reads_wifi_credentials_without_starting_ap(programs, device, monkeypatch, capsys):
    import webui
    credentials = {'ssid': 'bw-flasher-TEST', 'password': 'ABCDEFGHJKLMNPQR'}
    monkeypatch.setattr(webui, 'wifi_credentials', lambda: credentials)
    exec(programs['wifi'], {})
    result = json.loads(capsys.readouterr().out.strip()[3:])
    assert result == {**credentials, 'micropython': list(sys.implementation.version[:3]), 'pins': [5, 16, 17]}
    assert device[1] == [('radio', False)]


def test_usb_flash_reports_success_with_version_warning(programs, device, monkeypatch, capsys):
    _, _, crc = device
    warning = 'The new firmware version could not be read.'
    monkeypatch.setattr(sys.modules['flasher'], 'flash', lambda *args, **kwargs: warning)
    exec(programs['normal'].replace('3340501009', str(crc)), {})
    result = json.loads(capsys.readouterr().out.strip()[3:])
    assert 'completed' in result and warning in result
