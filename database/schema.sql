-- =====================================================
-- Procurement & Supplier Portal - PostgreSQL schema (v2)
-- Aligned with backend/src/stages.js (5 roles, 5 statuses, 10 stages)
-- =====================================================
BEGIN;

-- ---------- Enums ----------
CREATE TYPE request_status    AS ENUM ('Draft','Under Review','Approved','Rejected for Change','Completed');
CREATE TYPE approval_decision AS ENUM ('pending','approved','rejected');
CREATE TYPE quotation_status  AS ENUM ('submitted','selected','rejected','expired');
CREATE TYPE po_status         AS ENUM ('issued','confirmed','dispatched','delivered','received','cancelled');
CREATE TYPE supplier_status   AS ENUM ('active','inactive','blacklisted');

-- ---------- Roles / Departments / Suppliers / Users ----------
CREATE TABLE roles (
    id          SERIAL PRIMARY KEY,
    key         VARCHAR(50) NOT NULL UNIQUE,   -- same keys as ROLES in stages.js
    description TEXT
);

CREATE TABLE departments (
    id         SERIAL PRIMARY KEY,
    name       VARCHAR(100) NOT NULL UNIQUE,
    manager_id INT,                            -- department head; FK added after users
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE suppliers (
    id             SERIAL PRIMARY KEY,
    name           VARCHAR(200) NOT NULL,
    contact_person VARCHAR(150),
    email          VARCHAR(255),
    phone          VARCHAR(30),
    address        TEXT,
    tax_number     VARCHAR(50) UNIQUE,
    status         supplier_status NOT NULL DEFAULT 'active',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id            SERIAL PRIMARY KEY,
    full_name     VARCHAR(150) NOT NULL,
    email         VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role_id       INT NOT NULL REFERENCES roles(id),
    department_id INT REFERENCES departments(id) ON DELETE SET NULL,
    supplier_id   INT REFERENCES suppliers(id) ON DELETE SET NULL,  -- only for users with role 'supplier'
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE departments
    ADD CONSTRAINT fk_departments_manager
    FOREIGN KEY (manager_id) REFERENCES users(id) ON DELETE SET NULL;

-- ---------- Workflow stages (lookup: the 10 stages from stages.js) ----------
CREATE TABLE stages (
    number              SMALLINT PRIMARY KEY CHECK (number BETWEEN 1 AND 10),
    key                 VARCHAR(50)  NOT NULL UNIQUE,
    title               VARCHAR(100) NOT NULL,
    responsible_role_id INT REFERENCES roles(id)       -- NULL for the final 'completed' stage
);

-- ---------- Purchase requests ----------
CREATE TABLE purchase_requests (
    id            SERIAL PRIMARY KEY,
    request_no    VARCHAR(30) NOT NULL UNIQUE,          -- business id, e.g. PR-2026-1001
    requester_id  INT NOT NULL REFERENCES users(id),
    department_id INT NOT NULL REFERENCES departments(id),
    title         VARCHAR(200) NOT NULL,
    justification TEXT,
    status        request_status NOT NULL DEFAULT 'Draft',
    current_stage SMALLINT NOT NULL DEFAULT 1 REFERENCES stages(number),
    needed_by     DATE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE purchase_request_items (
    id                   SERIAL PRIMARY KEY,
    request_id           INT NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
    item_name            VARCHAR(200) NOT NULL,
    description          TEXT,
    quantity             NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
    unit                 VARCHAR(30) NOT NULL DEFAULT 'pcs',
    estimated_unit_price NUMERIC(12,2) CHECK (estimated_unit_price >= 0)
);

-- ---------- Approvals (department approval = stage 3, procurement review = stage 4) ----------
CREATE TABLE approvals (
    id           SERIAL PRIMARY KEY,
    request_id   INT NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
    stage_number SMALLINT NOT NULL REFERENCES stages(number),
    approver_id  INT NOT NULL REFERENCES users(id),
    decision     approval_decision NOT NULL DEFAULT 'pending',
    comment      TEXT,                                  -- reason when 'Rejected for Change'
    decided_at   TIMESTAMPTZ,
    UNIQUE (request_id, stage_number)
);

-- ---------- Quotations ----------
CREATE TABLE quotations (
    id            SERIAL PRIMARY KEY,
    request_id    INT NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
    supplier_id   INT NOT NULL REFERENCES suppliers(id),
    currency      CHAR(3) NOT NULL DEFAULT 'EGP',
    valid_until   DATE,
    delivery_days INT CHECK (delivery_days >= 0),
    status        quotation_status NOT NULL DEFAULT 'submitted',
    notes         TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (request_id, supplier_id)
);

CREATE UNIQUE INDEX uq_one_selected_quotation
    ON quotations (request_id) WHERE status = 'selected';

CREATE TABLE quotation_items (
    id              SERIAL PRIMARY KEY,
    quotation_id    INT NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
    request_item_id INT NOT NULL REFERENCES purchase_request_items(id),
    unit_price      NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
    quantity        NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
    UNIQUE (quotation_id, request_item_id)
);

-- ---------- Purchase orders (stages 6-9) ----------
-- request and supplier are reached through the quotation (no duplication)
CREATE TABLE purchase_orders (
    id                SERIAL PRIMARY KEY,
    po_number         VARCHAR(30) NOT NULL UNIQUE,
    quotation_id      INT NOT NULL UNIQUE REFERENCES quotations(id),
    created_by        INT NOT NULL REFERENCES users(id),
    total_amount      NUMERIC(12,2) NOT NULL CHECK (total_amount >= 0),  -- snapshot at order time
    status            po_status NOT NULL DEFAULT 'issued',
    issued_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    expected_delivery DATE,
    dispatched_at     TIMESTAMPTZ,                       -- stage 7: supplier confirms dispatch
    delivered_at      TIMESTAMPTZ,                       -- stage 8: logistics confirms site delivery
    received_at       TIMESTAMPTZ,                       -- stage 9: employee confirms receipt
    received_by       INT REFERENCES users(id)
);

-- ---------- Tracking history (maps to the history list in store.js) ----------
CREATE TABLE tracking_history (
    id           BIGSERIAL PRIMARY KEY,
    request_id   INT REFERENCES purchase_requests(id) ON DELETE CASCADE,
    entity_type  VARCHAR(30) NOT NULL
                 CHECK (entity_type IN ('purchase_request','approval','quotation','purchase_order','supplier','user')),
    entity_id    INT NOT NULL,
    action       VARCHAR(50) NOT NULL,
    from_stage   SMALLINT REFERENCES stages(number),
    to_stage     SMALLINT REFERENCES stages(number),
    old_status   VARCHAR(30),
    new_status   VARCHAR(30),
    actor_id     INT REFERENCES users(id) ON DELETE SET NULL,
    details      JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Indexes ----------
CREATE INDEX idx_users_role          ON users (role_id);
CREATE INDEX idx_users_department    ON users (department_id);
CREATE INDEX idx_users_supplier      ON users (supplier_id);
CREATE INDEX idx_pr_requester        ON purchase_requests (requester_id);
CREATE INDEX idx_pr_department       ON purchase_requests (department_id);
CREATE INDEX idx_pr_status_stage     ON purchase_requests (status, current_stage);
CREATE INDEX idx_pri_request         ON purchase_request_items (request_id);
CREATE INDEX idx_approvals_approver  ON approvals (approver_id, decision);
CREATE INDEX idx_quotations_supplier ON quotations (supplier_id);
CREATE INDEX idx_qi_request_item     ON quotation_items (request_item_id);
CREATE INDEX idx_po_status           ON purchase_orders (status);
CREATE INDEX idx_tracking_request    ON tracking_history (request_id, created_at);
CREATE INDEX idx_tracking_entity     ON tracking_history (entity_type, entity_id);
CREATE INDEX idx_tracking_actor      ON tracking_history (actor_id);

-- ---------- Seed: roles ----------
INSERT INTO roles (key, description) VALUES
 ('employee',            'Creates requests and confirms receipt'),
 ('department_head',     'Reviews and approves requests of his department'),
 ('procurement_officer', 'Reviews, selects supplier, issues purchase orders'),
 ('supplier',            'Submits quotations and fulfills orders'),
 ('logistics',           'Handles delivery to site');

-- ---------- Seed: the 10 stages ----------
INSERT INTO stages (number, key, title, responsible_role_id) VALUES
 (1,  'request_submitted',     'Request Submitted',              (SELECT id FROM roles WHERE key='employee')),
 (2,  'department_review',     'Department Review',              (SELECT id FROM roles WHERE key='department_head')),
 (3,  'department_approval',   'Department Approval',            (SELECT id FROM roles WHERE key='department_head')),
 (4,  'procurement_review',    'Procurement Review',             (SELECT id FROM roles WHERE key='procurement_officer')),
 (5,  'supplier_selection',    'Supplier Selection / Quotation', (SELECT id FROM roles WHERE key='procurement_officer')),
 (6,  'purchase_order_issued', 'Purchase Order Issued',          (SELECT id FROM roles WHERE key='procurement_officer')),
 (7,  'order_fulfillment',     'Order Fulfillment',              (SELECT id FROM roles WHERE key='supplier')),
 (8,  'delivery',              'Delivery',                       (SELECT id FROM roles WHERE key='logistics')),
 (9,  'employee_receipt',      'Employee Receipt Confirmation',  (SELECT id FROM roles WHERE key='employee')),
 (10, 'completed',             'Completed',                      NULL);

COMMIT;
