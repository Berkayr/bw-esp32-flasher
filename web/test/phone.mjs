import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const script = readFileSync(new URL('../../esp32/webui.html', import.meta.url), 'utf8')
  .match(/<script>([\s\S]*?)<\/script>/)[1];
const board = {
  token: 'fake-token', busy: false, done: 0, total: 0,
  info: {family: 'Brightway', uid: 'FAKE-UID-ONLY', version: '0015'},
  image: {id: 'image', family: 'Brightway', size: 8192},
  data: {battery_serial: 'FAKE-BATTERY', esc_serial: 'FAKE-ESC', scooter_serial: 'FAKE-SCOOTER'},
};

function response(data) {
  return {ok: true, json: async () => ({...data})};
}

function stalled(signal) {
  return new Promise((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), {once: true});
  });
}

async function flush() {
  await new Promise(resolve => setImmediate(resolve));
}

function page(handle, navigator) {
  let now = 0, sequence = 0, tick;
  const timers = new Map(), elements = new Map(), requests = [];
  function el(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: '', hidden: ['confirmBox', 'cancel', 'serials', 'overrideLabel'].includes(id),
      checked: false, value: id === 'family' ? 'Brightway' : '',
      focus() {}, select() { this.selected = true; },
    });
    return elements.get(id);
  }

  runInNewContext(script, {
    document: {getElementById: el}, AbortController, navigator,
    fetch: (url, options) => {
      requests.push({url, options});
      return handle(url, options);
    },
    setTimeout: (callback, delay) => {
      timers.set(++sequence, {callback, at: now + delay});
      return sequence;
    },
    clearTimeout: id => timers.delete(id),
    setInterval: callback => { tick = callback; },
  });

  async function advance(ms) {
    const end = now + ms;
    while (true) {
      const next = [...timers].filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, timer] = next;
      now = timer.at;
      timers.delete(id);
      timer.callback();
      await flush();
    }
    now = end;
  }

  function visibleText() {
    return [...elements.values()].filter(item => !item.hidden).map(item => item.textContent).join('\n');
  }
  return {el, advance, visibleText, requests, tick: () => tick()};
}

test('phone report copies only the report endpoint text and falls back when clipboard is blocked', async () => {
  const report = 'bw-esp32-flasher diagnostic report\nStage: dfu_verify';
  let blocked = true, copied;
  const {el, requests} = page(url =>
    response(url === '/api/report' ? {report, token: 'FAKE-TOKEN'} : board),
  {clipboard: {async writeText(value) {
    if (blocked) throw Error('Clipboard requires a secure context');
    copied = value;
  }}});
  await el('copyReport').onclick();
  assert.equal(el('reportText').value, report);
  assert.equal(el('reportText').hidden, false);
  assert.equal(el('reportText').selected, true);
  assert.match(el('reportStatus').textContent, /Select and copy/);
  blocked = false;
  await el('copyReport').onclick();
  assert.equal(copied, report);
  assert.equal(el('reportText').hidden, true);
  assert.ok(requests.filter(({url}) => url === '/api/report').every(({options}) => !options.method && !options.headers));
});

test('successful status polls stay on one 1.2 second chain', async () => {
  const ui = page(async () => response(board));
  await flush();
  assert.equal(ui.requests.length, 1);
  await ui.advance(1199);
  assert.equal(ui.requests.length, 1);
  await ui.advance(2401);
  assert.equal(ui.requests.length, 4);
  assert.match(ui.el('network').textContent, /Board connected/);
});

for (const stage of ['fetch', 'json']) {
  test(`status ${stage} timeout reports connection loss and resumes polling`, async () => {
    let calls = 0;
    const ui = page(async (url, {signal}) => {
      if (++calls !== 1) return response(board);
      if (stage === 'fetch') return stalled(signal);
      return {ok: true, json: () => stalled(signal)};
    });
    await flush();
    await ui.advance(10000);
    assert.match(ui.el('network').textContent, /Board unreachable.*A running flash continues/);
    await ui.advance(1200);
    assert.equal(calls, 2);
    assert.match(ui.el('network').textContent, /Board connected/);
  });
}

for (const stage of ['review reply', 'status body']) {
  test(`review times out waiting for ${stage}, then allows another review`, async () => {
    let reviews = 0, recovered = false;
    const ui = page(async (url, {signal}) => {
      if (url === '/api/review') {
        reviews++;
        if (reviews === 1 && stage === 'review reply') return stalled(signal);
        return response({review: `review-${reviews}`});
      }
      if (reviews === 1 && !recovered) return {ok: true, json: () => stalled(signal)};
      return response({...board, confirmation: reviews ? `review-${reviews}` : null});
    });
    await flush();
    ui.el('review').onclick();
    await flush();
    await ui.advance(30000);
    assert.equal(ui.el('confirmBox').hidden, true);
    assert.match(ui.el('error').textContent, /Review timed out/);
    recovered = true;
    await ui.advance(12000);
    assert.equal(ui.el('review').disabled, false);
    ui.el('review').onclick();
    await flush();
    await ui.advance(300);
    assert.equal(ui.el('confirmBox').hidden, false);
  });
}

test('Cancel releases review and a late response cannot reopen or replace confirmation', async () => {
  let resolveFirst, reviews = 0;
  const ui = page(async (url, options) => {
    if (url === '/api/review') {
      if (++reviews === 1) return new Promise(resolve => { resolveFirst = resolve; });
      return response({review: 'new'});
    }
    if (url === '/api/flash') return response({accepted: true});
    return response({...board, confirmation: reviews === 2 ? 'new' : null});
  });
  await flush();
  ui.el('review').onclick();
  await flush();
  assert.equal(ui.el('cancel').hidden, false);
  ui.el('cancel').onclick();
  assert.equal(ui.el('review').disabled, false);
  ui.el('review').onclick();
  await flush();
  await ui.advance(300);
  resolveFirst(response({review: 'old'}));
  await flush();
  assert.equal(ui.el('confirmBox').hidden, false);
  ui.el('agree').checked = true;
  ui.el('agree').onchange();
  await ui.el('flash').onclick();
  const flash = ui.requests.filter(req => req.url === '/api/flash');
  assert.equal(flash.length, 1);
  assert.equal(JSON.parse(flash[0].options.body).confirm, 'new');
});

test('lost flash reply recovers through status without repeating the POST', async () => {
  let flashed = false;
  const ui = page(async (url, {signal}) => {
    if (url === '/api/review') return response({review: 'review'});
    if (url === '/api/flash') {
      flashed = true;
      return stalled(signal);
    }
    return response({...board, confirmation: flashed ? null : 'review',
      result: flashed ? 'Flash completed' : null});
  });
  await flush();
  ui.el('review').onclick();
  await flush();
  await ui.advance(300);
  ui.el('agree').checked = true;
  ui.el('agree').onchange();
  ui.el('flash').onclick();
  await flush();
  await ui.advance(12000);
  assert.equal(ui.requests.filter(req => req.url === '/api/flash').length, 1);
  assert.match(ui.el('result').textContent, /Flash completed/);
  assert.equal(ui.el('review').disabled, false);
  assert.equal(ui.el('confirmBox').hidden, true);
});

test('device identifiers appear only with Show private serial numbers enabled', async () => {
  let status = board;
  const ui = page(async () => response(status));
  await flush();
  assert.match(ui.el('device').textContent, /Family: Brightway\nVersion: 0015/);
  for (const id of ['FAKE-UID-ONLY', 'FAKE-BATTERY', 'FAKE-ESC', 'FAKE-SCOOTER']) {
    assert.ok(!ui.visibleText().includes(id));
  }
  ui.el('showSerials').checked = true;
  ui.el('showSerials').onchange();
  for (const id of ['FAKE-UID-ONLY', 'FAKE-BATTERY', 'FAKE-ESC', 'FAKE-SCOOTER']) {
    assert.ok(ui.el('serials').textContent.includes(id));
  }
  ui.el('showSerials').checked = false;
  ui.el('showSerials').onchange();
  await ui.advance(1200);
  assert.equal(ui.el('serials').textContent, '');
  assert.ok(!ui.visibleText().includes('FAKE-UID-ONLY'));
  ui.el('showSerials').checked = true;
  ui.el('family').value = 'LEQI';
  ui.el('family').onchange();
  assert.equal(ui.el('showSerials').checked, false);
  status = {...board, info: {family: 'LEQI', version: '0120', region: 'EU1'}};
  await ui.advance(1200);
  assert.match(ui.el('device').textContent, /Version: 0120\nRegion: EU1/);
  assert.ok(!ui.visibleText().includes('FAKE-UID-ONLY'));
  status = {...board, info: null};
  await ui.advance(1200);
  assert.match(ui.el('device').textContent, /No successful controller read/);
});

test('changing the selected file revokes the old flash approval until the new upload validates', async () => {
  let snapshot = board, reviews = 0;
  const ui = page(async (url, options) => {
    if (url === '/api/review') {
      const review = String(++reviews);
      assert.equal(JSON.parse(options.body).image, snapshot.image.id);
      snapshot = {...snapshot, confirmation: review};
      return response({review});
    }
    if (url === '/api/upload') return response({image: 'new-image'});
    return response(snapshot);
  });
  await flush();
  ui.el('review').onclick();
  await flush();
  await ui.advance(300);
  ui.el('agree').checked = true;
  ui.el('agree').onchange();
  assert.equal(ui.el('flash').disabled, false);
  ui.el('file').files = [{name: 'new.bin', size: 8192}];
  ui.el('file').onchange();
  assert.equal(ui.el('confirmBox').hidden, true);
  assert.equal(ui.el('flash').disabled, true);
  await ui.el('flash').onclick();
  await ui.advance(900);
  assert.equal(ui.el('review').disabled, true);

  ui.el('upload').onclick();
  await flush();
  await ui.advance(1200);
  assert.equal(ui.el('review').disabled, true);
  snapshot = {...board, image: {...board.image, id: 'other-upload'}};
  await ui.advance(1200);
  assert.equal(ui.el('review').disabled, true);
  snapshot = {...board, image: {...board.image, id: 'new-image'}};
  await ui.advance(1200);
  assert.equal(ui.el('review').disabled, false);
  ui.el('review').onclick();
  await flush();
  await ui.advance(300);
  assert.match(ui.el('reviewText').textContent, /new\.bin/);
  assert.equal(ui.requests.filter(req => req.url === '/api/flash').length, 0);
});

test('lost check reply times out and releases the phone controls', async () => {
  const ui = page(async (url, {signal}) =>
    url === '/api/info' ? stalled(signal) : response(board));
  await flush();
  ui.el('check').onclick();
  assert.equal(ui.el('check').disabled, true);
  await ui.advance(15000);
  assert.equal(ui.el('check').disabled, false);
  assert.match(ui.el('error').textContent, /reply timed out/i);
});

test('review stays disabled after switching to a family that has not been checked', async () => {
  const ui = page(async () => response(board));
  await flush();
  assert.equal(ui.el('review').disabled, false);
  ui.el('family').value = 'LEQI';
  ui.el('family').onchange();
  assert.equal(ui.el('review').disabled, true);
  await ui.advance(1200);
  assert.equal(ui.el('review').disabled, true);
});

test('auto-refresh keeps results and errors of other operations on screen', async () => {
  for (const [last, refreshes] of [
    [{job: 'flash', result: 'Brightway: verify OK; firmware update completed.'}, false],
    [{job: 'flash', error: 'verify/dfu_verify: no reply', result: 'Failed; read the error before retrying'}, false],
    [{job: 'probe', result: ['GPIO16: data']}, false],
    [{job: 'light', error: 'no reply'}, false],
    [{job: 'info', result: 'Connection checked (read-only).'}, true],
    [{job: 'data', error: 'no reply'}, true],
    [{job: null}, true],
  ]) {
    const {el, advance, requests, tick} = page(async () => response({...board, ...last}));
    await advance(0);
    await flush();
    el('autoRefresh').checked = true;
    el('autoRefresh').onchange();
    tick();
    await flush();
    assert.equal(requests.some(({url}) => url === '/api/data'), refreshes, JSON.stringify(last));
    assert.equal(el('refreshPaused').hidden, refreshes, JSON.stringify(last));
  }
});

test('auto-refresh keeps the file size warning on screen', async () => {
  const {el, advance, requests, tick} = page(async () => response(board));
  await advance(0);
  await flush();
  el('autoRefresh').checked = true;
  el('file').files = [];
  await el('upload').onclick();
  tick();
  await flush();
  assert.match(el('error').textContent, /4 KiB/);
  assert.equal(requests.some(({url}) => url === '/api/data'), false);
});
