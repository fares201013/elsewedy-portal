# Database Design - Procurement & Supplier Portal

**Database:** PostgreSQL  
**Script:** `database/schema.sql`  
**Aligned with:** `backend/src/stages.js` (5 roles, 5 statuses, 10 stages) and `backend/src/store.js` (requests + history).

## ERD

```mermaid
erDiagram
    ROLES ||--o{ USERS : has
    ROLES ||--o{ STAGES : responsible_for
    DEPARTMENTS ||--o{ USERS : employs
    USERS ||--o| DEPARTMENTS : heads
    SUPPLIERS ||--o{ USERS : "supplier accounts"
    USERS ||--o{ PURCHASE_REQUESTS : creates
    DEPARTMENTS ||--o{ PURCHASE_REQUESTS : owns
    STAGES ||--o{ PURCHASE_REQUESTS : current_stage
    PURCHASE_REQUESTS ||--|{ PURCHASE_REQUEST_ITEMS : contains
    PURCHASE_REQUESTS ||--o{ APPROVALS : requires
    STAGES ||--o{ APPROVALS : at_stage
    USERS ||--o{ APPROVALS : decides
    PURCHASE_REQUESTS ||--o{ QUOTATIONS : receives
    SUPPLIERS ||--o{ QUOTATIONS : submits
    QUOTATIONS ||--|{ QUOTATION_ITEMS : contains
    PURCHASE_REQUEST_ITEMS ||--o{ QUOTATION_ITEMS : priced_in
    QUOTATIONS ||--o| PURCHASE_ORDERS : becomes
    USERS ||--o{ PURCHASE_ORDERS : issues
    PURCHASE_REQUESTS ||--o{ TRACKING_HISTORY : logs
    USERS ||--o{ TRACKING_HISTORY : performs

    ROLES {
        int id PK
        string key UK
    }
    STAGES {
        smallint number PK
        string key UK
        int responsible_role_id FK
    }
    DEPARTMENTS {
        int id PK
        string name UK
        int manager_id FK
    }
    SUPPLIERS {
        int id PK
        string tax_number UK
        enum status
    }
    USERS {
        int id PK
        string email UK
        int role_id FK
        int department_id FK
        int supplier_id FK
    }
    PURCHASE_REQUESTS {
        int id PK
        string request_no UK
        int requester_id FK
        int department_id FK
        enum status
        smallint current_stage FK
    }
    PURCHASE_REQUEST_ITEMS {
        int id PK
        int request_id FK
        decimal quantity
    }
    APPROVALS {
        int id PK
        int request_id FK
        smallint stage_number FK
        int approver_id FK
        enum decision
    }
    QUOTATIONS {
        int id PK
        int request_id FK
        int supplier_id FK
        enum status
    }
    QUOTATION_ITEMS {
        int id PK
        int quotation_id FK
        int request_item_id FK
        decimal unit_price
    }
    PURCHASE_ORDERS {
        int id PK
        string po_number UK
        int quotation_id FK
        decimal total_amount
        enum status
    }
    TRACKING_HISTORY {
        bigint id PK
        int request_id FK
        string entity_type
        int entity_id
        int actor_id FK
    }
```

## Workflow supported (the 10 stages)

| # | Stage | Responsible role | Where it lives in the DB |
|---|---|---|---|
| 1 | Request Submitted | employee | `purchase_requests`, `purchase_request_items` |
| 2 | Department Review | department_head | `purchase_requests.current_stage` |
| 3 | Department Approval | department_head | `approvals` (stage 3) |
| 4 | Procurement Review | procurement_officer | `approvals` (stage 4) |
| 5 | Supplier Selection / Quotation | procurement_officer | `quotations`, `quotation_items` |
| 6 | Purchase Order Issued | procurement_officer | `purchase_orders` |
| 7 | Order Fulfillment | supplier | `purchase_orders.dispatched_at` |
| 8 | Delivery | logistics | `purchase_orders.delivered_at` |
| 9 | Employee Receipt Confirmation | employee | `purchase_orders.received_at / received_by` |
| 10 | Completed | none | `purchase_requests.status = 'Completed'` |

Request status values (same as `STATUSES` in stages.js): Draft, Under Review, Approved, Rejected for Change, Completed.  
Every stage move and status change is written to `tracking_history` (this is the SQL version of the `history` list in `store.js`).

## Key design decisions

- **Lookup tables for roles and stages.** `roles` and `stages` hold the same values as `ROLES` and `STAGES` in stages.js, so the database and the code cannot drift apart and `current_stage` can only be 1-10.
- **Header / items split.** A request (and a quotation) has many lines, so items live in their own tables.
- **Business id vs internal id.** `request_no` (e.g. PR-2026-1001, the id the backend uses today) is unique, while the internal `id` is a numeric key used for joins.
- **Suppliers are both companies and users.** `suppliers` is the company; a user with role `supplier` points to it through `users.supplier_id`.
- **No duplicated data.** `purchase_orders` stores only `quotation_id`; the request and supplier are reached through the quotation. Totals of requests and quotations are computed from items. The PO keeps `total_amount` on purpose as a price snapshot at order time.
- **Integrity in the database, not only in code.**
  - `UNIQUE (request_id, supplier_id)`: one quotation per supplier per request.
  - Partial unique index: only one `selected` quotation per request.
  - `UNIQUE (quotation_id)` on purchase orders: one PO per quotation.
  - `UNIQUE (request_id, stage_number)` on approvals: one decision per approval stage.
  - `CHECK` constraints on quantities and prices.
- **Statuses use ENUM types**, so invalid states cannot be stored.
- **Money:** `NUMERIC(12,2)`, never FLOAT.
- **No hard delete for users:** `is_active` keeps history valid. `ON DELETE CASCADE` is used only for child rows inside their own request.
- **Circular reference** (`departments.manager_id` <-> `users.department_id`) is solved by adding the manager FK after `users` exists.
- **tracking_history is generic** (`entity_type` + `entity_id`, with `request_id` for fast per-request timelines) so the audit-log module can log any change without extra tables.
- **Indexes** on all foreign keys, on `(status, current_stage)` for dashboards, and on `(request_id, created_at)` for timelines.

## Coordination with other modules

| Module | Uses |
|---|---|
| Auth (`auth.js`) | `users`, `roles`, `departments`, `suppliers` |
| Requests / workflow (`workflow.js`, `stages.js`) | `purchase_requests`, `purchase_request_items`, `stages`, `approvals` |
| Quotations and POs | `suppliers`, `quotations`, `quotation_items`, `purchase_orders` |
| Audit log (`store.js` history) | `tracking_history` |

## Not included (out of scope for now)

Notifications, messages, file uploads and supplier documents are mentioned in the project plan but not in this task. They can be added later as separate tables that reference `users` and `purchase_requests`.
