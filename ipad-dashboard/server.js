'use strict';
// 아이패드 대시보드 + 스마트싱스 중계 서버 (외부 패키지 없음, Node 18 이상)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const env = process.env;
const PORT = Number(env.PORT || 8750);
const DATA = env.DATA_DIR || path.join(__dirname, 'data');
const PIN = env.DASHBOARD_PIN || '';
const CLIENT_ID = env.ST_CLIENT_ID || '';
const CLIENT_SECRET = env.ST_CLIENT_SECRET || '';
const REDIRECT_URI = env.ST_REDIRECT_URI || 'https://localhost/callback';
const LAT = env.WEATHER_LAT || '37.38';
const LON = env.WEATHER_LON || '126.80';
const PLACE = env.WEATHER_PLACE || '시흥시';
const API = env.ST_API || 'https://api.smartthings.com';
const SCOPES = 'r:devices:* x:devices:* r:scenes:* x:scenes:*';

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

// ---- 스마트싱스 인증 ----
let refreshing = null;

async function requestToken(params) {
  const res = await fetch(API + '/oauth/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(CLIENT_ID + ':' + CLIENT_SECRET).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(Object.assign({ client_id: CLIENT_ID }, params)),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw fail(502, '스마트싱스 인증 실패 (' + res.status + ')');
  const t = await res.json();
  save('tokens.json', {
    access: t.access_token,
    refresh: t.refresh_token,
    expires: Date.now() + t.expires_in * 1000,
    refreshed: Date.now(),
  });
}

// refresh token은 갱신할 때마다 바뀌므로 동시에 두 번 갱신하지 않는다.
function refresh() {
  if (!refreshing) {
    const t = load('tokens.json', null);
    if (!t) return Promise.reject(fail(409, '스마트싱스 연결이 필요해요 (설정 화면)'));
    refreshing = requestToken({ grant_type: 'refresh_token', refresh_token: t.refresh })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

async function st(url, options) {
  let t = load('tokens.json', null);
  if (!t || t.expires - Date.now() < 5 * 60 * 1000) {
    await refresh();
    t = load('tokens.json', null);
  }
  const res = await fetch(url.startsWith('http') ? url : API + url, Object.assign({
    signal: AbortSignal.timeout(15000),
  }, options, {
    headers: { Authorization: 'Bearer ' + t.access, 'Content-Type': 'application/json' },
  }));
  if (!res.ok) throw fail(502, '스마트싱스 오류 (' + res.status + ')');
  return res.json();
}

async function listAll(url) {
  const items = [];
  while (url) {
    const page = await st(url);
    items.push(...page.items);
    url = page._links && page._links.next && page._links.next.href;
  }
  return items;
}

// 사용하지 않아도 로그인이 끊기지 않도록 하루에 한 번 갱신
setInterval(() => {
  const t = load('tokens.json', null);
  if (t && Date.now() - t.refreshed > 20 * 3600 * 1000) {
    refresh().catch((e) => console.error(e.message));
  }
}, 3600 * 1000).unref();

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

async function isOn(deviceId) {
  const s = await st('/v1/devices/' + encodeURIComponent(deviceId) +
    '/components/main/capabilities/switch/status');
  return s.switch.value === 'on';
}

async function press(button) {
  if (button.type === 'scene') {
    await st('/v1/scenes/' + encodeURIComponent(button.id) + '/execute', { method: 'POST' });
    return {};
  }
  const on = !(await isOn(button.id));
  const result = await st('/v1/devices/' + encodeURIComponent(button.id) + '/commands', {
    method: 'POST',
    body: JSON.stringify({ commands: [{ component: 'main', capability: 'switch', command: on ? 'on' : 'off' }] }),
  });
  if ((result.results || []).some((r) => r.status === 'FAILED')) throw fail(502, '기기가 명령을 거부했어요');
  return { on };
}

const routes = {
  'GET /api/weather': () => getWeather(),
  'GET /api/buttons': async () => Promise.all(buttons().map(async (b) => {
    if (b.type !== 'device') return b;
    const on = await isOn(b.id).catch(() => null);
    return Object.assign({ on }, b);
  })),
  'POST /api/press': (body) => {
    const button = buttons().find((b) => b.id === body.id);
    if (!button) throw fail(404, '등록되지 않은 버튼이에요');
    return press(button);
  },
  // 설정 화면용
  'GET /api/setup': () => ({
    configured: Boolean(CLIENT_ID && CLIENT_SECRET),
    connected: Boolean(load('tokens.json', null)),
    authUrl: API + '/oauth/authorize?' + new URLSearchParams({
      client_id: CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT_URI, scope: SCOPES,
    }),
    buttons: buttons(),
  }),
  'POST /api/connect': async (body) => {
    // 주소창 전체를 붙여넣어도, code 값만 넣어도 된다.
    const text = String(body.code || '').trim();
    const code = text.includes('code=') ? new URL(text).searchParams.get('code') : text;
    if (!code) throw fail(400, 'code 값이 없어요');
    await requestToken({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI });
    return { ok: true };
  },
  'GET /api/available': async () => {
    const [devices, scenes] = await Promise.all([listAll('/v1/devices'), listAll('/v1/scenes')]);
    const switches = devices.filter((d) => (d.components || []).some((c) =>
      c.id === 'main' && c.capabilities.some((x) => x.id === 'switch')));
    return switches.map((d) => ({ type: 'device', id: d.deviceId, name: d.label || d.name }))
      .concat(scenes.map((s) => ({ type: 'scene', id: s.sceneId, name: s.sceneName })));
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
