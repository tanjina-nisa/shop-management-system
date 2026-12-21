# Shop Manager: point of sale & stock management

A full-stack system for shops, grocery stores and small retailers. Owners and cashiers ring up sales, keep stock accurate, track customer credit and dues, record purchases and expenses, and see real profit in reports.

## Live demo

- **Vercel:** https://shop-management-system-navy.vercel.app
- **Render:** https://shop-manager-b7l3.onrender.com

Staff portal: `/app.html` (sign in with the owner account). Free hosting may take about 50 seconds to wake after inactivity on Render.

## Features

| Area | What it does |
| --- | --- |
| **Point of sale** | Fast product search and SKU lookup, cart with quantity editing, discounts, tax, cash / card / mobile banking / credit payments, partial payments, printable receipts. |
| **Stock** | Stock goes down on every sale and up on every purchase. Reorder levels and low-stock warnings. Stock corrections need a reason and are audited. Whole-unit products reject fractional quantities. |
| **Purchases** | Record supplier deliveries with unit costs. Stock increases and the latest cost becomes the product's cost price. |
| **Customers & dues** | Customer profiles, credit limits enforced at checkout, customer payment history, part-payments that reduce the balance. |
| **Voids** | Owner-only. Voiding a sale restores stock and reverses any due. A reason is required. |
| **Suppliers** | Contact details and the products each supplier provides. |
| **Expenses** | Rent, electricity, salaries and other costs by category and date range. |
| **Reports** | Revenue, cost of goods, gross profit, expenses and net profit for any date range. Daily sales, top products, payment methods, outstanding dues. |
| **Staff roles** | **Owner** has full access. **Cashier** can sell, take customer payments and view products, but cannot see cost prices, purchases, expenses or reports. Staff passwords are hashed with scrypt. |
| **Audit log** | Every sale, void, stock change, payment, purchase and account change is recorded with the user and time. |
| **Exports** | CSV for products, customers, suppliers, sales, purchases and expenses. Opens cleanly in Excel, with formula-injection protection. |
| **AI search** | Ask "Which products are low on stock?" or "Who owes money to the shop?" Uses Claude when an API key is set, otherwise keyword search. |

## Tech stack

- **Backend:** Node.js 22, Express 4. Business rules are in `server.js`: stock checks, credit limits, void reversal, role guards, audit.
- **Frontend:** Vanilla JavaScript single-page app, hash routing, no build step, escaped rendering, a point-of-sale layout that works on tablets.
- **Storage:** JSON file with atomic writes. Good for a single shop pilot. See *Production notes*.
- **Tests:** Node's built-in test runner, 19 API tests covering stock, credit limits, voids, roles, reports, audit and exports.

## Run locally

```bash
npm install
export ADMIN_PASSWORD='choose-a-strong-password'
npm start
# Homepage: http://localhost:3000
# Staff portal: http://localhost:3000/app.html  (username: owner)
```

With demo data on (the default), the shop starts with products, customers, suppliers and sales so you can try everything. Set `SEED_DEMO=false` for an empty shop.

Run the tests:

```bash
npm test
```

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Yes | Password for the first owner account. It is used only when no owner exists yet. |
| `ADMIN_USERNAME` | No | Owner username, defaults to `owner`. |
| `ADMIN_SECRET` | Recommended | Signs login tokens. |
| `SHOP_TZ` | No | Defaults to `Asia/Dhaka`. Used for "today" and reports. |
| `SEED_DEMO` | No | `true` (default) loads demo data. `false` starts empty. |
| `ANTHROPIC_API_KEY` | No | Enables AI answers. |
| `AI_MODEL` | No | Defaults to `claude-haiku-5-5`. |

To change the owner's password later, sign in and use **Change password** in the sidebar.

## API overview

All routes except `/api/health` and `/api/auth/login` need `Authorization: Bearer <token>`. Owner-only routes return 403 for cashiers.

| Method | Route | Access |
| --- | --- | --- |
| POST | `/api/auth/login` | Public |
| GET | `/api/dashboard` | All |
| GET / POST / PUT / DELETE | `/api/products` | Read: all (cost hidden from cashiers). Write: owner |
| POST | `/api/products/:id/adjust` | Owner |
| GET / POST | `/api/customers`, `/api/customers/:id` | All |
| POST | `/api/customers/:id/payments` | All |
| GET / POST / PUT / DELETE | `/api/suppliers` | Owner |
| GET / POST | `/api/sales` | All |
| POST | `/api/sales/:id/void` | Owner |
| GET / POST | `/api/purchases` | Owner |
| GET / POST / DELETE | `/api/expenses` | Owner |
| GET | `/api/reports/summary?from&to` | Owner |
| GET / POST / PATCH | `/api/users` | Owner |
| POST | `/api/me/password` | All |
| GET / PUT | `/api/settings` | Read: all. Write: owner |
| GET | `/api/audit` | Owner |
| GET | `/api/export/:collection` | Owner |
| POST | `/api/ai/ask` | All |

## Project structure

```
server.js            API, stock and credit rules, roles, audit, reports, AI search
public/index.html    Public homepage
public/app.html      Staff portal shell
public/app.js        Staff portal (POS, stock, customers, reports, staff)
public/style.css     Design system, POS layout, responsive styles
public/home.js       Homepage status check
tests/api.test.js    API test suite (isolated temporary data)
```

## Production notes

This is a working foundation for a single shop, not yet a hosted multi-branch product. Before selling it to shops, the following are needed:

1. **Database:** PostgreSQL or similar, with daily backups. The JSON file is suitable for a pilot only, and free hosts reset local files on restart.
2. **Hardware:** barcode scanner support, receipt printer (thermal, ESC/POS) and cash drawer.
3. **Payments:** bKash, Nagad or card gateway integration instead of recording payments manually.
4. **Multi-branch:** one owner account across several shops, with per-branch stock.
5. **Operations:** error monitoring, structured logs, CI on each push, and a data export or deletion process for customers.

## License

All rights reserved unless a license is added later.
