# Backend — Team Nexora

The portal's backend runs on **Supabase** (PostgreSQL + Auth + Realtime + Storage).
The React front end talks to it directly with `@supabase/supabase-js`; there is no
separate server to run. Security is enforced **inside the database** with Row Level
Security, so the browser key can only do what the signed-in user's role allows.

- Project: `elsewedy-procurement` · region `eu-central-1` (Frankfurt)
- API URL: `https://kmxquprotcaptiukgcms.supabase.co`
- Front-end config: `src/lib/supabase.js` (can be overridden with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`)

## Demo accounts

All passwords: `Nexora2026!` (the login screen can fill them in for you)

| E-mail | Role | Workspace |
|---|---|---|
| fares@elsewedy.com | employee | Employee Portal |
| manager@elsewedy.com | manager | Employee Portal |
| supplier@demo.com | supplier (Delta Business Supplies) | Supplier Portal |
| sales@nilecables.com | supplier (Nile Cables Co.) | Supplier Portal |
| offers@cairoindustrial.com | supplier (Cairo Industrial Trading) | Supplier Portal |

## Tables

| Table | What it holds | Key columns |
|---|---|---|
| `profiles` | one row per login | `role` (employee / manager / supplier), `company`, `department` |
| `purchase_requests` | purchase requests (PR-…) | `status`, `cost`, `visible_to_suppliers`, `created_by` |
| `quotations` | supplier offers (QT-…) | `request_id` → requests, `supplier_id` → profiles, `status`, `total`, `file_path` |
| `purchase_orders` | purchase orders (PO-…) | `quotation_id`, `request_id`, `supplier_id`, `status`, `total` |
| `audit_log` | every change, written by triggers | `actor_email`, `entity`, `entity_id`, `action`, `from_status`, `to_status` |

Each business table also keeps a `payload` (jsonb) with the full record the screens
use (history, specs, notes…). The real columns are what the database reasons about:
security rules, triggers, indexes and reports.

## Who can do what (Row Level Security)

| | Employee / manager | Supplier |
|---|---|---|
| Purchase requests | read, create, edit, delete all | read **only published** ones |
| Quotations | read all, accept / reject / ask for revision | submit, read and edit **only their own** |
| Purchase orders | issue, read, update, confirm receipt | read and progress **only their own** |
| Audit log | read | — |

## Business rules enforced by the database

- A quotation always belongs to the supplier who submitted it (they can't reassign it).
- Only Elsewedy staff can accept or reject a quotation.
- Only Elsewedy staff can issue a purchase order; it is linked to the supplier account automatically.
- Only an Elsewedy employee can confirm receipt / complete an order.
- The audit log is written by triggers and is read-only for everyone.

These were tested by acting as each role directly in the database: every forbidden
action is rejected with a clear error.

## How the front end uses it

`src/db.js` is the bridge:

1. After sign-in it downloads everything the user may see into the app.
2. Every change a person makes is saved to the matching table.
3. Supabase Realtime pushes other users' changes instantly (employee approves → supplier sees it at once).

`src/AuditLog.jsx` is the live Audit Log page in the employee portal.

## Database changes

All SQL lives in `supabase/migrations/` (run in order). `supabase/seed_demo_accounts.sql`
creates the demo logins. To change the schema, add a new numbered migration file —
never edit one that was already applied.

## Storage

Bucket `quotation-files` (private, PDF only, 10 MB max). Suppliers upload into a folder
named with their user id. This is ready for the next phase: uploading quotation PDFs
and extracting prices with AI.
