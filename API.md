# Suppliers & Quotations API

Interactive OpenAPI docs are generated automatically: **`/docs`** (Swagger UI) and **`/openapi.json`**.

## Authentication & roles
`Authorization: Bearer <JWT>` signed with `JWT_SECRET`. Claims: `sub` (user id), `role`, `supplier_id` (required for suppliers).

| Role | Can do |
|---|---|
| `admin`, `procurement` (staff) | Manage all suppliers, read **submitted** quotations, compare quotations |
| `supplier` | Manage **own** profile/contacts; create/edit/submit/withdraw **own** quotations for purchase requests it may quote on |

The supplier identity always comes from the token – never from the request body/query. Records a caller may not see return **404** (not 403) to prevent ID probing.

## Suppliers
| Method & path | Who | Description |
|---|---|---|
| `POST /suppliers` | staff | Create supplier (`name`, `tax_id`, `email`, optional `phone`, `address`, `status`) |
| `GET /suppliers?q=&status=&limit=&offset=` | staff | Search/list (paged: `items,total,limit,offset`) |
| `GET /suppliers/{id}` | staff, owning supplier | Supplier + contacts |
| `PATCH /suppliers/{id}` | staff | Update any profile field incl. `status` (`active/inactive/blacklisted`) |
| `GET /suppliers/me` / `PATCH /suppliers/me` | supplier | Own profile; may change only `email`, `phone`, `address` |
| `GET/POST /suppliers/{id}/contacts` | staff, owning supplier | List / add contact (`is_primary=true` demotes the previous primary) |
| `PATCH/DELETE /suppliers/{id}/contacts/{cid}` | staff, owning supplier | Update / remove contact |

Suppliers are deactivated via `status`, not deleted (keeps quotation history intact).

## Quotations
| Method & path | Who | Description |
|---|---|---|
| `POST /quotations` | supplier | Create **draft** for a purchase request |
| `GET /quotations?purchase_request_id=&supplier_id=&status=` | supplier (own) / staff (non-draft) | Paged list |
| `GET /quotations/{id}` | owner / staff (non-draft) | Quotation with items & documents |
| `PUT /quotations/{id}` | owner | Replace header + items (draft only) |
| `POST /quotations/{id}/submit` | owner | `draft → submitted` |
| `POST /quotations/{id}/withdraw` | owner | `submitted → withdrawn` (while PR still open) |
| `POST /quotations/{id}/documents` | owner | Multipart upload `file` (draft only) |
| `GET /quotations/{id}/documents/{docId}` | owner / staff (non-draft) | Download |
| `DELETE /quotations/{id}/documents/{docId}` | owner | Remove (draft only) |
| `GET /purchase-requests/{id}/quotations/comparison` | staff | Side-by-side comparison |

### Create / update body
```json
{
  "purchase_request_id": 12,
  "currency": "EGP",
  "valid_until": "2026-12-31",
  "notes": "Delivery to Cairo warehouse",
  "items": [
    {"purchase_request_item_id": 31, "quantity": "10", "unit_price": "5000.00", "lead_time_days": 7},
    {"purchase_request_item_id": 32, "quantity": "10", "unit_price": "150.00"}
  ]
}
```
`purchase_request_id` is accepted on create only. `total_amount` / `line_total` are **computed by the server** (client-sent totals are rejected).

### Lifecycle
`draft → submitted → withdrawn` (`accepted` / `rejected` are reserved for the award workflow). Editing and document changes are allowed only in `draft`. Staff never see drafts.

### Validation rules
- Unknown fields are rejected (422).
- `items`: 1–500; each `purchase_request_item_id` must belong to the PR and appear once.
- `quantity` > 0 (max 3 decimals); `unit_price` ≥ 0 (max 2 decimals); `lead_time_days` 0–3650.
- `currency`: 3 letters, must equal the PR currency. `valid_until` must not be in the past (re-checked on submit).
- One quotation per supplier per purchase request (409 on duplicate).
- PR must be `open`, before its deadline, and the supplier must be `active` and (if the PR has an invite list) invited.
- Documents: pdf, png, jpg, xlsx, docx; ≤ `MAX_UPLOAD_MB` (default 10); ≤ 10 per quotation; extension + content-type + file signature must agree; stored under server-generated names.

### Comparison response (abridged)
```json
{
  "purchase_request_id": 12, "currency": "EGP",
  "quotations": [{"quotation_id": 5, "supplier_name": "Beta Supplies", "total_amount": "50000.00",
                  "covered_items": 2, "missing_items": 0, "fully_covered": true, "max_lead_time_days": 7,
                  "supplier_id": 2, "valid_until": "2026-12-31"}],
  "items": [{"purchase_request_item_id": 31, "description": "Laptop", "quantity": "10", "unit": "pcs",
             "lowest_quotation_id": 5,
             "offers": [{"quotation_id": 5, "supplier_id": 2, "supplier_name": "Beta Supplies",
                         "unit_price": "4800.00", "line_total": "48000.00", "lead_time_days": 7}]}],
  "lowest_total_quotation_id": 5,
  "excluded": [{"quotation_id": 9, "reason": "expired"}]
}
```
Only `submitted`, non-expired quotations are compared. `lowest_total_quotation_id` considers only quotations that cover **every** PR item. Offers per item are sorted by unit price.

## Error codes
`401` missing/invalid token · `403` wrong role / inactive supplier · `404` not found *or not yours* · `409` conflict (duplicate, wrong status, PR closed/deadline passed) · `413` file too large · `415` unsupported file · `422` validation.
