'use strict';

/* ==========================================================================
   Shop Manager: staff portal (vanilla JS, escaped rendering)
   ========================================================================== */

const TOKEN_KEY = 'shop_token';
const USER_KEY = 'shop_user';
const TZ = 'Asia/Dhaka';
const UNITS = ['pcs', 'kg', 'g', 'ltr', 'ml', 'pack', 'box', 'dozen'];
const FRACTIONAL = ['kg', 'g', 'ltr', 'ml'];
const PAYMENTS = ['Cash', 'Card', 'Mobile banking', 'Credit'];
const EXPENSE_CATEGORIES = ['Rent', 'Electricity', 'Water', 'Transport', 'Salaries', 'Packaging', 'Repairs', 'Internet & phone', 'Other'];
const CATEGORIES = ['Grocery', 'Personal Care', 'Snacks', 'Dairy', 'Beverages', 'Household', 'Other'];

const state = {
  products: { q: '', category: '', lowStock: false, showInactive: false, page: 1 },
  sales: { q: '', status: '', from: '', to: '', page: 1 },
  customers: { q: '', due: false, page: 1 },
  suppliers: { q: '', page: 1 },
  purchases: { page: 1 },
  expenses: { from: monthStart(), to: todayStr(), page: 1 },
  reports: { from: monthStart(), to: todayStr() },
  staff: {},
  audit: { page: 1 },
  pos: { q: '', category: '' },
};
let cart = [];

/* ---------- utilities ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const session = () => JSON.parse(sessionStorage.getItem(USER_KEY) || 'null') || { role: 'cashier', name: '' };
const isOwner = () => session().role === 'owner';
const money = (n) => `৳ ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const qty = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
const slug = (s) => String(s || '').toLowerCase().replace(/\s+/g, '-');
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function todayStr() { return new Date().toLocaleDateString('en-CA', { timeZone: TZ }); }
function monthStart() { return `${todayStr().slice(0, 8)}01`; }
function fmtDate(isoDate) {
  if (!isoDate) return '';
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
const badge = (text, cls = slug(text)) => `<span class="badge ${esc(cls)}">${esc(text)}</span>`;
const empty = (title, text) => `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;

function toast(message, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function readForm(form) {
  const data = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') data[el.name] = el.checked;
    else data[el.name] = el.value;
  }
  return data;
}

function pager(data, key) {
  if (!data || data.total === 0) return '';
  const from = (data.page - 1) * data.limit + 1;
  const to = Math.min(data.page * data.limit, data.total);
  return `<div class="pager"><span>Showing ${from}–${to} of ${data.total}</span>
    <div class="row">
      <button class="btn btn-secondary btn-sm" data-action="page" data-key="${key}" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}>Previous</button>
      <span>Page ${data.page} of ${data.pages}</span>
      <button class="btn btn-secondary btn-sm" data-action="page" data-key="${key}" data-page="${data.page + 1}" ${data.page >= data.pages ? 'disabled' : ''}>Next</button>
    </div></div>`;
}

/* ---------- API ---------- */
async function api(path, { method = 'GET', body, raw = false } = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (raw) {
    if (!res.ok) throw new Error('Export failed');
    return res;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
    toast('Your session has ended. Please sign in again.', 'err');
    render();
    throw new Error('Session expired');
  }
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

/* ---------- modal & confirm ---------- */
function openModal({ title, body, submitLabel = 'Save', form = '', id = '', sm = false, footer = null }) {
  const html = `<div class="modal-backdrop" data-backdrop>
    <div class="modal ${sm ? 'sm' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header><h2>${esc(title)}</h2>
        <button type="button" class="x" data-action="close-modal" aria-label="Close">×</button></header>
      <form class="modal-form" data-form="${esc(form)}" data-id="${esc(id)}">
        <div class="body">${body}<div class="form-error" role="alert"></div></div>
        <footer>${footer ?? `<button type="button" class="btn btn-secondary" data-action="close-modal">Cancel</button>
          <button type="submit" class="btn">${esc(submitLabel)}</button>`}</footer>
      </form></div></div>`;
  document.body.insertAdjacentHTML('beforeend', html);
  const backdrop = document.body.lastElementChild;
  const first = backdrop.querySelector('input, select, textarea');
  if (first) first.focus();
  return backdrop;
}

const topModal = () => { const all = document.querySelectorAll('.modal-backdrop'); return all[all.length - 1] || null; };
function closeModal(el) { (el?.closest?.('.modal-backdrop') || topModal())?.remove(); }

function confirmBox(message, { title = 'Please confirm', label = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    const backdrop = openModal({
      title, sm: true,
      body: `<p style="margin:0">${esc(message)}</p>`,
      footer: `<button type="button" class="btn btn-secondary" data-confirm="no">Cancel</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : ''}" data-confirm="yes">${esc(label)}</button>`,
    });
    backdrop.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-confirm]');
      if (!btn) return;
      backdrop.remove();
      resolve(btn.dataset.confirm === 'yes');
    });
  });
}

/* ==========================================================================
   Routes and shell
   ========================================================================== */

const routes = {
  dashboard: { title: 'Dashboard', nav: 'dashboard', render: viewDashboard },
  pos: { title: 'New sale', nav: 'pos', render: viewPOS },
  sales: { title: 'Sales history', nav: 'sales', render: viewSales },
  products: { title: 'Products & stock', nav: 'products', render: viewProducts },
  purchases: { title: 'Purchases', nav: 'purchases', owner: true, render: viewPurchases },
  customers: { title: 'Customers & dues', nav: 'customers', render: viewCustomers },
  customer: { title: 'Customer', nav: 'customers', render: viewCustomerDetail },
  suppliers: { title: 'Suppliers', nav: 'suppliers', owner: true, render: viewSuppliers },
  expenses: { title: 'Expenses', nav: 'expenses', owner: true, render: viewExpenses },
  reports: { title: 'Reports', nav: 'reports', owner: true, render: viewReports },
  staff: { title: 'Staff accounts', nav: 'staff', owner: true, render: viewStaff },
  settings: { title: 'Shop settings', nav: 'settings', owner: true, render: viewSettings },
  audit: { title: 'Audit log', nav: 'audit', owner: true, render: viewAudit },
  ai: { title: 'AI search', nav: 'ai', render: viewAI },
};

function parseRoute() {
  const [name = 'dashboard', id] = location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  if (name === 'customers' && id) return { name: 'customer', id };
  return { name: routes[name] ? name : 'dashboard', id };
}

function navLink(key, label, active) {
  return `<a href="#/${key}" class="${active === key ? 'active' : ''}">${esc(label)}</a>`;
}

function shellHTML(activeNav) {
  const me = session();
  const owner = me.role === 'owner';
  return `<div class="app">
    <aside class="sidebar">
      <a class="brand" href="/" title="Go to homepage"><span class="brand-mark">S</span>
        <div><div class="brand-name" id="shop-name">Shop Manager</div><div class="brand-sub">Staff portal</div></div></a>
      <div class="nav-group"><div class="nav-label">Selling</div><nav class="nav">
        ${navLink('dashboard', 'Dashboard', activeNav)}${navLink('pos', 'New sale', activeNav)}${navLink('sales', 'Sales history', activeNav)}</nav></div>
      <div class="nav-group"><div class="nav-label">Stock</div><nav class="nav">
        ${navLink('products', 'Products & stock', activeNav)}${owner ? navLink('purchases', 'Purchases', activeNav) : ''}</nav></div>
      <div class="nav-group"><div class="nav-label">People</div><nav class="nav">
        ${navLink('customers', 'Customers & dues', activeNav)}${owner ? navLink('suppliers', 'Suppliers', activeNav) : ''}</nav></div>
      ${owner ? `<div class="nav-group"><div class="nav-label">Money</div><nav class="nav">
        ${navLink('expenses', 'Expenses', activeNav)}${navLink('reports', 'Reports', activeNav)}</nav></div>` : ''}
      <div class="nav-group"><div class="nav-label">Admin</div><nav class="nav">
        ${owner ? navLink('staff', 'Staff accounts', activeNav) + navLink('settings', 'Shop settings', activeNav) : ''}
        ${owner ? navLink('audit', 'Audit log', activeNav) : ''}${navLink('ai', 'AI search', activeNav)}</nav></div>
      <div class="sidebar-foot">
        <div class="who"><div class="avatar">${esc((me.name || 'S')[0].toUpperCase())}</div>
          <div><div>${esc(me.name || me.username || 'Staff')}</div><small>${owner ? 'Owner' : 'Cashier'}</small></div></div>
        <button class="btn-ghost link-btn" data-action="password" style="background:none">Change password</button>
        <button class="btn-ghost link-btn" data-action="logout" style="background:none">Sign out</button>
      </div>
    </aside>
    <div class="main">
      <header class="topbar"><div><div class="crumbs" id="crumbs"></div><h1 id="page-title"></h1></div>
        <div class="topbar-actions" id="topbar-actions"></div></header>
      <div class="content" id="content"><div class="empty">Loading…</div></div>
    </div></div>`;
}

async function render() {
  if (!sessionStorage.getItem(TOKEN_KEY)) return renderLogin();
  const route = parseRoute();
  const def = routes[route.name];
  document.title = `${def.title} | Shop Manager`;
  $('#root').innerHTML = shellHTML(def.nav);
  if (def.owner && !isOwner()) {
    setHeader(def.title, 'Restricted');
    $('#content').innerHTML = empty('Owner access only', 'Ask the shop owner to open this page.');
    return;
  }
  try {
    await def.render(route.id);
  } catch (err) {
    if (err.message !== 'Session expired') {
      $('#content').innerHTML = `<div class="card"><h2>Something went wrong</h2><p class="muted">${esc(err.message)}</p></div>`;
    }
  }
}

function setHeader(title, crumbs = '', actions = '') {
  document.title = `${title} | Shop Manager`;
  $('#page-title').textContent = title;
  $('#crumbs').textContent = crumbs;
  $('#topbar-actions').innerHTML = actions;
}

function renderLogin() {
  document.title = 'Staff sign in | Shop Manager';
  $('#root').innerHTML = `<div class="login-page">
    <section class="login-hero">
      <div class="brand" style="padding:0"><span class="brand-mark">S</span>
        <div><div class="brand-name">Shop Manager</div><div class="brand-sub">Retail & stock management</div></div></div>
      <h1>Sell faster, track every taka.</h1>
      <p>Point of sale, stock, purchases, customer dues, expenses and profit reports in one place.</p>
      <ul><li>Barcode-ready product search and quick checkout</li><li>Automatic stock updates on every sale and purchase</li><li>Owner and cashier roles with a full audit trail</li></ul>
    </section>
    <section class="login-card-wrap"><div class="card login-card">
      <h2>Staff sign in</h2>
      <p class="muted" style="margin:6px 0 0">Use the username and password your shop owner gave you.</p>
      <form class="stack" data-form="login">
        <label class="field"><span>Username</span><input name="username" required autocomplete="username"></label>
        <label class="field"><span>Password</span><input name="password" type="password" required autocomplete="current-password"></label>
        <div class="form-error" role="alert"></div>
        <button class="btn btn-block" type="submit">Sign in</button>
      </form>
      <p class="small muted" style="margin-top:18px"><a href="/">← Back to home</a></p>
    </div></section></div>`;
  $('[name="username"]')?.focus();
}

/* ==========================================================================
   Dashboard
   ========================================================================== */
async function viewDashboard() {
  setHeader('Dashboard', fmtDate(todayStr()), `<button class="btn" data-action="go" data-to="#/pos">New sale</button>`);
  const d = await api('/dashboard');
  $('#content').innerHTML = `
    <div class="grid-kpi">
      <div class="card kpi"><div class="label">Sales today</div><div class="value">${d.today.salesCount}</div><div class="hint">Completed invoices</div></div>
      <div class="card kpi"><div class="label">Revenue today</div><div class="value">${money(d.today.revenue)}</div><div class="hint">Before tax</div></div>
      ${d.profitToday !== null ? `<div class="card kpi"><div class="label">Gross profit today</div><div class="value">${money(d.profitToday)}</div><div class="hint">Revenue minus cost</div></div>` : ''}
      <div class="card kpi"><div class="label">Low stock items</div><div class="value">${d.lowStock}</div><div class="hint">${d.products} active products</div></div>
      <div class="card kpi"><div class="label">Customer dues</div><div class="value">${money(d.dues.amount)}</div><div class="hint">${d.dues.count} customer${d.dues.count === 1 ? '' : 's'} owe money</div></div>
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-head"><h2>Recent sales</h2><a href="#/sales" class="small">All sales →</a></div>
        ${d.recentSales.length ? `<div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Customer</th><th>Time</th><th class="num">Total</th><th>Payment</th></tr></thead>
          <tbody>${d.recentSales.map((s) => `<tr><td class="mono">${esc(s.number)}</td><td>${esc(s.customerName)}</td>
            <td>${esc(fmtDateTime(s.createdAt))}</td><td class="num">${money(s.total)}</td><td>${badge(s.paymentMethod, slug(s.paymentMethod))}</td></tr>`).join('')}</tbody></table></div>`
          : empty('No sales yet', 'Your first sale will show up here.')}
      </div>
      <div class="card"><div class="card-head"><h2>Low stock</h2><a href="#/products?low=1" class="small">Manage →</a></div>
        ${d.lowStockItems.length ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Stock</th></tr></thead><tbody>
          ${d.lowStockItems.map((p) => `<tr><td><div class="person"><strong>${esc(p.name)}</strong><small>${esc(p.sku)}</small></div></td>
          <td class="num"><span class="badge warn">${qty(p.stock)} ${esc(p.unit)}</span></td></tr>`).join('')}</tbody></table></div>`
          : empty('Stock looks healthy', 'No products are below their reorder level.')}
      </div>
    </div>
    ${d.recentActivity.length ? `<div class="card"><div class="card-head"><h2>Recent activity</h2><a href="#/audit" class="small">Audit log →</a></div>
      <ul class="timeline">${d.recentActivity.map((e) => `<li><span>${esc(e.summary)}</span><span class="when">${esc(e.user)} · ${esc(fmtDateTime(e.at))}</span></li>`).join('')}</ul></div>` : ''}`;
}

/* ==========================================================================
   Point of sale
   ========================================================================== */
async function viewPOS() {
  setHeader('New sale', 'Selling', `<button class="btn btn-secondary" data-action="go" data-to="#/sales">Sales history</button>`);
  const [settings, customers] = await Promise.all([api('/settings'), api('/customers?limit=100')]);
  state.settings = settings;
  $('#shop-name').textContent = settings.shopName;
  $('#content').innerHTML = `<div class="pos">
    <section class="card">
      <div class="toolbar"><input class="search" type="search" placeholder="Search by product name or SKU" data-filter="pos-q" value="${esc(state.pos.q)}" aria-label="Search products" autofocus></div>
      <div class="cat-chips" id="cat-chips"></div>
      <div id="product-grid"></div>
    </section>
    <aside class="card pos-cart">
      <div class="card-head"><h2>Current sale</h2><button class="btn btn-ghost btn-sm" data-action="cart-clear">Clear</button></div>
      <div id="cart"></div>
      <div class="stack" style="margin-top:10px">
        <label class="field"><span>Customer</span><select data-cart="customer"><option value="">Walk-in customer</option>
          ${customers.items.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.balance > 0 ? ` (due ${money(c.balance)})` : ''}</option>`).join('')}</select></label>
        <div class="form-grid" style="grid-template-columns:1fr 1fr">
          <label class="field"><span>Discount (৳)</span><input type="number" min="0" step="1" value="0" data-cart="discount"></label>
          <label class="field"><span>Payment</span><select data-cart="method">${PAYMENTS.map((p) => `<option>${p}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>Amount received (৳)</span><input type="number" min="0" step="1" placeholder="Leave empty for full amount" data-cart="paid"></label>
      </div>
      <div class="totals" id="totals"></div>
      <button class="btn btn-block btn-lg btn-success" data-action="complete-sale" id="complete-btn">Complete sale</button>
    </aside></div>`;
  await loadProductGrid();
  renderCart();
}

async function loadProductGrid() {
  const s = state.pos;
  const cats = CATEGORIES;
  $('#cat-chips').innerHTML = ['', ...cats].map((c) => `<button type="button" class="chip ${s.category === c ? 'active' : ''}" data-action="pos-cat" data-cat="${esc(c)}">${c || 'All'}</button>`).join('');
  const data = await api(`/products?q=${encodeURIComponent(s.q)}&category=${encodeURIComponent(s.category)}&limit=60`);
  $('#product-grid').innerHTML = data.total ? `<div class="product-grid">${data.items.map((p) => `
    <button type="button" class="tile" data-action="cart-add" data-id="${esc(p.id)}" ${p.stock <= 0 ? 'disabled' : ''}>
      <span class="tname">${esc(p.name)}</span>
      <span class="tsku">${esc(p.sku)} · ${esc(p.unit)}</span>
      <span class="tprice">${money(p.sellPrice)}</span>
      <span class="tstock ${p.isLow ? 'low' : ''}">${p.stock <= 0 ? 'Out of stock' : `${qty(p.stock)} in stock`}</span>
    </button>`).join('')}</div>` : empty('No products', 'Try another search, or add products in Products & stock.');
  cartProductsCache = data.items;
}

let cartProductsCache = [];

function cartTotals() {
  const settings = state.settings || { taxRate: 0 };
  const subtotal = round2(cart.reduce((s, l) => s + l.qty * l.price, 0));
  const discount = Math.min(Math.max(Number($('[data-cart="discount"]')?.value) || 0, 0), subtotal);
  const taxable = round2(subtotal - discount);
  const tax = round2((taxable * (settings.taxRate || 0)) / 100);
  const total = round2(taxable + tax);
  const method = $('[data-cart="method"]')?.value || 'Cash';
  const paidRaw = $('[data-cart="paid"]')?.value;
  const paid = paidRaw === undefined || paidRaw === '' ? (method === 'Credit' ? 0 : total) : Math.min(Math.max(Number(paidRaw) || 0, 0), total);
  return { subtotal, discount, tax, total, paid, due: round2(total - paid), method };
}

function renderCart() {
  const box = $('#cart');
  if (!box) return;
  if (!cart.length) {
    box.innerHTML = `<div class="cart-empty">Tap a product to add it to the sale.</div>`;
  } else {
    box.innerHTML = cart.map((l) => `<div class="cart-line">
      <div><div class="cname">${esc(l.name)}</div><div class="csub">${money(l.price)} / ${esc(l.unit)} · ${money(round2(l.qty * l.price))}</div></div>
      <input type="number" min="${FRACTIONAL.includes(l.unit) ? '0.001' : '1'}" step="${FRACTIONAL.includes(l.unit) ? '0.001' : '1'}" value="${esc(l.qty)}" data-cart-qty="${esc(l.productId)}" aria-label="Quantity of ${esc(l.name)}">
      <button type="button" class="btn btn-ghost btn-sm" data-action="cart-remove" data-id="${esc(l.productId)}" aria-label="Remove">×</button></div>`).join('');
  }
  const t = cartTotals();
  $('#totals').innerHTML = `
    <div class="trow"><span>Subtotal</span><span>${money(t.subtotal)}</span></div>
    ${t.discount ? `<div class="trow"><span>Discount</span><span>−${money(t.discount)}</span></div>` : ''}
    ${t.tax ? `<div class="trow"><span>Tax</span><span>${money(t.tax)}</span></div>` : ''}
    <div class="trow grand"><span>Total</span><span>${money(t.total)}</span></div>
    ${t.due > 0 ? `<div class="trow due"><span>Due on credit</span><span>${money(t.due)}</span></div>` : ''}`;
  const btn = $('#complete-btn');
  if (btn) btn.disabled = !cart.length;
}

function addToCart(productId) {
  const p = cartProductsCache.find((x) => x.id === productId);
  if (!p) return;
  const line = cart.find((l) => l.productId === productId);
  const step = FRACTIONAL.includes(p.unit) ? 1 : 1;
  if ((line ? line.qty : 0) + step > p.stock) return toast(`Only ${qty(p.stock)} ${p.unit} of ${p.name} in stock`, 'err');
  if (line) line.qty = round2(line.qty + step);
  else cart.push({ productId, name: p.name, unit: p.unit, price: p.sellPrice, stock: p.stock, qty: step });
  renderCart();
}

async function completeSale() {
  const customerId = $('[data-cart="customer"]').value;
  const t = cartTotals();
  const paidRaw = $('[data-cart="paid"]').value;
  const body = {
    items: cart.map((l) => ({ productId: l.productId, qty: l.qty })),
    customerId: customerId || undefined,
    discount: t.discount,
    paymentMethod: t.method,
    amountPaid: paidRaw === '' ? undefined : Number(paidRaw),
  };
  const sale = await api('/sales', { method: 'POST', body });
  cart = [];
  toast(`Sale ${sale.number} completed`, 'ok');
  openReceipt(sale);
  await loadProductGrid();
  renderCart();
  $('[data-cart="paid"]').value = '';
  $('[data-cart="discount"]').value = '0';
}

async function openReceipt(sale) {
  const settings = await api('/settings');
  const lines = sale.items.map((i) => `<tr><td>${esc(i.name)}<br><small>${qty(i.qty)} ${esc(i.unit)} × ${money(i.unitPrice)}</small></td><td style="text-align:right">${money(i.lineTotal)}</td></tr>`).join('');
  const body = `<div class="receipt" style="max-width:340px;margin:auto">
    <div style="text-align:center"><strong>${esc(settings.shopName)}</strong><div class="small muted">${esc(sale.number)} · ${esc(fmtDateTime(sale.createdAt))}</div>
    <div class="small muted">Customer: ${esc(sale.customerName)}</div></div>
    <table style="margin-top:12px;font-size:13px"><tbody>${lines}</tbody></table>
    <div class="small" style="margin-top:8px">
      <div>Subtotal: ${money(sale.subtotal)}</div>
      ${sale.discount ? `<div>Discount: −${money(sale.discount)}</div>` : ''}
      ${sale.tax ? `<div>Tax: ${money(sale.tax)}</div>` : ''}
      <div><strong>Total: ${money(sale.total)}</strong></div>
      <div>Paid (${esc(sale.paymentMethod)}): ${money(sale.paid)}</div>
      ${sale.due > 0 ? `<div><strong>Due: ${money(sale.due)}</strong></div>` : ''}
    </div>
    <p class="small muted" style="text-align:center;margin-top:14px">Thank you for shopping with us</p></div>`;
  openModal({
    title: 'Receipt', submitLabel: 'Print', form: 'receipt', sm: true, body,
  });
}

/* ==========================================================================
   Sales history
   ========================================================================== */
async function viewSales() {
  setHeader('Sales history', 'Selling', '<button class="btn" data-action="go" data-to="#/pos">New sale</button>');
  const s = state.sales;
  $('#content').innerHTML = `<div class="card">
    <div class="toolbar">
      <input class="search" type="search" placeholder="Search invoice number or date" value="${esc(s.q)}" data-filter="sales-q" aria-label="Search sales">
      <input type="date" value="${esc(s.from)}" data-filter="sales-from" aria-label="From date" style="max-width:170px">
      <input type="date" value="${esc(s.to)}" data-filter="sales-to" aria-label="To date" style="max-width:170px">
      <select data-filter="sales-status" style="max-width:170px" aria-label="Status">
        <option value="">All</option><option value="Completed" ${s.status === 'Completed' ? 'selected' : ''}>Completed</option><option value="Voided" ${s.status === 'Voided' ? 'selected' : ''}>Voided</option></select>
    </div><div id="list"></div></div>`;
  await loadSales();
}

async function loadSales() {
  const s = state.sales;
  const qs = new URLSearchParams({ page: s.page, limit: 20 });
  if (s.q) qs.set('q', s.q);
  if (s.from) qs.set('from', s.from);
  if (s.to) qs.set('to', s.to);
  if (s.status) qs.set('status', s.status);
  const data = await api(`/sales?${qs}`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>Invoice</th><th>Date & time</th><th>Customer</th><th>Items</th><th class="num">Total</th><th>Payment</th><th>Status</th><th class="num">Actions</th></tr></thead>
    <tbody>${data.items.map((sale) => `<tr>
      <td class="mono">${esc(sale.number)}</td>
      <td>${esc(fmtDateTime(sale.createdAt))}</td>
      <td>${esc(sale.customerName)}</td>
      <td class="small">${sale.items.map((i) => `${esc(i.name)} × ${qty(i.qty)}`).join('<br>')}</td>
      <td class="num">${money(sale.total)}${sale.due > 0 ? `<div class="small muted">Due ${money(sale.due)}</div>` : ''}</td>
      <td>${esc(sale.paymentMethod)}</td>
      <td>${badge(sale.status)}${sale.voidReason ? `<div class="small muted">${esc(sale.voidReason)}</div>` : ''}</td>
      <td class="num"><div class="actions">
        <button class="btn btn-secondary btn-sm" data-action="show-receipt" data-id="${esc(sale.id)}">Receipt</button>
        ${isOwner() && sale.status === 'Completed' ? `<button class="btn btn-danger btn-sm" data-action="void-sale" data-id="${esc(sale.id)}" data-number="${esc(sale.number)}">Void</button>` : ''}
      </div></td></tr>`).join('')}</tbody></table></div>${pager(data, 'sales')}`
    : empty('No sales found', 'Change the filters or make a sale.');
}

/* ==========================================================================
   Products & stock
   ========================================================================== */
async function viewProducts() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  if (params.get('low')) state.products.lowStock = true;
  setHeader('Products & stock', 'Stock', isOwner() ? `<button class="btn" data-action="new-product">Add product</button>` : '');
  const p = state.products;
  $('#content').innerHTML = `<div class="card">
    <div class="toolbar">
      <input class="search" type="search" placeholder="Search name, SKU or category" value="${esc(p.q)}" data-filter="products-q" aria-label="Search products">
      <select data-filter="products-cat" style="max-width:190px" aria-label="Category"><option value="">All categories</option>
        ${CATEGORIES.map((c) => `<option ${p.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" data-filter="products-low" ${p.lowStock ? 'checked' : ''}> Low stock only</label>
      ${isOwner() ? `<label class="check"><input type="checkbox" data-filter="products-inactive" ${p.showInactive ? 'checked' : ''}> Show inactive</label>` : ''}
    </div><div id="list"></div></div>`;
  await loadProducts();
}

async function loadProducts() {
  const p = state.products;
  const qs = new URLSearchParams({ page: p.page, limit: 25 });
  if (p.q) qs.set('q', p.q);
  if (p.category) qs.set('category', p.category);
  if (p.lowStock) qs.set('lowStock', '1');
  if (p.showInactive) qs.set('active', 'all');
  const data = await api(`/products?${qs}`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>SKU</th><th>Product</th><th>Category</th>${isOwner() ? '<th class="num">Cost</th>' : ''}<th class="num">Price</th><th class="num">Stock</th><th>Supplier</th>${isOwner() ? '<th class="num">Actions</th>' : ''}</tr></thead>
    <tbody>${data.items.map((x) => `<tr style="${x.active ? '' : 'opacity:.55'}">
      <td class="mono">${esc(x.sku)}</td>
      <td><div class="person"><strong>${esc(x.name)}</strong><small>${esc(x.unit)}${x.active ? '' : ' · inactive'}</small></div></td>
      <td>${esc(x.category)}</td>
      ${isOwner() ? `<td class="num">${money(x.costPrice)}</td>` : ''}
      <td class="num">${money(x.sellPrice)}</td>
      <td class="num">${x.isLow ? `<span class="badge warn">${qty(x.stock)} ${esc(x.unit)}</span>` : `${qty(x.stock)} ${esc(x.unit)}`}</td>
      <td>${esc(x.supplierName || '—')}</td>
      ${isOwner() ? `<td class="num"><div class="actions">
        <button class="btn btn-secondary btn-sm" data-action="adjust-stock" data-id="${esc(x.id)}" data-name="${esc(x.name)}" data-unit="${esc(x.unit)}">Adjust stock</button>
        <button class="btn btn-secondary btn-sm" data-action="edit-product" data-id="${esc(x.id)}">Edit</button>
      </div></td>` : ''}</tr>`).join('')}</tbody></table></div>${pager(data, 'products')}`
    : empty('No products', isOwner() ? 'Add your first product to start selling.' : 'Nothing matches these filters.');
}

async function openProductForm(id) {
  const products = id ? (await api(`/products?active=all&limit=100`)).items : [];
  const x = id ? products.find((p) => p.id === id) : { unit: 'pcs', category: 'Grocery', active: true, reorderLevel: 5, stock: 0, costPrice: 0 };
  const suppliers = (await api('/suppliers?limit=100')).items;
  openModal({
    title: id ? `Edit ${x.name}` : 'Add product',
    submitLabel: id ? 'Save changes' : 'Add product',
    form: 'product', id: id || '',
    body: `<div class="form-grid">
      <label class="field"><span>SKU / barcode *</span><input name="sku" required value="${esc(x.sku)}" maxlength="40"></label>
      <label class="field"><span>Product name *</span><input name="name" required value="${esc(x.name)}" maxlength="120"></label>
      <label class="field"><span>Category</span><select name="category">${CATEGORIES.map((c) => `<option ${x.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="field"><span>Unit *</span><select name="unit">${UNITS.map((u) => `<option ${x.unit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
      <label class="field"><span>Cost price (৳)</span><input name="costPrice" type="number" min="0" step="0.01" value="${esc(x.costPrice ?? 0)}" ${id ? '' : ''}></label>
      <label class="field"><span>Selling price (৳) *</span><input name="sellPrice" type="number" min="0" step="0.01" required value="${esc(x.sellPrice ?? '')}"></label>
      ${id ? '' : `<label class="field"><span>Opening stock</span><input name="stock" type="number" min="0" step="0.001" value="0"></label>`}
      <label class="field"><span>Reorder level</span><input name="reorderLevel" type="number" min="0" step="0.001" value="${esc(x.reorderLevel ?? 0)}"></label>
      <label class="field full"><span>Supplier</span><select name="supplierId"><option value="">None</option>
        ${suppliers.map((s) => `<option value="${esc(s.id)}" ${x.supplierId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      ${id ? `<label class="check full" style="width:fit-content"><input type="checkbox" name="active" ${x.active ? 'checked' : ''}> Active (shown in sales)</label>` : ''}
    </div>`,
  });
}

function openAdjustForm(id, name, unit) {
  openModal({
    title: `Adjust stock: ${name}`, submitLabel: 'Save adjustment', form: 'adjust', id, sm: true,
    body: `<p class="muted small" style="margin-top:0">Use this after a physical count or for damaged, expired or returned goods. Enter a negative number to reduce stock.</p>
      <div class="stack">
        <label class="field"><span>Change (${esc(unit)}) *</span><input name="change" type="number" step="0.001" required placeholder="e.g. 5 or -2"></label>
        <label class="field"><span>Reason *</span><input name="reason" required maxlength="200" placeholder="e.g. Physical count, damaged"></label>
      </div>`,
  });
}

/* ==========================================================================
   Purchases (owner)
   ========================================================================== */
async function viewPurchases() {
  setHeader('Purchases', 'Stock', `<button class="btn" data-action="new-purchase">Record purchase</button>`);
  $('#content').innerHTML = `<div class="card"><div id="list"></div></div>`;
  const data = await api(`/purchases?page=${state.purchases.page}&limit=20`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>Purchase</th><th>Date</th><th>Supplier</th><th>Items</th><th class="num">Total</th></tr></thead>
    <tbody>${data.items.map((p) => `<tr>
      <td class="mono">${esc(p.number)}</td><td>${esc(fmtDate(p.date))}</td><td>${esc(p.supplierName)}</td>
      <td class="small">${p.items.map((i) => `${esc(i.name)} × ${qty(i.qty)} ${esc(i.unit)} @ ${money(i.unitCost)}`).join('<br>')}</td>
      <td class="num">${money(p.total)}</td></tr>`).join('')}</tbody></table></div>${pager(data, 'purchases')}`
    : empty('No purchases yet', 'Record stock you receive from suppliers to update inventory.');
}

async function openPurchaseForm() {
  const [suppliers, products] = await Promise.all([api('/suppliers?limit=100'), api('/products?limit=100')]);
  openModal({
    title: 'Record purchase', submitLabel: 'Save purchase', form: 'purchase',
    body: `<div class="form-grid">
      <label class="field"><span>Supplier *</span><select name="supplierId" required>
        <option value="">Select supplier…</option>${suppliers.items.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Date</span><input name="date" type="date" value="${todayStr()}"></label>
      <div class="field full"><span>Items *</span>
        <div data-lines class="stack" style="margin-top:0"></div>
        <button type="button" class="btn btn-secondary btn-sm" style="width:fit-content" data-add-line>+ Add item</button>
      </div>
      <label class="field full"><span>Note</span><input name="note" maxlength="300" placeholder="Invoice reference, delivery note…"></label>
      <div class="field full"><span>Total</span><div class="card" style="padding:9px 12px;font-weight:700" data-purchase-total>${money(0)}</div></div>
    </div>`,
  });
  const modal = topModal();
  const box = modal.querySelector('[data-lines]');
  const options = products.items.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.unit)})</option>`).join('');
  const addLine = () => {
    const row = document.createElement('div');
    row.className = 'row';
    row.style.flexWrap = 'nowrap';
    row.innerHTML = `<select name="lineProduct" style="flex:2"><option value="">Product…</option>${options}</select>
      <input name="lineQty" type="number" min="0" step="0.001" placeholder="Qty" style="flex:1">
      <input name="lineCost" type="number" min="0" step="0.01" placeholder="Unit cost" style="flex:1">
      <button type="button" class="btn btn-danger btn-sm" data-remove-line aria-label="Remove">×</button>`;
    box.appendChild(row);
  };
  const recalc = () => {
    const rows = [...box.querySelectorAll('.row')];
    const total = rows.reduce((s, r) => s + (Number(r.querySelector('[name="lineQty"]').value) || 0) * (Number(r.querySelector('[name="lineCost"]').value) || 0), 0);
    modal.querySelector('[data-purchase-total]').textContent = money(round2(total));
  };
  modal.addEventListener('input', recalc);
  modal.addEventListener('click', (e) => {
    if (e.target.matches('[data-add-line]')) { addLine(); }
    if (e.target.matches('[data-remove-line]')) { e.target.closest('.row').remove(); recalc(); }
  });
  addLine();
  addLine();
}

/* ==========================================================================
   Customers & dues
   ========================================================================== */
async function viewCustomers() {
  setHeader('Customers & dues', 'People', `<button class="btn" data-action="new-customer">Add customer</button>`);
  const c = state.customers;
  $('#content').innerHTML = `<div class="card">
    <div class="toolbar">
      <input class="search" type="search" placeholder="Search name, phone or email" value="${esc(c.q)}" data-filter="customers-q" aria-label="Search customers">
      <label class="check"><input type="checkbox" data-filter="customers-due" ${c.due ? 'checked' : ''}> Customers with dues</label>
    </div><div id="list"></div></div>`;
  await loadCustomers();
}

async function loadCustomers() {
  const c = state.customers;
  const qs = new URLSearchParams({ page: c.page, limit: 20 });
  if (c.q) qs.set('q', c.q);
  if (c.due) qs.set('due', '1');
  const data = await api(`/customers?${qs}`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>Customer</th><th>Phone</th><th class="num">Credit limit</th><th class="num">Due</th><th class="num">Actions</th></tr></thead>
    <tbody>${data.items.map((x) => `<tr>
      <td><a href="#/customers/${esc(x.id)}"><strong>${esc(x.name)}</strong></a><div class="small muted">${esc(x.address || '')}</div></td>
      <td>${esc(x.phone || '—')}</td>
      <td class="num">${x.creditLimit ? money(x.creditLimit) : 'No limit'}</td>
      <td class="num">${x.balance > 0 ? `<span class="badge unpaid">${money(x.balance)}</span>` : '—'}</td>
      <td class="num"><div class="actions">
        <a class="btn btn-secondary btn-sm" href="#/customers/${esc(x.id)}">Open</a>
        <button class="btn btn-secondary btn-sm" data-action="edit-customer" data-id="${esc(x.id)}">Edit</button>
      </div></td></tr>`).join('')}</tbody></table></div>${pager(data, 'customers')}`
    : empty('No customers', 'Add customers to sell on credit and track dues.');
}

async function openCustomerForm(id) {
  const x = id ? (await api(`/customers/${id}`)).customer : { creditLimit: 0 };
  openModal({
    title: id ? `Edit ${x.name}` : 'Add customer', submitLabel: id ? 'Save changes' : 'Add customer',
    form: 'customer', id: id || '',
    body: `<div class="form-grid">
      <label class="field full"><span>Name *</span><input name="name" required value="${esc(x.name)}" maxlength="120"></label>
      <label class="field"><span>Phone</span><input name="phone" value="${esc(x.phone)}" placeholder="+8801XXXXXXXXX"></label>
      <label class="field"><span>Email</span><input name="email" type="email" value="${esc(x.email)}"></label>
      <label class="field full"><span>Address</span><input name="address" value="${esc(x.address)}"></label>
      ${isOwner() ? `<label class="field"><span>Credit limit (৳)</span><input name="creditLimit" type="number" min="0" step="100" value="${esc(x.creditLimit ?? 0)}"><span class="hint">0 means no limit</span></label>` : ''}
    </div>`,
  });
}

async function viewCustomerDetail(id) {
  const data = await api(`/customers/${encodeURIComponent(id)}`);
  const c = data.customer;
  setHeader(c.name, 'Customers', `<button class="btn btn-secondary" data-action="edit-customer" data-id="${esc(c.id)}">Edit</button>
    ${c.balance > 0 ? `<button class="btn" data-action="record-payment" data-id="${esc(c.id)}" data-due="${c.balance}">Record payment</button>` : ''}`);
  $('#content').innerHTML = `
    <div class="grid-kpi">
      <div class="card kpi"><div class="label">Amount due</div><div class="value">${money(c.balance)}</div><div class="hint">${c.balance > 0 ? 'Outstanding balance' : 'No dues'}</div></div>
      <div class="card kpi"><div class="label">Credit limit</div><div class="value">${c.creditLimit ? money(c.creditLimit) : 'None'}</div><div class="hint">${c.creditLimit ? `${money(Math.max(c.creditLimit - c.balance, 0))} available` : ''}</div></div>
    </div>
    <div class="card"><div class="card-head"><h2>Contact</h2></div>
      <dl class="detail-grid">
        <div><dt>Phone</dt><dd>${esc(c.phone || '—')}</dd></div>
        <div><dt>Email</dt><dd>${esc(c.email || '—')}</dd></div>
        <div><dt>Address</dt><dd>${esc(c.address || '—')}</dd></div>
      </dl></div>
    <div class="card"><div class="card-head"><h2>Purchases</h2></div>
      ${data.sales.length ? `<div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th class="num">Total</th><th class="num">Due</th><th>Status</th></tr></thead>
        <tbody>${data.sales.map((s) => `<tr><td class="mono">${esc(s.number)}</td><td>${esc(fmtDateTime(s.createdAt))}</td>
        <td class="num">${money(s.total)}</td><td class="num">${s.due > 0 ? money(s.due) : '—'}</td><td>${badge(s.status)}</td></tr>`).join('')}</tbody></table></div>`
        : empty('No purchases yet', '')}</div>
    <div class="card"><div class="card-head"><h2>Payments received</h2></div>
      ${data.payments.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Method</th><th class="num">Amount</th></tr></thead>
        <tbody>${data.payments.map((p) => `<tr><td>${esc(fmtDateTime(p.createdAt))}</td><td>${esc(p.method)}</td><td class="num">${money(p.amount)}</td></tr>`).join('')}</tbody></table></div>`
        : empty('No payments yet', '')}</div>`;
}

/* ==========================================================================
   Suppliers (owner)
   ========================================================================== */
async function viewSuppliers() {
  setHeader('Suppliers', 'People', `<button class="btn" data-action="new-supplier">Add supplier</button>`);
  $('#content').innerHTML = `<div class="card">
    <div class="toolbar"><input class="search" type="search" placeholder="Search suppliers" value="${esc(state.suppliers.q)}" data-filter="suppliers-q" aria-label="Search suppliers"></div>
    <div id="list"></div></div>`;
  await loadSuppliers();
}

async function loadSuppliers() {
  const s = state.suppliers;
  const data = await api(`/suppliers?q=${encodeURIComponent(s.q)}&page=${s.page}&limit=20`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>Supplier</th><th>Company</th><th>Phone</th><th>Address</th><th class="num">Actions</th></tr></thead>
    <tbody>${data.items.map((x) => `<tr>
      <td><strong>${esc(x.name)}</strong></td><td>${esc(x.company || '—')}</td><td>${esc(x.phone || '—')}</td><td>${esc(x.address || '—')}</td>
      <td class="num"><div class="actions">
        <button class="btn btn-secondary btn-sm" data-action="edit-supplier" data-id="${esc(x.id)}">Edit</button>
        <button class="btn btn-danger btn-sm" data-action="delete-supplier" data-id="${esc(x.id)}" data-name="${esc(x.name)}">Delete</button>
      </div></td></tr>`).join('')}</tbody></table></div>${pager(data, 'suppliers')}`
    : empty('No suppliers', 'Add the wholesalers and distributors you buy from.');
}

async function openSupplierForm(id) {
  const x = id ? (await api('/suppliers?limit=100')).items.find((s) => s.id === id) : {};
  openModal({
    title: id ? `Edit ${x.name}` : 'Add supplier', submitLabel: id ? 'Save changes' : 'Add supplier',
    form: 'supplier', id: id || '',
    body: `<div class="form-grid">
      <label class="field full"><span>Supplier name *</span><input name="name" required value="${esc(x.name)}"></label>
      <label class="field"><span>Company</span><input name="company" value="${esc(x.company)}"></label>
      <label class="field"><span>Phone</span><input name="phone" value="${esc(x.phone)}"></label>
      <label class="field"><span>Email</span><input name="email" type="email" value="${esc(x.email)}"></label>
      <label class="field full"><span>Address</span><input name="address" value="${esc(x.address)}"></label>
    </div>`,
  });
}

/* ==========================================================================
   Expenses (owner)
   ========================================================================== */
async function viewExpenses() {
  setHeader('Expenses', 'Money', `<button class="btn" data-action="new-expense">Add expense</button>`);
  const e = state.expenses;
  $('#content').innerHTML = `<div class="card">
    <div class="toolbar">
      <input type="date" value="${esc(e.from)}" data-filter="expenses-from" style="max-width:170px" aria-label="From">
      <input type="date" value="${esc(e.to)}" data-filter="expenses-to" style="max-width:170px" aria-label="To">
    </div><div id="list"></div></div>`;
  await loadExpenses();
}

async function loadExpenses() {
  const e = state.expenses;
  const data = await api(`/expenses?from=${e.from}&to=${e.to}&page=${e.page}&limit=20`);
  const total = data.items.reduce((s, x) => s + x.amount, 0);
  $('#list').innerHTML = data.total ? `<p class="muted small">Total in this range: <strong>${money(total)}</strong> (this page)</p>
    <div class="table-wrap"><table><thead><tr><th>Date</th><th>Category</th><th>Note</th><th class="num">Amount</th><th class="num">Actions</th></tr></thead>
    <tbody>${data.items.map((x) => `<tr><td>${esc(fmtDate(x.date))}</td><td>${esc(x.category)}</td><td>${esc(x.note || '—')}</td>
      <td class="num">${money(x.amount)}</td>
      <td class="num"><button class="btn btn-danger btn-sm" data-action="delete-expense" data-id="${esc(x.id)}">Delete</button></td></tr>`).join('')}</tbody></table></div>${pager(data, 'expenses')}`
    : empty('No expenses in this range', 'Record rent, electricity, salaries and other costs.');
}

function openExpenseForm() {
  openModal({
    title: 'Add expense', submitLabel: 'Save expense', form: 'expense',
    body: `<div class="form-grid">
      <label class="field"><span>Date</span><input name="date" type="date" value="${todayStr()}" required></label>
      <label class="field"><span>Category *</span><select name="category" required>${EXPENSE_CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select></label>
      <label class="field"><span>Amount (৳) *</span><input name="amount" type="number" min="1" step="1" required></label>
      <label class="field full"><span>Note</span><input name="note" maxlength="300"></label>
    </div>`,
  });
}

/* ==========================================================================
   Reports (owner)
   ========================================================================== */
async function viewReports() {
  setHeader('Reports', 'Money', '');
  const r = state.reports;
  $('#content').innerHTML = `<div class="card">
    <div class="toolbar">
      <input type="date" value="${esc(r.from)}" data-filter="reports-from" style="max-width:170px" aria-label="From">
      <input type="date" value="${esc(r.to)}" data-filter="reports-to" style="max-width:170px" aria-label="To">
      <span class="muted small">Dates are inclusive. Voided sales are excluded.</span>
    </div></div><div id="report"></div>`;
  await loadReport();
}

async function loadReport() {
  const r = state.reports;
  const s = await api(`/reports/summary?from=${r.from}&to=${r.to}`);
  const maxDay = Math.max(1, ...s.dailySales.map((d) => d.total));
  const maxProd = Math.max(1, ...s.topProducts.map((p) => p.revenue));
  const totalPay = Math.max(1, ...s.paymentBreakdown.map((p) => p.total));
  $('#report').innerHTML = `
    <div class="grid-kpi">
      <div class="card kpi"><div class="label">Revenue</div><div class="value">${money(s.revenue)}</div><div class="hint">${s.salesCount} sales</div></div>
      <div class="card kpi"><div class="label">Cost of goods</div><div class="value">${money(s.cogs)}</div><div class="hint">At purchase cost</div></div>
      <div class="card kpi"><div class="label">Gross profit</div><div class="value">${money(s.grossProfit)}</div><div class="hint">Revenue − cost</div></div>
      <div class="card kpi"><div class="label">Expenses</div><div class="value">${money(s.expenses)}</div><div class="hint">In this period</div></div>
      <div class="card kpi"><div class="label">Net profit</div><div class="value" style="color:${s.netProfit >= 0 ? 'var(--ok)' : 'var(--bad)'}">${money(s.netProfit)}</div><div class="hint">Gross profit − expenses</div></div>
      <div class="card kpi"><div class="label">Customer dues (now)</div><div class="value">${money(s.outstandingDues)}</div><div class="hint">All customers</div></div>
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-head"><h2>Daily sales</h2><span class="muted small">Revenue per day</span></div>
        ${s.dailySales.length ? `<div class="bars">${s.dailySales.map((d) => `<div class="bar-row">
          <span>${esc(fmtDate(d.date))}</span><div class="bar-track"><div class="bar-fill" style="width:${(d.total / maxDay) * 100}%"></div></div>
          <span class="val">${money(d.total)}</span></div>`).join('')}</div>` : empty('No sales in this period', '')}
      </div>
      <div class="stack">
        <div class="card"><div class="card-head"><h2>Payment methods</h2></div>
          ${s.paymentBreakdown.length ? `<div class="bars">${s.paymentBreakdown.map((p) => `<div class="bar-row">
            <span>${esc(p.method)}</span><div class="bar-track"><div class="bar-fill" style="width:${(p.total / totalPay) * 100}%;background:var(--ok)"></div></div>
            <span class="val">${money(p.total)}</span></div>`).join('')}</div>` : '<p class="muted">No payments yet.</p>'}
        </div>
        <div class="card"><div class="card-head"><h2>Discounts & tax</h2></div>
          <dl class="detail-grid"><div><dt>Discounts given</dt><dd>${money(s.discounts)}</dd></div><div><dt>Tax collected</dt><dd>${money(s.tax)}</dd></div>
          <div><dt>Purchases</dt><dd>${money(s.purchases)}</dd></div></dl></div>
      </div>
    </div>
    <div class="card"><div class="card-head"><h2>Top products by revenue</h2></div>
      ${s.topProducts.length ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Qty sold</th><th class="num">Revenue</th><th class="num">Profit</th><th>Share</th></tr></thead>
      <tbody>${s.topProducts.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${qty(p.qty)} ${esc(p.unit)}</td><td class="num">${money(p.revenue)}</td>
        <td class="num">${money(p.profit)}</td><td style="width:180px"><div class="bar-track"><div class="bar-fill" style="width:${(p.revenue / maxProd) * 100}%"></div></div></td></tr>`).join('')}</tbody></table></div>`
        : empty('Nothing sold in this period', '')}
    </div>`;
}

/* ==========================================================================
   Staff & settings & audit (owner)
   ========================================================================== */
async function viewStaff() {
  setHeader('Staff accounts', 'Admin', `<button class="btn" data-action="new-staff">Add staff member</button>`);
  const users = await api('/users');
  $('#content').innerHTML = `<div class="card">
    <p class="muted small" style="margin-top:0">Owners can do everything. Cashiers can sell, take customer payments and view products, but cannot see cost prices, purchases, expenses or reports.</p>
    <div class="table-wrap"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th class="num">Actions</th></tr></thead>
    <tbody>${users.map((u) => `<tr>
      <td><strong>${esc(u.name)}</strong></td><td class="mono">${esc(u.username)}</td>
      <td>${badge(u.role === 'owner' ? 'Owner' : 'Cashier', slug(u.role))}</td>
      <td>${u.active ? badge('Active', 'completed') : badge('Inactive', 'cancelled')}</td>
      <td class="num"><div class="actions">
        <button class="btn btn-secondary btn-sm" data-action="reset-password" data-id="${esc(u.id)}" data-name="${esc(u.name)}">Reset password</button>
        <button class="btn btn-secondary btn-sm" data-action="toggle-staff" data-id="${esc(u.id)}" data-active="${u.active}" data-name="${esc(u.name)}">${u.active ? 'Deactivate' : 'Activate'}</button>
      </div></td></tr>`).join('')}</tbody></table></div></div>`;
}

async function viewSettings() {
  setHeader('Shop settings', 'Admin', '');
  const s = await api('/settings');
  $('#content').innerHTML = `<div class="card" style="max-width:640px">
    <form data-form="settings" class="stack">
      <div class="form-grid">
        <label class="field full"><span>Shop name *</span><input name="shopName" required value="${esc(s.shopName)}" maxlength="80"></label>
        <label class="field"><span>Tax / VAT rate (%)</span><input name="taxRate" type="number" min="0" max="30" step="0.5" value="${esc(s.taxRate)}"><span class="hint">Set to 0 if you don't charge tax</span></label>
        <label class="field"><span>Currency</span><input value="${esc(s.currency)}" disabled></label>
      </div>
      <div class="form-error" role="alert"></div>
      <div><button class="btn" type="submit">Save settings</button></div>
    </form></div>`;
}

async function viewAudit() {
  setHeader('Audit log', 'Admin', '');
  $('#content').innerHTML = `<div class="card"><div id="list"></div></div>`;
  const data = await api(`/audit?page=${state.audit.page}&limit=25`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>When</th><th>User</th><th>Action</th><th>Area</th><th>Details</th></tr></thead>
    <tbody>${data.items.map((e) => `<tr><td>${esc(fmtDateTime(e.at))}</td><td>${esc(e.user)}</td>
      <td><span class="badge">${esc(e.action)}</span></td><td>${esc(e.collection)}</td><td>${esc(e.summary)}</td></tr>`).join('')}</tbody></table></div>${pager(data, 'audit')}`
    : empty('No activity yet', '');
}

async function viewAI() {
  setHeader('AI search', 'Tools', '');
  const h = await fetch('/api/health').then((r) => r.json()).catch(() => ({}));
  const samples = ['Which products are low on stock?', 'Who owes money to the shop?', 'What did we sell today?'];
  $('#content').innerHTML = `<div class="card">
    <div class="card-head"><h2>Ask about your shop</h2><span class="badge ${h.aiEnabled ? 'completed' : 'cancelled'}">${h.aiEnabled ? 'AI answers on' : 'Keyword mode'}</span></div>
    <form class="ai-box" data-form="ai"><input name="question" required maxlength="1000" placeholder="e.g. Which products are almost finished?" aria-label="Question"><button class="btn" type="submit">Ask</button></form>
    <div class="chips">${samples.map((q) => `<button type="button" class="chip" data-action="ask-sample" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
  </div><div class="card" id="ai-out" hidden></div>`;
}

/* ==========================================================================
   Actions (delegated)
   ========================================================================== */
const actions = {
  logout() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
    location.hash = '';
    render();
  },
  go(el) { location.hash = el.dataset.to; },
  'close-modal'(el) { closeModal(el); },
  page(el) {
    state[el.dataset.key].page = Number(el.dataset.page);
    const loaders = { products: loadProducts, sales: loadSales, customers: loadCustomers, suppliers: loadSuppliers,
      expenses: loadExpenses, purchases: viewPurchases, audit: viewAudit };
    (loaders[el.dataset.key] || render)();
  },
  'pos-cat'(el) {
    state.pos.category = el.dataset.cat;
    loadProductGrid();
  },
  'cart-add'(el) { addToCart(el.dataset.id); },
  'cart-remove'(el) {
    cart = cart.filter((l) => l.productId !== el.dataset.id);
    renderCart();
  },
  'cart-clear'() { cart = []; renderCart(); },
  'complete-sale'() {
    const btn = $('#complete-btn');
    btn.disabled = true;
    return completeSale().catch((err) => { toast(err.message, 'err'); }).finally(() => { btn.disabled = !cart.length; });
  },
  async 'show-receipt'(el) {
    const sale = await api(`/sales/${el.dataset.id}`);
    return openReceipt(sale);
  },
  async 'void-sale'(el) {
    openModal({
      title: `Void ${el.dataset.number}`, submitLabel: 'Void sale', form: 'void', id: el.dataset.id, sm: true,
      body: `<p class="muted small" style="margin-top:0">Stock goes back to the shelf and any due is cancelled. This cannot be undone.</p>
        <label class="field"><span>Reason *</span><input name="reason" required maxlength="200" placeholder="e.g. Wrong item, customer returned goods"></label>`,
    });
  },
  'new-product'() { return openProductForm(); },
  'edit-product'(el) { return openProductForm(el.dataset.id); },
  'adjust-stock'(el) { return openAdjustForm(el.dataset.id, el.dataset.name, el.dataset.unit); },
  'new-purchase'() { return openPurchaseForm(); },
  'new-customer'() { return openCustomerForm(); },
  'edit-customer'(el) { return openCustomerForm(el.dataset.id); },
  'record-payment'(el) {
    openModal({
      title: 'Record payment', submitLabel: 'Save payment', form: 'payment', id: el.dataset.id, sm: true,
      body: `<p class="muted small" style="margin-top:0">Amount due: <strong>${money(el.dataset.due)}</strong></p>
        <div class="stack">
          <label class="field"><span>Amount (৳) *</span><input name="amount" type="number" min="1" max="${el.dataset.due}" step="1" required></label>
          <label class="field"><span>Method</span><select name="paymentMethod"><option>Cash</option><option>Mobile banking</option><option>Card</option></select></label>
        </div>`,
    });
  },
  'new-supplier'() { return openSupplierForm(); },
  'edit-supplier'(el) { return openSupplierForm(el.dataset.id); },
  async 'delete-supplier'(el) {
    const ok = await confirmBox(`Delete supplier ${el.dataset.name}?`, { label: 'Delete', danger: true });
    if (!ok) return;
    await api(`/suppliers/${el.dataset.id}`, { method: 'DELETE' });
    toast('Supplier deleted', 'ok');
    render();
  },
  'new-expense'() { return openExpenseForm(); },
  async 'delete-expense'(el) {
    const ok = await confirmBox('Delete this expense?', { label: 'Delete', danger: true });
    if (!ok) return;
    await api(`/expenses/${el.dataset.id}`, { method: 'DELETE' });
    toast('Expense deleted', 'ok');
    render();
  },
  'new-staff'() {
    openModal({
      title: 'Add staff member', submitLabel: 'Create account', form: 'staff',
      body: `<div class="form-grid">
        <label class="field full"><span>Full name *</span><input name="name" required maxlength="80"></label>
        <label class="field"><span>Username *</span><input name="username" required pattern="[a-zA-Z0-9_.\\-]{3,30}" placeholder="e.g. rafi.cashier"></label>
        <label class="field"><span>Role *</span><select name="role"><option value="cashier">Cashier</option><option value="owner">Owner</option></select></label>
        <label class="field full"><span>Temporary password * (8+ characters)</span><input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
      </div>`,
    });
  },
  async 'toggle-staff'(el) {
    const makeActive = el.dataset.active !== 'true';
    const ok = await confirmBox(`${makeActive ? 'Activate' : 'Deactivate'} ${el.dataset.name}?`, { label: makeActive ? 'Activate' : 'Deactivate', danger: !makeActive });
    if (!ok) return;
    await api(`/users/${el.dataset.id}`, { method: 'PATCH', body: { active: makeActive } });
    toast('Account updated', 'ok');
    render();
  },
  'reset-password'(el) {
    openModal({
      title: `Reset password: ${el.dataset.name}`, submitLabel: 'Set password', form: 'reset', id: el.dataset.id, sm: true,
      body: `<label class="field"><span>New password * (8+ characters)</span><input name="password" type="password" required minlength="8" autocomplete="new-password"></label>`,
    });
  },
  password() {
    openModal({
      title: 'Change my password', submitLabel: 'Change password', form: 'mypassword', sm: true,
      body: `<div class="stack">
        <label class="field"><span>Current password</span><input name="currentPassword" type="password" required autocomplete="current-password"></label>
        <label class="field"><span>New password (8+ characters)</span><input name="newPassword" type="password" required minlength="8" autocomplete="new-password"></label>
      </div>`,
    });
  },
  'ask-sample'(el) {
    const form = document.querySelector('[data-form="ai"]');
    form.querySelector('input').value = el.dataset.q;
    form.requestSubmit();
  },
};

/* Filters: update state and reload only the list so typing keeps focus. */
const filters = {
  'pos-q': debounce((v) => { state.pos.q = v; loadProductGrid(); }, 250),
  'sales-q': debounce((v) => { state.sales.q = v; state.sales.page = 1; loadSales(); }, 250),
  'sales-from': (v) => { state.sales.from = v; state.sales.page = 1; loadSales(); },
  'sales-to': (v) => { state.sales.to = v; state.sales.page = 1; loadSales(); },
  'sales-status': (v) => { state.sales.status = v; state.sales.page = 1; loadSales(); },
  'products-q': debounce((v) => { state.products.q = v; state.products.page = 1; loadProducts(); }, 250),
  'products-cat': (v) => { state.products.category = v; state.products.page = 1; loadProducts(); },
  'products-low': (v, el) => { state.products.lowStock = el.checked; state.products.page = 1; loadProducts(); },
  'products-inactive': (v, el) => { state.products.showInactive = el.checked; state.products.page = 1; loadProducts(); },
  'customers-q': debounce((v) => { state.customers.q = v; state.customers.page = 1; loadCustomers(); }, 250),
  'customers-due': (v, el) => { state.customers.due = el.checked; state.customers.page = 1; loadCustomers(); },
  'suppliers-q': debounce((v) => { state.suppliers.q = v; state.suppliers.page = 1; loadSuppliers(); }, 250),
  'expenses-from': (v) => { state.expenses.from = v; state.expenses.page = 1; loadExpenses(); },
  'expenses-to': (v) => { state.expenses.to = v; state.expenses.page = 1; loadExpenses(); },
  'reports-from': (v) => { state.reports.from = v; loadReport(); },
  'reports-to': (v) => { state.reports.to = v; loadReport(); },
};

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* Form submissions */
const forms = {
  async login(form) {
    const { username, password } = readForm(form);
    const r = await api('/auth/login', { method: 'POST', body: { username, password } });
    sessionStorage.setItem(TOKEN_KEY, r.token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(r.user));
    toast(`Welcome, ${r.user.name}`, 'ok');
    location.hash = '#/dashboard';
    render();
  },
  async ai(form) {
    const question = readForm(form).question.trim();
    const out = $('#ai-out');
    out.hidden = false;
    out.innerHTML = '<div class="muted">Searching…</div>';
    const r = await api('/ai/ask', { method: 'POST', body: { question } });
    out.innerHTML = `<div class="card-head"><h2>Answer</h2><span class="badge">${r.aiEnabled ? 'AI' : 'Keyword'}</span></div>
      ${r.warning ? `<div class="alert warn">${esc(r.warning)}</div>` : ''}
      <div class="answer">${esc(r.answer)}</div>
      ${r.sources.length ? `<h3 style="margin:20px 0 8px;font-size:14px">Matching records</h3>
        <ul class="sources" style="padding-left:18px;margin:0">${r.sources.map((s) => `<li>${esc(s.label)}</li>`).join('')}</ul>` : ''}`;
  },
  async product(form) {
    const data = readForm(form);
    const id = form.dataset.id;
    if (id) await api(`/products/${id}`, { method: 'PUT', body: data });
    else await api('/products', { method: 'POST', body: data });
    closeModal(form);
    toast(id ? 'Product updated' : 'Product added', 'ok');
    render();
  },
  async adjust(form) {
    const data = readForm(form);
    await api(`/products/${form.dataset.id}/adjust`, { method: 'POST', body: { change: Number(data.change), reason: data.reason } });
    closeModal(form);
    toast('Stock updated', 'ok');
    render();
  },
  async purchase(form) {
    const data = readForm(form);
    const rows = [...form.querySelectorAll('[data-lines] .row')];
    const items = rows.map((r) => ({
      productId: r.querySelector('[name="lineProduct"]').value,
      qty: Number(r.querySelector('[name="lineQty"]').value),
      unitCost: Number(r.querySelector('[name="lineCost"]').value),
    })).filter((i) => i.productId || i.qty || i.unitCost);
    await api('/purchases', { method: 'POST', body: { supplierId: data.supplierId, date: data.date, note: data.note, items } });
    closeModal(form);
    toast('Purchase recorded and stock updated', 'ok');
    render();
  },
  async customer(form) {
    const data = readForm(form);
    const id = form.dataset.id;
    if (id) await api(`/customers/${id}`, { method: 'PUT', body: data });
    else await api('/customers', { method: 'POST', body: data });
    closeModal(form);
    toast(id ? 'Customer updated' : 'Customer added', 'ok');
    render();
  },
  async payment(form) {
    const data = readForm(form);
    await api(`/customers/${form.dataset.id}/payments`, { method: 'POST', body: { amount: Number(data.amount), paymentMethod: data.paymentMethod } });
    closeModal(form);
    toast('Payment recorded', 'ok');
    render();
  },
  async supplier(form) {
    const data = readForm(form);
    const id = form.dataset.id;
    if (id) await api(`/suppliers/${id}`, { method: 'PUT', body: data });
    else await api('/suppliers', { method: 'POST', body: data });
    closeModal(form);
    toast('Supplier saved', 'ok');
    render();
  },
  async expense(form) {
    const data = readForm(form);
    await api('/expenses', { method: 'POST', body: { date: data.date, category: data.category, amount: Number(data.amount), note: data.note } });
    closeModal(form);
    toast('Expense added', 'ok');
    render();
  },
  async void(form) {
    const { reason } = readForm(form);
    await api(`/sales/${form.dataset.id}/void`, { method: 'POST', body: { reason } });
    closeModal(form);
    toast('Sale voided and stock restored', 'ok');
    render();
  },
  async staff(form) {
    const data = readForm(form);
    await api('/users', { method: 'POST', body: data });
    closeModal(form);
    toast('Staff account created', 'ok');
    render();
  },
  async reset(form) {
    const { password } = readForm(form);
    await api(`/users/${form.dataset.id}`, { method: 'PATCH', body: { password } });
    closeModal(form);
    toast('Password reset', 'ok');
  },
  async mypassword(form) {
    const data = readForm(form);
    await api('/me/password', { method: 'POST', body: data });
    closeModal(form);
    toast('Password changed', 'ok');
  },
  async settings(form) {
    const data = readForm(form);
    await api('/settings', { method: 'PUT', body: { shopName: data.shopName, taxRate: Number(data.taxRate) } });
    toast('Settings saved', 'ok');
    render();
  },
  receipt(form) {
    closeModal(form);
    window.print();
  },
};

/* ---------- global wiring ---------- */
document.addEventListener('click', async (e) => {
  if (e.target.matches('[data-backdrop]')) return closeModal(e.target);
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  e.preventDefault();
  try {
    await fn(el);
  } catch (err) {
    if (err.message !== 'Session expired') toast(err.message, 'err');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const open = document.querySelectorAll('.modal-backdrop');
    if (open.length) open[open.length - 1].remove();
  }
});

document.addEventListener('submit', async (e) => {
  const form = e.target;
  const name = form.dataset?.form;
  if (!name || !forms[name]) return;
  e.preventDefault();
  const errEl = form.querySelector('.form-error');
  const submit = form.querySelector('button[type="submit"]');
  if (errEl) errEl.textContent = '';
  if (submit) submit.disabled = true;
  try {
    await forms[name](form);
  } catch (err) {
    if (err.message === 'Session expired') return;
    if (errEl) errEl.textContent = err.message;
    else toast(err.message, 'err');
  } finally {
    if (submit) submit.disabled = false;
  }
});

document.addEventListener('input', (e) => {
  const key = e.target.dataset?.filter;
  if (key && filters[key] && e.target.type !== 'checkbox' && e.target.type !== 'date' && e.target.tagName !== 'SELECT') {
    filters[key](e.target.value, e.target);
  }
  if (e.target.dataset?.cart === 'discount' || e.target.dataset?.cart === 'paid') renderCart();
  if (e.target.dataset?.cartQty) {
    const line = cart.find((l) => l.productId === e.target.dataset.cartQty);
    const val = Number(e.target.value);
    const p = cartProductsCache.find((x) => x.id === line?.productId);
    if (line && val > 0) {
      line.qty = val;
      if (p && val > p.stock) { toast(`Only ${qty(p.stock)} ${p.unit} of ${p.name} in stock`, 'err'); line.qty = p.stock; e.target.value = p.stock; }
    }
    renderCart();
  }
});

document.addEventListener('change', (e) => {
  const key = e.target.dataset?.filter;
  if (key && filters[key] && (e.target.tagName === 'SELECT' || e.target.type === 'date' || e.target.type === 'checkbox')) {
    filters[key](e.target.value, e.target);
  }
  if (e.target.dataset?.cart === 'customer' || e.target.dataset?.cart === 'method') renderCart();
  if (e.target.dataset?.cartQty) {
    const line = cart.find((l) => l.productId === e.target.dataset.cartQty);
    if (line && !(Number(e.target.value) > 0)) { cart = cart.filter((l) => l !== line); }
    renderCart();
  }
});

window.addEventListener('hashchange', () => {
  if (sessionStorage.getItem(TOKEN_KEY)) render();
});

render();
