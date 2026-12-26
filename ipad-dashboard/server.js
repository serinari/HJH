'use strict';
// 아이패드 대시보드. 스마트싱스는 SmartThings Web Bridge를 거쳐 제어한다. (외부 패키지 없음, Node 18 이상)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const env = process.env;
const PORT = Number(env.PORT || 8750);
const DATA = env.DATA_DIR || path.join(__dirname, 'data');
const PIN = env.DASHBOARD_PIN || '';
const BRIDGE = env.BRIDGE_URL || 'http://bridge:8100';
const LAT = env.WEATHER_LAT || '37.38';
const LON = env.WEATHER_LON || '126.80';
const PLACE = env.WEATHER_PLACE || '시흥시';

if (PIN.length < 4) {
  console.error('DASHBOARD_PIN(4자리 이상)을 설정해 주세요.');
  process.exit(1);
}
fs.mkdirSync(DATA, { recursive: true });

function load(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
function save(name, value) {
  const file = path.join(DATA, name);
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}
function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

// ---- SmartThings Web Bridge ----
let token = null;

async function call(method, url, body, auth) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) headers.Authorization = 'Bearer ' + auth;
  try {
    const res = await fetch(BRIDGE + url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(90000),
    });
    return { status: res.status, data: await res.json() };
  } catch (e) {
    throw fail(502, '연결 프로그램(bridge)이 응답하지 않아요');
  }
}

// 같은 시놀로지 안에서만 쓰는 포트라 페어링 코드를 스스로 받아 토큰으로 바꾼다.
async function pair() {
  const code = await call('POST', '/api/v1/pairing-code');
  const paired = await call('POST', '/api/v1/pair', { code: code.data.code });
  if (!paired.data.token) throw fail(502, '연결 프로그램과 연결하지 못했어요');
  token = paired.data.token;
}

async function bridge(method, url, body) {
  if (!token) await pair();
  let res = await call(method, url, body, token);
  if (res.status === 401) {
    await pair();
    res = await call(method, url, body, token);
  }
  if (res.status === 503) throw fail(502, '삼성 로그인이 필요하거나 아직 준비 중이에요');
  if (res.status >= 400) throw fail(502, '실행하지 못했어요 (' + (res.data.error || res.status) + ')');
  return res.data;
}

// 기기의 전원 상태: main 쪽 switch를 고르고, 없으면 switch가 하나뿐일 때만.
function powerState(device) {
  const all = (device.states || []).filter((s) => s.attribute === 'switch');
  const main = all.filter((s) => (s.componentRole || s.component) === 'main');
  if (main.length === 1) return main[0];
  return all.length === 1 ? all[0] : null;
}

function isOn(state) {
  return state.value === true || String(state.value).toLowerCase() === 'on';
}

// ---- 날씨 (Open-Meteo, 키 불필요) ----
let weather = null;

async function getWeather() {
  if (weather && Date.now() - weather.at < 10 * 60 * 1000) return weather.body;
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + LAT + '&longitude=' + LON +
    '&current=temperature_2m,weather_code' +
    '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&timezone=Asia%2FSeoul&forecast_days=1';
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw fail(502, '날씨를 가져오지 못했어요');
  const w = await res.json();
  const body = {
    place: PLACE,
    temp: w.current.temperature_2m,
    code: w.current.weather_code,
    max: w.daily.temperature_2m_max[0],
    min: w.daily.temperature_2m_min[0],
    rain: w.daily.precipitation_probability_max[0],
  };
  weather = { at: Date.now(), body };
  return body;
}

// ---- 버튼 ----
function buttons() { return load('buttons.json', []); }

async function inventory() {
  return bridge('GET', '/api/v1/inventory');
}

async function press(button) {
  const request = {
    targetType: button.type,
    targetId: button.id,
    arguments: [],
    clientRequestId: 'ipad_' + crypto.randomBytes(12).toString('hex'),
  };
  if (button.type === 'scene') {
    await bridge('POST', '/api/v1/commands', Object.assign(request, { command: 'execute' }));
    return {};
  }
  const device = (await inventory()).devices.find((d) => d.id === button.id);
  const state = device && powerState(device);
  if (!state) throw fail(404, '기기를 찾지 못했어요');
  const on = !isOn(state);
  Object.assign(request, {
    command: on ? 'on' : 'off',
    component: state.component,
    capability: state.capability,
    attribute: state.attribute,
  });
  const controls = (device.controls || []).filter((c) => c.kind === 'toggle' &&
    c.component === state.component && c.capability === state.capability && c.attribute === state.attribute);
  if (controls.length) {
    const control = controls.find((c) => c.id.startsWith('action:')) || controls[0];
    Object.assign(request, { controlId: control.id, controlLabel: control.label });
  }
  await bridge('POST', '/api/v1/commands', request);
  return { on };
}

const routes = {
  'GET /api/weather': () => getWeather(),
  'GET /api/buttons': async () => {
    const list = buttons();
    if (!list.length) return list;
    // 연결이 안 돼도 버튼은 보여준다.
    const devices = await inventory().then((i) => i.devices, () => []);
    return list.map((b) => {
      if (b.type !== 'device') return b;
      const device = devices.find((d) => d.id === b.id);
      const state = device && powerState(device);
      return Object.assign({ on: state ? isOn(state) : null }, b);
    });
  },
  'POST /api/press': (body) => {
    const button = buttons().find((b) => b.id === body.id);
    if (!button) throw fail(404, '등록되지 않은 버튼이에요');
    return press(button);
  },
  // 설정 화면용
  'GET /api/setup': () => ({ buttons: buttons() }),
  'GET /api/available': async () => {
    const inv = await inventory();
    return inv.devices.filter((d) => powerState(d))
      .map((d) => ({ type: 'device', id: d.id, name: d.name }))
      .concat(inv.scenes.map((s) => ({ type: 'scene', id: s.id, name: s.name })));
  },
  'POST /api/buttons': (body) => {
    if (!Array.isArray(body.buttons)) throw fail(400, '잘못된 요청');
    save('buttons.json', body.buttons.map((b) => ({
      type: b.type === 'scene' ? 'scene' : 'device',
      id: String(b.id),
      name: String(b.name).slice(0, 40),
      confirm: Boolean(b.confirm),
    })));
    return { ok: true };
  },
};

// ---- HTTP ----
const FILES = {
  '/': ['index.html', 'text/html'],
  '/setup': ['setup.html', 'text/html'],
  '/common.js': ['common.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

// PIN을 계속 틀리면 잠시 막는다.
let misses = 0;
let lockedUntil = 0;

function checkPin(req) {
  if (Date.now() < lockedUntil) throw fail(429, 'PIN을 여러 번 틀렸어요. 1분 뒤에 다시 해주세요');
  const hash = (s) => crypto.createHash('sha256').update(s).digest();
  let given = '';
  try { given = decodeURIComponent(req.headers['x-pin'] || ''); } catch (e) { /* 틀린 PIN 처리 */ }
  if (!crypto.timingSafeEqual(hash(given), hash(PIN))) {
    if (++misses >= 5) { misses = 0; lockedUntil = Date.now() + 60000; }
    throw fail(401, 'PIN이 필요해요');
  }
  misses = 0;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let text = '';
    req.on('data', (c) => {
      text += c;
      if (text.length > 100000) { reject(fail(413, '요청이 너무 커요')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(text ? JSON.parse(text) : {}); }
      catch (e) { reject(fail(400, '잘못된 요청')); }
    });
    req.on('error', reject);
  });
}

http.createServer(async (req, res) => {
  const pathname = req.url.split('?')[0];
  try {
    if (req.method === 'GET' && Object.prototype.hasOwnProperty.call(FILES, pathname)) {
      const [file, type] = FILES[pathname];
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', file)));
    }
    const key = req.method + ' ' + pathname;
    if (!Object.prototype.hasOwnProperty.call(routes, key)) throw fail(404, '없는 주소예요');
    checkPin(req);
    const out = await routes[key](req.method === 'POST' ? await readBody(req) : {});
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(out));
  } catch (e) {
    if (!e.status) console.error(e);
    res.writeHead(e.status || 500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: e.status ? e.message : '서버 오류' }));
  }
}).listen(PORT, () => console.log('대시보드: http://localhost:' + PORT));
