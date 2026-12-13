/**
 * ZEUS WATER — server lokal + proxy SUIPAY
 * ----------------------------------------
 * Node.js murni, tanpa dependency. Jalankan:  node server.mjs
 *
 * Kenapa perlu server?
 *   API key SUIPAY TIDAK BOLEH dipakai di kode frontend. Server ini
 *   menyimpan key, memanggil API SUIPAY, dan meneruskan hasilnya ke web.
 *
 * Konfigurasi (pilih salah satu):
 *   1. isi file suipay.config.json
 *   2. set environment variable SUIPAY_API_KEY / SUIPAY_WEBHOOK_SECRET
 *
 * Tanpa API key, website otomatis jalan di MODE DEMO (pembayaran simulasi).
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createHash, timingSafeEqual, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BASE_URL = 'https://api.suipay.space/api/merchant';
const MIN_AMOUNT = 10000;
const MAX_AMOUNT = 100000000;
const BODY_LIMIT = 1024 * 1024;

/* Jalan di Railway / platform lain yang memberi variabel PORT? */
const ON_CLOUD = Boolean(
  process.env.RAILWAY_ENVIRONMENT ||
  process.env.RAILWAY_ENVIRONMENT_ID ||
  process.env.RAILWAY_SERVICE_ID ||
  process.env.RAILWAY_PROJECT_ID ||
  process.env.RENDER ||
  process.env.FLY_APP_NAME
);

const BANKS = ['BCA', 'BRI', 'MANDIRI', 'BNI', 'BSI', 'PERMATA', 'CIMB', 'DANAMON', 'OCBC', 'HANA'];
const WALLETS = ['GOPAY', 'OVO', 'DANA', 'SHOPEEPAY', 'LINKAJA'];
const BANK_LABELS = {
  BCA: 'Bank BCA', BRI: 'Bank BRI', MANDIRI: 'Bank Mandiri', BNI: 'Bank BNI 46',
  BSI: 'BSI', PERMATA: 'Bank Permata', CIMB: 'Bank CIMB Niaga', DANAMON: 'Bank Danamon',
  OCBC: 'Bank OCBC NISP', HANA: 'Bank Hana',
  GOPAY: 'GoPay', OVO: 'OVO', DANA: 'DANA', SHOPEEPAY: 'ShopeePay', LINKAJA: 'LinkAja'
};

/* ---------------- konfigurasi ---------------- */

function loadConfig() {
  let file = {};
  const configPath = path.join(ROOT, 'suipay.config.json');
  if (existsSync(configPath)) {
    try {
      file = JSON.parse(readFileSync(configPath, 'utf8'));
    } catch (err) {
      console.warn('[config] suipay.config.json tidak bisa dibaca:', err.message);
    }
  }
  const pick = (envKey, fileKey, fallback = '') =>
    String(process.env[envKey] || file[fileKey] || fallback).trim();

  const apiKey = pick('SUIPAY_API_KEY', 'apiKey');
  const webhookSecret = pick('SUIPAY_WEBHOOK_SECRET', 'webhookSecret');
  const mock = process.env.SUIPAY_MOCK === '1';

  return {
    apiKey,
    webhookSecret,
    baseUrl: pick('SUIPAY_BASE_URL', 'baseUrl', DEFAULT_BASE_URL).replace(/\/+$/, ''),
    publicBaseUrl: pick('PUBLIC_BASE_URL', 'publicBaseUrl').replace(/\/+$/, ''),
    port: Number(process.env.PORT || file.port || 8080),
    host: String(
      process.env.HOST ||
      file.host ||
      (ON_CLOUD || process.env.PORT ? '0.0.0.0' : '127.0.0.1')
    ).trim(),
    mock,
    live: mock || /^sui-api-key_[A-Za-z0-9_-]{8,}$/.test(apiKey)
  };
}

const cfg = loadConfig();

/* ---------------- util ---------------- */

class HttpError extends Error {
  constructor(status, message, detail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new HttpError(413, 'Body request terlalu besar.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not object');
    }
    return parsed;
  } catch {
    throw new HttpError(400, 'Format JSON tidak valid.');
  }
}

function requestBase(req) {
  if (cfg.publicBaseUrl) return cfg.publicBaseUrl;
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0].trim();
  if (!/^[a-z0-9.\-:[\]]+$/i.test(host)) return 'http://127.0.0.1:' + cfg.port;
  return (proto === 'https' ? 'https' : 'http') + '://' + host;
}

function cleanOrderId(value) {
  const id = String(value || '').trim();
  if (!/^[A-Za-z0-9._-]{4,64}$/.test(id)) {
    throw new HttpError(400, 'order_id tidak valid (4–64 karakter: huruf, angka, titik, garis).');
  }
  return id;
}

function cleanAmount(value) {
  const amount = Math.round(Number(value));
  if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'Nominal tidak valid.');
  if (amount < MIN_AMOUNT) {
    throw new HttpError(400, 'Minimum pembayaran online SUIPAY adalah Rp' + MIN_AMOUNT.toLocaleString('id-ID') + '.');
  }
  if (amount > MAX_AMOUNT) throw new HttpError(400, 'Nominal terlalu besar.');
  return amount;
}

function resolveChannel(method, channel) {
  const m = String(method || '').trim().toLowerCase();
  const c = String(channel || '').trim().toUpperCase();

  if (m === 'qris' || m === 'id_qris') return { pay_method: 'ID_QRIS', bank_code: 'QRIS', label: 'QRIS' };
  if (m === 'va' || m === 'id_va') {
    const bank = BANKS.includes(c) ? c : 'BCA';
    return { pay_method: 'ID_VA', bank_code: bank, label: BANK_LABELS[bank] || bank };
  }
  if (m === 'ewallet' || m === 'id_ewallet') {
    const wallet = WALLETS.includes(c) ? c : 'DANA';
    return { pay_method: 'ID_' + wallet, bank_code: wallet, label: BANK_LABELS[wallet] || wallet };
  }
  const direct = m.replace(/^id_/, '').toUpperCase();
  if (WALLETS.includes(direct)) {
    return { pay_method: 'ID_' + direct, bank_code: direct, label: BANK_LABELS[direct] || direct };
  }
  if (m.startsWith('id_')) {
    return { pay_method: String(method).toUpperCase(), bank_code: c || '', label: String(method).toUpperCase() };
  }
  throw new HttpError(400, 'Metode pembayaran tidak dikenal.');
}

function normalizeStatus(data) {
  const s = String((data && data.transaction_status) || '').toLowerCase();
  if (['success', 'settlement', 'capture', 'paid', '2', '3'].includes(s)) return 'success';
  if (['failed', 'failure', 'expire', 'expired', 'cancel', 'cancelled', 'deny', '-1', '-2', '-3'].includes(s)) return 'failed';
  const os = String(data && data.order_status);
  if (os === '2' || os === '3') return 'success';
  if (['-1', '-2', '-3'].includes(os)) return 'failed';
  return 'pending';
}

function verifyWebhookSign(payload, secret) {
  if (!payload || typeof payload.sign !== 'string' || !payload.sign) return false;
  const line = Object.keys(payload)
    .filter((key) => key !== 'sign')
    .filter((key) => payload[key] !== null && payload[key] !== undefined && payload[key] !== '')
    .sort()
    .map((key) => key + '=' + payload[key])
    .join('&') + '&key=' + secret;
  const expected = createHash('sha256').update(line).digest('hex');
  const given = Buffer.from(String(payload.sign).trim().toLowerCase());
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

/* ---------------- cache status order (in-memory) ---------------- */

const orders = new Map(); // orderId -> record

function cacheOrder(orderId, patch) {
  const now = Date.now();
  const current = orders.get(orderId) || { orderId, createdAt: now };
  const next = { ...current, ...patch, updatedAt: now };
  orders.set(orderId, next);
  return next;
}

function pruneOrders() {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [id, rec] of orders) {
    if (rec.updatedAt < cutoff) orders.delete(id);
  }
}
setInterval(pruneOrders, 30 * 60 * 1000).unref();

/* ---------------- database SQLite (bawaan Node) ---------------- */

const DB_FILE = process.env.ZEUSWATER_DB
  ? path.resolve(process.env.ZEUSWATER_DB)
  : path.join(ROOT, 'zeuswater.db');

try {
  const DB_DIR = path.dirname(DB_FILE);
  if (!existsSync(DB_DIR)) mkdirSync(DB_DIR, { recursive: true });
} catch (err) {
  console.warn('[db] gagal membuat folder database:', err.message);
}

let db = null;
const stmt = {};

try {
  db = new DatabaseSync(DB_FILE);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS app_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL,
      version INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  stmt.getState = db.prepare('SELECT data, version, updated_at FROM app_state WHERE id = 1');
  stmt.putState = db.prepare(
    'INSERT INTO app_state (id, data, version, updated_at) VALUES (1, ?, ?, ?) ' +
    'ON CONFLICT(id) DO UPDATE SET data = excluded.data, version = excluded.version, updated_at = excluded.updated_at'
  );
  stmt.delState = db.prepare('DELETE FROM app_state WHERE id = 1');
  stmt.getMeta = db.prepare('SELECT value FROM meta WHERE key = ?');
  stmt.setMeta = db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  stmt.delMeta = db.prepare('DELETE FROM meta');
  console.log('[db] SQLite aktif:', DB_FILE);
} catch (err) {
  console.warn('[db] gagal membuka database:', err.message);
  db = null;
}

function readStoredState() {
  if (!db) return null;
  const row = stmt.getState.get();
  if (!row) return null;
  try {
    return { state: JSON.parse(row.data), version: Number(row.version) || 0, updatedAt: Number(row.updated_at) || 0 };
  } catch (err) {
    console.warn('[db] data state rusak, diabaikan:', err.message);
    return null;
  }
}

function mergeOrders(current, incoming) {
  const map = new Map();
  (Array.isArray(current) ? current : []).forEach((o) => {
    if (o && o.code) map.set(o.code, o);
  });
  (Array.isArray(incoming) ? incoming : []).forEach((o) => {
    if (!o || !o.code) return;
    const prev = map.get(o.code);
    if (!prev || (Number(o.updatedAt) || 0) >= (Number(prev.updatedAt) || 0)) map.set(o.code, o);
  });
  return Array.from(map.values()).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function writeMergedState(incoming) {
  if (!db) throw new HttpError(503, 'Database belum aktif di server.');
  const cur = readStoredState();
  const base = cur ? cur.state : {};
  const merged = {
    settings: incoming.settings || base.settings || {},
    products: Array.isArray(incoming.products) ? incoming.products : (base.products || []),
    stock: incoming.stock || base.stock || {},
    minStock: incoming.minStock || base.minStock || {},
    vouchers: Array.isArray(incoming.vouchers) ? incoming.vouchers : (base.vouchers || []),
    seq: Math.max(Number(incoming.seq) || 1, Number(base.seq) || 1),
    orders: mergeOrders(base.orders, incoming.orders)
  };
  if (merged.settings) {
    delete merged.settings.pin;
    delete merged.settings.pinHash;
  }
  const version = (cur ? cur.version : 0) + 1;
  const updatedAt = Date.now();
  stmt.putState.run(JSON.stringify(merged), version, updatedAt);
  stmt.setMeta.run('seq', String(merged.seq));
  return { state: merged, version, updatedAt };
}

function reconcilePayments(stateObj) {
  if (!stateObj || !Array.isArray(stateObj.orders)) return false;
  let changed = false;
  const nowIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  for (const o of stateObj.orders) {
    const rec = orders.get(o.code);
    if (!rec || rec.status !== 'success' || o.paid) continue;
    o.paid = true;
    o.paidAt = o.paidAt || nowIso;
    o.paymentRef = o.paymentRef || rec.merchantOrderId || rec.transactionId || '';
    if (o.status === 'baru') o.status = 'diproses';
    o.updatedAt = Date.now();
    changed = true;
    console.log('[db] pesanan ' + o.code + ' ditandai lunas dari status SUIPAY');
  }
  return changed;
}

function readStateForClient() {
  const stored = readStoredState();
  if (!stored) return null;
  if (reconcilePayments(stored.state)) {
    const version = stored.version + 1;
    const updatedAt = Date.now();
    stmt.putState.run(JSON.stringify(stored.state), version, updatedAt);
    return { state: stored.state, version, updatedAt };
  }
  return stored;
}

function localDateCode() {
  const d = new Date();
  return String(d.getFullYear()).slice(2) +
    String(d.getMonth() + 1).padStart(2, '0') +
    String(d.getDate()).padStart(2, '0');
}

function allocateOrderCode() {
  if (!db) throw new HttpError(503, 'Database belum aktif di server.');
  const stored = readStoredState();
  const fileSeq = stored ? Number(stored.state && stored.state.seq) || 1 : 1;
  const metaRow = stmt.getMeta.get('seq');
  const metaSeq = metaRow ? Number(metaRow.value) || 1 : 1;
  const next = Math.max(fileSeq, metaSeq);
  const code = 'ZW-' + localDateCode() + '-' + String(next).padStart(3, '0');
  stmt.setMeta.run('seq', String(next + 1));
  return { code, seq: next + 1 };
}

/* ---------------- SUIPAY client ---------------- */

async function suipayRequest(pathname, method, payload, req) {
  if (cfg.mock) return mockSuipay(pathname, method, payload, requestBase(req));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(cfg.baseUrl + pathname, {
      method,
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'X-Api-Key': cfg.apiKey
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: controller.signal
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { status_message: text.slice(0, 300) }; }

    if (!response.ok) {
      const message = data.status_message || data.error || ('SUIPAY HTTP ' + response.status);
      const err = new HttpError(response.status === 401 ? 502 : response.status, message, data);
      throw err;
    }
    return data;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err && err.name === 'AbortError') throw new HttpError(504, 'SUIPAY tidak merespons (timeout 25 detik).');
    throw new HttpError(502, 'Gagal menghubungi SUIPAY: ' + (err && err.message ? err.message : 'unknown'));
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- mock SUIPAY (khusus pengujian lokal) ---------------- */

function mockSuipay(pathname, method, payload, base) {
  if (pathname === '/payin') {
    const orderId = payload.order_id;
    const isQris = payload.pay_method === 'ID_QRIS';
    const data = {
      status_code: '200',
      status_message: 'Created',
      transaction_id: 'mock-' + createHash('sha1').update(orderId + Date.now()).digest('hex').slice(0, 12),
      order_id: orderId,
      merchant_order_id: 'MOCK_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      gross_amount: String(payload.amount),
      currency: 'IDR',
      fee: Math.round(payload.amount * 0.007),
      net_amount: payload.amount - Math.round(payload.amount * 0.007),
      transaction_time: new Date().toISOString(),
      transaction_status: 'pending'
    };
    if (isQris) {
      data.qris_content = '00020101021226670016COM.SUIPAY.MOCK0103MOCK5204581253033605802ID5910ZEUS WATER6007SUKAMAJU6304ABCD';
    } else {
      data.payment_link = base + '/mock-pay?order=' + encodeURIComponent(orderId);
      data.actions = [{ name: 'pay', method: 'GET', url: data.payment_link }];
    }
    cacheOrder(orderId, {
      amount: payload.amount,
      method: payload.pay_method,
      status: 'pending',
      transactionId: data.transaction_id,
      merchantOrderId: data.merchant_order_id,
      source: 'mock-payin'
    });
    return data;
  }

  if (pathname === '/query-order') {
    const rec = orders.get(payload.order_id);
    const status = rec ? rec.status : 'pending';
    return {
      status_code: '200',
      status_message: 'OK',
      order_id: payload.order_id,
      merchant_order_id: rec ? rec.merchantOrderId : '',
      type: 'payin',
      transaction_status: status,
      order_status: status === 'success' ? 2 : (status === 'failed' ? -1 : -4),
      gross_amount: rec ? rec.amount : 0,
      real_amount: status === 'success' && rec ? rec.amount : 0,
      fee: 0,
      net_amount: status === 'success' && rec ? rec.amount : 0,
      currency: 'IDR',
      created_at: rec ? new Date(rec.createdAt).toISOString() : new Date().toISOString()
    };
  }

  if (pathname === '/balance') {
    return {
      status_code: '200', status_message: 'OK', available_balance: 0,
      pending_balance: 0, frozen_balance: 0, payout_settlement: 'h1',
      next_settlement_at: null, currency: 'IDR'
    };
  }

  throw new HttpError(404, 'Endpoint mock tidak dikenal.');
}

/* ---------------- handler API ---------------- */

function gatewayConfig(req) {
  return {
    mode: cfg.live ? 'live' : 'demo',
    live: cfg.live,
    mock: cfg.mock,
    minAmount: MIN_AMOUNT,
    maxAmount: MAX_AMOUNT,
    currency: 'IDR',
    webhook: Boolean(cfg.webhookSecret),
    publicBaseUrl: requestBase(req),
    methods: {
      qris: true,
      va: BANKS.map((code) => ({ code, label: BANK_LABELS[code] })),
      ewallet: WALLETS.map((code) => ({ code, label: BANK_LABELS[code] }))
    }
  };
}

async function handlePayin(req, res) {
  if (!cfg.live) {
    throw new HttpError(503, 'Gateway SUIPAY belum aktif. Isi API key di suipay.config.json lalu restart server.');
  }
  const body = await readJson(req);
  const orderId = cleanOrderId(body.orderId);
  const amount = cleanAmount(body.amount);
  const channel = resolveChannel(body.method, body.channel);

  if (db) {
    const stored = readStoredState();
    const list = stored && stored.state && Array.isArray(stored.state.orders) ? stored.state.orders : [];
    const order = list.find((o) => o && o.code === orderId);
    if (!order) throw new HttpError(404, 'Pesanan tidak ditemukan di depot.');
    if (order.paid) throw new HttpError(409, 'Pesanan ini sudah dibayar.');
    const total = Number(order.total) || 0;
    if (total > 0 && amount < total) {
      throw new HttpError(400, 'Nominal pembayaran kurang dari total pesanan (' + total + ').');
    }
  }

  const customer = body.customer && typeof body.customer === 'object' ? body.customer : {};
  const name = String(customer.name || '').trim();
  if (name.length < 2) throw new HttpError(400, 'Nama pelanggan wajib diisi.');

  const publicBase = requestBase(req);
  const payload = {
    order_id: orderId,
    amount,
    currency: 'IDR',
    pay_method: channel.pay_method,
    bank_code: channel.bank_code,
    customer: {
      name,
      phone: String(customer.phone || '').replace(/\D/g, '').slice(0, 20),
      email: String(customer.email || '').trim()
    },
    callback_url: publicBase + '/api/suipay/webhook',
    return_url: publicBase + '/?paid=' + encodeURIComponent(orderId),
    description: String(body.description || ('Zeus Water ' + orderId)).slice(0, 120)
  };
  if (!payload.customer.phone) delete payload.customer.phone;
  if (!payload.customer.email) delete payload.customer.email;

  const data = await suipayRequest('/payin', 'POST', payload, req);
  const status = normalizeStatus(data);
  cacheOrder(orderId, {
    amount,
    method: channel.pay_method,
    channel: channel.bank_code,
    label: channel.label,
    status,
    transactionId: data.transaction_id || '',
    merchantOrderId: data.merchant_order_id || '',
    qrisContent: data.qris_content || '',
    paymentLink: data.payment_link || '',
    source: 'payin'
  });

  console.log('[suipay] payin ' + orderId + ' · ' + channel.label + ' · Rp' + amount.toLocaleString('id-ID') + ' → ' + status);

  sendJson(res, 200, {
    ok: true,
    mode: 'live',
    orderId,
    status,
    payMethod: channel.pay_method,
    channel: channel.bank_code,
    channelLabel: channel.label,
    amount,
    fee: data.fee || 0,
    netAmount: data.net_amount || amount,
    transactionId: data.transaction_id || '',
    merchantOrderId: data.merchant_order_id || '',
    qrisContent: data.qris_content || '',
    paymentLink: data.payment_link || '',
    actions: Array.isArray(data.actions) ? data.actions : []
  });
}

async function handleQuery(req, res) {
  if (!cfg.live) {
    throw new HttpError(503, 'Gateway SUIPAY belum aktif.');
  }
  const body = await readJson(req);
  const orderId = cleanOrderId(body.orderId);
  const data = await suipayRequest('/query-order', 'POST', { order_id: orderId, type: 'payin' }, req);
  const status = normalizeStatus(data);
  cacheOrder(orderId, {
    status,
    transactionStatus: data.transaction_status || '',
    orderStatus: data.order_status,
    transactionId: data.merchant_order_id || '',
    qrisContent: data.qris_content || '',
    paymentLink: data.payment_link || '',
    source: 'query'
  });

  sendJson(res, 200, {
    ok: true,
    orderId,
    status,
    transactionStatus: data.transaction_status || 'pending',
    orderStatus: data.order_status,
    merchantOrderId: data.merchant_order_id || '',
    amount: Number(data.gross_amount) || 0,
    realAmount: Number(data.real_amount) || 0,
    paymentLink: data.payment_link || '',
    qrisContent: data.qris_content || ''
  });
}

async function handleWebhook(req, res) {
  const body = await readJson(req);
  const verified = cfg.webhookSecret ? verifyWebhookSign(body, cfg.webhookSecret) : false;

  if (cfg.webhookSecret && !verified) {
    console.warn('[suipay] webhook ditolak: signature tidak cocok');
    throw new HttpError(401, 'Signature webhook tidak valid.');
  }
  if (!cfg.webhookSecret) {
    console.warn('[suipay] webhook diterima TANPA verifikasi (webhookSecret belum diisi).');
  }

  const orderId = String(body.merOrderNo || body.order_id || '').trim();
  const status = normalizeStatus({ transaction_status: body.status || body.transaction_status, order_status: body.orderStatus });
  if (orderId) {
    cacheOrder(orderId, {
      status,
      transactionStatus: String(body.status || body.transaction_status || ''),
      orderStatus: body.orderStatus,
      transactionId: String(body.orderNo || body.transaction_id || ''),
      amount: Number(body.realAmount || body.amount) || 0,
      source: 'webhook'
    });
    console.log('[suipay] webhook ' + orderId + ' → ' + status + (verified ? ' (signature OK)' : ''));
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end('success');
}

async function handleBalance(req, res) {
  if (!cfg.live) throw new HttpError(503, 'Gateway SUIPAY belum aktif.');
  const data = await suipayRequest('/balance', 'GET', undefined, req);
  sendJson(res, 200, { ok: true, balance: data });
}

async function handleStatus(req, res, url) {
  const orderId = cleanOrderId(url.searchParams.get('orderId'));
  if (!cfg.live) {
    const rec = orders.get(orderId);
    sendJson(res, 200, { ok: true, orderId, status: rec ? rec.status : 'pending', mode: 'demo' });
    return;
  }
  const data = await suipayRequest('/query-order', 'POST', { order_id: orderId, type: 'payin' }, req);
  const status = normalizeStatus(data);
  cacheOrder(orderId, { status, source: 'status' });
  sendJson(res, 200, { ok: true, orderId, status, transactionStatus: data.transaction_status || 'pending' });
}

/* ---------------- handler database state ---------------- */

function handleStateGet(req, res) {
  if (!db) throw new HttpError(503, 'Database belum aktif di server.');
  const stored = readStateForClient();
  const authed = isAdmin(req);
  if (!stored) {
    sendJson(res, 200, { ok: true, state: null, version: 0, updatedAt: 0, initialized: isInitialized() });
    return;
  }
  sendJson(res, 200, {
    ok: true,
    state: authed ? stored.state : publicStateView(stored.state),
    version: stored.version,
    updatedAt: stored.updatedAt,
    initialized: true
  });
}

async function handleStatePut(req, res) {
  if (!db) throw new HttpError(503, 'Database belum aktif di server.');
  if (isInitialized()) requireAdmin(req);
  const body = await readJson(req);
  const incoming = body && body.state;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    throw new HttpError(400, 'Payload state tidak valid.');
  }
  const result = writeMergedState(incoming);
  markInitialized();
  sendJson(res, 200, {
    ok: true,
    state: isAdmin(req) ? result.state : publicStateView(result.state),
    version: result.version,
    updatedAt: result.updatedAt,
    initialized: true
  });
}

function handleStateReset(req, res) {
  if (!db) throw new HttpError(503, 'Database belum aktif di server.');
  requireAdmin(req);
  stmt.delState.run();
  stmt.setMeta.run('seq', '1');
  db.prepare("DELETE FROM meta WHERE key = 'initialized'").run();
  console.log('[db] state direset (PIN admin dipertahankan)');
  sendJson(res, 200, { ok: true, reset: true });
}

function handleOrderCode(req, res) {
  const result = allocateOrderCode();
  sendJson(res, 200, { ok: true, code: result.code, seq: result.seq });
}

/* ---------------- mock pay page (dev) ---------------- */

function mockPayPage(orderId) {
  const safe = String(orderId || '').replace(/[^A-Za-z0-9._-]/g, '');
  return '<!doctype html><html lang="id"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Mock SUIPAY</title>' +
    '<style>body{font-family:system-ui,sans-serif;background:#050a12;color:#eef6fd;display:grid;place-items:center;min-height:100vh;margin:0}' +
    '.c{max-width:420px;padding:28px;border:1px solid #22374d;border-radius:20px;background:#0a1420;text-align:center}' +
    'h1{font-size:20px;margin:0 0 8px}p{color:#93a4b8;font-size:14px}button{background:#c6f94e;color:#0a1405;border:0;border-radius:12px;padding:14px 20px;font-weight:800;font-size:15px;cursor:pointer;width:100%;margin-top:16px}' +
    'code{color:#22d3ee}</style></head><body><div class="c"><h1>Mock SUIPAY</h1>' +
    '<p>Halaman simulasi pembayaran untuk <code>' + safe + '</code>.</p>' +
    '<p>Klik tombol di bawah untuk mensimulasikan pembayaran sukses, lalu kembali ke Zeus Water.</p>' +
    '<button id="pay">Bayar sekarang (mock)</button></div>' +
    '<script>document.getElementById("pay").onclick=async function(){this.disabled=true;this.textContent="Memproses...";' +
    'await fetch("/api/dev/mock-pay",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderId:' + JSON.stringify(safe) + '})});' +
    'location.href="/?paid=' + encodeURIComponent(safe) + '";};</script></body></html>';
}

/* ---------------- static files ---------------- */

async function serveStatic(req, res, url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'Path tidak valid.'); }
  if (pathname === '/') pathname = '/index.html';

  const filePath = path.join(ROOT, pathname);
  const relative = path.relative(ROOT, filePath).replace(/\\/g, '/');
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new HttpError(403, 'Forbidden.');
  if (relative === 'suipay.config.json' || relative === 'server.mjs' || relative === 'package.json' ||
      relative.startsWith('node_modules/') || relative.split('/').some((part) => part.startsWith('.'))) {
    throw new HttpError(403, 'Forbidden.');
  }
  const lower = relative.toLowerCase();
  if (lower.endsWith('.db') || lower.endsWith('.db-wal') || lower.endsWith('.db-shm')) {
    throw new HttpError(403, 'Forbidden.');
  }

  let info;
  try { info = await stat(filePath); } catch { info = null; }
  if (!info || !info.isFile()) {
    // SPA fallback: route tanpa ekstensi → index.html
    if (!path.extname(pathname)) {
      const html = await readFile(path.join(ROOT, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
      res.end(html);
      return;
    }
    throw new HttpError(404, 'File tidak ditemukan.');
  }

  const data = await readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': data.length
  });
  res.end(data);
}

/* ---------------- autentikasi admin (sisi server) ---------------- */

const SESSION_COOKIE = 'zw_admin';
const SESSION_TTL_MS = 30 * 60 * 1000;
const BOOTSTRAP_PIN = '1234';
const adminSessions = new Map();   // token -> expiresAt
const loginAttempts = new Map();   // ip -> { count, first }
const orderAttempts = new Map();   // ip -> { count, first }

const pinHashOf = (pin) => 'sha256:' + createHash('sha256').update(String(pin)).digest('hex');
const isDefaultPinHash = (hash) => hash === pinHashOf(BOOTSTRAP_PIN);

function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || (req.socket && req.socket.remoteAddress) || 'unknown';
}

function getPinHash() {
  if (!db) return pinHashOf(BOOTSTRAP_PIN);
  const row = stmt.getMeta.get('pin_hash');
  if (row && row.value) return row.value;
  const initial = pinHashOf(BOOTSTRAP_PIN);
  stmt.setMeta.run('pin_hash', initial);
  return initial;
}

function isInitialized() {
  if (!db) return false;
  const row = stmt.getMeta.get('initialized');
  return Boolean(row && row.value === '1');
}

function markInitialized() {
  if (db) stmt.setMeta.run('initialized', '1');
}

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a).replace(/^sha256:/, ''), 'hex');
  const right = Buffer.from(String(b).replace(/^sha256:/, ''), 'hex');
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function issueSession(req, res) {
  const token = randomBytes(32).toString('hex');
  adminSessions.set(token, Date.now() + SESSION_TTL_MS);
  const secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    SESSION_COOKIE + '=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' +
    Math.floor(SESSION_TTL_MS / 1000) + secure);
  return token;
}

function isAdmin(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return false;
  const expires = adminSessions.get(token);
  if (!expires) return false;
  if (expires < Date.now()) { adminSessions.delete(token); return false; }
  adminSessions.set(token, Date.now() + SESSION_TTL_MS);
  return true;
}

function requireAdmin(req) {
  if (!isAdmin(req)) throw new HttpError(401, 'Sesi admin berakhir. Silakan masuk lagi.');
}

function guardAttempts(map, req, limit, windowMs, message) {
  const ip = clientIp(req);
  const now = Date.now();
  const rec = map.get(ip);
  if (rec && now - rec.first > windowMs) { map.delete(ip); return; }
  if (rec && rec.count >= limit) throw new HttpError(429, message);
}

function noteAttempt(map, req) {
  const ip = clientIp(req);
  const now = Date.now();
  const rec = map.get(ip);
  if (!rec || now - rec.first > 10 * 60 * 1000) map.set(ip, { count: 1, first: now });
  else rec.count += 1;
}

async function handleAdminLogin(req, res) {
  guardAttempts(loginAttempts, req, 5, 10 * 60 * 1000, 'Terlalu banyak percobaan PIN. Coba lagi 10 menit lagi.');
  const body = await readJson(req);
  const pin = String(body.pin || '').trim();
  if (!/^\d{4,12}$/.test(pin)) {
    noteAttempt(loginAttempts, req);
    throw new HttpError(400, 'PIN harus 4–12 angka.');
  }
  const stored = getPinHash();
  if (!safeEqualHex(stored, pinHashOf(pin))) {
    noteAttempt(loginAttempts, req);
    await new Promise((r) => setTimeout(r, 400));
    throw new HttpError(401, 'PIN salah.');
  }
  loginAttempts.delete(clientIp(req));
  issueSession(req, res);
  console.log('[auth] admin login dari', clientIp(req));
  sendJson(res, 200, { ok: true, expiresIn: SESSION_TTL_MS / 1000, defaultPin: isDefaultPinHash(stored) });
}

async function handleAdminPin(req, res) {
  requireAdmin(req);
  const body = await readJson(req);
  const pin = String(body.pin || '').trim();
  if (!/^\d{4,12}$/.test(pin)) throw new HttpError(400, 'PIN baru harus 4–12 angka.');
  stmt.setMeta.run('pin_hash', pinHashOf(pin));
  console.log('[auth] PIN admin diganti');
  sendJson(res, 200, { ok: true, defaultPin: isDefaultPinHash(pinHashOf(pin)) });
}

function handleAdminSession(req, res) {
  const stored = db ? getPinHash() : pinHashOf(BOOTSTRAP_PIN);
  sendJson(res, 200, { ok: true, authed: isAdmin(req), defaultPin: isDefaultPinHash(stored) });
}

function handleAdminLogout(req, res) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) adminSessions.delete(token);
  res.setHeader('Set-Cookie', SESSION_COOKIE + '=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  sendJson(res, 200, { ok: true });
}

/* state yang boleh dilihat publik: tanpa PIN, tanpa modal/harga pokok */
function publicStateView(stateObj) {
  if (!stateObj || typeof stateObj !== 'object') return stateObj;
  let clone;
  try { clone = JSON.parse(JSON.stringify(stateObj)); } catch { return null; }
  if (clone.settings) {
    delete clone.settings.pin;
    delete clone.settings.pinHash;
  }
  if (Array.isArray(clone.products)) clone.products.forEach((p) => { if (p) delete p.modal; });
  if (Array.isArray(clone.orders)) {
    clone.orders.forEach((o) => {
      if (o && Array.isArray(o.items)) o.items.forEach((i) => { if (i) delete i.modal; });
    });
  }
  return clone;
}

function publicOrderView(order) {
  const clone = JSON.parse(JSON.stringify(order));
  if (Array.isArray(clone.items)) clone.items.forEach((i) => { if (i) delete i.modal; });
  return clone;
}

/* ---------------- pesanan online dari pelanggan ---------------- */

const SLOT_ALLOW = ['08.00–10.00', '10.00–12.00', '13.00–15.00', '15.00–17.00', '17.00–19.00'];
const PAY_ALLOW = ['cod', 'qris', 'va', 'ewallet'];

function localTodayISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function localNowISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return localTodayISO() + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function cleanPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  const phone = digits.startsWith('0') ? '62' + digits.slice(1) : digits;
  if (!/^62\d{8,14}$/.test(phone)) throw new HttpError(400, 'Nomor WhatsApp tidak valid.');
  return phone;
}

async function handleCreateOrder(req, res) {
  guardAttempts(orderAttempts, req, 20, 10 * 60 * 1000, 'Terlalu banyak pesanan dari perangkat ini. Coba lagi nanti.');
  const body = await readJson(req);
  const stored = readStoredState();
  if (!stored || !stored.state) throw new HttpError(503, 'Depot belum menyiapkan data produk. Hubungi pemilik depot.');

  const base = stored.state;
  const products = Array.isArray(base.products) ? base.products : [];
  const settings = base.settings || {};

  const name = String(body.name || '').trim().slice(0, 60);
  const phone = cleanPhone(body.phone);
  const method = body.method === 'ambil' ? 'ambil' : 'antar';
  const address = String(body.address || '').trim().slice(0, 160);
  const date = String(body.date || '').slice(0, 10);
  const slot = String(body.slot || '');
  const payment = PAY_ALLOW.includes(body.payment) ? body.payment : 'cod';
  const note = String(body.note || '').trim().slice(0, 200);
  const zoneId = String(body.zone || '');
  const voucherCode = String(body.voucher || '').trim().toUpperCase();

  if (name.length < 2) throw new HttpError(400, 'Nama penerima minimal 2 karakter.');
  if (method === 'antar' && address.length < 8) throw new HttpError(400, 'Alamat pengantaran minimal 8 karakter.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < localTodayISO()) throw new HttpError(400, 'Tanggal antar tidak valid.');
  if (!SLOT_ALLOW.includes(slot)) throw new HttpError(400, 'Slot antar tidak valid.');

  const wanted = Array.isArray(body.items) ? body.items.slice(0, 20) : [];
  if (!wanted.length) throw new HttpError(400, 'Pesanan minimal 1 produk.');

  const items = [];
  for (const row of wanted) {
    const id = String((row && row.id) || '');
    const qty = Math.floor(Number(row && row.qty));
    if (!Number.isFinite(qty) || qty < 1 || qty > 100) throw new HttpError(400, 'Jumlah produk tidak valid.');
    const product = products.find((p) => p && p.id === id && p.active !== false);
    if (!product) throw new HttpError(400, 'Produk tidak tersedia: ' + id);
    items.push({ id: product.id, name: product.name, price: Number(product.price) || 0, modal: Number(product.modal) || 0, qty });
  }

  const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0);
  const galonQty = items.filter((i) => i.id === 'isi19').reduce((sum, i) => sum + i.qty, 0);
  const tutupQty = items.filter((i) => i.id === 'tutup').reduce((sum, i) => sum + i.qty, 0);
  if (galonQty > (Number(base.stock && base.stock.galonSiap) || 0)) {
    throw new HttpError(409, 'Stok galon siap jual tidak cukup. Silakan hubungi depot.');
  }

  const zones = Array.isArray(settings.ongkirZones) && settings.ongkirZones.length
    ? settings.ongkirZones
    : [{ id: 'z1', label: 'Zona A', fee: Number(settings.ongkir) || 0 }];
  const zone = zones.find((z) => z && z.id === zoneId) || zones[0];
  const freeMin = Number(settings.freeMin) || 0;
  const ongkir = method === 'ambil' || (freeMin > 0 && subtotal >= freeMin) ? 0 : (Number(zone.fee) || 0);

  let discount = 0;
  if (voucherCode) {
    const list = Array.isArray(base.vouchers) ? base.vouchers : [];
    const v = list.find((x) => x && String(x.code || '').toUpperCase() === voucherCode && x.active !== false);
    if (v && subtotal >= (Number(v.min) || 0)) {
      discount = String(v.type) === 'percent'
        ? Math.round(subtotal * (Number(v.value) || 0) / 100)
        : (Number(v.value) || 0);
      const max = Number(v.max);
      if (String(v.type) === 'percent' && Number.isFinite(max) && max > 0) discount = Math.min(discount, max);
      discount = Math.max(0, Math.min(discount, subtotal));
    }
  }

  const total = Math.max(0, subtotal + ongkir - discount);
  const allocated = allocateOrderCode();
  const order = {
    code: allocated.code,
    createdAt: localNowISO(),
    deliverDate: date,
    slot,
    method,
    payment,
    status: 'baru',
    paid: false,
    paidAt: '',
    paymentRef: '',
    pay: null,
    payExpiresAt: payment === 'cod' ? 0 : Date.now() + 15 * 60000,
    courier: '',
    note,
    source: 'online',
    customer: { name, phone, address: method === 'antar' ? address : 'Ambil di depot' },
    items,
    subtotal,
    zone: { id: zone.id, label: zone.label },
    ongkir,
    discount,
    total
  };

  const next = JSON.parse(JSON.stringify(base));
  next.orders = Array.isArray(next.orders) ? next.orders : [];
  next.orders.unshift(order);
  next.stock = next.stock || {};
  if (next.stock.galonSiap != null) next.stock.galonSiap = Math.max(0, Number(next.stock.galonSiap) - galonQty);
  if (next.stock.tutup != null && tutupQty) next.stock.tutup = Math.max(0, Number(next.stock.tutup) - tutupQty);
  next.seq = Math.max(Number(next.seq) || 1, Number(allocated.seq) || 1);
  if (next.settings) { delete next.settings.pin; delete next.settings.pinHash; }

  const version = stored.version + 1;
  const updatedAt = Date.now();
  stmt.putState.run(JSON.stringify(next), version, updatedAt);
  stmt.setMeta.run('seq', String(next.seq));
  markInitialized();
  noteAttempt(orderAttempts, req);

  console.log('[order] ' + order.code + ' · ' + name + ' · ' + total);
  sendJson(res, 200, { ok: true, order: publicOrderView(order), version, updatedAt });
}

/* ---------------- server ---------------- */

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const method = String(req.method || 'GET').toUpperCase();

  try {
    if (url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true, mode: cfg.live ? 'live' : 'demo', mock: cfg.mock, db: Boolean(db), uptime: Math.round(process.uptime()) });
      return;
    }
    if (url.pathname === '/api/state' && method === 'GET') {
      handleStateGet(req, res);
      return;
    }
    if (url.pathname === '/api/state' && method === 'PUT') {
      await handleStatePut(req, res);
      return;
    }
    if (url.pathname === '/api/state' && method === 'DELETE') {
      handleStateReset(req, res);
      return;
    }
    if (url.pathname === '/api/orders' && method === 'POST') {
      await handleCreateOrder(req, res);
      return;
    }
    if (url.pathname === '/api/admin/login' && method === 'POST') {
      await handleAdminLogin(req, res);
      return;
    }
    if (url.pathname === '/api/admin/logout' && method === 'POST') {
      handleAdminLogout(req, res);
      return;
    }
    if (url.pathname === '/api/admin/session' && method === 'GET') {
      handleAdminSession(req, res);
      return;
    }
    if (url.pathname === '/api/admin/pin' && method === 'POST') {
      await handleAdminPin(req, res);
      return;
    }
    if (url.pathname === '/api/order-code' && method === 'POST') {
      handleOrderCode(req, res);
      return;
    }
    if (url.pathname === '/api/suipay/config' && method === 'GET') {
      sendJson(res, 200, gatewayConfig(req));
      return;
    }
    if (url.pathname === '/api/suipay/payin' && method === 'POST') {
      await handlePayin(req, res);
      return;
    }
    if ((url.pathname === '/api/suipay/query' || url.pathname === '/api/suipay/status') && method === 'POST') {
      await handleQuery(req, res);
      return;
    }
    if (url.pathname === '/api/suipay/status' && method === 'GET') {
      await handleStatus(req, res, url);
      return;
    }
    if (url.pathname === '/api/suipay/webhook' && method === 'POST') {
      await handleWebhook(req, res);
      return;
    }
    if (url.pathname === '/api/suipay/balance' && method === 'GET') {
      await handleBalance(req, res);
      return;
    }
    if (url.pathname === '/mock-pay' && method === 'GET' && cfg.mock) {
      const html = mockPayPage(url.searchParams.get('order'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }
    if (url.pathname === '/api/dev/mock-pay' && method === 'POST' && cfg.mock) {
      const body = await readJson(req);
      const orderId = cleanOrderId(body.orderId);
      cacheOrder(orderId, { status: 'success', source: 'mock-dev' });
      console.log('[mock] order ' + orderId + ' ditandai sukses');
      sendJson(res, 200, { ok: true, orderId, status: 'success' });
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      throw new HttpError(404, 'Endpoint API tidak ditemukan.');
    }
    if (method !== 'GET' && method !== 'HEAD') {
      throw new HttpError(405, 'Method tidak diizinkan.');
    }
    await serveStatic(req, res, url);
  } catch (err) {
    if (res.headersSent) { res.end(); return; }
    const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error('[error]', err);
    sendJson(res, status, {
      ok: false,
      error: err && err.message ? err.message : 'Terjadi kesalahan.',
      detail: err instanceof HttpError ? err.detail : undefined
    });
  }
});

server.listen(cfg.port, cfg.host, () => {
  const base = 'http://' + (cfg.host === '0.0.0.0' ? '127.0.0.1' : cfg.host) + ':' + cfg.port + '/';
  console.log('');
  console.log('  ZEUS WATER · server lokal');
  console.log('  ' + base);
  console.log('  Mode gateway : ' + (cfg.mock ? 'MOCK (pengujian)' : (cfg.live ? 'LIVE · SUIPAY' : 'DEMO (belum ada API key)')));
  console.log('  Database     : ' + (db ? path.basename(DB_FILE) + ' (SQLite)' : 'nonaktif — data di browser'));
  if (cfg.live && !cfg.mock) console.log('  SUIPAY base  : ' + cfg.baseUrl);
  if (!cfg.live) {
    console.log('');
    console.log('  Cara aktifkan pembayaran asli:');
    console.log('  1. Buka https://suipay.space/dashboard/api-keys → buat API key');
    console.log('  2. Tempel key ke suipay.config.json (field "apiKey")');
    console.log('  3. Restart: Ctrl+C lalu "node server.mjs"');
    console.log('  Panduan lengkap ada di "BACA INI - Panduan.txt".');
  }
  console.log('');
  console.log('  Tekan Ctrl+C untuk berhenti.');
  console.log('');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log('\nServer dihentikan.');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
