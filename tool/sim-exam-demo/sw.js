// 模拟设备后端：拦截 /api/*，数据持久化在 Cache Storage（SW 空闲时会被回收，内存变量会丢）
const DEFAULT_DB = {
  image: { brightness: 50, contrast: 50, saturation: 60, mirror: false },
  network: { ip: '192.168.1.64', mask: '255.255.255.0', gateway: '192.168.1.1', dhcp: false },
  cameras: [
    { id: 1, name: '大门口' }, { id: 2, name: '停车场' }, { id: 3, name: '仓库通道' },
    { id: 4, name: '前台大厅' }, { id: 5, name: '电梯厅' },
  ],
  layout: [null, null, null, null],
  info: { model: 'NC-IPC2T-4MP', serial: 'NC2T20261217A001', firmware: 'V5.7.3 build 261101', uptime: 386421 },
};

const CACHE = 'sim-state';
const KEY = new URL('__sim_state__', self.registration.scope).href;
const API = new URL('api/', self.registration.scope).pathname;
const clone = v => JSON.parse(JSON.stringify(v));

let dbPromise = null;
async function getDb() {
  if (!dbPromise) dbPromise = (async () => {
    const r = await (await caches.open(CACHE)).match(KEY);
    return r ? r.json() : clone(DEFAULT_DB);
  })();
  return dbPromise;
}
async function setDb(db) {
  dbPromise = Promise.resolve(db);
  await (await caches.open(CACHE)).put(KEY, new Response(JSON.stringify(db), { headers: { 'content-type': 'application/json' } }));
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const sleep = ms => new Promise(r => setTimeout(r, ms));

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin === location.origin && u.pathname.startsWith(API)) e.respondWith(handle(e.request, u.pathname.slice(API.length)));
});

async function handle(req, name) {
  await sleep(120); // 模拟网络延迟
  const db = await getDb();
  if (!(name in db)) return json({ error: 'not found' }, 404);
  if (req.method === 'GET') return json(db[name]);
  if (req.method === 'PUT') {
    const body = await req.json();
    if (name === 'network' && !body.dhcp) {
      const ipv4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
      for (const k of ['ip', 'mask', 'gateway']) if (!ipv4.test(body[k] || '')) return json({ error: `${k} 格式错误`, field: k }, 400);
    }
    db[name] = Array.isArray(db[name]) ? body : { ...db[name], ...body };
    await setDb(db);
    return json(db[name]);
  }
  return json({ error: 'method not allowed' }, 405);
}

self.addEventListener('message', e => {
  const port = e.ports[0];
  const { type, state } = e.data || {};
  (async () => {
    if (type === 'sim:snapshot') return clone(await getDb());
    if (type === 'sim:restore') { await setDb(clone(state ?? DEFAULT_DB)); return { ok: true }; }
    if (type === 'sim:reset') { await setDb(clone(DEFAULT_DB)); return { ok: true }; }
    throw new Error('unknown message ' + type);
  })().then(r => port?.postMessage(r), err => port?.postMessage({ error: String(err.message || err) }));
});
