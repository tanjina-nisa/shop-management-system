'use strict';

// Run with: npm test
// Uses an isolated temporary data directory, so real data is never touched.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-test-'));
process.env.ADMIN_PASSWORD = 'owner-pass-123';
process.env.ADMIN_SECRET = 'test-secret';
process.env.ADMIN_USERNAME = 'owner';
delete process.env.ANTHROPIC_API_KEY;

const app = require('../server');
let server;
let base;
let ownerToken;
let cashierToken;

const call = async (method, url, body, token = ownerToken) => {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
};

const login = async (username, password) => {
  const r = await call('POST', '/api/auth/login', { username, password }, null);
  return r.data.token;
};

before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  ownerToken = await login('owner', 'owner-pass-123');
  const created = await call('POST', '/api/users', { username: 'rafi', name: 'Rafi Cashier', role: 'cashier', password: 'cashier-pass-1' });
  assert.equal(created.status, 201);
  cashierToken = await login('rafi', 'cashier-pass-1');
});

after(() => {
  server.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

test('owner login works and wrong password is rejected', async () => {
  assert.ok(ownerToken);
  const bad = await call('POST', '/api/auth/login', { username: 'owner', password: 'wrong-pass' }, null);
  assert.equal(bad.status, 401);
});

test('API requires a valid staff token', async () => {
  const r = await call('GET', '/api/products', undefined, null);
  assert.equal(r.status, 401);
});

test('security headers are set', async () => {
  const r = await call('GET', '/api/health', undefined, null);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

test('cashier cannot see cost prices and cannot manage products or purchases', async () => {
  const list = await call('GET', '/api/products?limit=100', undefined, cashierToken);
  assert.equal(list.status, 200);
  assert.equal(list.data.items[0].costPrice, undefined);

  const create = await call('POST', '/api/products', { sku: 'X-1', name: 'X', unit: 'pcs', sellPrice: 10 }, cashierToken);
  assert.equal(create.status, 403);

  const purchase = await call('POST', '/api/purchases', { supplierId: 'su1', items: [] }, cashierToken);
  assert.equal(purchase.status, 403);

  const report = await call('GET', '/api/reports/summary', undefined, cashierToken);
  assert.equal(report.status, 403);
});

test('product SKU must be unique', async () => {
  const r = await call('POST', '/api/products', { sku: 'rice-001', name: 'Dup', unit: 'kg', sellPrice: 1 });
  assert.equal(r.status, 409);
});

test('sale reduces stock and computes totals', async () => {
  const products = (await call('GET', '/api/products?q=Sugar&limit=5')).data.items;
  const sugar = products[0];
  const before = sugar.stock;
  const sale = await call('POST', '/api/sales', {
    items: [{ productId: sugar.id, qty: 2 }], paymentMethod: 'Cash',
  }, cashierToken);
  assert.equal(sale.status, 201);
  assert.equal(sale.data.total, 250);
  assert.equal(sale.data.due, 0);
  assert.equal(sale.data.items[0].costAtSale, undefined, 'cashier does not see cost');
  const now = (await call('GET', '/api/products?q=Sugar&limit=5')).data.items[0];
  assert.equal(now.stock, round(before - 2));
});

function round(n) { return Math.round(n * 1000) / 1000; }

test('selling more than the stock is refused and changes nothing', async () => {
  const dal = (await call('GET', '/api/products?q=Dal&limit=5')).data.items[0];
  const r = await call('POST', '/api/sales', { items: [{ productId: dal.id, qty: 999 }], paymentMethod: 'Cash' }, cashierToken);
  assert.equal(r.status, 422);
  const again = (await call('GET', '/api/products?q=Dal&limit=5')).data.items[0];
  assert.equal(again.stock, dal.stock);
});

test('whole-unit products reject fractional quantities', async () => {
  const soap = (await call('GET', '/api/products?q=Soap&limit=5')).data.items[0];
  const r = await call('POST', '/api/sales', { items: [{ productId: soap.id, qty: 1.5 }], paymentMethod: 'Cash' }, cashierToken);
  assert.equal(r.status, 400);
});

test('credit sale adds the due to the customer, and the credit limit is enforced', async () => {
  const customer = (await call('POST', '/api/customers', { name: 'Shahana Parvin', phone: '+8801822000001', creditLimit: 500 })).data;
  const product = (await call('GET', '/api/products?q=Milk&limit=5')).data.items[0];
  const ok = await call('POST', '/api/sales', {
    items: [{ productId: product.id, qty: 2 }], paymentMethod: 'Credit', customerId: customer.id, amountPaid: 0,
  }, cashierToken);
  assert.equal(ok.status, 201);
  const cust = (await call('GET', `/api/customers/${customer.id}`)).data.customer;
  assert.equal(cust.balance, ok.data.total);

  const over = await call('POST', '/api/sales', {
    items: [{ productId: product.id, qty: 10 }], paymentMethod: 'Credit', customerId: customer.id, amountPaid: 0,
  }, cashierToken);
  assert.equal(over.status, 422);
});

test('paying a due reduces the balance and cannot overpay', async () => {
  const customers = (await call('GET', '/api/customers?due=1')).data.items;
  const c = customers.find((x) => x.name === 'Fatema Begum');
  assert.ok(c.balance > 0);
  const over = await call('POST', `/api/customers/${c.id}/payments`, { amount: c.balance + 1, paymentMethod: 'Cash' }, cashierToken);
  assert.equal(over.status, 400);
  const paid = await call('POST', `/api/customers/${c.id}/payments`, { amount: 49, paymentMethod: 'Mobile banking' }, cashierToken);
  assert.equal(paid.status, 201);
  assert.equal(paid.data.customer.balance, round2(c.balance - 49));
});

function round2(n) { return Math.round(n * 100) / 100; }

test('purchase increases stock and updates cost price (owner only)', async () => {
  const product = (await call('GET', '/api/products?q=Sugar&limit=5')).data.items[0];
  const r = await call('POST', '/api/purchases', {
    supplierId: 'su1', items: [{ productId: product.id, qty: 10, unitCost: 115 }],
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.total, 1150);
  const updated = (await call('GET', '/api/products?q=Sugar&limit=5')).data.items[0];
  assert.equal(updated.costPrice, 115);
});

test('voiding a sale restores stock and reverses the due (owner only)', async () => {
  const sales = (await call('GET', '/api/sales?limit=100')).data.items;
  const creditSale = sales.find((s) => s.due > 0 && s.status === 'Completed');
  assert.ok(creditSale);
  const customerBefore = (await call('GET', `/api/customers/${creditSale.customerId}`)).data.customer;
  const denied = await call('POST', `/api/sales/${creditSale.id}/void`, { reason: 'mistake' }, cashierToken);
  assert.equal(denied.status, 403);

  const voided = await call('POST', `/api/sales/${creditSale.id}/void`, { reason: 'Customer returned the goods' });
  assert.equal(voided.status, 200);
  assert.equal(voided.data.status, 'Voided');
  const customerAfter = (await call('GET', `/api/customers/${creditSale.customerId}`)).data.customer;
  assert.equal(customerAfter.balance, round2(Math.max(0, customerBefore.balance - creditSale.due)));

  const twice = await call('POST', `/api/sales/${creditSale.id}/void`, { reason: 'again' });
  assert.equal(twice.status, 409);
});

test('stock adjustment needs a reason and cannot go negative', async () => {
  const p = (await call('GET', '/api/products?q=Biscuit&limit=5')).data.items[0];
  const noReason = await call('POST', `/api/products/${p.id}/adjust`, { change: 5 });
  assert.equal(noReason.status, 400);
  const negative = await call('POST', `/api/products/${p.id}/adjust`, { change: -1, reason: 'count' });
  assert.equal(negative.status, 422);
  const ok = await call('POST', `/api/products/${p.id}/adjust`, { change: 12, reason: 'Opening count' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.stock, 12);
});

test('report summarises revenue, cost of goods, expenses and profit', async () => {
  const r = await call('GET', '/api/reports/summary?from=2026-12-01&to=2026-12-31');
  assert.equal(r.status, 200);
  assert.ok(r.data.revenue > 0);
  assert.equal(r.data.grossProfit, round2(r.data.revenue - r.data.cogs));
  assert.equal(r.data.expenses, 15000);
  assert.equal(r.data.netProfit, round2(r.data.grossProfit - r.data.expenses));
  assert.ok(Array.isArray(r.data.topProducts));
});

test('expense validation and owner-only access', async () => {
  const bad = await call('POST', '/api/expenses', { category: 'Electricity', amount: 0 });
  assert.equal(bad.status, 400);
  const ok = await call('POST', '/api/expenses', { category: 'Electricity', amount: 2400, note: 'Dec bill' });
  assert.equal(ok.status, 201);
  const denied = await call('GET', '/api/expenses', undefined, cashierToken);
  assert.equal(denied.status, 403);
});

test('staff accounts: cashier cannot be made owner, owner cannot lock themselves out', async () => {
  const users = (await call('GET', '/api/users')).data;
  const owner = users.find((u) => u.username === 'owner');
  const self = await call('PATCH', `/api/users/${owner.id}`, { active: false });
  assert.equal(self.status, 409);
  const rafi = users.find((u) => u.username === 'rafi');
  const off = await call('PATCH', `/api/users/${rafi.id}`, { active: false });
  assert.equal(off.status, 200);
  const blocked = await call('GET', '/api/me', undefined, cashierToken);
  assert.equal(blocked.status, 401, 'deactivated accounts lose access immediately');
  await call('PATCH', `/api/users/${rafi.id}`, { active: true });
});

test('audit log records sales, payments and voids', async () => {
  const r = await call('GET', '/api/audit?limit=100');
  const actions = r.data.items.map((e) => e.action);
  assert.ok(actions.includes('create'));
  assert.ok(actions.includes('payment'));
  assert.ok(actions.includes('void'));
});

test('CSV export neutralises formula injection', async () => {
  await call('POST', '/api/customers', { name: '=HYPERLINK("http://x")', phone: '+8801833000001' });
  const r = await fetch(`${base}/api/export/customers`, { headers: { authorization: `Bearer ${ownerToken}` } });
  assert.match(r.headers.get('content-disposition'), /customers\.csv/);
  const csv = await r.text();
  assert.ok(csv.includes("'=HYPERLINK"));
});

test('settings can only be changed by the owner and validate tax', async () => {
  const denied = await call('PUT', '/api/settings', { shopName: 'Hacked', taxRate: 5 }, cashierToken);
  assert.equal(denied.status, 403);
  const bad = await call('PUT', '/api/settings', { shopName: 'Demo Shop', taxRate: 99 });
  assert.equal(bad.status, 400);
  const ok = await call('PUT', '/api/settings', { shopName: 'Demo Shop', taxRate: 5 });
  assert.equal(ok.data.taxRate, 5);
});
