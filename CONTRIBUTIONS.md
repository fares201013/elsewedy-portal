# Team Nexora: who built what

Procurement & Supplier Portal for Elsewedy Electric. This file is kept in step with the git history:
every section points to the commits and files that show the work. When your branch is merged,
add your section here in the same pull request.

## Fares Ahmed Noor (team lead) · `fares201013`

**Frontend: the whole portal**
- Landing page, employee portal and supplier portal (`src/App.jsx`, `src/SupplierPortal.jsx`, `src/landing/`)
- Request flow: create / save draft / submit, approvals, publishing to suppliers, quotations, purchase orders, receipt
- Live sync between employee and supplier screens (`8c9567d`)

**Volt, the mascot**
- Welcome intro: cables, power beats, choreographed flight, ElevenLabs voice lines (`src/intro/`, `public/assets/voice/`)
- Volt companion that reacts to what you do, and the click sparks (`src/fun/`)

**Review and integration of the tracking backend** (`f16aa9a`)
- Sign-in with signed tokens: the role of every action comes from the account, not from the request (`backend/src/auth.js`)
- Portal ↔ backend sync: create, submit, approve and reject are sent with the same request id (`src/trackingApi.js`)
- Supplier handles stage 7 (Order Fulfillment); tests updated to 12

Commits: `e40da6a` → `7cb7860`, `f16aa9a`

## Sama · `zzzzz99sama-pixel`

**Request Tracking & Approval History backend** (pull request #1, commit `be7371f`)
- `backend/`: Node.js API with no dependencies
  - the 10-stage request lifecycle with who may act at each stage (`backend/src/stages.js`, `backend/src/workflow.js`)
  - approval history for every action, input validation and clear error codes (`backend/src/validate.js`, `backend/src/errors.js`)
  - JSON file storage with safe writes, demo data (`backend/src/store.js`, `backend/src/seed.js`)
  - automated tests (`backend/test/api.test.js`) and API documentation (`backend/README.md`)
- `src/remoteTracking.jsx`: the tracking page reads the timeline and shows the Approval History, with a fallback when the backend is offline

## Hanin · `Hanin1251`

**Database design** (pull request #2, commit `7f44f3c`)
- `database/schema.sql`: PostgreSQL schema with 12 tables (users, roles, departments, suppliers, purchase requests and their items, approvals, quotations and their items, purchase orders, tracking history), keys, constraints, indexes and seed data for the 5 roles and the 10 stages
- `docs/database-design.md`: the design decisions and every relationship explained, with an ERD
- `docs/diagram.png`: the ERD as an image
- Aligned with the roles and stages of the tracking backend (`backend/src/stages.js`)
- Follow-up: let a request be approved again at the same stage after it is resubmitted, and let a supplier send a revised quotation (two UNIQUE constraints)

## Jannat · `jannatsamy6-star`

_To be added when her branch is merged._

---

See everyone's work in detail: **Insights → Contributors** on GitHub, or run `git log --author="<name>"`.
