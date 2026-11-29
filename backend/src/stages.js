// The 10 lifecycle stages of a purchase request. Titles and texts match the
// Request Tracking page in the frontend.
export const ROLES = ['employee', 'department_head', 'procurement_officer', 'supplier', 'logistics'];

export const STATUSES = ['Draft', 'Under Review', 'Approved', 'Rejected for Change', 'Completed'];

export const STAGES = [
  {
    number: 1, key: 'request_submitted', title: 'Request Submitted',
    role: 'employee', party: 'Requester', nextStep: 'Submit request',
    text: {
      completed: 'Procurement request recorded in the system.',
      current: 'Request is being prepared by the requester.',
      upcoming: 'Request has not been submitted yet.',
    },
  },
  {
    number: 2, key: 'department_review', title: 'Department Review',
    role: 'department_head', party: 'Department Head', nextStep: 'Review decision',
    text: {
      completed: 'Department head completed the review.',
      current: 'Department head is currently evaluating the request.',
      upcoming: 'Awaiting department head review.',
    },
  },
  {
    number: 3, key: 'department_approval', title: 'Department Approval',
    role: 'department_head', party: 'Department Head', nextStep: 'Approval decision',
    text: {
      completed: 'Request approved by the department.',
      current: 'Department approval decision is pending.',
      upcoming: 'Pending department approval.',
    },
  },
  {
    number: 4, key: 'procurement_review', title: 'Procurement Review',
    role: 'procurement_officer', party: 'Procurement Office', nextStep: 'Procurement validation',
    text: {
      completed: 'Procurement review completed.',
      current: 'Procurement team is reviewing the request.',
      upcoming: 'Requires department approval first.',
    },
  },
  {
    number: 5, key: 'supplier_selection', title: 'Supplier Selection / Quotation',
    role: 'procurement_officer', party: 'Procurement Office', nextStep: 'Select supplier and accept quotation',
    text: {
      completed: 'Supplier selected and quotation accepted.',
      current: 'Supplier selection is in progress.',
      upcoming: 'Supplier selection pending.',
    },
  },
  {
    number: 6, key: 'purchase_order_issued', title: 'Purchase Order Issued',
    role: 'procurement_officer', party: 'Procurement Office', nextStep: 'Issue purchase order',
    text: {
      completed: 'Purchase order issued to the supplier.',
      current: 'Purchase order is being generated.',
      upcoming: 'PO generated after quotation acceptance.',
    },
  },
  {
    number: 7, key: 'order_fulfillment', title: 'Order Fulfillment',
    role: 'supplier', party: 'Supplier', nextStep: 'Confirm dispatch',
    text: {
      completed: 'Order fulfilled and dispatched by the supplier.',
      current: 'Supplier is fulfilling the order.',
      upcoming: 'Fulfillment tracking begins after PO issuance.',
    },
  },
  {
    number: 8, key: 'delivery', title: 'Delivery',
    role: 'logistics', party: 'Logistics', nextStep: 'Confirm site delivery',
    text: {
      completed: 'Order delivered to site.',
      current: 'Order is in transit to site.',
      upcoming: 'Delivery tracking starts when dispatched.',
    },
  },
  {
    number: 9, key: 'employee_receipt', title: 'Employee Receipt Confirmation',
    role: 'employee', party: 'Requester', nextStep: 'Confirm receipt',
    text: {
      completed: 'Receipt confirmed by the employee.',
      current: 'Waiting for the employee to confirm receipt.',
      upcoming: 'Employee confirms receipt upon site delivery.',
    },
  },
  {
    number: 10, key: 'completed', title: 'Completed',
    role: null, party: 'None', nextStep: 'None',
    text: {
      completed: 'Request completed after confirmed receipt.',
      current: 'Request completed after confirmed receipt.',
      upcoming: 'Final milestone after confirmed receipt.',
    },
  },
];

export const STAGE_LABELS = {
  completed: 'Completed',
  current: 'Current Active Stage',
  upcoming: 'Upcoming Stage',
  rejected: 'Rejected for Change',
};

export const LAST_STAGE = STAGES.length;
export const stageByNumber = (n) => STAGES[n - 1];
