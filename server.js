'use strict';

const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
  });
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

// ---------- configuration ----------
const DATA_DIR = process.env.DATA_DIR
  || (process.env.VERCEL ? path.join(os.tmpdir(), 'shop-data') : path.join(__dirname, 'data'));
const DB_FILE = path.join(DATA_DIR, 'db.json');
const TZ = process.env.SHOP_TZ || 'Asia/Dhaka';
const AI_MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';
const SEED_DEMO = process.env.SEED_DEMO !== 'false';

// The first owner account is created from these variables when the database has no owner yet.
const OWNER_USERNAME = (process.env.ADMIN_USERNAME || 'owner').toLowerCase();
const OWNER_PASSWORD = process.env.ADMIN_PASSWORD || '';
const TOKEN_SECRET = process.env.ADMIN_SECRET || OWNER_PASSWORD || 'dev-only-secret';
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

const ROLES = ['owner', 'cashier'];
const UNITS = ['pcs', 'kg', 'g', 'ltr', 'ml', 'pack', 'box', 'dozen'];
const FRACTIONAL_UNITS = ['kg', 'g', 'ltr', 'ml'];
const PAYMENT_METHODS = ['Cash', 'Card', 'Mobile banking', 'Credit'];
const MAX_SALE_LINES = 50;
const MAX_PURCHASE_LINES = 50;

const PHONE_RE = /^\+?[0-9][0-9 ()-]{6,18}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const FIELDS = {
  products: ['sku', 'name', 'category', 'unit', 'costPrice', 'sellPrice', 'stock', 'reorderLevel', 'supplierId', 'active'],
  customers: ['name', 'phone', 'email', 'address', 'creditLimit'],
  suppliers: ['name', 'company', 'phone', 'email', 'address'],
  expenses: ['date', 'category', 'amount', 'note'],
};

// ---------- errors ----------
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- numbers and dates ----------
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const todayInTZ = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const monthStart = () => `${todayInTZ().slice(0, 8)}01`;
const pad = (n, w = 6) => String(n).padStart(w, '0');
const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;

// ---------- passwords ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function checkPassword(pw, stored) {
  const [scheme, salt, hash] = String(stored || '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = crypto.scryptSync(String(pw), salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return expected.length === candidate.length && crypto.timingSafeEqual(candidate, expected);
}

// ---------- storage ----------
function seedDB() {
  if (!SEED_DEMO) {
    return emptyDB();
  }
  const now = new Date().toISOString();
  return {
    settings: { shopName: 'Demo General Store', taxRate: 0, currency: 'BDT' },
    suppliers: [
      { id: 'su1', name: 'Karim Trading Co.', company: 'Karim Trading', phone: '+8801711000001', email: 'karim@example.com', address: 'Chawkbazar, Dhaka', createdAt: now },
      { id: 'su2', name: 'Rahman Distributors', company: 'Rahman Distribution', phone: '+8801711000002', email: '', address: 'Mohammadpur, Dhaka', createdAt: now },
    ],
    products: [
      { id: 'pr1', sku: 'RICE-001', name: 'Miniket Rice', category: 'Grocery', unit: 'kg', costPrice: 62, sellPrice: 72, stock: 118, reorderLevel: 30, supplierId: 'su1', active: true, createdAt: now },
      { id: 'pr2', sku: 'OIL-001', name: 'Soybean Oil (Fresh)', category: 'Grocery', unit: 'ltr', costPrice: 150, sellPrice: 175, stock: 39, reorderLevel: 10, supplierId: 'su1', active: true, createdAt: now },
      { id: 'pr3', sku: 'SUG-001', name: 'Sugar', category: 'Grocery', unit: 'kg', costPrice: 110, sellPrice: 125, stock: 25, reorderLevel: 20, supplierId: 'su1', active: true, createdAt: now },
      { id: 'pr4', sku: 'DAL-001', name: 'Masoor Dal', category: 'Grocery', unit: 'kg', costPrice: 120, sellPrice: 140, stock: 8, reorderLevel: 15, supplierId: 'su2', active: true, createdAt: now },
      { id: 'pr5', sku: 'SOAP-001', name: 'Lux Soap 100g', category: 'Personal Care', unit: 'pcs', costPrice: 45, sellPrice: 55, stock: 57, reorderLevel: 12, supplierId: 'su2', active: true, createdAt: now },
      { id: 'pr6', sku: 'BISC-001', name: 'Biscuit Pack', category: 'Snacks', unit: 'pcs', costPrice: 20, sellPrice: 25, stock: 0, reorderLevel: 10, supplierId: 'su2', active: true, createdAt: now },
      { id: 'pr7', sku: 'MILK-001', name: 'Pran Milk 1L', category: 'Dairy', unit: 'pcs', costPrice: 80, sellPrice: 92, stock: 28, reorderLevel: 12, supplierId: 'su1', active: true, createdAt: now },
    ],
    customers: [
      { id: 'cu1', name: 'Mizanur Rahman', phone: '+8801811000001', email: '', address: 'Mirpur 10, Dhaka', creditLimit: 5000, balance: 0, createdAt: now },
      { id: 'cu2', name: 'Fatema Begum', phone: '+8801811000002', email: 'fatema@example.com', address: 'Dhanmondi, Dhaka', creditLimit: 3000, balance: 249, createdAt: now },
    ],
    sales: [
      { id: 'sl1', number: 'INV-000001', date: '2026-12-20', customerId: null,
        items: [
          { productId: 'pr1', name: 'Miniket Rice', unit: 'kg', qty: 2, unitPrice: 72, costAtSale: 62, lineTotal: 144 },
          { productId: 'pr2', name: 'Soybean Oil (Fresh)', unit: 'ltr', qty: 1, unitPrice: 175, costAtSale: 150, lineTotal: 175 },
        ],
        subtotal: 319, discount: 0, tax: 0, total: 319, paid: 319, due: 0, paymentMethod: 'Cash',
        status: 'Completed', cashier: 'owner', createdAt: `2026-12-20T10:15:00.000Z` },
      { id: 'sl2', number: 'INV-000002', date: '2026-12-21', customerId: 'cu2',
        items: [
          { productId: 'pr5', name: 'Lux Soap 100g', unit: 'pcs', qty: 3, unitPrice: 55, costAtSale: 45, lineTotal: 165 },
          { productId: 'pr7', name: 'Pran Milk 1L', unit: 'pcs', qty: 2, unitPrice: 92, costAtSale: 80, lineTotal: 184 },
        ],
        subtotal: 349, discount: 0, tax: 0, total: 349, paid: 100, due: 249, paymentMethod: 'Cash',
        status: 'Completed', cashier: 'owner', createdAt: `2026-12-21T04:20:00.000Z` },
    ],
    purchases: [
      { id: 'pu1', number: 'PUR-000001', supplierId: 'su1', date: '2026-12-18',
        items: [{ productId: 'pr1', name: 'Miniket Rice', unit: 'kg', qty: 100, unitCost: 62, lineTotal: 6200 }],
        total: 6200, note: 'Monthly rice stock', createdAt: '2026-12-18T05:00:00.000Z' },
    ],
    expenses: [
      { id: 'ex1', date: '2026-12-01', category: 'Rent', amount: 15000, note: 'December shop rent', createdAt: '2026-12-01T04:00:00.000Z' },
    ],
    payments: [],
    users: [],
    audit: [],
    counters: { sale: 2, purchase: 1, product: 7, customer: 2, supplier: 2 },
  };
}

function emptyDB() {
  return {
    settings: { shopName: 'My Shop', taxRate: 0, currency: 'BDT' },
    suppliers: [], products: [], customers: [], sales: [], purchases: [], expenses: [], payments: [],
    users: [], audit: [], counters: { sale: 0, purchase: 0, product: 0, customer: 0, supplier: 0 },
  };
}

function saveDB(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE); // atomic replace
}

function ensureOwner(db) {
  if (db.users.some((u) => u.role === 'owner') || !OWNER_PASSWORD) return false;
  db.users.push({
    id: newId('us'), username: OWNER_USERNAME, name: 'Owner', role: 'owner',
    passwordHash: hashPassword(OWNER_PASSWORD), active: true, createdAt: new Date().toISOString(),
  });
  return true;
}

function loadDB() {
  let db;
  if (!fs.existsSync(DB_FILE)) {
    db = seedDB();
    ensureOwner(db);
    saveDB(db);
    return db;
  }
  const stored = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  db = { ...emptyDB(), ...stored, counters: { ...emptyDB().counters, ...(stored.counters || {}) } };
  if (ensureOwner(db)) saveDB(db);
  return db;
}

// ---------- validation ----------
const req = (d, f) => d[f] === undefined || d[f] === null || d[f] === '';

function clean(body, fields) {
  const out = {};
  for (const f of fields) {
    let v = body[f];
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') v = v.trim().slice(0, 300);
    out[f] = v;
  }
  return out;
}

function coerce(coll, d) {
  if (coll === 'products') {
    for (const f of ['costPrice', 'sellPrice', 'stock', 'reorderLevel']) if (f in d) d[f] = Number(d[f]);
    if ('active' in d) d.active = d.active === true || d.active === 'true';
    if ('stock' in d) d.stock = round3(d.stock);
  }
  if (coll === 'customers') {
    if ('creditLimit' in d) d.creditLimit = Number(d.creditLimit) || 0;
  }
  if (coll === 'expenses') {
    if ('amount' in d) d.amount = round2(d.amount);
  }
  return d;
}

function validate(coll, d, db, opts = {}) {
  if (coll === 'products') {
    for (const f of ['sku', 'name', 'unit', 'sellPrice']) if (req(d, f)) throw new ApiError(400, `${f} is required`);
    if (!UNITS.includes(d.unit)) throw new ApiError(400, 'Unit is invalid');
    if (!Number.isFinite(d.sellPrice) || d.sellPrice < 0) throw new ApiError(400, 'Selling price must be zero or more');
    if (d.costPrice !== undefined && (!Number.isFinite(d.costPrice) || d.costPrice < 0)) {
      throw new ApiError(400, 'Cost price must be zero or more');
    }
    if (d.reorderLevel !== undefined && (!Number.isFinite(d.reorderLevel) || d.reorderLevel < 0)) {
      throw new ApiError(400, 'Reorder level must be zero or more');
    }
    if (d.supplierId && !db.suppliers.some((s) => s.id === d.supplierId)) throw new ApiError(400, 'Unknown supplier');
    const sku = String(d.sku).toUpperCase();
    if (db.products.some((p) => p.id !== opts.id && p.sku.toUpperCase() === sku)) {
      throw new ApiError(409, `SKU ${sku} already exists`);
    }
  }

  if (coll === 'customers') {
    if (req(d, 'name')) throw new ApiError(400, 'Name is required');
    if (d.phone && !PHONE_RE.test(d.phone)) throw new ApiError(400, 'Phone number is invalid');
    if (d.email && !EMAIL_RE.test(d.email)) throw new ApiError(400, 'Email is invalid');
    if (!Number.isFinite(d.creditLimit) || d.creditLimit < 0) throw new ApiError(400, 'Credit limit must be zero or more');
  }

  if (coll === 'suppliers') {
    if (req(d, 'name')) throw new ApiError(400, 'Name is required');
    if (d.phone && !PHONE_RE.test(d.phone)) throw new ApiError(400, 'Phone number is invalid');
    if (d.email && !EMAIL_RE.test(d.email)) throw new ApiError(400, 'Email is invalid');
  }

  if (coll === 'expenses') {
    if (req(d, 'category')) throw new ApiError(400, 'Category is required');
    if (!Number.isFinite(d.amount) || d.amount <= 0) throw new ApiError(400, 'Amount must be greater than zero');
    if (!DATE_RE.test(d.date || '')) throw new ApiError(400, 'Date must be YYYY-MM-DD');
  }
}

// ---------- presenters (hide cost data from cashiers) ----------
const isOwner = (session) => session.role === 'owner';

function presentProduct(db, p, role) {
  const supplier = db.suppliers.find((s) => s.id === p.supplierId);
  const base = {
    ...p,
    supplierName: supplier ? supplier.name : '',
    isLow: p.stock <= p.reorderLevel,
  };
  if (role !== 'owner') delete base.costPrice;
  return base;
}

function presentSale(sale, role) {
  const items = sale.items.map((i) => {
    const copy = { ...i };
    if (role !== 'owner') delete copy.costAtSale;
    return copy;
  });
  return { ...sale, items };
}

function enrichSale(db, sale, role) {
  const customer = db.customers.find((c) => c.id === sale.customerId);
  return { ...presentSale(sale, role), customerName: customer ? customer.name : 'Walk-in customer' };
}

const enrichCustomer = (db, c) => ({ ...c, activeDue: c.balance });

function labelOf(collection, r) {
  if (collection === 'products') return `${r.name} (${r.sku}): ${r.stock} ${r.unit} in stock, sells ${r.sellPrice}`;
  if (collection === 'customers') return `${r.name}, due ${r.balance}`;
  if (collection === 'sales') return `${r.number} on ${r.date}: ${r.customerName}, total ${r.total} (${r.status})`;
  return `${r.name}`;
}

function matches(fields, query) {
  const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return terms.every((t) => fields.some((f) => String(f ?? '').toLowerCase().includes(t)));
}

function paginate(items, query) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), 100);
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const total = items.length;
  return {
    items: items.slice((page - 1) * limit, page * limit),
    total,
    page,
    pages: Math.max(Math.ceil(total / limit), 1),
    limit,
  };
}

function audit(req, db, action, collection, id, summary) {
  db.audit.unshift({ at: new Date().toISOString(), user: req.session.username, action, collection, id, summary });
  db.audit = db.audit.slice(0, 1000);
}

// ---------- public routes ----------
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    version: '2.0.0',
    aiEnabled: Boolean(process.env.ANTHROPIC_API_KEY),
    ownerLoginEnabled: Boolean(OWNER_PASSWORD),
  });
});

// ---------- auth ----------
const loginAttempts = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip) || { count: 0, reset: now + LOGIN_WINDOW_MS };
  if (now > rec.reset) {
    rec.count = 0;
    rec.reset = now + LOGIN_WINDOW_MS;
  }
  rec.count += 1;
  loginAttempts.set(ip, rec);
  return rec.count > LOGIN_MAX_ATTEMPTS;
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

app.post('/api/auth/login', (req, res) => {
  if (rateLimited(req.ip)) return res.status(429).json({ error: 'Too many login attempts. Please wait 15 minutes.' });
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const db = loadDB();
  if (!db.users.length) return res.status(503).json({ error: 'No staff accounts exist. Set ADMIN_PASSWORD on the server.' });
  const user = db.users.find((u) => u.username === username && u.active);
  if (!user || !checkPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  loginAttempts.delete(req.ip);
  const token = signToken({ user: user.username, name: user.name, role: user.role });
  res.json({ token, user: { username: user.username, name: user.name, role: user.role } });
});

// Everything below needs a valid, active staff account.
app.use('/api', (req, res, next) => {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const session = verifyToken(token);
  if (!session) return res.status(401).json({ error: 'Please log in' });
  const db = loadDB();
  const user = db.users.find((u) => u.username === session.user && u.active);
  if (!user) return res.status(401).json({ error: 'Please log in' });
  req.session = { username: user.username, name: user.name, role: user.role };
  next();
});

const requireOwner = (req, res, next) => {
  if (!isOwner(req.session)) return res.status(403).json({ error: 'Only the owner can do this' });
  next();
};

app.get('/api/me', (req, res) => res.json(req.session));

app.post('/api/me/password', (req, res) => {
  const db = loadDB();
  const user = db.users.find((u) => u.username === req.session.username);
  const { currentPassword = '', newPassword = '' } = req.body || {};
  if (!checkPassword(currentPassword, user.passwordHash)) throw new ApiError(401, 'Current password is wrong');
  if (String(newPassword).length < 8) throw new ApiError(400, 'New password must be at least 8 characters');
  user.passwordHash = hashPassword(String(newPassword));
  audit(req, db, 'update', 'users', user.id, `${user.username} changed their password`);
  saveDB(db);
  res.json({ ok: true });
});

// ---------- settings ----------
app.get('/api/settings', (req, res) => res.json(loadDB().settings));

app.put('/api/settings', requireOwner, (req, res) => {
  const db = loadDB();
  const shopName = String(req.body?.shopName || '').trim().slice(0, 80);
  const taxRate = Number(req.body?.taxRate ?? db.settings.taxRate);
  if (shopName.length < 2) throw new ApiError(400, 'Shop name is required');
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 30) throw new ApiError(400, 'Tax rate must be between 0 and 30');
  db.settings = { ...db.settings, shopName, taxRate: round2(taxRate) };
  audit(req, db, 'update', 'settings', 'settings', `Shop settings updated (${shopName}, tax ${taxRate}%)`);
  saveDB(db);
  res.json(db.settings);
});

// ---------- dashboard ----------
app.get('/api/dashboard', (req, res) => {
  const db = loadDB();
  const today = todayInTZ();
  const todays = db.sales.filter((s) => s.status === 'Completed' && s.date === today);
  const revenue = todays.reduce((sum, s) => sum + s.subtotal - s.discount, 0);
  const cogs = todays.reduce((sum, s) => sum + s.items.reduce((c, i) => c + i.costAtSale * i.qty, 0), 0);
  const lowStock = db.products.filter((p) => p.active && p.stock <= p.reorderLevel);
  const dues = db.customers.filter((c) => c.balance > 0);
  const recent = [...db.sales].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6)
    .map((s) => enrichSale(db, s, req.session.role));
  res.json({
    today: { date: today, salesCount: todays.length, revenue: round2(revenue), total: round2(todays.reduce((s, x) => s + x.total, 0)) },
    profitToday: isOwner(req.session) ? round2(revenue - cogs) : null,
    lowStock: lowStock.length,
    lowStockItems: lowStock.slice(0, 6).map((p) => presentProduct(db, p, req.session.role)),
    dues: { count: dues.length, amount: round2(dues.reduce((s, c) => s + c.balance, 0)) },
    products: db.products.filter((p) => p.active).length,
    recentSales: recent,
    recentActivity: isOwner(req.session) ? db.audit.slice(0, 6) : [],
  });
});

// ---------- products ----------
app.get('/api/products', (req, res) => {
  const db = loadDB();
  const q = req.query;
  let items = db.products;
  if (q.active !== 'all') items = items.filter((p) => p.active);
  if (q.q) items = items.filter((p) => matches([p.name, p.sku, p.category], q.q));
  if (q.category) items = items.filter((p) => p.category === q.category);
  if (q.lowStock === '1') items = items.filter((p) => p.stock <= p.reorderLevel);
  items = [...items].sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => presentProduct(db, p, req.session.role));
  res.json(paginate(items, q));
});

app.post('/api/products', requireOwner, (req, res) => {
  const db = loadDB();
  const data = coerce('products', clean(req.body || {}, FIELDS.products));
  data.sku = String(data.sku || '').toUpperCase();
  data.stock = data.stock ?? 0;
  data.costPrice = data.costPrice ?? 0;
  data.reorderLevel = data.reorderLevel ?? 0;
  data.active = data.active ?? true;
  validate('products', data, db);
  db.counters.product += 1;
  const item = { id: newId('pr'), ...data, createdAt: new Date().toISOString() };
  db.products.push(item);
  audit(req, db, 'create', 'products', item.id, `Added ${item.name} (${item.sku})`);
  saveDB(db);
  res.status(201).json(presentProduct(db, item, req.session.role));
});

app.put('/api/products/:id', requireOwner, (req, res) => {
  const db = loadDB();
  const idx = db.products.findIndex((p) => p.id === req.params.id);
  if (idx === -1) throw new ApiError(404, 'Product not found');
  const data = coerce('products', clean(req.body || {}, FIELDS.products.filter((f) => f !== 'stock')));
  if (data.sku) data.sku = String(data.sku).toUpperCase();
  const merged = { ...db.products[idx], ...data };
  validate('products', merged, db, { id: req.params.id });
  db.products[idx] = { ...merged, updatedAt: new Date().toISOString() };
  audit(req, db, 'update', 'products', req.params.id, `Updated ${merged.name}`);
  saveDB(db);
  res.json(presentProduct(db, db.products[idx], req.session.role));
});

app.delete('/api/products/:id', requireOwner, (req, res) => {
  const db = loadDB();
  const product = db.products.find((p) => p.id === req.params.id);
  if (!product) throw new ApiError(404, 'Product not found');
  const used = db.sales.some((s) => s.items.some((i) => i.productId === product.id))
    || db.purchases.some((p) => p.items.some((i) => i.productId === product.id));
  if (used) throw new ApiError(409, 'This product has sales or purchases. Deactivate it instead.');
  db.products = db.products.filter((p) => p.id !== product.id);
  audit(req, db, 'delete', 'products', product.id, `Deleted ${product.name}`);
  saveDB(db);
  res.json({ ok: true });
});

// Stock count correction. Every change needs a reason so the audit trail explains it.
app.post('/api/products/:id/adjust', requireOwner, (req, res) => {
  const db = loadDB();
  const product = db.products.find((p) => p.id === req.params.id);
  if (!product) throw new ApiError(404, 'Product not found');
  const delta = round3(Number(req.body?.change));
  const reason = String(req.body?.reason || '').trim();
  if (!Number.isFinite(delta) || delta === 0) throw new ApiError(400, 'Enter a stock change other than zero');
  if (!reason) throw new ApiError(400, 'A reason is required');
  if (product.stock + delta < 0) throw new ApiError(422, 'Stock cannot go below zero');
  product.stock = round3(product.stock + delta);
  audit(req, db, 'adjust', 'products', product.id, `${product.name} stock ${delta > 0 ? '+' : ''}${delta} ${product.unit}: ${reason}`);
  saveDB(db);
  res.json(presentProduct(db, product, req.session.role));
});

// ---------- customers ----------
app.get('/api/customers', (req, res) => {
  const db = loadDB();
  let items = db.customers;
  if (req.query.q) items = items.filter((c) => matches([c.name, c.phone, c.email], req.query.q));
  if (req.query.due === '1') items = items.filter((c) => c.balance > 0);
  items = [...items].sort((a, b) => a.name.localeCompare(b.name)).map((c) => enrichCustomer(db, c));
  res.json(paginate(items, req.query));
});

app.get('/api/customers/:id', (req, res) => {
  const db = loadDB();
  const customer = db.customers.find((c) => c.id === req.params.id);
  if (!customer) throw new ApiError(404, 'Customer not found');
  res.json({
    customer: enrichCustomer(db, customer),
    sales: db.sales.filter((s) => s.customerId === customer.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((s) => enrichSale(db, s, req.session.role)),
    payments: db.payments.filter((p) => p.customerId === customer.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  });
});

app.post('/api/customers', (req, res) => {
  const db = loadDB();
  const data = coerce('customers', clean(req.body || {}, FIELDS.customers));
  data.creditLimit = data.creditLimit ?? 0;
  validate('customers', data, db);
  db.counters.customer += 1;
  const item = { id: newId('cu'), ...data, balance: 0, createdAt: new Date().toISOString() };
  db.customers.push(item);
  audit(req, db, 'create', 'customers', item.id, `Added customer ${item.name}`);
  saveDB(db);
  res.status(201).json(enrichCustomer(db, item));
});

app.put('/api/customers/:id', (req, res) => {
  const db = loadDB();
  const idx = db.customers.findIndex((c) => c.id === req.params.id);
  if (idx === -1) throw new ApiError(404, 'Customer not found');
  const data = coerce('customers', clean(req.body || {}, FIELDS.customers));
  if (!isOwner(req.session)) delete data.creditLimit;
  const merged = { ...db.customers[idx], ...data };
  validate('customers', merged, db);
  db.customers[idx] = { ...merged, updatedAt: new Date().toISOString() };
  audit(req, db, 'update', 'customers', req.params.id, `Updated customer ${merged.name}`);
  saveDB(db);
  res.json(enrichCustomer(db, db.customers[idx]));
});

// Record a payment against a customer's outstanding due.
app.post('/api/customers/:id/payments', (req, res) => {
  const db = loadDB();
  const customer = db.customers.find((c) => c.id === req.params.id);
  if (!customer) throw new ApiError(404, 'Customer not found');
  const amount = round2(Number(req.body?.amount));
  const method = req.body?.paymentMethod || 'Cash';
  if (!Number.isFinite(amount) || amount <= 0) throw new ApiError(400, 'Amount must be greater than zero');
  if (amount > customer.balance) throw new ApiError(400, `Amount is more than the due (${customer.balance})`);
  if (!['Cash', 'Card', 'Mobile banking'].includes(method)) throw new ApiError(400, 'Payment method is invalid');
  customer.balance = round2(customer.balance - amount);
  const payment = { id: newId('py'), customerId: customer.id, amount, method, date: todayInTZ(), by: req.session.username, createdAt: new Date().toISOString() };
  db.payments.push(payment);
  audit(req, db, 'payment', 'customers', customer.id, `${customer.name} paid ${amount} by ${method}`);
  saveDB(db);
  res.status(201).json({ payment, customer: enrichCustomer(db, customer) });
});

app.delete('/api/customers/:id', requireOwner, (req, res) => {
  const db = loadDB();
  const customer = db.customers.find((c) => c.id === req.params.id);
  if (!customer) throw new ApiError(404, 'Customer not found');
  if (db.sales.some((s) => s.customerId === customer.id) || customer.balance > 0) {
    throw new ApiError(409, 'This customer has sales or dues and cannot be deleted');
  }
  db.customers = db.customers.filter((c) => c.id !== customer.id);
  audit(req, db, 'delete', 'customers', customer.id, `Deleted customer ${customer.name}`);
  saveDB(db);
  res.json({ ok: true });
});

// ---------- suppliers ----------
app.get('/api/suppliers', requireOwner, (req, res) => {
  const db = loadDB();
  let items = db.suppliers;
  if (req.query.q) items = items.filter((s) => matches([s.name, s.company, s.phone], req.query.q));
  items = [...items].sort((a, b) => a.name.localeCompare(b.name));
  res.json(paginate(items, req.query));
});

app.post('/api/suppliers', requireOwner, (req, res) => {
  const db = loadDB();
  const data = coerce('suppliers', clean(req.body || {}, FIELDS.suppliers));
  validate('suppliers', data, db);
  db.counters.supplier += 1;
  const item = { id: newId('su'), ...data, createdAt: new Date().toISOString() };
  db.suppliers.push(item);
  audit(req, db, 'create', 'suppliers', item.id, `Added supplier ${item.name}`);
  saveDB(db);
  res.status(201).json(item);
});

app.put('/api/suppliers/:id', requireOwner, (req, res) => {
  const db = loadDB();
  const idx = db.suppliers.findIndex((s) => s.id === req.params.id);
  if (idx === -1) throw new ApiError(404, 'Supplier not found');
  const data = coerce('suppliers', clean(req.body || {}, FIELDS.suppliers));
  const merged = { ...db.suppliers[idx], ...data };
  validate('suppliers', merged, db);
  db.suppliers[idx] = { ...merged, updatedAt: new Date().toISOString() };
  audit(req, db, 'update', 'suppliers', req.params.id, `Updated supplier ${merged.name}`);
  saveDB(db);
  res.json(db.suppliers[idx]);
});

app.delete('/api/suppliers/:id', requireOwner, (req, res) => {
  const db = loadDB();
  const supplier = db.suppliers.find((s) => s.id === req.params.id);
  if (!supplier) throw new ApiError(404, 'Supplier not found');
  if (db.products.some((p) => p.supplierId === supplier.id) || db.purchases.some((p) => p.supplierId === supplier.id)) {
    throw new ApiError(409, 'This supplier is linked to products or purchases');
  }
  db.suppliers = db.suppliers.filter((s) => s.id !== supplier.id);
  audit(req, db, 'delete', 'suppliers', supplier.id, `Deleted supplier ${supplier.name}`);
  saveDB(db);
  res.json({ ok: true });
});

// ---------- sales (point of sale) ----------
app.get('/api/sales', (req, res) => {
  const db = loadDB();
  const q = req.query;
  let items = db.sales;
  if (q.status) items = items.filter((s) => s.status === q.status);
  if (q.from) items = items.filter((s) => s.date >= q.from);
  if (q.to) items = items.filter((s) => s.date <= q.to);
  if (q.customerId) items = items.filter((s) => s.customerId === q.customerId);
  if (q.q) items = items.filter((s) => matches([s.number, s.date], q.q));
  items = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((s) => enrichSale(db, s, req.session.role));
  res.json(paginate(items, q));
});

app.get('/api/sales/:id', (req, res) => {
  const db = loadDB();
  const sale = db.sales.find((s) => s.id === req.params.id);
  if (!sale) throw new ApiError(404, 'Sale not found');
  res.json(enrichSale(db, sale, req.session.role));
});

app.post('/api/sales', (req, res) => {
  const db = loadDB();
  const body = req.body || {};
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length || rawItems.length > MAX_SALE_LINES) {
    throw new ApiError(400, `Add between 1 and ${MAX_SALE_LINES} items`);
  }

  // Combine repeated products, then check stock once per product.
  const wanted = new Map();
  for (const it of rawItems) {
    const product = db.products.find((p) => p.id === it.productId);
    if (!product || !product.active) throw new ApiError(400, 'Unknown or inactive product in cart');
    const qty = round3(Number(it.qty));
    if (!(qty > 0) || qty > 100000) throw new ApiError(400, 'Quantity must be greater than zero');
    if (!FRACTIONAL_UNITS.includes(product.unit) && !Number.isInteger(qty)) {
      throw new ApiError(400, `${product.name} is sold in whole ${product.unit}`);
    }
    wanted.set(product.id, round3((wanted.get(product.id) || 0) + qty));
  }
  for (const [productId, qty] of wanted) {
    const p = db.products.find((x) => x.id === productId);
    if (p.stock < qty) throw new ApiError(422, `Only ${p.stock} ${p.unit} of ${p.name} in stock`);
  }

  const lines = [...wanted].map(([productId, qty]) => {
    const p = db.products.find((x) => x.id === productId);
    return {
      productId: p.id, name: p.name, unit: p.unit, qty,
      unitPrice: p.sellPrice, costAtSale: p.costPrice, lineTotal: round2(qty * p.sellPrice),
    };
  });
  const subtotal = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
  const discount = round2(Number(body.discount) || 0);
  if (discount < 0 || discount > subtotal) throw new ApiError(400, 'Discount must be between 0 and the subtotal');
  const taxable = round2(subtotal - discount);
  const tax = round2((taxable * (db.settings.taxRate || 0)) / 100);
  const total = round2(taxable + tax);

  const method = body.paymentMethod || 'Cash';
  if (!PAYMENT_METHODS.includes(method)) throw new ApiError(400, 'Payment method is invalid');
  const customer = body.customerId ? db.customers.find((c) => c.id === body.customerId) : null;
  if (body.customerId && !customer) throw new ApiError(400, 'Unknown customer');

  const paid = body.amountPaid === undefined || body.amountPaid === ''
    ? (method === 'Credit' ? 0 : total)
    : round2(Number(body.amountPaid));
  if (!Number.isFinite(paid) || paid < 0 || paid > total) throw new ApiError(400, 'Amount paid must be between 0 and the total');
  const due = round2(total - paid);
  if (due > 0) {
    if (!customer) throw new ApiError(400, 'Select a customer to record an amount due');
    if (customer.creditLimit > 0 && round2(customer.balance + due) > customer.creditLimit) {
      throw new ApiError(422, `Credit limit exceeded for ${customer.name} (limit ${customer.creditLimit})`);
    }
  }

  for (const l of lines) {
    const p = db.products.find((x) => x.id === l.productId);
    p.stock = round3(p.stock - l.qty);
  }
  if (customer && due > 0) customer.balance = round2(customer.balance + due);

  db.counters.sale += 1;
  const sale = {
    id: newId('sl'),
    number: `INV-${pad(db.counters.sale)}`,
    date: todayInTZ(),
    customerId: customer ? customer.id : null,
    items: lines,
    subtotal, discount, tax, total, paid, due,
    paymentMethod: method,
    status: 'Completed',
    cashier: req.session.username,
    createdAt: new Date().toISOString(),
  };
  db.sales.push(sale);
  audit(req, db, 'create', 'sales', sale.id, `${sale.number}: ${total} ${db.settings.currency} (${method})`);
  saveDB(db);
  res.status(201).json(enrichSale(db, sale, req.session.role));
});

// Voiding returns the stock and reverses any due. Only the owner can void.
app.post('/api/sales/:id/void', requireOwner, (req, res) => {
  const db = loadDB();
  const sale = db.sales.find((s) => s.id === req.params.id);
  if (!sale) throw new ApiError(404, 'Sale not found');
  if (sale.status !== 'Completed') throw new ApiError(409, `Sale is already ${sale.status.toLowerCase()}`);
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw new ApiError(400, 'A reason is required to void a sale');
  for (const l of sale.items) {
    const p = db.products.find((x) => x.id === l.productId);
    if (p) p.stock = round3(p.stock + l.qty);
  }
  const customer = db.customers.find((c) => c.id === sale.customerId);
  if (customer && sale.due > 0) customer.balance = round2(Math.max(0, customer.balance - sale.due));
  sale.status = 'Voided';
  sale.voidReason = reason;
  sale.voidedAt = new Date().toISOString();
  audit(req, db, 'void', 'sales', sale.id, `${sale.number} voided: ${reason}`);
  saveDB(db);
  res.json(enrichSale(db, sale, req.session.role));
});

// ---------- purchases (stock in) ----------
app.get('/api/purchases', requireOwner, (req, res) => {
  const db = loadDB();
  const items = [...db.purchases].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((p) => {
      const supplier = db.suppliers.find((s) => s.id === p.supplierId);
      return { ...p, supplierName: supplier ? supplier.name : 'Unknown' };
    });
  res.json(paginate(items, req.query));
});

app.post('/api/purchases', requireOwner, (req, res) => {
  const db = loadDB();
  const body = req.body || {};
  const supplier = db.suppliers.find((s) => s.id === body.supplierId);
  if (!supplier) throw new ApiError(400, 'Select a supplier');
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length || rawItems.length > MAX_PURCHASE_LINES) {
    throw new ApiError(400, `Add between 1 and ${MAX_PURCHASE_LINES} items`);
  }
  const lines = rawItems.map((it) => {
    const product = db.products.find((p) => p.id === it.productId);
    if (!product) throw new ApiError(400, 'Unknown product');
    const qty = round3(Number(it.qty));
    const unitCost = round2(Number(it.unitCost));
    if (!(qty > 0)) throw new ApiError(400, 'Quantity must be greater than zero');
    if (!Number.isFinite(unitCost) || unitCost < 0) throw new ApiError(400, 'Unit cost must be zero or more');
    return { productId: product.id, name: product.name, unit: product.unit, qty, unitCost, lineTotal: round2(qty * unitCost) };
  });
  for (const l of lines) {
    const p = db.products.find((x) => x.id === l.productId);
    p.stock = round3(p.stock + l.qty);
    p.costPrice = l.unitCost; // latest purchase price becomes the cost
  }
  db.counters.purchase += 1;
  const purchase = {
    id: newId('pu'),
    number: `PUR-${pad(db.counters.purchase)}`,
    supplierId: supplier.id,
    date: DATE_RE.test(body.date || '') ? body.date : todayInTZ(),
    items: lines,
    total: round2(lines.reduce((s, l) => s + l.lineTotal, 0)),
    note: String(body.note || '').slice(0, 300),
    createdAt: new Date().toISOString(),
  };
  db.purchases.push(purchase);
  audit(req, db, 'create', 'purchases', purchase.id, `${purchase.number} from ${supplier.name}: ${purchase.total}`);
  saveDB(db);
  res.status(201).json(purchase);
});

// ---------- expenses ----------
app.get('/api/expenses', requireOwner, (req, res) => {
  const db = loadDB();
  let items = db.expenses;
  if (req.query.from) items = items.filter((e) => e.date >= req.query.from);
  if (req.query.to) items = items.filter((e) => e.date <= req.query.to);
  items = [...items].sort((a, b) => b.date.localeCompare(a.date));
  res.json(paginate(items, req.query));
});

app.post('/api/expenses', requireOwner, (req, res) => {
  const db = loadDB();
  const data = coerce('expenses', clean(req.body || {}, FIELDS.expenses));
  data.date = data.date || todayInTZ();
  validate('expenses', data, db);
  const item = { id: newId('ex'), ...data, createdAt: new Date().toISOString() };
  db.expenses.push(item);
  audit(req, db, 'create', 'expenses', item.id, `Expense ${item.amount} for ${item.category}`);
  saveDB(db);
  res.status(201).json(item);
});

app.delete('/api/expenses/:id', requireOwner, (req, res) => {
  const db = loadDB();
  const item = db.expenses.find((e) => e.id === req.params.id);
  if (!item) throw new ApiError(404, 'Expense not found');
  db.expenses = db.expenses.filter((e) => e.id !== item.id);
  audit(req, db, 'delete', 'expenses', item.id, `Deleted expense ${item.amount} (${item.category})`);
  saveDB(db);
  res.json({ ok: true });
});

// ---------- reports ----------
app.get('/api/reports/summary', requireOwner, (req, res) => {
  const db = loadDB();
  const from = DATE_RE.test(req.query.from || '') ? req.query.from : monthStart();
  const to = DATE_RE.test(req.query.to || '') ? req.query.to : todayInTZ();
  if (from > to) throw new ApiError(400, 'Start date must be before end date');

  const sales = db.sales.filter((s) => s.status === 'Completed' && s.date >= from && s.date <= to);
  const revenue = round2(sales.reduce((s, x) => s + x.subtotal - x.discount, 0));
  const cogs = round2(sales.reduce((s, x) => s + x.items.reduce((c, i) => c + i.costAtSale * i.qty, 0), 0));
  const discounts = round2(sales.reduce((s, x) => s + x.discount, 0));
  const tax = round2(sales.reduce((s, x) => s + x.tax, 0));
  const expenses = round2(db.expenses.filter((e) => e.date >= from && e.date <= to).reduce((s, e) => s + e.amount, 0));
  const purchases = round2(db.purchases.filter((p) => p.date >= from && p.date <= to).reduce((s, p) => s + p.total, 0));

  const byDay = {};
  const byProduct = {};
  const byMethod = {};
  for (const s of sales) {
    byDay[s.date] = round2((byDay[s.date] || 0) + s.subtotal - s.discount);
    byMethod[s.paymentMethod] = round2((byMethod[s.paymentMethod] || 0) + s.total);
    for (const i of s.items) {
      const row = byProduct[i.productId] || { name: i.name, unit: i.unit, qty: 0, revenue: 0, profit: 0 };
      row.qty = round3(row.qty + i.qty);
      row.revenue = round2(row.revenue + i.lineTotal);
      row.profit = round2(row.profit + i.lineTotal - i.costAtSale * i.qty);
      byProduct[i.productId] = row;
    }
  }

  res.json({
    from, to,
    salesCount: sales.length,
    revenue,
    discounts,
    tax,
    cogs,
    grossProfit: round2(revenue - cogs),
    expenses,
    netProfit: round2(revenue - cogs - expenses),
    purchases,
    outstandingDues: round2(db.customers.reduce((s, c) => s + c.balance, 0)),
    dailySales: Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b)).map(([date, total]) => ({ date, total })),
    topProducts: Object.values(byProduct).sort((a, b) => b.revenue - a.revenue).slice(0, 8),
    paymentBreakdown: Object.entries(byMethod).map(([method, total]) => ({ method, total })),
    currency: db.settings.currency,
  });
});

// ---------- staff accounts ----------
app.get('/api/users', requireOwner, (req, res) => {
  const db = loadDB();
  res.json(db.users.map(({ passwordHash, ...u }) => u));
});

app.post('/api/users', requireOwner, (req, res) => {
  const db = loadDB();
  const username = String(req.body?.username || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const role = req.body?.role || 'cashier';
  const password = String(req.body?.password || '');
  if (!/^[a-z0-9_.-]{3,30}$/.test(username)) throw new ApiError(400, 'Username must be 3-30 letters, numbers, dots or underscores');
  if (name.length < 2) throw new ApiError(400, 'Name is required');
  if (!ROLES.includes(role)) throw new ApiError(400, 'Role is invalid');
  if (password.length < 8) throw new ApiError(400, 'Password must be at least 8 characters');
  if (db.users.some((u) => u.username === username)) throw new ApiError(409, 'That username is taken');
  const user = {
    id: newId('us'), username, name, role, passwordHash: hashPassword(password), active: true,
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  audit(req, db, 'create', 'users', user.id, `Added ${role} account ${username}`);
  saveDB(db);
  const { passwordHash, ...safe } = user;
  res.status(201).json(safe);
});

app.patch('/api/users/:id', requireOwner, (req, res) => {
  const db = loadDB();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) throw new ApiError(404, 'User not found');
  const isSelf = user.username === req.session.username;
  const body = req.body || {};
  if (isSelf && (body.active === false || (body.role && body.role !== 'owner'))) {
    throw new ApiError(409, 'You cannot deactivate or demote your own account');
  }
  if (body.role !== undefined) {
    if (!ROLES.includes(body.role)) throw new ApiError(400, 'Role is invalid');
    user.role = body.role;
  }
  if (body.active !== undefined) user.active = Boolean(body.active);
  if (body.name) user.name = String(body.name).trim().slice(0, 80);
  if (body.password) {
    if (String(body.password).length < 8) throw new ApiError(400, 'Password must be at least 8 characters');
    user.passwordHash = hashPassword(String(body.password));
  }
  audit(req, db, 'update', 'users', user.id, `Updated account ${user.username}`);
  saveDB(db);
  const { passwordHash, ...safe } = user;
  res.json(safe);
});

// ---------- audit ----------
app.get('/api/audit', requireOwner, (req, res) => {
  res.json(paginate(loadDB().audit, req.query));
});

// ---------- export ----------
const EXPORTS = {
  products: (db) => db.products.map((p) => presentProduct(db, p, 'owner')),
  customers: (db) => db.customers,
  suppliers: (db) => db.suppliers,
  sales: (db) => db.sales.map((s) => enrichSale(db, s, 'owner')).map((s) => ({ ...s, items: undefined, itemsSummary: s.items.map((i) => `${i.name} x${i.qty}`).join('; ') })),
  purchases: (db) => db.purchases.map((p) => ({ ...p, items: undefined, itemsSummary: p.items.map((i) => `${i.name} x${i.qty}`).join('; ') })),
  expenses: (db) => db.expenses,
};

function csvCell(v) {
  if (v === undefined || v === null) return '';
  const s0 = typeof v === 'object' ? JSON.stringify(v) : String(v);
  const s = /^[=+\-@]/.test(s0) ? `'${s0}` : s0; // blocks spreadsheet formula injection
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

app.get('/api/export/:collection', requireOwner, (req, res) => {
  const build = EXPORTS[req.params.collection];
  if (!build) throw new ApiError(404, 'Unknown export');
  const rows = build(loadDB()).map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)));
  const cols = rows.length ? [...new Set(rows.flatMap((r) => Object.keys(r)))] : [];
  const lines = [cols.join(',')];
  for (const r of rows) lines.push(cols.map((c) => csvCell(r[c])).join(','));
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${req.params.collection}.csv"`,
  }).send(`\uFEFF${lines.join('\n')}`);
});

// ---------- AI search ----------
const SYSTEM_PROMPT = `You are the AI assistant for a shop management system.
Answer using ONLY the shop records provided. If the records do not contain the answer, say so.
Be concise. Give amounts with the currency given in the records. Never invent records.`;

app.post('/api/ai/ask', async (req, res) => {
  const question = String(req.body?.question || '').trim().slice(0, 1000);
  if (!question) throw new ApiError(400, 'question is required');
  const db = loadDB();
  const role = req.session.role;

  const sources = {
    products: db.products.filter((p) => p.active).map((p) => presentProduct(db, p, role)),
    customers: db.customers.map((c) => enrichCustomer(db, c)),
    sales: db.sales.map((s) => enrichSale(db, s, role)),
  };
  const hits = [];
  const terms = question.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  for (const [collection, items] of Object.entries(sources)) {
    for (const record of items) {
      const text = Object.values(record).join(' ').toLowerCase();
      const score = terms.filter((t) => text.includes(t)).length;
      if (score) hits.push({ collection, score, record });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  const top = hits.slice(0, 12);
  const sourceList = top.slice(0, 8).map((h) => ({ collection: h.collection, id: h.record.id, label: labelOf(h.collection, h.record) }));

  const apiKey = process.env.ANTHROPIC_API_KEY;
  const keywordAnswer = top.length
    ? `Keyword matches (AI is off):\n${top.slice(0, 8).map((h) => `• ${labelOf(h.collection, h.record)}`).join('\n')}`
    : 'No matching records found. Add ANTHROPIC_API_KEY to enable AI answers.';
  if (!apiKey) return res.json({ aiEnabled: false, answer: keywordAnswer, sources: sourceList });

  const full = JSON.stringify({ products: sources.products, customers: sources.customers, sales: sources.sales.slice(-100) });
  const context = full.length <= 40000 ? full : JSON.stringify(top.map((h) => h.record));
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: AI_MODEL,
        max_tokens: 600,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: `Shop records (JSON):\n${context}\n\nQuestion: ${question}` }],
      }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error?.message || `HTTP ${r.status}`);
    const answer = data.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    res.json({ aiEnabled: true, answer, sources: sourceList });
  } catch (err) {
    res.json({
      aiEnabled: true,
      warning: `AI request failed (${err.message}). Showing keyword results instead.`,
      answer: keywordAnswer,
      sources: sourceList,
    });
  }
});

// ---------- errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof ApiError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Shop manager running on http://localhost:${port}`));
}

module.exports = app;
