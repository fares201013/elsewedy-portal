# Elsewedy Portal – Backend (Request Tracking & Approval History)

مفيش أي dependencies، مش محتاج `npm install`. محتاج Node 20+ بس.

## التشغيل
```
cd backend
npm run dev        # http://localhost:3001
npm test           # 12 اختبار
```
الداتا بتتخزن في `backend/data/db.json` (بتتعمل لوحدها ببيانات تجريبية أول مرة).
لإعادة الداتا للوضع الأصلي: امسح `data/db.json`.

## الـ Endpoints
| Method | Path | الوصف |
|---|---|---|
| GET | `/api/health` | فحص السيرفر |
| POST | `/api/auth/login` | تسجيل دخول. Body: `email, password` ← بيرجّع `token` |
| GET | `/api/auth/me` | مين اللي عامل لوجين (محتاج token) |
| GET | `/api/meta` | المراحل العشرة، الأدوار، الحالات |
| GET | `/api/ticker` | آخر 10 طلبات (للشريط LIVE) |
| GET | `/api/requests` | قائمة الطلبات. فلاتر: `status`, `department`, `q`, `page`, `limit` |
| POST | `/api/requests` | إنشاء طلب (Draft) — موظف بس. Body: `title, department, amount, description?, id?` (صاحب الطلب = اللي عامل لوجين) |
| GET | `/api/requests/:id` | تفاصيل طلب (فيها Responsible Party و Expected Next Step) |
| GET | `/api/requests/:id/timeline` | المراحل العشرة بحالتها (completed / current / upcoming / rejected) |
| GET | `/api/requests/:id/history` | سجل الموافقات (الأحدث أولًا) |
| GET | `/api/requests/:id/tracking` | request + timeline + history في طلب واحد (الأنسب لصفحة التراكينج) |
| POST | `/api/requests/:id/actions` | تنفيذ إجراء (تحت) |

### الإجراءات `POST /api/requests/:id/actions`
Body: `{ "action", "comment?", "expectedStage?" }` + هيدر `Authorization: Bearer <token>`
(الاسم والدور بيتاخدوا من الـ token، مش من الـ body)

| action | المراحل | الدور المسموح | ملاحظات |
|---|---|---|---|
| `submit` | Draft → 2 | employee (نفس صاحب الطلب) | |
| `approve` | 2, 3, 4 | department_head (2,3) / procurement_officer (4) | |
| `advance` | 5–9 | procurement_officer (5,6) / supplier (7) / logistics (8) / employee صاحب الطلب (9) | المرحلة 9 → Completed |
| `reject` | 2, 3, 4 | نفس دور المرحلة | `comment` إجباري، الحالة Rejected for Change |
| `resubmit` | بعد الرفض → 2 | employee (صاحب الطلب) | |

الأدوار: `employee, department_head, procurement_officer, supplier, logistics`
الحالات: `Draft, Under Review, Approved, Rejected for Change, Completed`

أكواد الأخطاء: `400 VALIDATION_ERROR / INVALID_JSON`، `403 FORBIDDEN_ROLE / NOT_REQUESTER`،
`404 NOT_FOUND`، `409 INVALID_TRANSITION / STAGE_MISMATCH`.
شكل الخطأ: `{ "error": { "code", "message", "details?" } }`

## الحسابات التجريبية (الباسورد للكل: `Nexora2026!`)
| الإيميل | الدور |
|---|---|
| fares@elsewedy.com / sara@elsewedy.com | employee |
| head@elsewedy.com | department_head |
| procurement@elsewedy.com | procurement_officer |
| supplier@demo.com | supplier |
| logistics@elsewedy.com | logistics |

الـ token متوقّع بـ `AUTH_SECRET` (متغير بيئة). لو مش متحدد بيتعمل واحد عشوائي كل ما السيرفر يقوم.
لما تاسك `feature/auth` تخلص، بدّلوا لستة الحسابات اللي في `src/auth.js` بالمستخدمين الحقيقيين.

الموقع بيعمل لوجين في الباك إند لوحده وقت تسجيل الدخول، وبيبعت إنشاء الطلب والموافقة والرفض تلقائي.
لو الباك إند مقفول، الموقع بيكمّل عادي بالداتا بتاعته.

## ربط الفرونت
في صفحة التراكينج بدل الداتا الوهمية:
```js
const API = 'http://localhost:3001/api';
const { data } = await (await fetch(`${API}/requests/${id}/tracking`)).json();
// data.request, data.timeline (10 مراحل), data.history
```
