'use strict';

/* =========================================================
   ZEUS WATER — website depot air minum isi ulang
   Semua data disimpan di localStorage browser (tanpa server).
   ========================================================= */

const STORE_KEY = 'zeus_water_v1';
const SESSION_KEY = 'zeus_water_admin';
const DEFAULT_PIN_HASH = 'sha256:03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4';
const STATS_KEY = 'zeus_water_visits_v1';
const SLOTS = ['08.00–10.00', '10.00–12.00', '13.00–15.00', '15.00–17.00', '17.00–19.00'];
const PAY_EXPIRE_MIN = 15;

const PAYMENTS = {
  cod:     { label: 'Tunai / COD',   short: 'COD',      desc: 'Bayar tunai ke kurir saat galon tiba.' },
  qris:    { label: 'QRIS',          short: 'QRIS',     desc: 'Satu QR untuk semua e-wallet & m-banking.' },
  va:      { label: 'Transfer VA',   short: 'Transfer', desc: 'Virtual account BCA, BNI, atau Mandiri.' },
  ewallet: { label: 'E-wallet',      short: 'E-wallet', desc: 'GoPay, OVO, DANA, atau ShopeePay.' }
};
const payLabel = (o) => (PAYMENTS[o && o.payment] || PAYMENTS.cod).label;

/* ---------------- status gateway SUIPAY ---------------- */
const GATEWAY = {
  mode: 'demo', live: false, checked: false, mock: false,
  minAmount: 10000, publicBaseUrl: '', webhook: false, error: ''
};
let gatewayProbe = null;
let gatewayPoll = 0;

function probeGateway() {
  if (gatewayProbe) return gatewayProbe;
  if (location.protocol === 'file:') {
    GATEWAY.checked = true;
    gatewayProbe = Promise.resolve(GATEWAY);
    return gatewayProbe;
  }
  const fallback = () => {
    GATEWAY.checked = true;
    GATEWAY.mode = 'demo';
    GATEWAY.live = false;
    return GATEWAY;
  };
  let timer = 0;
  const request = fetch('/api/suipay/config', {
    headers: { Accept: 'application/json' },
    cache: 'no-store'
  })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status))))
    .then((cfg) => {
      if (cfg && cfg.mode) {
        GATEWAY.mode = cfg.mode;
        GATEWAY.live = cfg.mode === 'live';
        GATEWAY.mock = Boolean(cfg.mock);
        GATEWAY.minAmount = Number(cfg.minAmount) || 10000;
        GATEWAY.publicBaseUrl = cfg.publicBaseUrl || '';
        GATEWAY.webhook = Boolean(cfg.webhook);
      }
      GATEWAY.checked = true;
      return GATEWAY;
    })
    .catch(fallback);

  gatewayProbe = Promise.race([
    request,
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback()), 1500); })
  ]).finally(() => clearTimeout(timer));
  return gatewayProbe;
}

function gatewayStatusText() {
  if (!GATEWAY.checked) return 'Memeriksa gateway…';
  if (!GATEWAY.live) return 'Mode demo — pembayaran online masih simulasi. Isi API key SUIPAY untuk mengaktifkan pembayaran asli.';
  return 'SUIPAY LIVE — pembayaran online asli aktif, metode mengikuti pengaturan akun SUIPAY. Minimum ' + rp(GATEWAY.minAmount) +
    (GATEWAY.webhook ? ' · webhook aktif' : ' · status dicek otomatis');
}

function updateGatewayLabels() {
  $$('[data-gw-hint]').forEach((el) => {
    el.textContent = GATEWAY.live
      ? 'Pembayaran online aman lewat SUIPAY (QRIS, VA, e-wallet).'
      : 'Pembayaran online memakai gateway simulasi (mode demo).';
  });
  $$('[data-gw-status]').forEach((el) => { el.textContent = gatewayStatusText(); });
}

const STATUS = {
  baru:     { label: 'Baru',      cls: 'n-baru' },
  diproses: { label: 'Diproses',  cls: 'n-diproses' },
  diantar:  { label: 'Diantar',   cls: 'n-diantar' },
  selesai:  { label: 'Selesai',   cls: 'n-selesai' },
  batal:    { label: 'Dibatalkan', cls: 'n-batal' }
};
const NEXT_STATUS = { baru: 'diproses', diproses: 'diantar', diantar: 'selesai' };

const PAGE_TITLES = {
  home: 'Zeus Water — Depot Air Minum Isi Ulang',
  produk: 'Produk & Harga — Zeus Water',
  pesan: 'Pesan Antar — Zeus Water',
  lacak: 'Lacak Pesanan — Zeus Water',
  akun: 'Akun Saya — Zeus Water',
  bayar: 'Pembayaran — Zeus Water',
  admin: 'Panel Admin — Zeus Water',
  kurir: 'Mode Kurir — Zeus Water'
};

const PAGE_LABELS = {
  home: 'Beranda', produk: 'Produk & harga', pesan: 'Checkout', bayar: 'Pembayaran',
  sukses: 'Pesanan sukses', lacak: 'Lacak pesanan', akun: 'Akun saya',
  admin: 'Panel admin', kurir: 'Mode kurir'
};

/* ---------------- utilitas ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const rp = (n) => 'Rp' + Math.round(Number(n) || 0).toLocaleString('id-ID');
const pad2 = (n) => String(n).padStart(2, '0');

function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function addDaysISO(delta) {
  const d = new Date();
  d.setDate(d.getDate() + delta);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function toDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function fmtDate(iso, opts) {
  return new Intl.DateTimeFormat('id-ID', opts || { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(toDate(iso));
}
function fmtShort(iso, opts) {
  return new Intl.DateTimeFormat('id-ID', opts || { day: 'numeric', month: 'short' }).format(toDate(iso));
}
function fmtWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
}
function daysBetween(a, b) {
  return Math.round((toDate(b) - toDate(a)) / 86400000);
}
function nowLocalISO() {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
    'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}
function normalizePhone(v) {
  let s = String(v || '').replace(/[^\d+]/g, '');
  if (s.startsWith('+62')) s = s.slice(1);
  if (s.startsWith('0')) s = '62' + s.slice(1);
  if (s.startsWith('8')) s = '62' + s;
  return s;
}
function fmtPhone(p) {
  const s = String(p || '');
  if (!/^62\d{8,}$/.test(s)) return s;
  const local = '0' + s.slice(2);
  if (local.length === 12) return local.replace(/^(\d{4})(\d{4})(\d{4})$/, '$1-$2-$3');
  if (local.length === 11) return local.replace(/^(\d{4})(\d{4})(\d{3})$/, '$1-$2-$3');
  return local;
}
function waLink(number, text) {
  return 'https://wa.me/' + String(number).replace(/\D/g, '') + (text ? '?text=' + encodeURIComponent(text) : '');
}

/* ---------------- penyimpanan ---------------- */
const memoryStore = {};
const storage = {
  get(k) {
    try { return localStorage.getItem(k); } catch (e) { return memoryStore[k] || null; }
  },
  set(k, v) {
    try { localStorage.setItem(k, v); } catch (e) { memoryStore[k] = v; }
  }
};
const session = {
  get(k) {
    try { return sessionStorage.getItem(k); } catch (e) { return memoryStore[k] || null; }
  },
  set(k, v) {
    try { sessionStorage.setItem(k, v); } catch (e) { memoryStore[k] = v; }
  }
};

/* ---------------- statistik pengunjung (lokal) ---------------- */
function blankStats() {
  return { first: nowLocalISO(), last: nowLocalISO(), views: 0, visits: 0, days: {}, routes: {} };
}
let stats;
try {
  const rawStats = storage.get(STATS_KEY);
  stats = rawStats ? JSON.parse(rawStats) : blankStats();
  if (!stats || typeof stats !== 'object' || !stats.days || !stats.routes) throw new Error('bad stats');
  if (!stats.first) stats.first = nowLocalISO();
  if (typeof stats.views !== 'number') stats.views = 0;
  if (typeof stats.visits !== 'number') stats.visits = 0;
} catch (e) {
  stats = blankStats();
}
function saveStats() {
  storage.set(STATS_KEY, JSON.stringify(stats));
}
function statsDay(iso) {
  const d = stats.days[iso] || { views: 0, visits: 0 };
  return { views: Number(d.views) || 0, visits: Number(d.visits) || 0 };
}
function bumpStats(iso, field) {
  stats.days[iso] = stats.days[iso] || { views: 0, visits: 0 };
  stats.days[iso][field] = (Number(stats.days[iso][field]) || 0) + 1;
}
let lastTrackedRoute = '';
function trackPageView(page) {
  const routeKey = page + '|' + (location.hash || '#/');
  if (routeKey === lastTrackedRoute) return;
  lastTrackedRoute = routeKey;
  const day = todayISO();
  stats.views += 1;
  stats.routes[page] = (Number(stats.routes[page]) || 0) + 1;
  bumpStats(day, 'views');
  if (session.get('zw_seen') !== '1') {
    session.set('zw_seen', '1');
    stats.visits += 1;
    bumpStats(day, 'visits');
  }
  stats.last = nowLocalISO();
  saveStats();
}
function stats7() {
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDaysISO(i - 6);
    return { d, ...statsDay(d) };
  });
}

/* ---------------- data contoh ---------------- */
function seedState(demo = false) {
  const products = [
    { id: 'isi19', name: 'Isi Ulang Galon 19 L', price: 5000, modal: 3000, unit: 'galon', desc: 'Air RO + sterilisasi UV. Galon ditukar saat antar.', badge: 'Terlaris', active: true },
    { id: 'galonbaru', name: 'Galon Baru + Isi', price: 55000, modal: 42000, unit: 'galon', desc: 'Galon kosong baru (PET) sudah terisi air RO siap pakai.', badge: '', active: true },
    { id: 'isi5', name: 'Isi Ulang Botol 5 L', price: 3500, modal: 1800, unit: 'botol', desc: 'Untuk botol pribadi 5 liter. Bisa antar atau ambil sendiri.', badge: '', active: true },
    { id: 'tutup', name: 'Tutup & Segel Galon', price: 1000, modal: 300, unit: 'pcs', desc: 'Tutup anti bocor sekali pakai, dijual per buah.', badge: '', active: true }
  ];
  const P = (id) => products.find((p) => p.id === id);
  const it = (id, qty) => {
    const p = P(id);
    return { id: p.id, name: p.name, price: p.price, modal: p.modal, qty };
  };
  const C = (date, n) => 'ZW-' + date.slice(2).replace(/-/g, '') + '-' + String(n).padStart(3, '0');
  const mk = (o) => {
    const subtotal = o.items.reduce((s, i) => s + i.price * i.qty, 0);
    const ongkir = (o.method === 'ambil') ? 0 : (subtotal >= 60000 ? 0 : 2000);
    const createdAt = o.date + 'T' + (o.time || '09:00') + ':00';
    return {
      code: o.code,
      createdAt,
      deliverDate: o.deliverDate || o.date,
      slot: o.slot || '10.00–12.00',
      method: o.method || 'antar',
      payment: o.payment || 'cod',
      status: o.status || 'selesai',
      paid: o.paid !== false,
      paidAt: o.paid === false ? '' : (o.paidAt || createdAt),
      paymentRef: o.paymentRef || '',
      courier: o.courier || '',
      note: o.note || '',
      customer: { name: o.name, phone: o.phone, address: o.address },
      items: o.items,
      subtotal,
      ongkir,
      discount: 0,
      total: subtotal + ongkir
    };
  };

  const d0 = todayISO();
  const orders = !demo ? [] : [
    mk({ code: C(d0, 1), date: d0, time: '08:05', name: 'Ibu Sri Wahyuni', phone: '6281234567801', address: 'Jl. Melati No. 5, Paupire, Ende Tengah', items: [it('isi19', 4)], status: 'baru', paid: false, slot: '10.00–12.00' }),
    mk({ code: C(d0, 2), date: d0, time: '08:40', name: 'Pak Budi Santoso', phone: '6281234567802', address: 'Perumahan Ende Indah Blok B3, Paupire', items: [it('isi19', 6), it('tutup', 6)], status: 'diproses', paid: false, courier: 'Asep', slot: '10.00–12.00' }),
    mk({ code: C(d0, 3), date: d0, time: '09:15', name: 'Kos Melati', phone: '6281234567803', address: 'Jl. Mawar Raya No. 18, Paupire, Ende Tengah', items: [it('isi19', 10)], status: 'diantar', paid: false, courier: 'Dedi', slot: '13.00–15.00', note: 'Titip di pos depan kos, minta 2 galon tanpa tutup baru.' }),
    mk({ code: C(addDaysISO(-1), 1), date: addDaysISO(-1), time: '07:50', name: 'Warung Bu Yati', phone: '6281234567804', address: 'Jl. Kenanga No. 3, Paupire, Ende Tengah', items: [it('isi19', 12)], courier: 'Asep', slot: '10.00–12.00' }),
    mk({ code: C(addDaysISO(-1), 2), date: addDaysISO(-1), time: '09:02', name: 'Ibu Ratna', phone: '6281234567805', address: 'Jl. Dahlia No. 9, Paupire, Ende Tengah', items: [it('isi19', 3), it('galonbaru', 1)], slot: '13.00–15.00' }),
    mk({ code: C(addDaysISO(-1), 3), date: addDaysISO(-1), time: '12:20', name: 'Mas Andi', phone: '6281234567806', address: 'Kos Anggrek Kamar 4, Paupire, Ende Tengah', items: [it('isi19', 2)], method: 'ambil', slot: '15.00–17.00' }),
    mk({ code: C(addDaysISO(-1), 4), date: addDaysISO(-1), time: '15:45', name: 'Kantor Kelurahan', phone: '6281234567807', address: 'Jl. Melati No. 30, Paupire, Ende Tengah', items: [it('isi19', 8)], courier: 'Dedi', slot: '15.00–17.00' }),
    mk({ code: C(addDaysISO(-2), 1), date: addDaysISO(-2), time: '08:10', name: 'Ibu Sri Wahyuni', phone: '6281234567801', address: 'Jl. Melati No. 5, Paupire, Ende Tengah', items: [it('isi19', 4)], slot: '10.00–12.00' }),
    mk({ code: C(addDaysISO(-2), 2), date: addDaysISO(-2), time: '10:35', name: 'Pak Budi Santoso', phone: '6281234567802', address: 'Perumahan Ende Indah Blok B3, Paupire', items: [it('isi19', 6)], courier: 'Asep', slot: '13.00–15.00' }),
    mk({ code: C(addDaysISO(-3), 1), date: addDaysISO(-3), time: '09:00', name: 'Kos Melati', phone: '6281234567803', address: 'Jl. Mawar Raya No. 18, Paupire, Ende Tengah', items: [it('isi19', 10)], courier: 'Dedi', slot: '10.00–12.00' }),
    mk({ code: C(addDaysISO(-3), 2), date: addDaysISO(-3), time: '16:10', name: 'Ibu Dewi Lestari', phone: '6281234567808', address: 'Jl. Anggrek No. 21, Paupire, Ende Tengah', items: [it('isi19', 2)], slot: '17.00–19.00' }),
    mk({ code: C(addDaysISO(-5), 1), date: addDaysISO(-5), time: '08:25', name: 'Warung Bu Yati', phone: '6281234567804', address: 'Jl. Kenanga No. 3, Paupire, Ende Tengah', items: [it('isi19', 12)], courier: 'Asep', slot: '10.00–12.00' }),
    mk({ code: C(addDaysISO(-6), 1), date: addDaysISO(-6), time: '11:00', name: 'Mas Andi', phone: '6281234567806', address: 'Kos Anggrek Kamar 4, Paupire, Ende Tengah', items: [it('isi5', 2)], method: 'ambil', slot: '13.00–15.00' }),
    mk({ code: C(addDaysISO(-6), 2), date: addDaysISO(-6), time: '14:30', name: 'Ibu Dewi Lestari', phone: '6281234567808', address: 'Jl. Anggrek No. 21, Paupire, Ende Tengah', items: [it('isi19', 2)], slot: '15.00–17.00' }),
    mk({ code: C(addDaysISO(-24), 1), date: addDaysISO(-24), time: '09:40', name: 'Ibu Nur Aini', phone: '6281234567809', address: 'Jl. Cempaka No. 7, Paupire, Ende Tengah', items: [it('isi19', 3)], slot: '10.00–12.00' }),
    mk({ code: C(addDaysISO(-38), 1), date: addDaysISO(-38), time: '13:05', name: 'Kos Cemara', phone: '6281234567810', address: 'Jl. Cemara No. 2, Paupire, Ende Tengah', items: [it('isi19', 8)], courier: 'Asep', slot: '15.00–17.00' })
  ];

  return {
    dataVersion: 2,
    settings: {
      pin: '1234',
      pinHash: '',
      waNumber: '6282341379780',
      ongkir: 2000,
      ongkirZones: [
        { id: 'z1', label: 'Zona A · 0–1 km', fee: 2000 },
        { id: 'z2', label: 'Zona B · 1–3 km', fee: 4000 },
        { id: 'z3', label: 'Zona C · 3–5 km', fee: 7000 }
      ],
      couriers: ['Asep', 'Dedi', 'Pemilik'],
      freeMin: 60000,
      modalGalon: 3000,
      jamBuka: '07.00',
      jamTutup: '20.00',
      depotAddress: 'Jl. Sam Ratulangi, Kelurahan Paupire, Kecamatan Ende Tengah, Kabupaten Ende, NTT',
      gaId: ''
    },
    products,
    stock: { galonSiap: 46, galonKosong: 18, tutup: 180, botol5: 22 },
    minStock: { galonSiap: 10, galonKosong: 10, tutup: 50, botol5: 10 },
    vouchers: [
      { code: 'ZEUS5', type: 'fixed', value: 5000, min: 30000, label: 'Potongan Rp5.000 (min. belanja Rp30.000)', active: true },
      { code: 'HEMAT10', type: 'percent', value: 10, max: 10000, min: 50000, label: 'Diskon 10%, maks. Rp10.000 (min. Rp50.000)', active: true }
    ],
    orders,
    seq: demo ? 17 : 1,
    cart: []
  };
}

/* ---------------- state ---------------- */
let state;
try {
  const raw = storage.get(STORE_KEY);
  state = raw ? JSON.parse(raw) : seedState();
  if (!Array.isArray(state.orders)) throw new Error('bad state');
} catch (e) {
  state = seedState();
}
migrateState(state);

function migrateState(s) {
  if (Number(s.dataVersion) !== 2) {
    Object.keys(s).forEach((k) => { delete s[k]; });
    Object.assign(s, seedState());
  }
  s.settings = s.settings || {};
  const defaults = seedState().settings;
  Object.keys(defaults).forEach((k) => {
    if (s.settings[k] == null) s.settings[k] = defaults[k];
  });
  s.orders.forEach((o) => {
    if (!o.payment || !PAYMENTS[o.payment]) o.payment = 'cod';
    if (o.paidAt == null) o.paidAt = o.paid ? o.createdAt : '';
    if (o.paymentRef == null) o.paymentRef = '';
  });
  return s;
}

let orderVoucher = null;
let adminTab = 'ringkasan';
let adminFilter = { status: '', q: '' };
let adminAuthed = session.get(SESSION_KEY) === '1';
let adminAuthedAt = Date.now();
let adminDefaultPin = false;
let lastTrack = null;
let lastAccount = null;
let modalOrderCode = null;

/* ---------------- sinkronisasi database server ---------------- */
const DB = {
  on: location.protocol !== 'file:',
  ready: false,
  version: 0,
  rev: 0,
  timer: 0,
  pollTimer: 0,
  pushing: false,
  dirty: false,
  lastError: ''
};
let savedOrderHash = null;

function sharedState() {
  return {
    settings: state.settings,
    products: state.products,
    stock: state.stock,
    minStock: state.minStock,
    vouchers: state.vouchers,
    seq: state.seq,
    orders: state.orders
  };
}

function resetOrderHashes() {
  savedOrderHash = {};
  state.orders.forEach((o) => {
    savedOrderHash[o.code] = JSON.stringify({ ...o, updatedAt: 0 });
  });
}

function markChangedOrders() {
  if (!savedOrderHash) { resetOrderHashes(); return; }
  const now = Date.now();
  const next = {};
  state.orders.forEach((o) => {
    const sig = JSON.stringify({ ...o, updatedAt: 0 });
    next[o.code] = sig;
    if (savedOrderHash[o.code] !== sig) o.updatedAt = now;
  });
  savedOrderHash = next;
}

function dbStatusText() {
  if (!DB.on) return 'Database server tidak aktif — data disimpan di browser ini (localStorage).';
  if (!DB.ready) return 'Menghubungkan ke database server…';
  if (DB.lastError) return 'Database terputus (' + DB.lastError + ') — perubahan disimpan sementara di browser.';
  return 'Database SQLite aktif — pesanan dan pengaturan tersinkron ke server.';
}

function updateDbStatus() {
  $$('[data-db-status]').forEach((el) => { el.textContent = dbStatusText(); });
}

function queuePush() {
  if (!DB.on || !DB.ready) return;
  if (!adminAuthed) return; // pelanggan tidak mengirim seluruh state ke server
  clearTimeout(DB.timer);
  DB.timer = setTimeout(() => { pushState(); }, 300);
}

async function pushState(immediate) {
  if (!DB.on || !DB.ready) return false;
  if (DB.pushing && !immediate) { DB.dirty = true; return false; }
  DB.pushing = true;
  DB.dirty = false;
  const rev = DB.rev;
  try {
    const res = await fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: sharedState() })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      adminAuthed = false;
      session.set(SESSION_KEY, '');
      DB.lastError = 'Sesi admin berakhir';
      toast('Sesi admin berakhir. Silakan masuk lagi.');
      renderIfSafe();
      return false;
    }
    if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
    DB.version = Number(data.version) || DB.version;
    DB.lastError = '';
    if (DB.rev === rev && data.state) {
      adoptServerState(data.state);
      resetOrderHashes();
    }
    return true;
  } catch (err) {
    DB.lastError = err && err.message ? err.message : 'offline';
    return false;
  } finally {
    DB.pushing = false;
    updateDbStatus();
    if (DB.dirty) queuePush();
  }
}

function adoptServerState(incoming) {
  if (!incoming || typeof incoming !== 'object') return;
  ['settings', 'products', 'stock', 'minStock', 'vouchers'].forEach((key) => {
    if (incoming[key] != null) state[key] = incoming[key];
  });
  if (Number(incoming.seq) > 0) state.seq = Number(incoming.seq);
  if (Array.isArray(incoming.orders)) {
    const byCode = new Map(state.orders.map((o) => [o.code, o]));
    state.orders = incoming.orders.map((inc) => {
      const cur = byCode.get(inc.code);
      if (!cur) return inc;
      Object.keys(cur).forEach((key) => { if (!(key in inc)) delete cur[key]; });
      return Object.assign(cur, inc);
    });
    if (lastTrack) {
      lastTrack = lastTrack.map((o) => state.orders.find((x) => x.code === o.code)).filter(Boolean);
    }
    if (lastAccount && Array.isArray(lastAccount.orders)) {
      lastAccount.orders = lastAccount.orders.map((o) => state.orders.find((x) => x.code === o.code)).filter(Boolean);
      if (lastAccount.found && !lastAccount.orders.length) lastAccount = { found: false };
    }
  }
  ensureSettings();
  storage.set(STORE_KEY, JSON.stringify(state));
}

function renderIfSafe() {
  if (document.visibilityState !== 'visible') return;
  if ($('#modalRoot .modal')) return;
  const ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
  const { page } = parseRoute();
  if (page === 'pesan' || page === 'bayar') return;
  if (page === 'admin' && adminTab === 'pengaturan') return;
  render();
}

async function pullState(force) {
  if (!DB.on || !DB.ready) return false;
  try {
    const res = await fetch('/api/state', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
    DB.lastError = '';
    if (!data.state) {
      if (!data.initialized || adminAuthed) await pushState(true);
      updateDbStatus();
      return false;
    }
    if (!force && Number(data.version) === DB.version) { updateDbStatus(); return false; }
    adoptServerState(data.state);
    DB.version = Number(data.version) || DB.version;
    resetOrderHashes();
    updateDbStatus();
    renderIfSafe();
    return true;
  } catch (err) {
    DB.lastError = err && err.message ? err.message : 'offline';
    updateDbStatus();
    return false;
  }
}

async function syncAdminSession() {
  if (!DB.on) return;
  try {
    const res = await fetch('/api/admin/session', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return;
    adminDefaultPin = Boolean(data.defaultPin);
    if (data.authed) {
      adminAuthed = true;
      adminAuthedAt = Date.now();
      session.set(SESSION_KEY, '1');
    } else if (adminAuthed) {
      adminAuthed = false;
      session.set(SESSION_KEY, '');
    }
  } catch (e) { /* tetap jalan, admin bisa login manual */ }
}

async function initDb() {
  if (!DB.on) { updateDbStatus(); return; }
  try {
    await syncAdminSession();
    const res = await fetch('/api/state', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || 'Database server tidak tersedia');
    if (data.state) {
      adoptServerState(data.state);
      DB.version = Number(data.version) || 0;
      resetOrderHashes();
      render();
    } else {
      DB.ready = true;
      if (!data.initialized || adminAuthed) await pushState(true);
    }
    DB.ready = true;
    DB.lastError = '';
    updateDbStatus();
    if (!DB.pollTimer) {
      DB.pollTimer = setInterval(() => {
        if (document.visibilityState === 'visible') pullState();
      }, 6000);
    }
  } catch (err) {
    DB.on = false;
    DB.ready = false;
    DB.lastError = err && err.message ? err.message : '';
    updateDbStatus();
  }
}

async function nextOrderCode() {
  if (DB.on && DB.ready) {
    try {
      const res = await fetch('/api/order-code', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok && data.code) {
        state.seq = Number(data.seq) || state.seq;
        return data.code;
      }
    } catch (e) { /* pakai nomor lokal */ }
  }
  const code = 'ZW-' + todayISO().slice(2).replace(/-/g, '') + '-' + String(state.seq).padStart(3, '0');
  state.seq += 1;
  return code;
}

async function resetDemoData(demo = true) {
  if (DB.on && DB.ready) {
    try {
      const res = await fetch('/api/state', { method: 'DELETE' });
      if (res.status === 401) { toast('Sesi admin berakhir. Silakan masuk lagi.'); return; }
    } catch (e) { /* tetap lanjut */ }
  }
  state = seedState(demo);
  orderVoucher = null;
  lastTrack = null;
  lastAccount = null;
  resetOrderHashes();
  DB.rev += 1;
  storage.set(STORE_KEY, JSON.stringify(state));
  clearTimeout(DB.timer);
  if (DB.on && DB.ready) await pushState(true);
  updateCartCount();
  renderDrawer();
  render();
  toast(demo ? 'Data contoh dimuat' : 'Semua data dikosongkan');
}

function save() {
  markChangedOrders();
  DB.rev += 1;
  storage.set(STORE_KEY, JSON.stringify(state));
  queuePush();
}

/* ---------------- keranjang ---------------- */
function cartDetail() {
  const items = state.cart
    .map((c) => {
      const p = state.products.find((x) => x.id === c.id);
      return p ? { ...p, qty: c.qty } : null;
    })
    .filter(Boolean);
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const galon = items.filter((i) => i.unit === 'galon').reduce((s, i) => s + i.qty, 0);
  const count = items.reduce((s, i) => s + i.qty, 0);
  return { items, subtotal, galon, count };
}

function addToCart(id, qty) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  const line = state.cart.find((c) => c.id === id);
  if (line) line.qty += qty;
  else state.cart.push({ id, qty });
  save();
  updateCartCount();
  renderDrawer();
  toast(p.name + ' ditambahkan ke keranjang');
  if (location.hash === '#/pesan') render();
}

function changeQty(id, delta, scope) {
  const line = state.cart.find((c) => c.id === id);
  if (!line) return;
  line.qty += delta;
  if (line.qty <= 0) state.cart = state.cart.filter((c) => c.id !== id);
  save();
  updateCartCount();
  renderDrawer();
  if (location.hash.startsWith('#/pesan')) {
    refreshOrderParts();
  } else if (scope !== 'drawer') {
    render();
  }
}

function updateCartCount() {
  const el = $('#cartCount');
  if (el) el.textContent = String(cartDetail().count);
}

/* ---------------- total & voucher ---------------- */
function voucherDiscount(subtotal, code) {
  const v = state.vouchers.find((x) => x.code === String(code || '').trim().toUpperCase() && x.active !== false);
  if (!v) return { voucher: null, discount: 0, reason: 'Kode promo tidak ditemukan.' };
  if (subtotal < v.min) return { voucher: null, discount: 0, reason: 'Minimal belanja ' + rp(v.min) + ' untuk memakai ' + v.code + '.' };
  let d = v.type === 'percent' ? (subtotal * v.value) / 100 : v.value;
  if (v.max) d = Math.min(d, v.max);
  return { voucher: v, discount: Math.round(d), reason: '' };
}

function zoneList() {
  const zones = state.settings.ongkirZones;
  return Array.isArray(zones) && zones.length
    ? zones
    : [{ id: 'z1', label: 'Zona A', fee: Number(state.settings.ongkir) || 0 }];
}

function totalsFor(method, zoneId) {
  const { items, subtotal, galon, count } = cartDetail();
  const st = state.settings;
  const zones = zoneList();
  const zone = zones.find((z) => z.id === zoneId) || zones[0];
  const ongkir = method === 'ambil' ? 0 : (subtotal >= st.freeMin ? 0 : (Number(zone.fee) || 0));
  let discount = 0;
  let voucher = null;
  if (orderVoucher) {
    const r = voucherDiscount(subtotal, orderVoucher);
    if (r.voucher) { discount = r.discount; voucher = r.voucher; }
    else orderVoucher = null;
  }
  return { items, subtotal, galon, count, ongkir, zone, discount, voucher, total: Math.max(0, subtotal + ongkir - discount) };
}

/* ---------------- ikon inline ---------------- */
const ICONS = {
  drop: '<path d="M12 2.9c3.6 4.4 5.4 7 5.4 9.7a5.4 5.4 0 1 1-10.8 0c0-2.7 1.8-5.3 5.4-9.7z" fill="currentColor" stroke="none"/>',
  truck: '<path d="M2.5 7h10.5v8.5H2.5z"/><path d="M13 10h4l3.5 3.5v2H13z"/><circle cx="6.5" cy="18" r="1.7"/><circle cx="17" cy="18" r="1.7"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 9.5h19"/><path d="M6.5 15h4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  pin: '<path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  bolt: '<path d="M13 2L4.5 13.5H11l-1 8.5L19.5 10H13z"/>',
  phone: '<path d="M21 16.4v2.6a2 2 0 0 1-2.2 2 19 19 0 0 1-8.3-3 18.7 18.7 0 0 1-5.7-5.7 19 19 0 0 1-3-8.4A2 2 0 0 1 3.8 2h2.6a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L7.5 9.8a15 15 0 0 0 5.7 5.7l1.1-1.1a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2z"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3.3 8.2L12 13l8.7-4.8"/><path d="M12 13v8"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><path d="M14 14h3v3h-3zM20.5 14v3M14 20.5h3M20.5 20.5h.5"/>',
  bank: '<path d="M3 10l9-6 9 6"/><path d="M5 10v8.5M9.5 10v8.5M14.5 10v8.5M19 10v8.5"/><path d="M3 21h18"/>',
  wallet: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5.5A2.5 2.5 0 0 1 3 16.5z"/><path d="M3 8.2h18"/><path d="M16.5 13.2h2.2"/>',
  eye: '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
  nav: '<path d="M3 11l18-8-8 18-2-8z"/>',
  alert: '<path d="M12 3.2L2.6 19.5h18.8z"/><path d="M12 9.5v4.2"/><circle cx="12" cy="16.8" r=".6" fill="currentColor" stroke="none"/>',
  lock: '<rect x="4.5" y="10" width="15" height="10.5" rx="2.5"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/>'
};
const ic = (name, size = 20) => '<svg class="ic" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';

/* ---------------- komponen kecil ---------------- */
function statusPill(status) {
  const s = STATUS[status] || STATUS.baru;
  return '<span class="pill ' + s.cls + '">' + s.label + '</span>';
}

function productCard(p, opts) {
  const o = opts || {};
  return '<article class="card product-card reveal">' +
    (p.badge ? '<span class="tag">' + esc(p.badge) + '</span>' : '') +
    '<div class="p-thumb"><span class="p-ico">' + ic('drop', 30) + '</span><span class="p-unit">per ' + esc(p.unit) + '</span></div>' +
    '<h3>' + esc(p.name) + '</h3>' +
    '<p class="desc">' + esc(p.desc) + '</p>' +
    '<div class="price-row"><span class="price">' + rp(p.price) + '</span><small>/' + esc(p.unit) + '</small></div>' +
    '<button class="btn btn-primary btn-block btn-sm" data-act="' + (o.buy ? 'buy' : 'add') + '" data-id="' + p.id + '">' +
      (o.buy ? 'Pesan sekarang' : 'Tambah ke keranjang') +
    '</button>' +
  '</article>';
}

function statCard(label, value, note) {
  return '<div class="stat"><span>' + label + '</span><b>' + value + '</b>' + (note ? '<small>' + note + '</small>' : '') + '</div>';
}

function emptyState(title, text, cta) {
  return '<div class="empty-state">' +
    ic('drop', 46) +
    '<h3>' + title + '</h3><p>' + text + '</p>' + (cta || '') + '</div>';
}

function sectHead(kicker, title, sub, action) {
  return '<div class="section-head reveal">' +
    '<div>' +
      (kicker ? '<span class="kicker">' + kicker + '</span>' : '') +
      '<h2>' + title + '</h2>' +
      (sub ? '<p>' + sub + '</p>' : '') +
    '</div>' +
    (action || '') +
  '</div>';
}

/* ---------------- halaman: beranda ---------------- */
function renderHome() {
  const featured = state.products.filter((p) => p.active).slice(0, 4);
  const marquee = ['RO 6 tahap', 'Sterilisasi UV', 'Antar 3 km', 'Gratis ongkir 60rb', 'QRIS & tunai', 'Segel anti bocor', 'Buka 07.00–20.00']
    .map((t) => '<span>' + t + '</span>').join('');

  return '' +
  '<section class="hero">' +
    '<div class="container hero-grid">' +
      '<div class="hero-copy reveal">' +
        '<span class="eyebrow"><span class="pulse"></span> Depot air minum · Ende Tengah, Ende, NTT</span>' +
        '<h1 class="display">Galon kosong?<br><span class="grad">Tenang, tinggal tap.</span></h1>' +
        '<div class="hero-galon" aria-hidden="true"><img src="assets/galon-terbalik.svg" alt="" width="240" height="360" /></div>' +
        '<p class="lead">Air minum <b>RO + UV 6 tahap</b>, diantar ke rumah hari ini juga. Mulai <b>Rp5.000</b> per galon 19 L — gratis ongkir untuk belanja Rp60.000 ke atas.</p>' +
        '<div class="hero-cta">' +
          '<a class="btn btn-primary btn-lg" href="#/pesan">Pesan galon ' + ic('arrow', 18) + '</a>' +
          '<a class="btn btn-outline btn-lg" href="#/lacak">Lacak pesanan</a>' +
        '</div>' +
        '<div class="hero-stats">' +
          '<div><b>4,9<span>/5</span></b><small>Rating warga</small></div>' +
          '<div><b>1.200+</b><small>Galon terantar</small></div>' +
          '<div><b>&lt;3 jam</b><small>Rata-rata antar</small></div>' +
        '</div>' +
      '</div>' +
      '<div class="hero-visual reveal">' +
        '<div class="mock" aria-hidden="true">' +
          '<div class="mock-inner">' +
            '<div class="mock-top">' +
              '<div><small>Pesanan live</small><b>ZW-261114-003</b><span class="live">Kos Melati · 10 galon</span></div>' +
              '<span class="pill n-diantar">Diantar</span>' +
            '</div>' +
            '<ul class="timeline">' +
              '<li class="tl-item done"><span class="tl-dot">✓</span><div><b>Pesanan diterima</b><span>08.15 · dari website</span></div></li>' +
              '<li class="tl-item done"><span class="tl-dot">✓</span><div><b>Dijadwalkan</b><span>10.00–12.00 · kurir Dedi</span></div></li>' +
              '<li class="tl-item active"><span class="tl-dot">3</span><div><b>Sedang diantar</b><span>Galon siap, tinggal 2 titik lagi</span></div></li>' +
              '<li class="tl-item"><span class="tl-dot">4</span><div><b>Selesai</b><span>Pembayaran dikonfirmasi</span></div></li>' +
            '</ul>' +
            '<div class="mock-foot">' +
              '<div><div class="muted">Total pesanan</div><b>Rp60.000</b></div>' +
              '<span class="courier-chip"><span class="avatar">D</span>Dedi · OTW</span>' +
            '</div>' +
          '</div>' +
          '<div class="float-chip chip-1">' + ic('check', 14) + 'Sudah tersegel</div>' +
          '<div class="float-chip chip-2">' + ic('clock', 14) + 'Estimasi 45 menit</div>' +
        '</div>' +
      '</div>' +
    '</div>' +
  '</section>' +

  '<div class="marquee" aria-hidden="true"><div class="marquee-track">' + marquee + marquee + '</div></div>' +

  '<section class="section">' +
    '<div class="container">' +
      sectHead('Kenapa Zeus', 'Bukan depot biasa.', 'Kualitas laboratorium, harga tetangga, antar secepat kirim chat.') +
      '<div class="bento">' +
        '<div class="card b-lg reveal">' +
          '<div class="b-top"><span class="ic-chip">' + ic('drop', 20) + '</span><span class="pill-soft">6 tahap</span></div>' +
          '<h3>Filtrasi 6 tahap, jernih sampai tetes terakhir</h3>' +
          '<p>Sedimen, karbon aktif, reverse osmosis, mineral, UV, dan ozon. Galon dicuci dan disegel ulang di depot.</p>' +
          '<div class="stages"><i>Sedimen</i><i>Karbon</i><i>RO</i><i>Mineral</i><i>UV</i><i>Ozon</i></div>' +
        '</div>' +
        '<div class="card reveal">' +
          '<div class="b-top"><span class="ic-chip">' + ic('truck', 20) + '</span></div>' +
          '<h3>Antar hari ini</h3><p>Pesan sebelum 15.00, galon sampai hari ini. Radius 3 km dari depot.</p>' +
        '</div>' +
        '<div class="card reveal">' +
          '<div class="b-top"><span class="ic-chip">' + ic('card', 20) + '</span></div>' +
          '<h3>Bayar caramu</h3><p>QRIS, tunai, atau transfer. Harga sudah termasuk antar, tanpa biaya siluman.</p>' +
        '</div>' +
        '<div class="card reveal">' +
          '<div class="b-top"><span class="ic-chip">' + ic('bolt', 20) + '</span><b class="b-num">1.247</b></div>' +
          '<h3>Galon terantar bulan ini</h3><p>Dipercaya mahasiswa, warga, dan anak kos Ende.</p>' +
        '</div>' +
        '<div class="card reveal">' +
          '<div class="b-top"><span class="ic-chip">' + ic('spark', 20) + '</span><b class="b-num">4,9</b></div>' +
          '<h3>Rating warga</h3><p class="stars">★★★★★</p><p>Dari pelanggan yang isi ulang rutin.</p>' +
        '</div>' +
        '<div class="card b-lg reveal">' +
          '<div class="b-top"><span class="ic-chip">' + ic('clock', 20) + '</span><span class="pill-soft">Auto-pilot</span></div>' +
          '<h3>Langganan mingguan, galon nggak pernah kosong</h3>' +
          '<p>Jadwal antar tetap tiap minggu, harga lebih hemat, bisa dijeda saat mudik. Pengingat otomatis lewat WhatsApp.</p>' +
        '</div>' +
      '</div>' +
    '</div>' +
  '</section>' +

  '<section class="section" style="padding-top:0">' +
    '<div class="container">' +
      sectHead('Menu galon', 'Harga jujur, kualitas nominal.', 'Pilih isi ulang, galon baru, atau botol 5 L. Semua sudah termasuk antar area Ende Tengah.',
        '<a class="btn btn-outline btn-sm" href="#/produk">Lihat semua ' + ic('arrow', 16) + '</a>') +
      '<div class="grid grid-4">' + featured.map((p) => productCard(p)).join('') + '</div>' +
    '</div>' +
  '</section>' +

  '<section class="section section-tint">' +
    '<div class="container">' +
      sectHead('Cara pesan', 'Tiga tap, galon sampai.', 'Nggak perlu telepon bolak-balik. Semua bisa dari HP.') +
      '<div class="steps">' +
        '<div class="card step reveal"><span class="step-num">01</span><h3>Pilih galon</h3><p>Tambahkan isi ulang 19 L, galon baru, atau botol 5 L ke keranjang.</p></div>' +
        '<div class="card step reveal"><span class="step-num">02</span><h3>Atur jadwal</h3><p>Pilih tanggal dan jam antar, atau ambil sendiri di depot.</p></div>' +
        '<div class="card step reveal"><span class="step-num">03</span><h3>Bayar &amp; lacak</h3><p>QRIS atau tunai saat antar. Status pesanan bisa dilacak real-time.</p></div>' +
      '</div>' +
    '</div>' +
  '</section>' +

  '<section class="section">' +
    '<div class="container">' +
      sectHead('Hemat terus', 'Langganan lebih murah.', 'Cocok untuk mahasiswa, warga, dan anak kos yang konsumsi airnya stabil.') +
      '<div class="grid grid-2" style="max-width:900px;margin-inline:auto">' +
        '<div class="plan reveal">' +
          '<span class="badge-soft">Sekali pesan</span>' +
          '<div class="plan-price">Rp5.000 <span>/galon</span></div>' +
          '<p>Tanpa komitmen, pesan kapan saja.</p>' +
          '<ul>' +
            '<li>' + ic('check', 15) + 'Antar radius 3 km</li>' +
            '<li>' + ic('check', 15) + 'QRIS atau tunai</li>' +
            '<li>' + ic('check', 15) + 'Lacak pesanan</li>' +
          '</ul>' +
          '<a class="btn btn-outline" href="#/produk">Pesan satuan</a>' +
        '</div>' +
        '<div class="plan highlight reveal">' +
          '<span class="badge-soft">Paling hemat</span>' +
          '<div class="plan-price">Rp4.500 <span>/galon</span></div>' +
          '<p>Minimal 4 galon per minggu, jadwal tetap.</p>' +
          '<ul>' +
            '<li>' + ic('check', 15) + 'Hemat Rp500 per galon</li>' +
            '<li>' + ic('check', 15) + 'Jadwal antar tetap</li>' +
            '<li>' + ic('check', 15) + 'Pengingat isi ulang via WhatsApp</li>' +
            '<li>' + ic('check', 15) + 'Bisa dijeda saat mudik</li>' +
          '</ul>' +
          '<a class="btn btn-primary" href="#/pesan">Mulai langganan</a>' +
        '</div>' +
      '</div>' +
    '</div>' +
  '</section>' +

  '<section class="section section-tint">' +
    '<div class="container">' +
      sectHead('Kata mereka', 'Dari warga sekitar depot.', 'Rating asli pelanggan yang rutin isi ulang.') +
      '<div class="grid grid-3">' +
        '<div class="card quote reveal"><div class="stars">★★★★★</div><p>“Dulu harus telepon dan nunggu lama. Sekarang pesan malam, pagi sudah diantar.”</p><div class="who"><span class="avatar">SW</span><div>Ibu Sri<span class="small" style="display:block">Paupire, Ende Tengah</span></div></div></div>' +
        '<div class="card quote reveal"><div class="stars">★★★★★</div><p>“Warung saya butuh 12 galon tiap dua hari. Dengan langganan, jadwalnya tidak pernah bentrok.”</p><div class="who"><span class="avatar">BY</span><div>Bu Yati<span class="small" style="display:block">Warung Kenanga</span></div></div></div>' +
        '<div class="card quote reveal"><div class="stars">★★★★☆</div><p>“Bisa lihat status pesanan, jadi anak kos tidak perlu telpon terus.”</p><div class="who"><span class="avatar">KM</span><div>Pengelola Kos<span class="small" style="display:block">Kos Melati</span></div></div></div>' +
      '</div>' +
    '</div>' +
  '</section>' +

  '<section class="section">' +
    '<div class="container">' +
      sectHead('FAQ', 'Pertanyaan yang sering muncul.', 'Masih ragu? Chat WhatsApp depot, dibalas cepat.') +
      '<div class="faq">' +
        '<details open><summary>Berapa lama pengantaran?</summary><p>Pesanan sebelum pukul 15.00 diantar hari yang sama. Setelah itu, diantar keesokan pagi. Slot waktu bisa dipilih saat memesan.</p></details>' +
        '<details><summary>Apakah galon harus ditukar?</summary><p>Ya, galon kosong ditukar dengan galon isi ulang. Jika belum punya galon, bisa membeli galon baru sekaligus isinya.</p></details>' +
        '<details><summary>Bagaimana pembayarannya?</summary><p>Tunai saat galon diantar, atau QRIS. Untuk langganan, pembayaran bisa mingguan.</p></details>' +
        '<details><summary>Apakah bisa ambil sendiri di depot?</summary><p>Bisa. Pilih metode “Ambil di depot” saat memesan, lalu tunjukkan kode pesanan di kasir.</p></details>' +
        '<details><summary>Bagaimana kalau pesanan salah atau galon bocor?</summary><p>Hubungi WhatsApp depot dengan menyertakan kode pesanan. Galon akan diganti pada pengantaran berikutnya tanpa biaya.</p></details>' +
      '</div>' +
    '</div>' +
  '</section>' +

  '<section class="section" style="padding-top:0">' +
    '<div class="container">' +
      '<div class="cta-band reveal">' +
        '<div><h2>Galonmu tinggal satu?</h2><p>Pesan sekarang, pilih jam antar, sisanya kami urus.</p></div>' +
        '<div class="row">' +
          '<a class="btn btn-primary btn-lg" href="#/pesan">Pesan sekarang</a>' +
          '<a class="btn btn-outline btn-lg" href="' + waLink(state.settings.waNumber, 'Halo Zeus Water, saya mau pesan air galon.') + '" target="_blank" rel="noopener">Chat WhatsApp</a>' +
        '</div>' +
      '</div>' +
    '</div>' +
  '</section>';
}

/* ---------------- halaman: produk ---------------- */
function renderProducts() {
  const s = state.settings;
  return '<div class="container">' +
    '<div class="page-head reveal"><span class="kicker">Katalog</span><h1>Produk &amp; harga</h1><p class="muted">Semua harga dalam rupiah. Ongkir mulai ' + rp(zoneList()[0].fee) + ' (Zona A), gratis untuk belanja minimal ' + rp(s.freeMin) + '.</p></div>' +
    '<div class="grid grid-4" style="margin-bottom:28px">' + state.products.filter((p) => p.active).map((p) => productCard(p)).join('') + '</div>' +
    '<div class="grid grid-2" style="margin-bottom:22px">' +
      '<div class="card reveal"><div class="b-top"><span class="ic-chip">' + ic('card', 20) + '</span></div><h3 style="font-size:16px">Cara pembayaran</h3><p class="small muted" style="margin:0">Tunai saat galon diantar, QRIS (scan di tempat), atau transfer. Untuk langganan, pembayaran bisa mingguan.</p></div>' +
      '<div class="card reveal"><div class="b-top"><span class="ic-chip">' + ic('pin', 20) + '</span></div><h3 style="font-size:16px">Area antar</h3><p class="small muted" style="margin:0">Radius ±3 km dari depot: Jl. Sam Ratulangi, Kelurahan Paupire, Kecamatan Ende Tengah, dan sekitarnya. Di luar area, hubungi WhatsApp depot.</p></div>' +
    '</div>' +
    '<div class="note reveal" style="margin-bottom:40px"><b>Catatan harga:</b> isi ulang Rp5.000 berlaku untuk galon 19 liter yang ditukar. Galon baru dikenakan biaya terpisah, tutup &amp; segel dijual per buah.</div>' +
  '</div>';
}

/* ---------------- halaman: pesan ---------------- */
function orderItemRow(item, scope) {
  return '<div class="cart-item">' +
    '<div><div class="name">' + esc(item.name) + '</div><div class="meta">' + rp(item.price) + ' × ' + item.qty + '</div></div>' +
    '<div class="qty">' +
      '<button type="button" data-act="dec" data-id="' + item.id + '" data-scope="' + scope + '" aria-label="Kurangi">−</button>' +
      '<b>' + item.qty + '</b>' +
      '<button type="button" data-act="inc" data-id="' + item.id + '" data-scope="' + scope + '" aria-label="Tambah">+</button>' +
    '</div>' +
  '</div>';
}

function renderOrder() {
  const t = totalsFor('antar');
  if (!t.items.length) {
    return '<div class="container">' +
      '<div class="page-head reveal"><span class="kicker">Checkout</span><h1>Mulai pesanan</h1><p class="muted">Pilih galon isi ulang atau produk lain untuk masuk ke keranjang.</p></div>' +
      '<div class="note" style="margin-bottom:20px">Keranjang masih kosong — tambahkan produk di bawah ini, lalu isi data pengantaran.</div>' +
      '<div class="grid grid-4" style="margin-bottom:40px">' + state.products.filter((p) => p.active).map((p) => productCard(p)).join('') + '</div>' +
    '</div>';
  }
  return '<div class="container">' +
    '<div class="page-head reveal"><span class="kicker">Checkout</span><h1>Pesan air galon</h1><p class="muted">Isi data pengantaran, pilih jadwal, lalu konfirmasi. Pesanan langsung masuk ke dashboard depot.</p></div>' +
    '<div class="order-layout">' +
      '<div>' +
        '<form id="form-order" class="card" novalidate>' +
          '<div id="formErrors"></div>' +
          '<h3 class="form-title"><span class="step-chip">1</span>Produk pesanan</h3>' +
          '<div id="orderItems">' + t.items.map((i) => orderItemRow(i, 'order')).join('') + '</div>' +
          '<div class="small muted" style="margin:12px 0 24px">Tambah produk lain:' +
            '<div class="row" style="margin-top:8px">' +
              state.products.filter((p) => p.active && !t.items.some((i) => i.id === p.id))
                .map((p) => '<button type="button" class="btn btn-ghost btn-sm" data-act="add" data-id="' + p.id + '">+ ' + esc(p.name) + '</button>').join('') +
            '</div>' +
          '</div>' +
          '<h3 class="form-title"><span class="step-chip">2</span>Data penerima</h3>' +
          '<div class="form-row">' +
            '<div class="field"><label for="f-name">Nama penerima</label><input id="f-name" name="name" placeholder="Contoh: Ibu Sri" autocomplete="name" required></div>' +
            '<div class="field"><label for="f-phone">Nomor WhatsApp</label><input id="f-phone" name="phone" placeholder="0812xxxxxxx" inputmode="tel" autocomplete="tel" required></div>' +
          '</div>' +
          '<div class="field"><label for="f-address">Alamat pengantaran</label><textarea id="f-address" name="address" placeholder="Jalan, nomor rumah, patokan" autocomplete="street-address"></textarea></div>' +
          '<div class="form-row">' +
            '<div class="field"><label>Metode</label>' +
              '<div class="opt-row">' +
                '<label class="opt"><input type="radio" name="method" value="antar" checked> Antar ke rumah</label>' +
                '<label class="opt"><input type="radio" name="method" value="ambil"> Ambil di depot</label>' +
              '</div>' +
            '</div>' +
            '<div class="field"><label>Pembayaran</label>' +
              '<div class="opt-grid">' +
                '<label class="opt"><input type="radio" name="payment" value="cod" checked><span><b>Tunai</b><small>Bayar ke kurir</small></span></label>' +
                '<label class="opt"><input type="radio" name="payment" value="qris"><span><b>QRIS</b><small>Scan &amp; bayar</small></span></label>' +
                '<label class="opt"><input type="radio" name="payment" value="va"><span><b>Transfer</b><small>Virtual account</small></span></label>' +
                '<label class="opt"><input type="radio" name="payment" value="ewallet"><span><b>E-wallet</b><small>GoPay, OVO, DANA</small></span></label>' +
              '</div>' +
              '<span class="hint" data-gw-hint>Pembayaran online diproses lewat payment gateway SUIPAY.</span>' +
            '</div>' +
          '</div>' +
          '<div class="field" id="zoneField"><label for="f-zone">Zona antar (ongkir)</label>' +
            '<select id="f-zone" name="zone">' + zoneList().map((z) => '<option value="' + z.id + '">' + esc(z.label) + ' · ' + rp(z.fee) + '</option>').join('') + '</select>' +
            '<span class="hint">Ongkir dihitung seperti marketplace. Pilih "Ambil di depot" untuk Rp0, atau gratis untuk belanja minimal ' + rp(state.settings.freeMin) + '.</span>' +
          '</div>' +
          '<h3 class="form-title" style="margin-top:10px"><span class="step-chip">3</span>Jadwal antar</h3>' +
          '<div class="form-row">' +
            '<div class="field"><label for="f-date">Tanggal antar</label><input id="f-date" name="date" type="date" min="' + todayISO() + '" value="' + todayISO() + '" required></div>' +
            '<div class="field"><label for="f-slot">Jam antar</label><select id="f-slot" name="slot">' + SLOTS.map((s, i) => '<option' + (i === 1 ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></div>' +
          '</div>' +
          '<div class="field"><label for="f-note">Catatan (opsional)</label><input id="f-note" name="note" placeholder="Contoh: titip di pos depan, galon tanpa tutup baru"></div>' +
          '<div class="field" style="margin-bottom:4px"><label for="voucherCode">Kode promo (opsional)</label>' +
            '<div style="display:flex;gap:8px">' +
              '<input id="voucherCode" placeholder="Coba: ZEUS5" autocomplete="off">' +
              '<button type="button" class="btn btn-outline btn-sm" data-act="voucher">Terapkan</button>' +
            '</div>' +
            '<span class="hint">ZEUS5: potongan Rp5.000 min. Rp30.000 · HEMAT10: diskon 10% maks. Rp10.000</span>' +
          '</div>' +
          '<div id="formErrorsBottom"></div>' +
        '</form>' +
      '</div>' +
      '<aside class="card summary-card">' +
        '<div class="between"><h3 style="font-size:17px;margin:0">Ringkasan</h3><span class="pill n-baru">' + t.count + ' item</span></div>' +
        '<div id="orderTotals" style="margin-top:8px">' + totalsHtml(t) + '</div>' +
        '<button class="btn btn-primary btn-block" type="submit" form="form-order" id="submitOrder" style="margin-top:16px">Konfirmasi pesanan</button>' +
        '<p class="hint" style="margin:12px 0 0">Dengan memesan, kamu setuju dihubungi lewat WhatsApp untuk konfirmasi.</p>' +
      '</aside>' +
    '</div>' +
  '</div>';
}

function totalsHtml(t) {
  return '' +
    t.items.map((i) => '<div class="line"><span>' + esc(i.name) + ' × ' + i.qty + '</span><span>' + rp(i.price * i.qty) + '</span></div>').join('') +
    '<div class="line"><span class="muted">Subtotal (' + t.galon + ' galon)</span><span>' + rp(t.subtotal) + '</span></div>' +
    '<div class="line"><span class="muted">Ongkir' + (t.ongkir && t.zone ? ' · ' + esc(t.zone.label) : '') + '</span><span>' + (t.ongkir ? rp(t.ongkir) : 'Gratis') + '</span></div>' +
    (t.discount ? '<div class="line"><span class="muted">Diskon ' + (t.voucher ? esc(t.voucher.code) : '') + '</span><span style="color:var(--lime)">−' + rp(t.discount) + '</span></div>' : '') +
    '<div class="line total"><span>Total</span><span>' + rp(t.total) + '</span></div>';
}

function refreshOrderParts() {
  const boxes = ['#orderItems', '#orderTotals'];
  if (!boxes.every((s) => $(s))) return;
  const t = totalsFor(currentMethod(), currentZone());
  $('#orderItems').innerHTML = t.items.map((i) => orderItemRow(i, 'order')).join('');
  $('#orderTotals').innerHTML = totalsHtml(t);
}

function currentMethod() {
  const el = $('input[name="method"]:checked');
  return el ? el.value : 'antar';
}

function currentZone() {
  const el = $('#f-zone');
  return el ? el.value : (zoneList()[0] && zoneList()[0].id);
}

function syncPayCta() {
  const btn = $('#submitOrder');
  if (!btn) return;
  const el = $('input[name="payment"]:checked');
  btn.textContent = (el ? el.value : 'cod') === 'cod' ? 'Konfirmasi pesanan' : 'Lanjut ke pembayaran';
}

/* ---------------- halaman: sukses ---------------- */
function renderSuccess(code) {
  const o = state.orders.find((x) => x.code === code);
  if (!o) return '<div class="container">' + emptyState('Pesanan tidak ditemukan', 'Mungkin tautannya sudah kedaluwarsa atau data pesanan sudah dikosongkan.', '<a class="btn btn-primary" href="#/">Ke beranda</a>') + '</div>';
  const text = 'Halo Zeus Water, saya sudah memesan lewat website.\n\n' +
    'Kode: ' + o.code + '\nNama: ' + o.customer.name + '\n' +
    (o.method === 'antar' ? 'Alamat: ' + o.customer.address + '\n' : 'Ambil di depot\n') +
    'Pesanan: ' + o.items.map((i) => i.qty + '× ' + i.name).join(', ') + '\n' +
    'Jadwal: ' + fmtDate(o.deliverDate) + ', ' + o.slot + '\n' +
    'Total: ' + rp(o.total) + ' (' + payLabel(o) + ')';
  const needPay = !o.paid && o.payment !== 'cod';
  return '<div class="container">' +
    '<div class="card success-card reveal">' +
      '<div class="success-icon">' + ic(needPay ? 'clock' : 'check', 30) + '</div>' +
      '<span class="kicker" style="margin-bottom:8px">' + (needPay ? 'Menunggu pembayaran' : 'Pesanan diterima') + '</span>' +
      '<h1 style="font-size:clamp(26px,4vw,34px);letter-spacing:-.03em;margin:0 0 8px">' + (needPay ? 'Tinggal satu langkah lagi.' : 'Siap, galonnya kami siapkan.') + '</h1>' +
      '<p class="muted">' + (needPay ? 'Selesaikan pembayaran supaya pesanan langsung diproses depot.' : 'Simpan kode pesanan untuk melacak status.') + '</p>' +
      '<div class="code-box">' + o.code + '</div>' +
      '<p class="hint" style="margin-bottom:20px">' + fmtDate(o.deliverDate) + ' · ' + o.slot + ' · ' + (o.method === 'antar' ? 'Antar ke rumah' : 'Ambil di depot') + '</p>' +
      '<dl class="kv" style="text-align:left;max-width:440px;margin:0 auto 22px">' +
        '<dt>Nama</dt><dd>' + esc(o.customer.name) + '</dd>' +
        (o.method === 'antar' ? '<dt>Alamat</dt><dd>' + esc(o.customer.address) + '</dd>' : '') +
        '<dt>Pesanan</dt><dd>' + o.items.map((i) => i.qty + '× ' + esc(i.name)).join('<br>') + '</dd>' +
        '<dt>Total</dt><dd>' + rp(o.total) + '</dd>' +
        '<dt>Pembayaran</dt><dd>' + payLabel(o) + ' · ' + (o.paid ? 'Lunas' : (o.payment === 'cod' ? 'Bayar saat antar' : 'Belum dibayar')) + '</dd>' +
        (o.paymentRef ? '<dt>Ref</dt><dd>' + esc(o.paymentRef) + '</dd>' : '') +
      '</dl>' +
      '<div class="row" style="justify-content:center">' +
        (needPay
          ? '<a class="btn btn-primary" href="#/bayar/' + o.code + '">Selesaikan pembayaran ' + ic('arrow', 16) + '</a>'
          : '<a class="btn btn-primary" href="' + waLink(state.settings.waNumber, text) + '" target="_blank" rel="noopener">Kirim ke WhatsApp depot</a>') +
        '<a class="btn btn-outline" href="#/lacak">Lacak pesanan</a>' +
      '</div>' +
      '<p class="hint" style="margin:18px 0 0">' + (needPay
        ? (GATEWAY.live
          ? 'Pembayaran online diproses aman lewat SUIPAY. Status lunas terdeteksi otomatis.'
          : 'Mode demo: pembayaran online masih simulasi. Setelah ditekan, status langsung jadi lunas.')
        : 'Pesanan otomatis masuk ke dashboard depot. Admin akan mengubah status menjadi “Diproses”.') + '</p>' +
    '</div>' +
  '</div>';
}

/* ---------------- halaman: bayar (SUIPAY / demo) ---------------- */
function qrSvg(code) {
  const n = 25;
  let seed = 0;
  for (let i = 0; i < code.length; i++) seed = (seed * 31 + code.charCodeAt(i)) >>> 0;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const inFinder = (x, y) => (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
  const inLogo = (x, y) => x > 8 && x < n - 9 && y > 8 && y < n - 9;
  let cells = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (inFinder(x, y) || inLogo(x, y)) continue;
      if (rand() > 0.52) cells += '<rect x="' + x + '" y="' + y + '" width="1" height="1"/>';
    }
  }
  const finder = (x, y) =>
    '<rect x="' + x + '" y="' + y + '" width="7" height="7"/>' +
    '<rect x="' + (x + 1) + '" y="' + (y + 1) + '" width="5" height="5" fill="#f7fff2"/>' +
    '<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3"/>';
  return '<svg class="qr-svg" viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges" role="img" aria-label="QR pembayaran simulasi">' +
    '<rect width="' + n + '" height="' + n + '" fill="#f7fff2"/>' +
    '<g fill="#08130a">' + cells + finder(1, 1) + finder(n - 8, 1) + finder(1, n - 8) + '</g>' +
  '</svg>';
}

function vaNumber(code, prefix) {
  const digits = String(code).replace(/\D/g, '');
  return '8808' + prefix + digits.slice(-6).padStart(6, '0');
}

function copyRow(label, value) {
  return '<div class="copy-row"><div><span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>' +
    '<button class="btn btn-ghost btn-sm" type="button" data-act="copy" data-copy="' + esc(value) + '">Salin</button></div>';
}

const GW_BANKS = [
  ['BCA', 'Bank BCA'], ['BRI', 'Bank BRI'], ['MANDIRI', 'Bank Mandiri'], ['BNI', 'Bank BNI 46'],
  ['BSI', 'BSI'], ['PERMATA', 'Bank Permata'], ['CIMB', 'Bank CIMB Niaga'], ['DANAMON', 'Bank Danamon'],
  ['OCBC', 'Bank OCBC NISP'], ['HANA', 'Bank Hana']
];
const GW_WALLETS = [
  ['DANA', 'DANA'], ['GOPAY', 'GoPay'], ['OVO', 'OVO'], ['SHOPEEPAY', 'ShopeePay'], ['LINKAJA', 'LinkAja']
];

function qrSvgFromContent(content) {
  const text = String(content || '');
  if (!text) return '';
  if (typeof qrcode === 'function') {
    try {
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({
        cellSize: 8,
        margin: 12,
        scalable: true,
        alt: { text: 'QRIS pembayaran SUIPAY' }
      }).replace('<svg ', '<svg class="qr-svg real" ');
    } catch (e) { /* pakai QR demo kalau gagal */ }
  }
  return qrSvg(text);
}

function gwChannelOptions(list) {
  return list.map(([code, label]) => '<option value="' + code + '">' + esc(label) + '</option>').join('');
}

function gwSetupBox(o) {
  const picker = o.payment === 'va'
    ? '<label class="field"><span>Pilih bank</span><select id="gwChannel" name="gwChannel">' + gwChannelOptions(GW_BANKS) + '</select></label>'
    : (o.payment === 'ewallet'
      ? '<label class="field"><span>Pilih e-wallet</span><select id="gwChannel" name="gwChannel">' + gwChannelOptions(GW_WALLETS) + '</select></label>'
      : '');
  const tooSmall = GATEWAY.live && o.total < GATEWAY.minAmount;
  const title = o.payment === 'qris' ? 'Bayar dengan QRIS'
    : (o.payment === 'va' ? 'Transfer virtual account' : 'Bayar dengan e-wallet');
  return '<div class="pay-method gw-setup"><div class="pay-inst" style="width:100%">' +
    '<b>' + title + '</b>' +
    '<p class="hint" style="margin:4px 0 12px">Pembayaran diproses oleh <b>SUIPAY</b>. ' +
      (o.payment === 'qris'
        ? 'QRIS bisa discan dari semua m-banking dan e-wallet.'
        : 'Kamu akan diarahkan ke halaman pembayaran SUIPAY.') + '</p>' +
    picker +
    (tooSmall
      ? '<div class="note note-bad">' + ic('alert', 15) + ' Minimum pembayaran online <b>' + rp(GATEWAY.minAmount) + '</b>. Tambah pesanan atau pilih <b>Tunai/COD</b>.</div>'
      : '<span class="hint">' + ic('lock', 13) + ' Nominal dan status pembayaran dicek otomatis.</span>') +
  '</div></div>';
}

function gwPaymentBox(o) {
  const pay = o.pay || {};
  if (o.payment === 'qris' && pay.qrisContent) {
    return '<div class="pay-method qris-method">' +
      '<div class="qr-box real">' + qrSvgFromContent(pay.qrisContent) + '</div>' +
      '<div class="pay-inst">' +
        '<b>Scan QRIS dengan m-banking atau e-wallet</b>' +
        '<ol class="pay-list"><li>Buka aplikasi, pilih <b>Scan QRIS</b>.</li><li>Arahkan kamera ke kode QR yang tampil.</li><li>Periksa nominal <b>' + rp(o.total) + '</b>, lalu konfirmasi.</li></ol>' +
        '<span class="hint">QR resmi dari SUIPAY. Pembayaran terverifikasi otomatis.</span>' +
      '</div>' +
    '</div>';
  }
  if (pay.paymentLink) {
    return '<div class="pay-method"><div class="pay-inst" style="width:100%">' +
      '<b>' + (o.payment === 'va' ? 'Lanjutkan transfer di halaman SUIPAY' : 'Lanjutkan pembayaran di halaman SUIPAY') + '</b>' +
      '<p class="hint" style="margin:4px 0 12px">Klik tombol di bawah. Nomor virtual account / instruksi e-wallet muncul di halaman pembayaran SUIPAY.</p>' +
      '<a class="btn btn-primary btn-block" href="' + esc(pay.paymentLink) + '" target="_blank" rel="noopener">Buka halaman pembayaran ' + ic('arrow', 16) + '</a>' +
      (pay.channel ? '<p class="hint" style="margin:10px 0 0">Metode: <b>' + esc(pay.channelLabel || pay.channel) + '</b></p>' : '') +
      '<span class="hint">Setelah membayar, halaman ini otomatis mendeteksi statusnya.</span>' +
    '</div></div>';
  }
  return '<div class="note note-bad" style="margin:14px 0">' + ic('alert', 15) + ' ' + esc(pay.error || 'Pembayaran belum dibuat.') + '</div>';
}

function gwErrorBox(o) {
  const pay = o.pay || {};
  const notEnabled = /belum diaktifkan|not enabled|not allowed|403/i.test(pay.error || '');
  const hint = notEnabled
    ? 'Metode ini belum aktif di akun SUIPAY Anda. QRIS sudah aktif dan bisa langsung dipakai.'
    : 'Silakan coba lagi, atau hubungi depot lewat WhatsApp.';
  return '<div class="pay-method"><div class="pay-inst" style="width:100%">' +
    '<div class="note note-bad" style="margin:0 0 12px">' + ic('alert', 15) + ' <b>' + esc(pay.error || 'Pembayaran gagal dibuat.') + '</b><br><span class="small">' + hint + '</span></div>' +
    (o.payment !== 'qris'
      ? '<button class="btn btn-primary btn-block" type="button" data-act="gw-switch-qris" data-code="' + o.code + '">Ganti ke QRIS ' + ic('arrow', 16) + '</button>'
      : '<button class="btn btn-primary btn-block" type="button" data-act="gw-create" data-code="' + o.code + '">Coba lagi ' + ic('arrow', 16) + '</button>') +
    '</div></div>';
}

function payMethodBox(o) {
  if (GATEWAY.live) {
    if (!o.pay) return gwSetupBox(o);
    if (o.pay.status === 'error') return gwErrorBox(o);
    return gwPaymentBox(o);
  }
  if (o.payment === 'qris') {
    return '<div class="pay-method qris-method">' +
      '<div class="qr-box"><div class="qr-logo" aria-hidden="true">' + ic('drop', 20) + '</div>' + qrSvg(o.code) + '</div>' +
      '<div class="pay-inst">' +
        '<b>Scan QR dengan m-banking atau e-wallet</b>' +
        '<ol class="pay-list"><li>Buka aplikasi, pilih <b>Scan QRIS</b>.</li><li>Arahkan kamera ke kode QR yang tampil.</li><li>Periksa nominal, lalu konfirmasi.</li></ol>' +
        '<span class="hint">Nominal otomatis terisi ' + rp(o.total) + '. QR ini hanya simulasi demo.</span>' +
      '</div>' +
    '</div>';
  }
  if (o.payment === 'va') {
    return '<div class="pay-method">' +
      '<div class="pay-inst" style="width:100%">' +
        '<b>Transfer ke virtual account</b>' +
        '<p class="hint" style="margin:4px 0 12px">Pilih salah satu bank, lalu salin nomornya. Nominal harus sama persis.</p>' +
        copyRow('BCA Virtual Account', vaNumber(o.code, '1')) +
        copyRow('BNI Virtual Account', vaNumber(o.code, '2')) +
        copyRow('Mandiri Virtual Account', vaNumber(o.code, '3')) +
      '</div>' +
    '</div>';
  }
  if (o.payment === 'ewallet') {
    const num = fmtPhone(state.settings.waNumber);
    return '<div class="pay-method">' +
      '<div class="pay-inst" style="width:100%">' +
        '<b>Bayar lewat e-wallet</b>' +
        '<p class="hint" style="margin:4px 0 12px">Kirim ke nomor depot di bawah, lalu tekan tombol konfirmasi.</p>' +
        copyRow('GoPay', num) + copyRow('OVO', num) + copyRow('DANA', num) + copyRow('ShopeePay', num) +
      '</div>' +
    '</div>';
  }
  return '<div class="pay-method"><div class="pay-inst"><b>Bayar tunai saat antar</b><p class="hint">Kurir akan menagih ' + rp(o.total) + ' saat galon tiba. Tidak perlu bayar sekarang.</p></div></div>';
}

function payActionsBox(o) {
  if (!GATEWAY.checked) {
    return '<button class="btn btn-primary btn-block" type="button" disabled>Menyiapkan pembayaran…</button>';
  }
  if (!GATEWAY.live) {
    return '<button class="btn btn-primary btn-block" type="button" data-act="pay-sim" data-code="' + o.code + '">Saya sudah bayar ' + ic('check', 16) + '</button>' +
      '<button class="btn btn-outline btn-sm" type="button" data-act="pay-extend" data-code="' + o.code + '" id="payExtend" hidden>Perpanjang 15 menit</button>' +
      '<p class="hint" style="margin:10px 0 0;text-align:center">Mode demo: tombol ini mensimulasikan callback gateway. Tidak ada uang yang ditarik.</p>';
  }
  const pay = o.pay || {};
  if (pay.status === 'error') return '';
  if (pay.status === 'pending') {
    return '<button class="btn btn-primary btn-block" type="button" data-act="gw-check" data-code="' + o.code + '">Cek status pembayaran ' + ic('check', 16) + '</button>' +
      '<button class="btn btn-outline btn-sm" type="button" data-act="gw-renew" data-code="' + o.code + '">Buat ulang pembayaran</button>' +
      '<p class="hint" style="margin:10px 0 0;text-align:center">Status dicek otomatis tiap 5 detik. Halaman ini boleh ditutup — transaksi tetap tersimpan di SUIPAY.</p>';
  }
  return '<button class="btn btn-primary btn-block" type="button" data-act="gw-create" data-code="' + o.code + '"' +
    (o.total < GATEWAY.minAmount ? ' disabled' : '') + '>Buat pembayaran online ' + ic('arrow', 16) + '</button>' +
    '<p class="hint" style="margin:10px 0 0;text-align:center">Klik untuk membuat transaksi aman di SUIPAY.</p>';
}

function renderPayment(code) {
  const o = state.orders.find((x) => x.code === code);
  if (!o) return '<div class="container">' + emptyState('Pesanan tidak ditemukan', 'Tautan pembayaran mungkin sudah kedaluwarsa.', '<a class="btn btn-primary" href="#/">Ke beranda</a>') + '</div>';
  if (o.payment === 'cod') return renderSuccess(code);
  if (o.paid) {
    return '<div class="container">' +
      '<div class="card success-card reveal">' +
        '<div class="success-icon">' + ic('check', 30) + '</div>' +
        '<span class="kicker" style="margin-bottom:8px">Pembayaran diterima</span>' +
        '<h1 style="font-size:clamp(26px,4vw,34px);letter-spacing:-.03em;margin:0 0 8px">Sudah lunas, terima kasih.</h1>' +
        '<p class="muted">Pesanan <b>' + o.code + '</b> sebesar ' + rp(o.total) + ' sudah dibayar lewat ' + payLabel(o) + '.</p>' +
        (o.paymentRef ? '<p class="hint">Ref pembayaran: <b>' + esc(o.paymentRef) + '</b></p>' : '') +
        '<div class="row" style="justify-content:center;margin-top:16px">' +
          '<a class="btn btn-primary" href="#/sukses/' + o.code + '">Lihat pesanan</a>' +
          '<a class="btn btn-outline" href="#/lacak">Lacak pesanan</a>' +
        '</div>' +
      '</div>' +
    '</div>';
  }
  if (o.status === 'batal') {
    return '<div class="container">' + emptyState('Pesanan dibatalkan', 'Pesanan ini sudah dibatalkan, jadi tidak perlu dibayar. Hubungi depot kalau mau dibuat ulang.', '<a class="btn btn-primary" href="#/pesan">Pesan lagi</a>') + '</div>';
  }

  const pay = o.pay || {};
  const showTimer = !GATEWAY.live || pay.status === 'pending';
  const barRight = GATEWAY.live
    ? '<span class="pill n-selesai">SUIPAY live</span><span class="lock-chip">' + ic('lock', 14) + 'API aman</span>'
    : '<span class="pill n-diproses">Mode demo</span><span class="lock-chip">' + ic('wallet', 14) + 'Simulasi</span>';

  return '<div class="container" style="max-width:1020px">' +
    '<div class="page-head reveal"><span class="kicker">Pembayaran</span><h1>Selesaikan pembayaran</h1><p class="muted">Pesanan <b style="color:#dceaf7">' + o.code + '</b> sudah dibuat. Bayar sekarang supaya langsung diproses depot.</p></div>' +
    '<div class="pay-layout">' +
      '<div>' +
        '<div class="card pay-card reveal">' +
          '<div class="gateway-bar">' +
            '<span class="gateway-brand"><span class="gw-dot"></span>SUI<b>PAY</b></span>' +
            '<span class="row" style="gap:6px">' + barRight + '</span>' +
          '</div>' +
          '<div class="pay-amount">' +
            '<span>Total tagihan</span>' +
            '<b>' + rp(o.total) + '</b>' +
            '<small>' + payLabel(o) + ' · ' + (o.method === 'antar' ? 'antar ke rumah' : 'ambil di depot') + '</small>' +
          '</div>' +
          payMethodBox(o) +
          (showTimer
            ? '<div class="pay-timer">' +
                '<div class="between"><span class="small muted">Selesaikan dalam</span><b id="payTimer" class="mono">' + pad2(PAY_EXPIRE_MIN) + ':00</b></div>' +
                '<div class="pay-track"><i id="payBar" style="width:100%"></i></div>' +
              '</div>'
            : '') +
          '<div class="pay-actions">' + payActionsBox(o) + '</div>' +
        '</div>' +
        (GATEWAY.live
          ? '<div class="note" style="margin-top:14px">' + ic('lock', 15) + ' <b>Diverifikasi SUIPAY.</b> API key disimpan di server, tidak pernah dikirim ke browser. Status pembayaran dicek otomatis atau lewat webhook.</div>'
          : '<div class="note" style="margin-top:14px">' + ic('spark', 15) + ' <b>Mode demo:</b> belum ada API key SUIPAY aktif. Pembayaran disimulasikan tanpa memotong uang. Isi API key di <b>suipay.config.json</b> untuk mengaktifkan pembayaran asli.</div>') +
      '</div>' +
      '<aside class="card summary-card pay-summary reveal">' +
        '<div class="between"><h3 style="font-size:17px;margin:0">Ringkasan</h3><span class="pill n-baru">' + o.code + '</span></div>' +
        '<div style="margin-top:10px">' +
          o.items.map((i) => '<div class="line"><span>' + esc(i.name) + ' × ' + i.qty + '</span><span>' + rp(i.price * i.qty) + '</span></div>').join('') +
          '<div class="line"><span class="muted">Ongkir' + (o.zone ? ' · ' + esc(o.zone.label) : '') + '</span><span>' + (o.ongkir ? rp(o.ongkir) : 'Gratis') + '</span></div>' +
          (o.discount ? '<div class="line"><span class="muted">Diskon</span><span style="color:var(--lime)">−' + rp(o.discount) + '</span></div>' : '') +
          '<div class="line total"><span>Total</span><span>' + rp(o.total) + '</span></div>' +
        '</div>' +
        '<dl class="kv" style="margin-top:14px">' +
          '<dt>Penerima</dt><dd>' + esc(o.customer.name) + '</dd>' +
          '<dt>Jadwal</dt><dd>' + fmtDate(o.deliverDate) + ' · ' + o.slot + '</dd>' +
          '<dt>Metode</dt><dd>' + (o.method === 'antar' ? 'Antar ke rumah' : 'Ambil di depot') + '</dd>' +
          (pay.channel ? '<dt>Channel</dt><dd>' + esc(pay.channelLabel || pay.channel) + '</dd>' : '') +
        '</dl>' +
        '<a class="btn btn-ghost btn-sm btn-block" style="margin-top:14px" target="_blank" rel="noopener" href="' + waLink(state.settings.waNumber, 'Halo Zeus Water, saya butuh bantuan pembayaran pesanan ' + o.code + '.') + '">Butuh bantuan? Chat depot</a>' +
      '</aside>' +
    '</div>' +
  '</div>';
}

/* ---------------- halaman: lacak ---------------- */
function renderTrack() {
  let results = '';
  if (lastTrack) {
    if (!lastTrack.length) {
      results = '<div class="note note-bad" style="margin-top:16px">Pesanan tidak ditemukan. Coba kode lengkap (contoh: ZW-261114-001) atau nomor WhatsApp yang dipakai saat memesan.</div>';
    } else {
      results = lastTrack.map((o) => trackCard(o)).join('');
    }
  }
  const help = lastTrack ? '' : '<div class="grid grid-2" style="margin-top:16px">' +
    '<div class="card reveal"><span class="ic-chip" style="margin-bottom:12px">' + ic('box', 20) + '</span><h3 style="font-size:16px">Di mana kode pesanan?</h3><p class="small muted" style="margin:0">Kode muncul setelah checkout dan dikirim ke WhatsApp kamu. Formatnya seperti <b style="color:#dceaf7">ZW-261115-001</b>.</p></div>' +
    '<div class="card reveal"><span class="ic-chip" style="margin-bottom:12px">' + ic('phone', 20) + '</span><h3 style="font-size:16px">Lupa kodenya?</h3><p class="small muted" style="margin:0">Masukkan nomor WhatsApp yang dipakai saat memesan, atau chat depot langsung.</p><a class="btn btn-outline btn-sm" style="margin-top:12px" target="_blank" rel="noopener" href="' + waLink(state.settings.waNumber, 'Halo Zeus Water, saya mau tanya status pesanan saya.') + '">Chat depot</a></div>' +
  '</div>';
  return '<div class="container" style="max-width:860px">' +
    '<div class="page-head reveal"><span class="kicker">Real-time</span><h1>Lacak pesanan</h1><p class="muted">Masukkan kode pesanan atau nomor WhatsApp yang dipakai saat memesan.</p></div>' +
    '<form id="form-track" class="card" style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end">' +
      '<div class="field" style="flex:1;min-width:220px;margin:0"><label for="track-q">Kode pesanan / nomor WhatsApp</label><input id="track-q" name="q" placeholder="ZW-261114-001 atau 0812xxxxxxx"></div>' +
      '<button class="btn btn-primary" type="submit">Cari ' + ic('arrow', 16) + '</button>' +
    '</form>' +
    help +
    results +
  '</div>';
}

const MAP_ROUTES = [
  'M78 342 C 150 330, 176 258, 250 246 S 344 300, 420 262 S 486 168, 566 176 S 658 138, 716 78',
  'M78 342 C 132 300, 208 312, 250 274 S 318 200, 392 214 S 470 258, 540 226 S 636 176, 716 78',
  'M78 342 C 160 350, 200 300, 268 300 S 372 236, 444 250 S 540 200, 604 184 S 680 118, 716 78'
];

function routeFor(code) {
  let h = 0;
  for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) >>> 0;
  return MAP_ROUTES[h % MAP_ROUTES.length];
}

function mapProgress(status) {
  return { baru: 0.05, diproses: 0.14, diantar: 0.4, selesai: 1 }[status] || 0.05;
}

function renderOrderMap(o) {
  const d = routeFor(o.code);
  const p = mapProgress(o.status);
  const live = o.status === 'diantar';
  const mins = Math.max(1, Math.round(22 * (1 - p)));
  const dest = encodeURIComponent(o.customer.address);
  const origin = encodeURIComponent('Depot Zeus Water, ' + state.settings.depotAddress);
  const maps = 'https://www.google.com/maps/dir/?api=1&origin=' + origin + '&destination=' + dest + '&travelmode=driving';

  return '<div class="map-card" data-map data-progress="' + p + '" data-live="' + (live ? '1' : '0') + '">' +
    '<div class="map-top">' +
      '<span class="badge-soft"><span class="live-dot' + (live ? '' : ' off') + '"></span>' + (live ? 'Kurir di jalan' : (o.status === 'selesai' ? 'Sudah tiba' : 'Rute pengantaran')) + '</span>' +
      '<span class="small muted">Estimasi <b data-eta>' + (p >= 1 ? 'Tiba' : '± ' + mins + ' menit') + '</b></span>' +
    '</div>' +
    '<div class="map-frame">' +
      '<svg class="route-map" viewBox="0 0 800 420" role="img" aria-label="Peta simulasi rute pengantaran ' + esc(o.code) + '">' +
        '<defs>' +
          '<linearGradient id="mapbg" x1="0" y1="0" x2="1" y2="1">' +
            '<stop offset="0" stop-color="#0a1724"/><stop offset="1" stop-color="#071019"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<rect width="800" height="420" fill="url(#mapbg)"/>' +
        '<g fill="#0d1d2c" stroke="#16293c" stroke-width="1">' +
          '<rect x="34" y="42" width="104" height="72" rx="9"/><rect x="34" y="136" width="104" height="96" rx="9"/>' +
          '<rect x="164" y="46" width="96" height="66" rx="9"/><rect x="164" y="132" width="96" height="126" rx="9"/>' +
          '<rect x="286" y="30" width="120" height="82" rx="9"/><rect x="432" y="34" width="96" height="64" rx="9"/>' +
          '<rect x="620" y="30" width="130" height="76" rx="9"/><rect x="600" y="136" width="150" height="60" rx="9"/>' +
          '<rect x="466" y="150" width="106" height="82" rx="9"/><rect x="286" y="196" width="132" height="80" rx="9"/>' +
          '<rect x="30" y="256" width="120" height="104" rx="9"/><rect x="180" y="292" width="140" height="72" rx="9"/>' +
          '<rect x="356" y="304" width="120" height="86" rx="9"/><rect x="520" y="286" width="106" height="96" rx="9"/>' +
          '<rect x="650" y="288" width="116" height="104" rx="9"/>' +
        '</g>' +
        '<g fill="#0e2b26" opacity=".55"><rect x="446" y="284" width="52" height="70" rx="12"/><circle cx="424" cy="96" r="26"/></g>' +
        '<path d="M-20 86 C 120 112 214 56 336 78 S 512 142 626 112 S 758 56 822 74" fill="none" stroke="#0b2f45" stroke-width="30" opacity=".8"/>' +
        '<g stroke="#182e43" fill="none" stroke-linecap="round">' +
          '<path d="M0 300 C 160 292 268 240 402 232 S 646 154 800 108" stroke-width="26"/>' +
          '<path d="M0 172 L800 168" stroke-width="15"/>' +
          '<path d="M290 -10 L296 430" stroke-width="18"/>' +
          '<path d="M556 -10 L560 430" stroke-width="13"/>' +
          '<path d="M120 430 C 146 306 118 188 178 -10" stroke-width="10"/>' +
          '<path d="M682 430 C 656 312 706 206 646 -10" stroke-width="10"/>' +
        '</g>' +
        '<g stroke="#2a4a66" fill="none" stroke-width="2" stroke-dasharray="7 9" opacity=".7">' +
          '<path d="M0 300 C 160 292 268 240 402 232 S 646 154 800 108"/>' +
          '<path d="M290 -10 L296 430"/>' +
        '</g>' +
        '<g fill="#5c7b95" font-family="inherit" font-size="10.5" letter-spacing=".12em">' +
          '<text x="330" y="118" transform="rotate(-4 330 118)">JL. MELATI</text>' +
          '<text x="92" y="196" transform="rotate(90 92 196)">JL. MAWAR</text>' +
          '<text x="596" y="218" transform="rotate(-6 596 218)" fill="#3f5c74" font-size="9">SUKAMAJU</text>' +
        '</g>' +
        '<path d="' + d + '" fill="none" stroke="#22d3ee" stroke-width="8" opacity=".2" stroke-linecap="round"/>' +
        '<path class="route-dash" d="' + d + '" fill="none" stroke="#c6f94e" stroke-width="3.2" stroke-linecap="round" stroke-dasharray="11 9"/>' +
        '<g transform="translate(78 342)">' +
          '<circle r="17" fill="#22d3ee" opacity=".16"/><circle r="11" fill="#22d3ee"/>' +
          '<g transform="translate(-6.6 -6.6) scale(.55)" fill="#04131b">' + ICONS.drop + '</g>' +
          '<text x="0" y="34" text-anchor="middle" fill="#9fdff2" font-size="11" font-weight="700">Depot</text>' +
        '</g>' +
        '<g transform="translate(716 78)">' +
          '<circle r="26" fill="#c6f94e" opacity=".12"><animate attributeName="r" values="18;30;18" dur="2.8s" repeatCount="indefinite"/></circle>' +
          '<path d="M0 -17c-7 0-12 5-12 12 0 9 12 21 12 21s12-12 12-21c0-7-5-12-12-12z" fill="#c6f94e"/>' +
          '<circle cy="-5" r="4.4" fill="#08130a"/>' +
          '<text x="-8" y="-26" text-anchor="end" fill="#dcff8c" font-size="11" font-weight="700">Tujuan</text>' +
        '</g>' +
        '<g class="courier" data-courier transform="translate(78 342)">' +
          '<circle class="courier-ring" r="21" fill="none" stroke="#c6f94e" stroke-width="2" opacity=".55"/>' +
          '<circle r="14" fill="#c6f94e" stroke="#08130a" stroke-width="2"/>' +
          '<g transform="translate(-9 -9) scale(.75)" fill="none" stroke="#08130a" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' + ICONS.truck + '</g>' +
        '</g>' +
      '</svg>' +
      '<div class="map-legend">' +
        '<span><i class="lg depot"></i>Depot</span>' +
        '<span><i class="lg courier"></i>Kurir</span>' +
        '<span><i class="lg dest"></i>Tujuan</span>' +
      '</div>' +
      '<span class="map-demo">PETA SIMULASI</span>' +
    '</div>' +
    '<div class="map-foot">' +
      '<div class="map-progress"><i data-bar style="width:' + (p * 100).toFixed(1) + '%"></i></div>' +
      '<div class="between" style="margin-top:10px">' +
        '<span class="small muted" data-dist>' + (p >= 1 ? 'Sudah di lokasi tujuan' : (3.4 * (1 - p)).toFixed(1).replace('.', ',') + ' km lagi') + '</span>' +
        '<div class="row" style="gap:8px">' +
          '<a class="btn btn-outline btn-sm" href="' + maps + '" target="_blank" rel="noopener">' + ic('nav', 15) + 'Google Maps</a>' +
          '<a class="btn btn-ghost btn-sm" href="#/kurir">Mode kurir</a>' +
        '</div>' +
      '</div>' +
    '</div>' +
  '</div>';
}

let mapRAF = 0;
function initMaps() {
  if (mapRAF) { cancelAnimationFrame(mapRAF); mapRAF = 0; }
  const wrap = $('[data-map]');
  if (!wrap) return;
  const path = wrap.querySelector('.route-dash');
  const courier = wrap.querySelector('[data-courier]');
  if (!path || !path.getTotalLength || !courier) return;
  const total = path.getTotalLength();
  const base = Math.max(0, Math.min(1, Number(wrap.dataset.progress) || 0));
  const live = wrap.dataset.live === '1';
  const etaEl = wrap.querySelector('[data-eta]');
  const barEl = wrap.querySelector('[data-bar]');
  const distEl = wrap.querySelector('[data-dist]');
  const paint = (p) => {
    const pt = path.getPointAtLength(total * p);
    courier.setAttribute('transform', 'translate(' + pt.x.toFixed(1) + ' ' + pt.y.toFixed(1) + ')');
    if (barEl) barEl.style.width = (p * 100).toFixed(1) + '%';
    if (etaEl) etaEl.textContent = p >= 0.995 ? 'Tiba' : '± ' + Math.max(1, Math.round(22 * (1 - p))) + ' menit';
    if (distEl) distEl.textContent = p >= 0.995 ? 'Sudah di lokasi tujuan' : (3.4 * (1 - p)).toFixed(1).replace('.', ',') + ' km lagi';
  };
  paint(base);
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!live || reduce) return;
  const from = Math.max(base, 0.3);
  const to = 0.995;
  const dur = 70000;
  let started = 0;
  const tick = (now) => {
    if (!started) started = now;
    const p = Math.min(to, from + ((now - started) / dur) * (to - from));
    paint(p);
    if (p < to) mapRAF = requestAnimationFrame(tick);
  };
  mapRAF = requestAnimationFrame(tick);
}

function trackCard(o) {
  const steps = ['baru', 'diproses', 'diantar', 'selesai'];
  const current = o.status === 'batal' ? -1 : steps.indexOf(o.status);
  const labels = { baru: 'Pesanan diterima', diproses: 'Sedang disiapkan', diantar: 'Dalam pengantaran', selesai: 'Selesai' };
  return '<div class="track-result">' +
    '<div class="track-head"><div><b>' + o.code + '</b><div class="small muted">' + fmtDate(o.deliverDate) + ' · ' + o.slot + '</div></div>' + statusPill(o.status) + '</div>' +
    '<div class="small muted">' + o.items.map((i) => i.qty + '× ' + esc(i.name)).join(', ') + ' · ' + rp(o.total) + '</div>' +
    (o.status === 'batal'
      ? '<div class="note note-bad" style="margin-top:12px">Pesanan ini dibatalkan. Hubungi depot lewat WhatsApp jika perlu dibuat ulang.</div>'
      : '<ul class="tl">' + steps.map((s, i) => {
          const cls = i < current ? 'done' : (i === current ? 'active' : '');
          return '<li class="tl-step ' + cls + '"><span class="dot">' + (i <= current ? '✓' : String(i + 1)) + '</span><div><b>' + labels[s] + '</b><span>' + (i === 0 ? fmtWhen(o.createdAt) : (i === current ? 'Sedang berjalan' : 'Menunggu')) + '</span></div></li>';
        }).join('') + '</ul>') +
    (o.status !== 'batal' && o.method === 'antar' ? renderOrderMap(o) : '') +
    '<p class="hint" style="margin:14px 0 0">Metode: ' + (o.method === 'antar' ? 'Antar ke rumah' : 'Ambil di depot') + ' · Pembayaran: ' + payLabel(o) + ' · ' + (o.paid ? 'Lunas' : (o.payment === 'cod' ? 'Bayar saat antar' : 'Belum dibayar')) + (o.courier ? ' · Kurir: ' + esc(o.courier) : '') + '</p>' +
  '</div>';
}

/* ---------------- halaman: akun ---------------- */
function renderAccount() {
  let body = '';
  if (lastAccount !== null) {
    if (!lastAccount.found) {
      body = '<div class="note note-bad" style="margin-top:16px">Nomor tersebut belum punya riwayat pesanan. Pastikan nomor sama dengan yang dipakai saat memesan.</div>';
    } else {
      const c = lastAccount.customer;
      body = '<div class="card reveal" style="margin-top:18px">' +
        '<div class="between">' +
          '<div><h3 style="margin:0">' + esc(c.name) + '</h3><div class="small muted">' + esc(fmtPhone(c.phone)) + ' · ' + esc(c.address) + '</div></div>' +
          '<div style="text-align:right"><b style="font-size:22px;letter-spacing:-.03em">' + lastAccount.galon + ' galon</b><div class="small muted">' + lastAccount.count + ' pesanan</div></div>' +
        '</div>' +
      '</div>' +
      '<div class="stack" style="margin-top:14px">' +
        lastAccount.orders.map((o) => '<div class="card">' +
          '<div class="between">' +
            '<div><b>' + o.code + '</b><div class="small muted">' + fmtDate(o.deliverDate) + ' · ' + o.slot + ' · ' + o.items.map((i) => i.qty + '× ' + esc(i.name)).join(', ') + '</div></div>' +
            '<div class="row">' + statusPill(o.status) + '<button class="btn btn-ghost btn-sm" data-act="repeat" data-code="' + o.code + '">Pesan lagi</button></div>' +
          '</div>' +
        '</div>').join('') +
      '</div>';
    }
  }
  return '<div class="container" style="max-width:860px">' +
    '<div class="page-head reveal"><span class="kicker">Pelanggan</span><h1>Akun saya</h1><p class="muted">Masukkan nomor WhatsApp untuk melihat riwayat dan mengulang pesanan.</p></div>' +
    '<form id="form-account" class="card" style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end">' +
      '<div class="field" style="flex:1;min-width:220px;margin:0"><label for="acc-phone">Nomor WhatsApp</label><input id="acc-phone" name="phone" placeholder="0812xxxxxxx" inputmode="tel"></div>' +
      '<button class="btn btn-primary" type="submit">Lihat riwayat</button>' +
    '</form>' +
    body +
  '</div>';
}

/* ---------------- admin ---------------- */
function renderAdmin() {
  if (adminAuthed && Date.now() - adminAuthedAt > 30 * 60 * 1000) {
    adminAuthed = false;
    session.set(SESSION_KEY, '');
  }
  if (!adminAuthed) {
    return '<div class="container">' +
      '<div class="card pin-card reveal">' +
        '<span class="brand-mark" aria-hidden="true">' + ic('drop', 26) + '</span>' +
        '<span class="pill-soft" style="margin-bottom:12px">Khusus pengelola</span>' +
        '<h1 style="font-size:25px;letter-spacing:-.03em">Panel admin depot</h1>' +
        '<p class="muted small">Kelola pesanan, pengiriman, stok, pelanggan, dan laporan.</p>' +
        '<form id="form-admin" style="margin-top:20px">' +
          '<div class="field"><label for="pin">PIN admin</label><input id="pin" name="pin" type="password" inputmode="numeric" placeholder="••••" autocomplete="off"></div>' +
          '<button class="btn btn-primary btn-block" type="submit">Masuk</button>' +
        '</form>' +
        '<p class="hint" style="margin-top:14px">Lupa PIN? Hubungi pemilik depot.</p>' +
      '</div>' +
    '</div>';
  }
  const tabs = [
    ['ringkasan', 'Ringkasan'], ['pesanan', 'Pesanan'], ['kirim', 'Pengiriman'],
    ['stok', 'Stok'], ['pelanggan', 'Pelanggan'], ['laporan', 'Laporan'], ['pengaturan', 'Pengaturan']
  ];
  return '<div class="container admin-page">' +
    '<div class="page-head" style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">' +
      '<div><span class="kicker">Dashboard</span><h1>Panel admin</h1><p class="muted" style="margin:0">Depot Zeus Water · Pemilik: Kae atus</p></div>' +
      '<button class="btn btn-ghost btn-sm" data-act="admin-logout">Keluar</button>' +
    '</div>' +
    '<div class="admin-tabs" role="tablist">' + tabs.map(([id, label]) =>
      '<button role="tab" class="' + (adminTab === id ? 'active' : '') + '" data-act="tab" data-tab="' + id + '">' + label + '</button>').join('') + '</div>' +
    '<div id="adminBody">' + adminBody() + '</div>' +
  '</div>';
}

function adminBody() {
  switch (adminTab) {
    case 'pesanan': return adminOrders();
    case 'kirim': return adminDelivery();
    case 'stok': return adminStock();
    case 'pelanggan': return adminCustomers();
    case 'laporan': return adminReport();
    case 'pengaturan': return adminSettings();
    default: return adminOverview();
  }
}

function todayOrders() {
  return state.orders.filter((o) => o.deliverDate === todayISO() && o.status !== 'batal');
}
function sumGalon(orders) {
  return orders.reduce((s, o) => s + o.items.filter((i) => i.id === 'isi19' || i.id === 'galonbaru').reduce((a, i) => a + i.qty, 0), 0);
}
function sumTotal(orders) {
  return orders.reduce((s, o) => s + o.total, 0);
}
function sumProfit(orders) {
  return orders.reduce((s, o) => s + o.items.reduce((a, i) => a + (i.price - (i.modal || 0)) * i.qty, 0), 0);
}

function visitorsCard() {
  const today = statsDay(todayISO());
  const days = stats7();
  const max = Math.max.apply(null, days.map((d) => d.views).concat([1]));
  const top = Object.keys(stats.routes)
    .map((k) => [k, Number(stats.routes[k]) || 0])
    .filter((r) => r[1] > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  const ga = String(state.settings.gaId || '').trim();
  const gaOn = /^G-[A-Z0-9]{6,}$/.test(ga);
  const mini = (label, value, note) =>
    '<div class="visit-stat"><span>' + label + '</span><b>' + value + '</b><small>' + note + '</small></div>';

  return '<div class="between" style="margin-bottom:14px">' +
      '<div><b>Pengunjung website</b><div class="small muted">' + (gaOn ? 'Google Analytics aktif (' + esc(ga) + ') · counter lokal tetap jalan' : 'Counter lokal di browser ini · Google Analytics belum diatur') + '</div></div>' +
      '<span class="pill ' + (gaOn ? 'n-selesai' : 'n-baru') + '">' + (gaOn ? 'GA terhubung' : 'Lokal') + '</span>' +
    '</div>' +
    '<div class="visit-grid">' +
      mini('Pengunjung hari ini', today.visits, 'sesi unik') +
      mini('Kunjungan total', stats.visits, 'sejak ' + fmtShort(String(stats.first || todayISO()).slice(0, 10))) +
      mini('Halaman dilihat', stats.views, 'semua kunjungan') +
      mini('Paling dibuka', top.length ? (PAGE_LABELS[top[0][0]] || top[0][0]) : '—', top.length ? top[0][1] + ' kali' : 'belum ada data') +
    '</div>' +
    '<div class="visit-chart">' + days.map((d) => {
      const h = Math.round((d.views / max) * 100);
      return '<div class="vbar" title="' + fmtShort(d.d) + ': ' + d.views + ' halaman, ' + d.visits + ' pengunjung"><b>' + (d.views || '') + '</b><i style="height:' + h + '%"></i><span>' + fmtShort(d.d, { weekday: 'short' }) + '</span></div>';
    }).join('') + '</div>' +
    '<div class="chips">' + (top.length ? top.map(([k, v]) => '<span class="chip">' + (PAGE_LABELS[k] || k) + ' <b>' + v + '</b></span>').join('') : '<span class="hint">Belum ada halaman yang tercatat.</span>') + '</div>' +
    '<p class="hint" style="margin:12px 0 0">Hitungan disimpan lokal per browser — bagus untuk demo. Isi <b>ID Google Analytics</b> di tab Pengaturan untuk data pengunjung asli dari semua device.</p>';
}

function adminOverview() {
  const todays = todayOrders();
  const galon = sumGalon(todays);
  const omzet = sumTotal(todays);
  const laba = sumProfit(todays);
  const unpaid = state.orders.filter((o) => !o.paid && o.status !== 'batal');
  const recent = state.orders.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);

  return '<div class="stats">' +
      statCard('Pesanan hari ini', todays.length, 'jadwal antar ' + fmtShort(todayISO())) +
      statCard('Galon terjual', galon + ' galon', 'dari pesanan hari ini') +
      statCard('Omzet hari ini', rp(omzet), 'termasuk ongkir') +
      statCard('Belum dibayar', rp(sumTotal(unpaid)), unpaid.length + ' pesanan') +
    '</div>' +
    '<div class="grid grid-2" style="margin-bottom:16px;align-items:start">' +
      '<div class="card"><div class="between" style="margin-bottom:12px"><div><b>Omzet 7 hari</b><div class="small muted">estimasi laba hari ini ' + rp(laba) + '</div></div><span class="ic-chip">' + ic('chart', 20) + '</span></div>' + chart7() + '</div>' +
      '<div class="card"><div class="between" style="margin-bottom:12px"><b>Butuh perhatian</b><span class="pill ' + (unpaid.length ? 'n-diproses' : 'n-selesai') + '">' + unpaid.length + ' belum bayar</span></div>' +
        '<ul class="mini-list">' +
          (state.stock.galonSiap <= state.minStock.galonSiap ? '<li><b>Stok galon siap jual menipis</b> (' + state.stock.galonSiap + '). Segera isi ulang.</li>' : '<li>Stok galon siap jual aman (' + state.stock.galonSiap + ' galon).</li>') +
          (unpaid.length ? '<li><b>' + unpaid.length + ' pesanan belum dibayar</b> senilai ' + rp(sumTotal(unpaid)) + '.</li>' : '<li>Semua pesanan sudah dibayar.</li>') +
          '<li>' + todays.filter((o) => o.status === 'baru').length + ' pesanan baru menunggu diproses.</li>' +
          '<li>' + customersData().filter((c) => c.pasif).length + ' pelanggan belum isi ulang lebih dari 21 hari.</li>' +
        '</ul>' +
      '</div>' +
    '</div>' +
    '<div class="card visitors-card" style="margin-bottom:16px">' + visitorsCard() + '</div>' +
    '<div class="card"><div class="between" style="margin-bottom:12px"><div><b>Pesanan terbaru</b><div class="small muted">6 transaksi terakhir</div></div><button class="btn btn-ghost btn-sm" data-act="tab" data-tab="pesanan">Lihat semua</button></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Kode</th><th>Pelanggan</th><th>Jadwal</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>' +
        recent.map((o) => '<tr>' +
          '<td><b>' + o.code + '</b><span class="sub">' + fmtWhen(o.createdAt) + '</span></td>' +
          '<td>' + esc(o.customer.name) + '<span class="sub">' + esc(fmtPhone(o.customer.phone)) + '</span></td>' +
          '<td>' + fmtShort(o.deliverDate) + '<span class="sub">' + o.slot + '</span></td>' +
          '<td>' + rp(o.total) + '<span class="sub">' + (o.paid ? 'Lunas' : 'Belum bayar') + ' · ' + (PAYMENTS[o.payment] ? PAYMENTS[o.payment].short : 'COD') + '</span></td>' +
          '<td>' + statusPill(o.status) + '</td>' +
          '<td><button class="btn btn-ghost btn-sm" data-act="detail" data-code="' + o.code + '">Detail</button></td>' +
        '</tr>').join('') +
      '</tbody></table></div>' +
    '</div>';
}

function chart7() {
  const days = Array.from({ length: 7 }, (_, i) => addDaysISO(i - 6));
  const vals = days.map((d) => sumTotal(state.orders.filter((o) => o.deliverDate === d && o.status !== 'batal')));
  const max = Math.max.apply(null, vals.concat([1]));
  return '<div class="chart">' + days.map((d, i) => {
    const h = Math.round((vals[i] / max) * 100);
    return '<div class="bar" title="' + fmtShort(d) + ': ' + rp(vals[i]) + '"><b>' + (vals[i] ? Math.round(vals[i] / 1000) + 'k' : '') + '</b><i style="height:' + h + '%"></i><span>' + fmtShort(d, { weekday: 'short' }) + '</span></div>';
  }).join('') + '</div>';
}

function adminOrders() {
  return '<div class="toolbar">' +
      '<button class="btn btn-primary btn-sm" data-act="new-order">+ Buat pesanan</button>' +
      '<input id="adminSearch" placeholder="Cari kode, nama, atau nomor…" value="' + esc(adminFilter.q) + '" autocomplete="off">' +
      '<select id="adminStatusFilter">' +
        '<option value="">Semua status</option>' +
        Object.keys(STATUS).map((k) => '<option value="' + k + '"' + (adminFilter.status === k ? ' selected' : '') + '>' + STATUS[k].label + '</option>').join('') +
      '</select>' +
      '<span class="small muted" id="ordersCount">' + filteredOrders().length + ' pesanan</span>' +
    '</div>' +
    '<div id="ordersBox">' + ordersTableHtml() + '</div>';
}

function filteredOrders() {
  const q = adminFilter.q.trim().toLowerCase();
  return state.orders
    .filter((o) => !adminFilter.status || o.status === adminFilter.status)
    .filter((o) => !q || (o.code + ' ' + o.customer.name + ' ' + o.customer.phone + ' ' + o.customer.address).toLowerCase().includes(q))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function ordersTableHtml() {
  const list = filteredOrders();
  if (!list.length) return '<div class="empty">Tidak ada pesanan yang cocok.</div>';
  return '<div class="table-wrap"><table><thead><tr>' +
      '<th>Kode</th><th>Pelanggan</th><th>Pesanan</th><th>Jadwal</th><th>Total</th><th>Status</th><th>Aksi</th>' +
    '</tr></thead><tbody>' +
    list.map((o) => {
      const next = NEXT_STATUS[o.status];
      return '<tr>' +
        '<td><b>' + o.code + '</b><span class="sub">' + fmtWhen(o.createdAt) + '</span></td>' +
        '<td>' + esc(o.customer.name) + '<span class="sub">' + esc(fmtPhone(o.customer.phone)) + '</span></td>' +
        '<td>' + o.items.map((i) => i.qty + '× ' + esc(i.name)).join('<br>') + '<span class="sub">' + (o.method === 'antar' ? 'Antar' : 'Ambil di depot') + '</span></td>' +
        '<td>' + fmtShort(o.deliverDate) + '<span class="sub">' + o.slot + '</span></td>' +
        '<td>' + rp(o.total) + '<span class="sub">' + (PAYMENTS[o.payment] ? PAYMENTS[o.payment].short : 'COD') + ' · ' + (o.paid ? '<span class="pay-ok">Lunas</span>' : '<span class="pay-no">Belum bayar</span>') + '</span></td>' +
        '<td>' + statusPill(o.status) + '</td>' +
        '<td style="white-space:nowrap">' +
          '<button class="btn btn-ghost btn-sm" data-act="detail" data-code="' + o.code + '">Detail</button> ' +
          (next ? '<button class="btn btn-primary btn-sm" data-act="status" data-code="' + o.code + '" data-status="' + next + '">' + STATUS[next].label + '</button>' : '') +
        '</td>' +
      '</tr>';
    }).join('') +
    '</tbody></table></div>';
}

function courierList() {
  const list = Array.isArray(state.settings.couriers) ? state.settings.couriers : [];
  const out = [];
  list.forEach((raw) => {
    const name = String(raw || '').trim();
    if (name && !out.some((x) => x.toLowerCase() === name.toLowerCase())) out.push(name);
  });
  return out;
}

function courierOptions(current) {
  const list = courierList();
  const name = String(current || '').trim();
  if (name && !list.some((x) => x === name)) list.unshift(name);
  return [''].concat(list);
}

function courierChipsHtml() {
  const list = courierList();
  if (!list.length) return '<span class="small muted">Belum ada kurir. Tambahkan nama di bawah.</span>';
  return list.map((name) =>
    '<span class="pill-soft" style="margin:0 6px 6px 0;display:inline-flex;align-items:center;gap:4px">' + esc(name) +
      '<button type="button" data-act="del-courier" data-name="' + esc(name) + '" aria-label="Hapus kurir ' + esc(name) + '" style="background:none;border:0;color:inherit;cursor:pointer;font-size:14px;line-height:1;padding:0 2px">✕</button>' +
    '</span>').join('');
}

function ensureSettings() {
  state.settings = state.settings || {};
  const defaults = seedState().settings;
  Object.keys(defaults).forEach((k) => {
    if (state.settings[k] == null) state.settings[k] = defaults[k];
  });
}

function adminDelivery() {
  const list = todayOrders().filter((o) => o.status !== 'selesai').sort((a, b) => a.slot.localeCompare(b.slot));
  if (!list.length) return '<div class="card">' + emptyState('Tidak ada pengiriman tersisa', 'Semua pesanan hari ini sudah selesai.', '') + '</div>';
  return '<div class="stack">' + SLOTS.map((slot) => {
    const rows = list.filter((o) => o.slot === slot);
    if (!rows.length) return '';
    return '<div class="card"><div class="between" style="margin-bottom:6px"><h3 style="font-size:15px;margin:0">Slot ' + slot + '</h3><span class="pill n-diantar">' + rows.length + ' pesanan</span></div>' +
      rows.map((o) => '<div class="list-row">' +
        '<div><b>' + o.code + '</b> · ' + esc(o.customer.name) + '<div class="small muted">' + esc(o.customer.address) + '</div>' +
          '<div class="small muted">' + o.items.map((i) => i.qty + '× ' + esc(i.name)).join(', ') + '</div></div>' +
        '<div class="row-actions">' +
          '<select id="courier-' + o.code + '" style="max-width:150px">' +
            courierOptions(o.courier).map((c) => '<option value="' + esc(c) + '"' + (o.courier === c ? ' selected' : '') + '>' + (c || 'Pilih kurir') + '</option>').join('') +
          '</select>' +
          (o.status === 'baru' ? '<button class="btn btn-ghost btn-sm" data-act="status" data-code="' + o.code + '" data-status="diproses">Proses</button>' : '') +
          (o.status !== 'selesai' ? '<button class="btn btn-primary btn-sm" data-act="status" data-code="' + o.code + '" data-status="selesai">Selesai</button>' : '') +
        '</div>' +
      '</div>').join('') +
    '</div>';
  }).join('') + '</div>';
}

function adminStock() {
  const rows = [
    ['galonSiap', 'Galon siap jual', 'galon'],
    ['galonKosong', 'Galon kosong (ditukar)', 'galon'],
    ['tutup', 'Tutup & segel', 'pcs'],
    ['botol5', 'Botol 5 L siap isi', 'botol']
  ];
  return '<div class="grid grid-2">' + rows.map(([key, label, unit]) => {
    const n = state.stock[key];
    const min = state.minStock[key];
    const low = n <= min;
    return '<div class="card stock-card">' +
      '<div><b>' + label + '</b><div class="num' + (low ? ' low' : '') + '">' + n + '</div><div class="unit">' + unit + ' · minimum ' + min + (low ? ' · <b style="color:var(--danger)">perlu restock</b>' : '') + '</div></div>' +
      '<div class="row-actions">' +
        '<button class="btn btn-ghost btn-sm" data-act="stock" data-key="' + key + '" data-delta="-5">−5</button>' +
        '<button class="btn btn-ghost btn-sm" data-act="stock" data-key="' + key + '" data-delta="5">+5</button>' +
      '</div>' +
    '</div>';
  }).join('') + '</div>' +
  '<div class="note" style="margin-top:16px">Stok galon siap jual berkurang otomatis setiap ada pesanan baru, dan tutup/segel ikut berkurang jika dipesan.</div>';
}

function customersData() {
  const map = new Map();
  state.orders.filter((o) => o.status !== 'batal').forEach((o) => {
    const key = o.customer.phone;
    if (!map.has(key)) {
      map.set(key, { name: o.customer.name, phone: key, address: o.customer.address, count: 0, galon: 0, total: 0, unpaid: 0, unpaidCount: 0, last: o.deliverDate });
    }
    const c = map.get(key);
    c.count += 1;
    c.galon += o.items.reduce((s, i) => s + (i.id === 'isi19' ? i.qty : 0), 0);
    c.total += o.total;
    if (!o.paid) { c.unpaid += o.total; c.unpaidCount += 1; }
    if (o.deliverDate > c.last) { c.last = o.deliverDate; c.name = o.customer.name; c.address = o.customer.address; }
  });
  return Array.from(map.values()).map((c) => {
    const idle = daysBetween(c.last, todayISO());
    return { ...c, idle, pasif: idle > 21 };
  }).sort((a, b) => b.total - a.total);
}

function adminCustomers() {
  const list = customersData();
  return '<div class="toolbar"><span class="small muted">' + list.length + ' pelanggan · ' + list.filter((c) => c.pasif).length + ' sudah lama tidak memesan</span></div>' +
    '<div class="table-wrap"><table><thead><tr><th>Pelanggan</th><th>Pesanan</th><th>Galon</th><th>Total belanja</th><th>Piutang</th><th>Terakhir</th><th>Status</th><th></th></tr></thead><tbody>' +
    list.map((c) => '<tr>' +
      '<td><b>' + esc(c.name) + '</b><span class="sub">' + esc(fmtPhone(c.phone)) + '</span></td>' +
      '<td>' + c.count + '</td>' +
      '<td>' + c.galon + '</td>' +
      '<td>' + rp(c.total) + '</td>' +
      '<td>' + (c.unpaid ? '<span class="pay-no">' + rp(c.unpaid) + '</span><span class="sub">' + c.unpaidCount + ' pesanan</span>' : '<span class="pay-ok">Lunas</span>') + '</td>' +
      '<td>' + fmtShort(c.last) + '<span class="sub">' + c.idle + ' hari lalu</span></td>' +
      '<td>' + (c.pasif ? '<span class="pill n-diproses">Perlu dihubungi</span>' : '<span class="pill n-selesai">Aktif</span>') + '</td>' +
      '<td style="white-space:nowrap">' +
        '<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="' + waLink(c.phone, 'Halo ' + c.name + ', ini Zeus Water. Sudah ' + c.idle + ' hari sejak isi ulang terakhir. Mau kami antar galon lagi? Balas pesan ini ya.') + '">Ingatkan</a>' +
        (c.unpaid ? ' <a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="' + waLink(c.phone, 'Halo ' + c.name + ', ini Zeus Water. Total tagihan yang belum dibayar ' + rp(c.unpaid) + ' dari ' + c.unpaidCount + ' pesanan. Bisa dibayar saat antar berikutnya atau transfer/QRIS. Terima kasih.') + '">Tagih</a>' : '') +
      '</td>' +
    '</tr>').join('') +
    '</tbody></table></div>';
}

function adminReport() {
  const days = Array.from({ length: 7 }, (_, i) => addDaysISO(i - 6));
  const rows = days.map((d) => {
    const list = state.orders.filter((o) => o.deliverDate === d && o.status !== 'batal');
    return { d, count: list.length, galon: sumGalon(list), omzet: sumTotal(list), laba: sumProfit(list) };
  }).reverse();
  const tot = rows.reduce((a, r) => ({ count: a.count + r.count, galon: a.galon + r.galon, omzet: a.omzet + r.omzet, laba: a.laba + r.laba }), { count: 0, galon: 0, omzet: 0, laba: 0 });
  return '<div class="row" style="justify-content:flex-end;margin-bottom:12px"><button class="btn btn-outline btn-sm" data-act="export-csv">Unduh CSV</button></div>' +
    '<div class="stats">' +
      statCard('Pesanan 7 hari', tot.count, '') +
      statCard('Galon 7 hari', tot.galon, '') +
      statCard('Omzet 7 hari', rp(tot.omzet), '') +
      statCard('Laba kotor', rp(tot.laba), 'estimasi, sebelum biaya operasional') +
    '</div>' +
    '<div class="card" style="margin-bottom:16px">' + chart7() + '</div>' +
    '<div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Pesanan</th><th>Galon</th><th>Omzet</th><th>Laba kotor</th></tr></thead><tbody>' +
      rows.map((r) => '<tr><td>' + fmtDate(r.d, { weekday: 'long', day: 'numeric', month: 'short' }) + '</td><td>' + r.count + '</td><td>' + r.galon + '</td><td>' + rp(r.omzet) + '</td><td>' + rp(r.laba) + '</td></tr>').join('') +
    '</tbody></table></div>' +
    '<div class="note" style="margin-top:14px">Laba kotor = harga jual − modal per produk (galon Rp3.000, tutup Rp300, botol Rp1.800). Belum dikurangi listrik, sewa, dan upah kurir.</div>';
}

function exportReportCSV() {
  const days = Array.from({ length: 7 }, (_, i) => addDaysISO(i - 6));
  const rows = [['Tanggal', 'Pesanan', 'Galon', 'Omzet', 'Laba kotor']];
  days.forEach((d) => {
    const list = state.orders.filter((o) => o.deliverDate === d && o.status !== 'batal');
    rows.push([d, list.length, sumGalon(list), sumTotal(list), sumProfit(list)]);
  });
  const csv = '\ufeff' + rows.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(';')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'laporan-zeus-water-' + todayISO() + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Laporan CSV diunduh');
}

function adminSettings() {
  const s = state.settings;
  const usingDefaultPin = DB.on && DB.ready
    ? adminDefaultPin
    : (!s.pinHash || s.pinHash === DEFAULT_PIN_HASH || s.pinHash === 'plain:1234' || s.pin === '1234');
  const pinWarning = usingDefaultPin
    ? '<div class="note note-bad">PIN masih default (1234). Ganti PIN sebelum website dipakai.</div>'
    : '';
  return '<form id="form-settings" class="card" style="max-width:640px">' +
    '<span class="kicker">Konfigurasi</span>' +
    pinWarning +
    '<h3 style="font-size:17px">Pengaturan depot</h3>' +
    '<div class="form-row">' +
      zoneList().map((z) => '<div class="field"><label for="set-zone-' + z.id + '">Ongkir ' + esc(z.label) + ' (Rp)</label><input id="set-zone-' + z.id + '" name="zone_' + z.id + '" type="number" min="0" value="' + z.fee + '"></div>').join('') +
    '</div>' +
    '<div class="field"><label for="set-free">Gratis ongkir mulai (Rp)</label><input id="set-free" name="freeMin" type="number" min="0" value="' + s.freeMin + '"><span class="hint">Berlaku untuk semua zona, seperti gratis ongkir marketplace.</span></div>' +
    '<div class="form-row">' +
      '<div class="field"><label for="set-wa">Nomor WhatsApp depot</label><input id="set-wa" name="waNumber" value="' + esc(s.waNumber) + '"></div>' +
      '<div class="field"><label for="set-pin">PIN admin baru</label><input id="set-pin" name="pin" type="password" inputmode="numeric" placeholder="Kosongkan jika tidak diubah" autocomplete="new-password"><span class="hint">Minimal 4 angka. Setelah disimpan, PIN tidak ditampilkan lagi.</span></div>' +
    '</div>' +
    '<div class="form-row">' +
      '<div class="field"><label for="set-buka">Jam buka</label><input id="set-buka" name="jamBuka" value="' + esc(s.jamBuka) + '"></div>' +
      '<div class="field"><label for="set-tutup">Jam tutup</label><input id="set-tutup" name="jamTutup" value="' + esc(s.jamTutup) + '"></div>' +
    '</div>' +
    '<div class="form-row">' +
      '<div class="field"><label for="set-depot">Alamat depot (titik awal peta)</label><input id="set-depot" name="depotAddress" value="' + esc(s.depotAddress) + '"><span class="hint">Dipakai di simulasi rute dan link Google Maps.</span></div>' +
      '<div class="field"><label for="set-ga">Google Analytics ID</label><input id="set-ga" name="gaId" value="' + esc(s.gaId) + '" placeholder="G-XXXXXXXXXX" autocomplete="off"><span class="hint">Opsional. Isi ID asli untuk melacak pengunjung (butuh internet).</span></div>' +
    '</div>' +
    '<div class="field">' +
      '<label>Daftar kurir</label>' +
      '<div id="courierChips" class="row" style="gap:0;flex-wrap:wrap">' + courierChipsHtml() + '</div>' +
      '<div class="row" style="margin-top:8px">' +
        '<input id="newCourier" placeholder="Nama kurir baru" maxlength="20" style="max-width:220px" autocomplete="off">' +
        '<button class="btn btn-outline btn-sm" type="button" data-act="add-courier">Tambah kurir</button>' +
      '</div>' +
      '<span class="hint">Nama ini muncul di pilihan kurir pada tab Pengiriman.</span>' +
    '</div>' +
    '<div class="note" style="margin-bottom:16px">' + ic('lock', 16) + ' <b>Gateway pembayaran:</b> <span data-gw-status>Memeriksa gateway…</span><br><span class="small muted">API key SUIPAY disimpan di <b>suipay.config.json</b> pada server — jangan pernah menaruhnya di kode frontend.</span><br><span class="small muted" data-db-status>Memeriksa database…</span></div>' +
    '<div class="row">' +
      '<button class="btn btn-primary" type="submit">Simpan pengaturan</button>' +
      '<button class="btn btn-outline" type="button" data-act="seed-demo">Isi data contoh</button>' +
      '<button class="btn btn-danger" type="button" data-act="clear-data">Kosongkan data</button>' +
    '</div>' +
    '<p class="hint" style="margin-top:14px">Data tersimpan di database server (SQLite, file <b>zeuswater.db</b>). "Isi data contoh" hanya untuk presentasi; "Kosongkan data" menghapus semua pesanan untuk mulai produksi.</p>' +
  '</form>';
}

/* ---------------- pesanan manual (walk-in / telepon) ---------------- */
function openNewOrderModal() {
  const zones = zoneList();
  $('#modalRoot').innerHTML = '<div class="modal" data-act="close-modal"><div class="modal-card" data-stop="1">' +
    '<div class="modal-head"><div><h3>Buat pesanan manual</h3><div class="small muted">Untuk pelanggan datang langsung atau pesan lewat telepon/WhatsApp.</div></div>' +
      '<button class="icon-btn" data-act="close-modal" aria-label="Tutup">✕</button></div>' +
    '<form id="form-manual-order">' +
      '<div class="form-row">' +
        '<div class="field"><label for="mo-name">Nama pelanggan</label><input id="mo-name" name="name" required placeholder="Nama pelanggan"></div>' +
        '<div class="field"><label for="mo-phone">Nomor WhatsApp</label><input id="mo-phone" name="phone" required placeholder="0812xxxxxxx" inputmode="tel"></div>' +
      '</div>' +
      '<div class="field"><label for="mo-address">Alamat antar</label><input id="mo-address" name="address" placeholder="Kosongkan jika ambil di depot"></div>' +
      '<div class="form-row">' +
        '<div class="field"><label>Metode</label><div class="opt-row"><label class="opt"><input type="radio" name="method" value="antar" checked> Antar</label><label class="opt"><input type="radio" name="method" value="ambil"> Ambil di depot</label></div></div>' +
        '<div class="field"><label for="mo-payment">Pembayaran</label><select id="mo-payment" name="payment">' + Object.keys(PAYMENTS).map((k) => '<option value="' + k + '">' + PAYMENTS[k].label + '</option>').join('') + '</select></div>' +
      '</div>' +
      '<div class="form-row">' +
        '<div class="field"><label for="mo-zone">Zona antar</label><select id="mo-zone" name="zone">' + zones.map((z) => '<option value="' + z.id + '">' + esc(z.label) + ' · ' + rp(z.fee) + '</option>').join('') + '</select></div>' +
        '<div class="field"><label for="mo-status">Status</label><select id="mo-status" name="status">' + Object.keys(STATUS).map((k) => '<option value="' + k + '"' + (k === 'selesai' ? ' selected' : '') + '>' + STATUS[k].label + '</option>').join('') + '</select></div>' +
      '</div>' +
      '<div class="form-row">' +
        '<div class="field"><label for="mo-date">Tanggal</label><input id="mo-date" type="date" name="date" value="' + todayISO() + '"></div>' +
        '<div class="field"><label for="mo-slot">Slot antar</label><select id="mo-slot" name="slot">' + SLOTS.map((x) => '<option>' + x + '</option>').join('') + '</select></div>' +
      '</div>' +
      '<div class="field"><label>Produk &amp; jumlah</label>' +
        state.products.filter((p) => p.active).map((p) => '<div class="between" style="padding:6px 0;border-bottom:1px solid var(--line)"><span>' + esc(p.name) + ' · ' + rp(p.price) + '</span><input type="number" name="qty_' + p.id + '" min="0" value="0" style="max-width:90px" aria-label="Jumlah ' + esc(p.name) + '"></div>').join('') +
      '</div>' +
      '<div class="field"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="paid"> Sudah dibayar (lunas)</label></div>' +
      '<div class="field"><label for="mo-note">Catatan</label><input id="mo-note" name="note" placeholder="Opsional"></div>' +
      '<div class="row"><button class="btn btn-primary" type="submit">Simpan pesanan</button><button class="btn btn-ghost" type="button" data-act="close-modal">Batal</button></div>' +
    '</form>' +
  '</div></div>';
}

async function createManualOrder(form) {
  const data = new FormData(form);
  const method = String(data.get('method') || 'antar');
  const name = String(data.get('name') || '').trim();
  const phone = normalizePhone(data.get('phone'));
  const address = String(data.get('address') || '').trim();
  const date = String(data.get('date') || todayISO());
  const slot = String(data.get('slot') || SLOTS[0]);
  const payment = String(data.get('payment') || 'cod');
  const status = String(data.get('status') || 'selesai');
  const note = String(data.get('note') || '').trim();
  const items = state.products.filter((p) => p.active).map((p) => {
    const qty = Math.max(0, Number(data.get('qty_' + p.id)) || 0);
    return qty ? { id: p.id, name: p.name, price: p.price, modal: p.modal, qty } : null;
  }).filter(Boolean);

  if (name.length < 2) { toast('Nama pelanggan minimal 2 karakter.'); return; }
  if (!/^62\d{8,14}$/.test(phone)) { toast('Nomor WhatsApp tidak valid. Contoh: 081234567890.'); return; }
  if (method === 'antar' && address.length < 8) { toast('Alamat minimal 8 karakter untuk pesanan antar.'); return; }
  if (!items.length) { toast('Isi minimal 1 produk.'); return; }
  if (method === 'antar' && date < todayISO()) { toast('Tanggal tidak boleh lewat.'); return; }

  const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0);
  const zones = zoneList();
  const zone = zones.find((z) => z.id === data.get('zone')) || zones[0];
  const ongkir = method === 'ambil' ? 0 : (subtotal >= state.settings.freeMin ? 0 : (Number(zone.fee) || 0));
  const total = subtotal + ongkir;
  const paid = data.get('paid') != null;
  const code = await nextOrderCode();

  const order = {
    code,
    createdAt: nowLocalISO(),
    deliverDate: date,
    slot,
    method,
    payment,
    status: STATUS[status] ? status : 'selesai',
    paid,
    paidAt: paid ? nowLocalISO() : '',
    paymentRef: '',
    pay: null,
    payExpiresAt: 0,
    courier: '',
    note,
    source: 'manual',
    customer: { name, phone, address: method === 'antar' ? address : 'Ambil di depot' },
    items,
    subtotal,
    zone: { id: zone.id, label: zone.label },
    ongkir,
    discount: 0,
    total
  };

  state.orders.unshift(order);
  items.forEach((i) => {
    if (i.id === 'isi19') state.stock.galonSiap = Math.max(0, state.stock.galonSiap - i.qty);
    if (i.id === 'tutup') state.stock.tutup = Math.max(0, state.stock.tutup - i.qty);
  });
  save();
  closeModal();
  adminTab = 'pesanan';
  render();
  toast('Pesanan ' + code + ' dibuat.');
}

/* ---------------- modal detail pesanan ---------------- */
function openOrderModal(code) {
  const o = state.orders.find((x) => x.code === code);
  if (!o) return;
  modalOrderCode = code;
  const next = NEXT_STATUS[o.status];
  const text = 'Halo ' + o.customer.name + ', ini Zeus Water. Pesanan ' + o.code + ' (' + o.items.map((i) => i.qty + '× ' + i.name).join(', ') + ') dijadwalkan ' + fmtDate(o.deliverDate) + ' pukul ' + o.slot + '. Total ' + rp(o.total) + '.';
  $('#modalRoot').innerHTML = '<div class="modal" data-act="close-modal"><div class="modal-card" data-stop="1">' +
    '<div class="modal-head"><div><h3>' + o.code + '</h3><div class="small muted">' + fmtWhen(o.createdAt) + ' · ' + (o.method === 'antar' ? 'Antar ke rumah' : 'Ambil di depot') + '</div></div>' +
      '<button class="icon-btn" data-act="close-modal" aria-label="Tutup">✕</button></div>' +
    '<div style="margin-bottom:14px">' + statusPill(o.status) + ' ' + (o.paid ? '<span class="pay-ok">· Lunas</span>' : '<span class="pay-no">· Belum dibayar</span>') + '</div>' +
    '<dl class="kv" style="margin-bottom:16px">' +
      '<dt>Pelanggan</dt><dd>' + esc(o.customer.name) + '</dd>' +
      '<dt>WhatsApp</dt><dd>' + esc(fmtPhone(o.customer.phone)) + '</dd>' +
      (o.method === 'antar' ? '<dt>Alamat</dt><dd>' + esc(o.customer.address) + '</dd>' : '') +
      '<dt>Jadwal</dt><dd>' + fmtDate(o.deliverDate) + ' · ' + o.slot + '</dd>' +
      '<dt>Kurir</dt><dd>' + (esc(o.courier) || '—') + '</dd>' +
      '<dt>Pembayaran</dt><dd>' + payLabel(o) + ' · ' + (o.paid ? 'Lunas' : 'Belum dibayar') + '</dd>' +
      (o.paymentRef ? '<dt>Ref bayar</dt><dd>' + esc(o.paymentRef) + '</dd>' : '') +
      (o.paidAt ? '<dt>Dibayar</dt><dd>' + fmtWhen(o.paidAt) + '</dd>' : '') +
      (o.note ? '<dt>Catatan</dt><dd>' + esc(o.note) + '</dd>' : '') +
    '</dl>' +
    '<div style="border-top:1px solid var(--line);padding-top:12px;margin-bottom:14px">' +
      o.items.map((i) => '<div class="line"><span>' + esc(i.name) + ' × ' + i.qty + '</span><span>' + rp(i.price * i.qty) + '</span></div>').join('') +
      '<div class="line"><span class="muted">Ongkir' + (o.zone ? ' · ' + esc(o.zone.label) : '') + '</span><span>' + (o.ongkir ? rp(o.ongkir) : 'Gratis') + '</span></div>' +
      (o.discount ? '<div class="line"><span class="muted">Diskon</span><span>−' + rp(o.discount) + '</span></div>' : '') +
      '<div class="line total"><span>Total</span><span>' + rp(o.total) + '</span></div>' +
    '</div>' +
    '<div class="row">' +
      (next ? '<button class="btn btn-primary btn-sm" data-act="status" data-code="' + o.code + '" data-status="' + next + '">Tandai ' + STATUS[next].label + '</button>' : '') +
      (o.status !== 'batal' ? '<button class="btn btn-danger btn-sm" data-act="status" data-code="' + o.code + '" data-status="batal">Batalkan</button>' : '') +
      '<button class="btn btn-ghost btn-sm" data-act="paid" data-code="' + o.code + '">' + (o.paid ? 'Tandai belum bayar' : 'Tandai lunas') + '</button>' +
      '<a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="' + waLink(o.customer.phone, text) + '">Chat pelanggan</a>' +
    '</div>' +
  '</div></div>';
}
function closeModal() {
  modalOrderCode = null;
  $('#modalRoot').innerHTML = '';
}

/* ---------------- halaman: kurir ---------------- */
function renderCourier() {
  const list = todayOrders().filter((o) => o.status !== 'selesai').sort((a, b) => a.slot.localeCompare(b.slot));
  return '<div class="container" style="max-width:800px">' +
    '<div class="page-head reveal"><span class="kicker">Mode kurir</span><h1>Antar hari ini</h1><p class="muted">' + fmtDate(todayISO(), { weekday: 'long', day: 'numeric', month: 'long' }) + ' · ' + list.length + ' titik antar tersisa.</p></div>' +
    (list.length ? '<div class="stack">' + list.map((o) => '<div class="card">' +
      '<div class="between" style="margin-bottom:8px"><b>' + o.code + '</b>' + statusPill(o.status) + '</div>' +
      '<div><b style="font-size:15px">' + esc(o.customer.name) + '</b><div class="small muted">' + esc(o.customer.address) + '</div></div>' +
      '<div class="small" style="margin-top:8px">' + o.items.map((i) => i.qty + '× ' + esc(i.name)).join(', ') + ' · Slot ' + o.slot + '</div>' +
      (o.note ? '<div class="note" style="margin-top:10px">' + esc(o.note) + '</div>' : '') +
      '<div class="row" style="margin-top:14px">' +
        '<a class="btn btn-outline btn-sm" href="tel:' + esc(o.customer.phone) + '">Telepon</a>' +
        '<a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="' + waLink(o.customer.phone, 'Halo ' + o.customer.name + ', saya kurir Zeus Water. Pesanan ' + o.code + ' sedang menuju lokasi.') + '">WhatsApp</a>' +
        (o.status === 'baru' ? '<button class="btn btn-ghost btn-sm" data-act="status" data-code="' + o.code + '" data-status="diproses">Mulai proses</button>' : '') +
        '<button class="btn btn-primary btn-sm" data-act="status" data-code="' + o.code + '" data-status="selesai">Selesai antar</button>' +
      '</div>' +
    '</div>').join('') + '</div>'
    : '<div class="card">' + emptyState('Tidak ada antar tersisa', 'Semua pesanan hari ini sudah selesai.', '<a class="btn btn-primary" href="#/admin">Buka panel admin</a>') + '</div>') +
  '</div>';
}

/* ---------------- drawer keranjang ---------------- */
function renderDrawer() {
  const body = $('#drawerBody');
  if (!body) return;
  const t = cartDetail();
  if (!t.items.length) {
    body.innerHTML = '<div class="empty">Keranjang masih kosong.<br><a class="btn btn-primary btn-sm" href="#/produk" data-act="close-cart" style="margin-top:12px">Lihat produk</a></div>';
    return;
  }
  body.innerHTML =
    '<div>' + t.items.map((i) => orderItemRow(i, 'drawer')).join('') + '</div>' +
    '<div class="foot">' +
      '<div class="line"><span class="muted">Subtotal</span><span>' + rp(t.subtotal) + '</span></div>' +
      '<p class="hint" style="margin:2px 0 12px">Ongkir dihitung di halaman pemesanan.</p>' +
      '<a class="btn btn-primary btn-block" href="#/pesan" data-act="close-cart">Lanjut ke pemesanan</a>' +
      '<button class="btn btn-ghost btn-block btn-sm" data-act="clear-cart" style="margin-top:8px">Kosongkan keranjang</button>' +
    '</div>';
}

function openCart() {
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#overlay').classList.add('show');
}
function closeCart() {
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#overlay').classList.remove('show');
}

/* ---------------- aksi & form ---------------- */
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function showFormErrors(list) {
  const html = '<div class="note note-bad" style="margin-bottom:14px"><b>Periksa kembali:</b><ul style="margin:6px 0 0;padding-left:18px">' +
    list.map((e) => '<li>' + esc(e) + '</li>').join('') + '</ul></div>';
  if ($('#formErrors')) $('#formErrors').innerHTML = html;
  const box = $('#formErrors') || $('#formErrorsBottom');
  if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function placeOrder(form) {
  if (form.dataset.busy === '1') return;
  const data = new FormData(form);
  const method = data.get('method') || 'antar';
  const name = String(data.get('name') || '').trim();
  const phone = normalizePhone(data.get('phone'));
  const address = String(data.get('address') || '').trim();
  const date = String(data.get('date') || '');
  const slot = String(data.get('slot') || SLOTS[1]);
  const payment = String(data.get('payment') || 'cod');
  const note = String(data.get('note') || '').trim();
  const t = totalsFor(method, String(data.get('zone') || ''));
  const errors = [];

  if (payment !== 'cod' && !GATEWAY.checked) {
    if (form.dataset.gwWait === '1') return;
    form.dataset.gwWait = '1';
    probeGateway().then(() => { delete form.dataset.gwWait; placeOrder(form); });
    return;
  }

  if (name.length < 2) errors.push('Nama penerima minimal 2 karakter.');
  if (!/^62\d{8,14}$/.test(phone)) errors.push('Nomor WhatsApp tidak valid. Contoh: 081234567890.');
  if (method === 'antar' && address.length < 8) errors.push('Alamat pengantaran minimal 8 karakter.');
  if (!date || date < todayISO()) errors.push('Tanggal antar tidak boleh tanggal yang sudah lewat.');
  if (!t.items.length) errors.push('Keranjang masih kosong.');
  if (payment !== 'cod' && GATEWAY.live && t.total < GATEWAY.minAmount) {
    errors.push('Minimum pembayaran online ' + rp(GATEWAY.minAmount) + '. Tambah pesanan atau pilih Tunai/COD.');
  }
  const galonQty = t.items.filter((i) => i.id === 'isi19').reduce((s, i) => s + i.qty, 0);
  if (galonQty > state.stock.galonSiap) errors.push('Stok galon siap jual tidak cukup (tersisa ' + state.stock.galonSiap + ' galon).');
  if (errors.length) { showFormErrors(errors); return; }

  form.dataset.busy = '1';
  if (DB.on && DB.ready) {
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name,
          phone: phone,
          method: method,
          address: address,
          date: date,
          slot: slot,
          payment: payment,
          note: note,
          zone: t.zone ? t.zone.id : '',
          voucher: orderVoucher ? orderVoucher.code : '',
          items: t.items.map((i) => ({ id: i.id, qty: i.qty }))
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
      const saved = data.order;
      state.orders.unshift(saved);
      saved.items.forEach((i) => {
        if (i.id === 'isi19') state.stock.galonSiap = Math.max(0, state.stock.galonSiap - i.qty);
        if (i.id === 'tutup') state.stock.tutup = Math.max(0, state.stock.tutup - i.qty);
      });
      state.cart = [];
      orderVoucher = null;
      delete form.dataset.busy;
      save();
      updateCartCount();
      renderDrawer();
      setTimeout(() => { pullState(true); }, 400);
      location.hash = payment === 'cod' ? '#/sukses/' + saved.code : '#/bayar/' + saved.code;
      return;
    } catch (err) {
      delete form.dataset.busy;
      showFormErrors(['Pesanan gagal disimpan: ' + (err && err.message ? err.message : 'coba lagi')]);
      return;
    }
  }
  const code = await nextOrderCode();
  if (!form.isConnected) { delete form.dataset.busy; return; }
  const order = {
    code,
    createdAt: nowLocalISO(),
    deliverDate: date,
    slot,
    method,
    payment,
    status: 'baru',
    paid: false,
    paidAt: '',
    paymentRef: '',
    pay: null,
    payExpiresAt: payment === 'cod' ? 0 : Date.now() + PAY_EXPIRE_MIN * 60000,
    courier: '',
    note,
    customer: { name, phone, address: method === 'antar' ? address : 'Ambil di depot' },
    items: t.items.map((i) => ({ id: i.id, name: i.name, price: i.price, modal: i.modal, qty: i.qty })),
    subtotal: t.subtotal,
    zone: t.zone ? { id: t.zone.id, label: t.zone.label } : null,
    ongkir: t.ongkir,
    discount: t.discount,
    total: t.total
  };
  state.orders.unshift(order);
  order.items.forEach((i) => {
    if (i.id === 'isi19') state.stock.galonSiap = Math.max(0, state.stock.galonSiap - i.qty);
    if (i.id === 'tutup') state.stock.tutup = Math.max(0, state.stock.tutup - i.qty);
  });
  state.cart = [];
  orderVoucher = null;
  delete form.dataset.busy;
  save();
  updateCartCount();
  renderDrawer();
  location.hash = payment === 'cod' ? '#/sukses/' + code : '#/bayar/' + code;
}

function setStatus(code, status) {
  const o = state.orders.find((x) => x.code === code);
  if (!o || !STATUS[status]) return;
  o.status = status;
  if (status === 'selesai') { o.paid = true; if (!o.paidAt) o.paidAt = nowLocalISO(); }
  save();
  closeModal();
  render();
  toast('Pesanan ' + code + ' → ' + STATUS[status].label);
}

function togglePaid(code) {
  const o = state.orders.find((x) => x.code === code);
  if (!o) return;
  o.paid = !o.paid;
  o.paidAt = o.paid ? nowLocalISO() : '';
  save();
  render();
  openOrderModal(code);
  toast(o.paid ? 'Ditandai lunas' : 'Ditandai belum bayar');
}

function repeatOrder(code) {
  const o = state.orders.find((x) => x.code === code);
  if (!o) return;
  state.cart = o.items
    .filter((i) => state.products.some((p) => p.id === i.id && p.active))
    .map((i) => ({ id: i.id, qty: i.qty }));
  save();
  updateCartCount();
  renderDrawer();
  location.hash = '#/pesan';
}

function applyVoucher() {
  const input = $('#voucherCode');
  if (!input) return;
  const code = input.value.trim().toUpperCase();
  if (!code) { orderVoucher = null; refreshOrderParts(); toast('Kode promo dikosongkan'); return; }
  const r = voucherDiscount(totalsFor(currentMethod()).subtotal, code);
  if (!r.voucher) { toast(r.reason); return; }
  orderVoucher = code;
  refreshOrderParts();
  toast('Promo ' + code + ' dipakai: hemat ' + rp(r.discount));
}

function copyText(value) {
  const text = String(value || '');
  const done = () => toast('Disalin: ' + text);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}
function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch (e) { toast('Gagal menyalin. Salin manual: ' + text); }
  document.body.removeChild(ta);
}

let payInterval = 0;
function stopPayTimer() {
  if (payInterval) { clearInterval(payInterval); payInterval = 0; }
}
function payTimerActive(o) {
  if (!o || o.paid || o.payment === 'cod') return false;
  if (GATEWAY.live) return Boolean(o.pay && o.pay.status === 'pending');
  return true;
}
function startPayTimer(code) {
  stopPayTimer();
  const o = state.orders.find((x) => x.code === code);
  if (!payTimerActive(o)) return;
  const totalMs = PAY_EXPIRE_MIN * 60000;
  if (!o.payExpiresAt) { o.payExpiresAt = Date.now() + totalMs; save(); }
  const tick = () => {
    const el = $('#payTimer');
    if (!el) { stopPayTimer(); return; }
    const left = Math.max(0, o.payExpiresAt - Date.now());
    const sec = Math.ceil(left / 1000);
    el.textContent = pad2(Math.floor(sec / 60)) + ':' + pad2(sec % 60);
    const bar = $('#payBar');
    if (bar) bar.style.width = ((left / totalMs) * 100).toFixed(1) + '%';
    if (left <= 0) {
      el.textContent = 'Kedaluwarsa';
      el.classList.add('expired');
      stopPayTimer();
      const ext = $('#payExtend');
      if (ext) ext.hidden = false;
      const btn = $('[data-act="pay-sim"],[data-act="gw-check"]');
      if (btn) { btn.disabled = true; btn.textContent = 'Waktu habis'; }
    }
  };
  tick();
  payInterval = setInterval(tick, 1000);
}

function extendPay(code) {
  if (GATEWAY.live) { renewGateway(code); return; }
  const o = state.orders.find((x) => x.code === code);
  if (!o) return;
  o.payExpiresAt = Date.now() + PAY_EXPIRE_MIN * 60000;
  save();
  render();
  toast('Waktu pembayaran diperpanjang 15 menit');
}

/* ---------------- alur gateway SUIPAY ---------------- */

function stopGatewayPoll() {
  if (gatewayPoll) { clearInterval(gatewayPoll); gatewayPoll = 0; }
}

function startGatewayPoll(code) {
  stopGatewayPoll();
  if (!GATEWAY.live) return;
  const o = state.orders.find((x) => x.code === code);
  if (!o || o.paid || !o.pay || o.pay.status !== 'pending') return;
  gatewayPoll = setInterval(() => { checkGateway(code, true); }, 5000);
}

function markGatewayPaid(o, ref) {
  o.paid = true;
  o.paidAt = nowLocalISO();
  o.paymentRef = ref || o.paymentRef || ('SUI-' + o.code);
  if (o.pay) o.pay.status = 'success';
  if (o.status === 'baru') o.status = 'diproses';
  save();
  stopPayTimer();
  stopGatewayPoll();
  toast('Pembayaran SUIPAY berhasil · pesanan sedang disiapkan');
  if (location.hash !== '#/sukses/' + o.code) location.hash = '#/sukses/' + o.code;
  else render();
}

async function checkGateway(code, silent) {
  const o = state.orders.find((x) => x.code === code);
  if (!o) return;
  const btn = $('[data-act="gw-check"]');
  if (btn && !silent) { btn.disabled = true; btn.textContent = 'Memeriksa status…'; }
  try {
    const res = await fetch('/api/suipay/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: o.code })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || 'Gagal cek status pembayaran.');
    o.pay = o.pay || { mode: 'live' };
    o.pay.status = data.status || 'pending';
    save();
    if (data.status === 'success') {
      markGatewayPaid(o, data.transactionId || o.pay.merchantOrderId);
      return;
    }
    if (data.status === 'failed') {
      stopGatewayPoll();
      render();
      toast('Pembayaran gagal atau kedaluwarsa. Silakan buat pembayaran baru.');
      return;
    }
    if (!silent) toast('Pembayaran masih menunggu. Selesaikan dulu di aplikasi pembayaranmu.');
  } catch (err) {
    if (!silent) toast(err && err.message ? err.message : 'Gagal cek status pembayaran.');
  } finally {
    if (btn && !silent && document.body.contains(btn)) {
      btn.disabled = false;
      btn.textContent = 'Cek status pembayaran';
    }
  }
}

async function createGatewayPayment(code) {
  const o = state.orders.find((x) => x.code === code);
  if (!o) return;
  if (o.total < GATEWAY.minAmount) {
    toast('Minimum pembayaran online ' + rp(GATEWAY.minAmount) + '. Pilih Tunai/COD.');
    return;
  }
  const btn = $('[data-act="gw-create"],[data-act="gw-renew"]');
  if (btn) { btn.disabled = true; btn.textContent = 'Membuat pembayaran…'; }
  const channelEl = $('#gwChannel');
  const channel = channelEl ? channelEl.value : '';
  try {
    const res = await fetch('/api/suipay/payin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: o.code,
        amount: Math.round(o.total),
        method: o.payment,
        channel,
        customer: { name: o.customer.name, phone: o.customer.phone },
        description: 'Zeus Water ' + o.code
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || 'Gagal membuat pembayaran SUIPAY.');
    o.pay = {
      mode: 'live',
      status: data.status || 'pending',
      qrisContent: data.qrisContent || '',
      paymentLink: data.paymentLink || '',
      transactionId: data.transactionId || '',
      merchantOrderId: data.merchantOrderId || '',
      channel: data.channel || channel,
      channelLabel: data.channelLabel || channel,
      createdAt: nowLocalISO()
    };
    o.paymentRef = data.merchantOrderId || data.transactionId || o.paymentRef;
    o.payExpiresAt = Date.now() + PAY_EXPIRE_MIN * 60000;
    save();
    render();
    startGatewayPoll(o.code);
    toast('Pembayaran dibuat. Selesaikan sebelum waktu habis.');
  } catch (err) {
    o.pay = {
      mode: 'live',
      status: 'error',
      error: err && err.message ? err.message : 'Gagal membuat pembayaran.',
      channel,
      channelLabel: channel
    };
    save();
    render();
    toast(o.pay.error);
  }
}

function renewGateway(code) {
  const o = state.orders.find((x) => x.code === code);
  if (!o) return;
  o.pay = null;
  o.payExpiresAt = Date.now() + PAY_EXPIRE_MIN * 60000;
  save();
  stopGatewayPoll();
  render();
  toast('Silakan buat pembayaran baru.');
}

function switchToQris(code) {
  const o = state.orders.find((x) => x.code === code);
  if (!o) return;
  o.payment = 'qris';
  o.pay = null;
  o.payExpiresAt = Date.now() + PAY_EXPIRE_MIN * 60000;
  save();
  stopGatewayPoll();
  render();
  toast('Metode pembayaran diganti ke QRIS');
}

function payNow(code) {
  if (GATEWAY.live) { checkGateway(code, false); return; }
  const o = state.orders.find((x) => x.code === code);
  if (!o) return;
  if (o.paid) { location.hash = '#/sukses/' + o.code; return; }
  if (o.status === 'batal') { toast('Pesanan sudah dibatalkan'); return; }
  const btn = $('[data-act="pay-sim"]');
  if (btn) { btn.disabled = true; btn.innerHTML = 'Memeriksa pembayaran…'; }
  setTimeout(() => {
    if (!location.hash.startsWith('#/bayar/' + code)) return;
    o.paid = true;
    o.paidAt = nowLocalISO();
    o.paymentRef = 'PAY-' + o.code.replace(/\D/g, '').slice(-7) + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    if (o.status === 'baru') o.status = 'diproses';
    save();
    stopPayTimer();
    toast('Pembayaran berhasil (simulasi) · pesanan sedang disiapkan');
    location.hash = '#/sukses/' + o.code;
  }, 950);
}

let gaLoaded = false;
function syncAnalytics() {
  const id = String(state.settings.gaId || '').trim();
  if (gaLoaded || !/^G-[A-Z0-9]{6,}$/.test(id)) return;
  gaLoaded = true;
  try {
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id);
    document.head.appendChild(s);
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', id, { anonymize_ip: true });
  } catch (e) {
    gaLoaded = false;
  }
}

async function hashPin(pin) {
  try {
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(pin)));
      return 'sha256:' + Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) { /* pakai fallback */ }
  return 'plain:' + String(pin);
}

async function adminLogin(form) {
  const pin = String(new FormData(form).get('pin') || '').trim();
  if (DB.on && DB.ready) {
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        toast(data.error || 'PIN salah.');
        form.reset();
        return;
      }
      adminAuthed = true;
      adminAuthedAt = Date.now();
      adminDefaultPin = Boolean(data.defaultPin);
      session.set(SESSION_KEY, '1');
      await pullState(true);
      render();
      toast('Selamat datang, admin');
      return;
    } catch (err) {
      toast('Server tidak merespons. Coba lagi.');
      return;
    }
  }
  const s = state.settings;
  let ok = false;
  if (s.pinHash) {
    ok = String(s.pinHash).startsWith('plain:')
      ? s.pinHash === 'plain:' + pin
      : s.pinHash === await hashPin(pin);
  } else {
    ok = pin === (s.pin || '1234');
  }
  if (ok) {
    if (!s.pinHash) { s.pinHash = await hashPin(pin); s.pin = ''; save(); }
    adminAuthed = true;
    adminAuthedAt = Date.now();
    session.set(SESSION_KEY, '1');
    render();
    toast('Selamat datang, admin');
  } else {
    toast('PIN salah.');
    form.reset();
  }
}

async function saveSettings(form) {
  const data = new FormData(form);
  const s = state.settings;
  const zones = zoneList();
  zones.forEach((z) => {
    const v = data.get('zone_' + z.id);
    if (v != null) z.fee = Math.max(0, Number(v) || 0);
  });
  s.ongkirZones = zones;
  s.ongkir = Number(zones[0].fee) || 0;
  s.freeMin = Math.max(0, Number(data.get('freeMin')) || 0);
  s.waNumber = String(data.get('waNumber') || s.waNumber).replace(/\D/g, '') || s.waNumber;
  const newPin = String(data.get('pin') || '').trim();
  if (newPin) {
    if (!/^\d{4,12}$/.test(newPin)) { toast('PIN 4–12 angka.'); return; }
    if (DB.on && DB.ready) {
      try {
        const res = await fetch('/api/admin/pin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: newPin })
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok || !out.ok) { toast(out.error || 'Gagal mengganti PIN.'); return; }
        adminDefaultPin = Boolean(out.defaultPin);
      } catch (e) {
        toast('Gagal mengganti PIN.');
        return;
      }
    } else {
      s.pinHash = await hashPin(newPin);
      s.pin = '';
    }
  }
  s.jamBuka = String(data.get('jamBuka') || s.jamBuka);
  s.jamTutup = String(data.get('jamTutup') || s.jamTutup);
  s.depotAddress = String(data.get('depotAddress') || s.depotAddress || 'Jl. Sam Ratulangi, Kelurahan Paupire, Kecamatan Ende Tengah, Kabupaten Ende, NTT').trim();
  s.gaId = String(data.get('gaId') || '').trim();
  save();
  gaLoaded = false;
  render();
  syncAnalytics();
  toast('Pengaturan disimpan');
}

/* ---------------- event listener ---------------- */
document.addEventListener('click', (e) => {
  const navLink = e.target.closest('.nav a');
  if (navLink) {
    $('#nav').classList.remove('open');
    const mb = $('.menu-btn');
    if (mb) mb.setAttribute('aria-expanded', 'false');
  }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  switch (act) {
    case 'menu':
      $('#nav').classList.toggle('open');
      el.setAttribute('aria-expanded', $('#nav').classList.contains('open') ? 'true' : 'false');
      break;
    case 'cart-open': openCart(); break;
    case 'close-cart': closeCart(); break;
    case 'add': addToCart(el.dataset.id, 1); break;
    case 'buy': addToCart(el.dataset.id, 1); closeCart(); location.hash = '#/pesan'; break;
    case 'inc': changeQty(el.dataset.id, 1, el.dataset.scope); break;
    case 'dec': changeQty(el.dataset.id, -1, el.dataset.scope); break;
    case 'clear-cart':
      state.cart = [];
      save();
      updateCartCount();
      renderDrawer();
      toast('Keranjang dikosongkan');
      break;
    case 'voucher': applyVoucher(); break;
    case 'pay-sim': payNow(el.dataset.code); break;
    case 'pay-extend': extendPay(el.dataset.code); break;
    case 'gw-create': createGatewayPayment(el.dataset.code); break;
    case 'gw-check': checkGateway(el.dataset.code, false); break;
    case 'gw-renew': renewGateway(el.dataset.code); break;
    case 'gw-switch-qris': switchToQris(el.dataset.code); break;
    case 'copy': copyText(el.dataset.copy); break;
    case 'detail': openOrderModal(el.dataset.code); break;
    case 'status': setStatus(el.dataset.code, el.dataset.status); break;
    case 'paid': togglePaid(el.dataset.code); break;
    case 'repeat': repeatOrder(el.dataset.code); break;
    case 'tab':
      adminTab = el.dataset.tab;
      render();
      break;
    case 'stock': {
      const key = el.dataset.key;
      const delta = Number(el.dataset.delta) || 0;
      state.stock[key] = Math.max(0, (state.stock[key] || 0) + delta);
      save();
      render();
      break;
    }
    case 'seed-demo':
      if (confirm('Isi data contoh? Pesanan yang ada akan diganti dengan data demo.')) resetDemoData(true);
      break;
    case 'clear-data':
      if (confirm('Kosongkan semua pesanan? Tindakan ini tidak bisa dibatalkan.')) resetDemoData(false);
      break;
    case 'export-csv': exportReportCSV(); break;
    case 'new-order': openNewOrderModal(); break;
    case 'add-courier': {
      const input = $('#newCourier');
      const name = String(input && input.value || '').trim().replace(/\s+/g, ' ');
      if (name.length < 2) { toast('Nama kurir minimal 2 huruf.'); break; }
      if (name.length > 20) { toast('Nama kurir maksimal 20 huruf.'); break; }
      const list = courierList();
      if (list.some((x) => x.toLowerCase() === name.toLowerCase())) { toast('Nama kurir sudah ada.'); break; }
      if (list.length >= 12) { toast('Maksimal 12 kurir.'); break; }
      state.settings.couriers = list.concat(name);
      save();
      if (input) input.value = '';
      const box = $('#courierChips');
      if (box) box.innerHTML = courierChipsHtml();
      toast('Kurir ' + name + ' ditambahkan');
      break;
    }
    case 'del-courier': {
      const name = String(el.dataset.name || '');
      if (!name) break;
      if (!confirm('Hapus kurir "' + name + '" dari daftar?')) break;
      state.settings.couriers = courierList().filter((x) => x !== name);
      save();
      const box = $('#courierChips');
      if (box) box.innerHTML = courierChipsHtml();
      toast('Kurir ' + name + ' dihapus');
      break;
    }
    case 'admin-logout':
      adminAuthed = false;
      session.set(SESSION_KEY, '');
      if (DB.on && DB.ready) fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
      render();
      break;
    case 'close-modal': {
      const c = e.target.closest('.modal-card');
      if (c && c.contains(e.target) && e.target !== el) break;
      closeModal();
      break;
    }
    default: break;
  }
});

document.addEventListener('submit', (e) => {
  const f = e.target;
  if (f.id === 'form-order') { e.preventDefault(); placeOrder(f); }
  else if (f.id === 'form-track') {
    e.preventDefault();
    const q = String(new FormData(f).get('q') || '').trim();
    if (!q) { toast('Isi kode pesanan atau nomor WhatsApp'); return; }
    const digits = q.replace(/\D/g, '');
    lastTrack = state.orders.filter((o) =>
      o.code.toLowerCase() === q.toLowerCase() ||
      (digits.length >= 8 && (o.customer.phone === normalizePhone(q) || o.customer.phone.endsWith(digits)))
    ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    render();
  }
  else if (f.id === 'form-account') {
    e.preventDefault();
    const phone = normalizePhone(new FormData(f).get('phone'));
    const orders = state.orders.filter((o) => o.customer.phone === phone).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (!orders.length) { lastAccount = { found: false }; render(); return; }
    const galon = orders.reduce((s, o) => s + o.items.reduce((a, i) => a + (i.id === 'isi19' ? i.qty : 0), 0), 0);
    lastAccount = { found: true, customer: orders[0].customer, orders, galon, count: orders.length };
    render();
  }
  else if (f.id === 'form-admin') { e.preventDefault(); adminLogin(f); }
  else if (f.id === 'form-settings') { e.preventDefault(); saveSettings(f); }
  else if (f.id === 'form-manual-order') { e.preventDefault(); createManualOrder(f); }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'adminSearch') {
    adminFilter.q = e.target.value;
    const box = $('#ordersBox');
    if (box) box.innerHTML = ordersTableHtml();
    const c = $('#ordersCount');
    if (c) c.textContent = filteredOrders().length + ' pesanan';
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'adminStatusFilter') {
    adminFilter.status = t.value;
    const box = $('#ordersBox');
    if (box) box.innerHTML = ordersTableHtml();
    const c = $('#ordersCount');
    if (c) c.textContent = filteredOrders().length + ' pesanan';
  }
  if (t.name === 'method' && location.hash.startsWith('#/pesan')) refreshOrderParts();
  if (t.name === 'zone' && location.hash.startsWith('#/pesan')) refreshOrderParts();
  if (t.name === 'payment' && location.hash.startsWith('#/pesan')) syncPayCta();
  if (t.id && t.id.indexOf('courier-') === 0) {
    const code = t.id.slice('courier-'.length);
    const o = state.orders.find((x) => x.code === code);
    if (o) { o.courier = t.value; save(); toast(t.value ? 'Kurir ' + t.value + ' ditugaskan' : 'Kurir dihapus'); }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target && e.target.id === 'newCourier') {
    e.preventDefault();
    const addBtn = $('[data-act="add-courier"]');
    if (addBtn) addBtn.click();
    return;
  }
  if (e.key === 'Escape') {
    closeCart();
    closeModal();
    $('#nav').classList.remove('open');
    const mb = $('.menu-btn');
    if (mb) mb.setAttribute('aria-expanded', 'false');
  }
});

/* ---------------- reveal, nav & fab ---------------- */
let revealObserver = null;
function initReveal() {
  const items = $$('.reveal');
  if (!('IntersectionObserver' in window)) {
    items.forEach((el) => el.classList.add('in'));
    return;
  }
  if (revealObserver) revealObserver.disconnect();
  revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });
  items.forEach((el) => revealObserver.observe(el));
}

function syncNav(page) {
  const current = page === 'home' ? '#/' : '#/' + page;
  $$('#nav a').forEach((a) => {
    const active = a.getAttribute('href') === current;
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function syncFab() {
  const fab = $('#waFab');
  if (fab) fab.href = waLink(state.settings.waNumber, 'Halo Zeus Water, saya mau pesan air galon.');
}

/* ---------------- router ---------------- */
function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const parts = raw.split('/');
  return { page: parts[0] || 'home', param: parts[1] || '' };
}

function render() {
  const { page, param } = parseRoute();
  const routes = {
    home: renderHome,
    produk: renderProducts,
    pesan: renderOrder,
    bayar: () => renderPayment(param),
    sukses: () => renderSuccess(param),
    lacak: renderTrack,
    akun: renderAccount,
    admin: renderAdmin,
    kurir: renderCourier
  };
  const view = $('#view');
  stopPayTimer();
  stopGatewayPoll();
  view.innerHTML = (routes[page] || renderNotFound)();
  document.title = PAGE_TITLES[page] || 'Zeus Water';
  document.body.classList.toggle('hide-fab', page === 'pesan' || page === 'bayar' || page === 'admin' || page === 'kurir');
  trackPageView(page);
  syncAnalytics();
  syncNav(page);
  syncFab();
  $('#nav').classList.remove('open');
  const menuBtn = $('.menu-btn');
  if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
  updateCartCount();
  renderDrawer();
  closeModal();
  initReveal();
  initMaps();
  updateGatewayLabels();
  updateDbStatus();
  if (page === 'bayar') { startPayTimer(param); startGatewayPoll(param); }
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function renderNotFound() {
  return '<div class="container">' + emptyState('Halaman tidak ditemukan', 'Tautan mungkin salah.', '<a class="btn btn-primary" href="#/">Ke beranda</a>') + '</div>';
}

window.addEventListener('hashchange', render);

const headerEl = $('.site-header');
window.addEventListener('scroll', () => {
  if (headerEl) headerEl.classList.toggle('scrolled', window.scrollY > 8);
}, { passive: true });

/* ---------------- start ---------------- */
const gwReturn = new URLSearchParams(location.search).get('paid');
if (gwReturn && !location.hash.startsWith('#/bayar/')) {
  history.replaceState(null, '', location.pathname + '#/bayar/' + encodeURIComponent(gwReturn));
}

save();
render();

initDb();

window.addEventListener('focus', () => { if (DB.ready) pullState(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && DB.ready) pullState();
});
window.addEventListener('online', () => {
  if (!DB.ready) return;
  DB.lastError = '';
  pushState(true);
});
window.addEventListener('pagehide', () => {
  if (!DB.on || !DB.ready) return;
  try {
    const body = JSON.stringify({ state: sharedState() });
    if (body.length < 60000) {
      fetch('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true
      });
    }
  } catch (e) { /* abaikan */ }
});

probeGateway().then(() => {
  updateGatewayLabels();
  const { page, param } = parseRoute();
  if (page === 'bayar') {
    render();
    startGatewayPoll(param);
    if (gwReturn === param) checkGateway(param, true);
  } else if (gwReturn) {
    checkGateway(gwReturn, true);
  }
});
