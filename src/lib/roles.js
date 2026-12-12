/**
 * Roles and the capabilities they hold.
 *
 * Design note: this is a small fixed role model derived from the modules the
 * frontend prototype exposes. It is intentionally conservative and easy to
 * audit. Resource-level scoping (which project/customer a person may touch)
 * lives in `services/access.js`; roles here are coarse-grained.
 *
 * Anything ambiguous is marked `requires business sign-off` in docs/DECISIONS.md.
 */

export const ROLE = Object.freeze({
  ADMIN: 'admin',
  MANAGER: 'manager',
  ENGINEER: 'engineer',
  SUPERVISOR: 'supervisor',
  ACCOUNTANT: 'accountant',
  SALES: 'sales'
});

export const ROLES = Object.values(ROLE);

export const ROLE_LABELS = {
  [ROLE.ADMIN]: 'Administrator',
  [ROLE.MANAGER]: 'Project manager',
  [ROLE.ENGINEER]: 'Design engineer',
  [ROLE.SUPERVISOR]: 'Site supervisor',
  [ROLE.ACCOUNTANT]: 'Accounts',
  [ROLE.SALES]: 'Enquiries & sales'
};

/** Capability identifiers. `resource:action` plus a few workflow actions. */
export const CAPABILITY = Object.freeze({
  USER_MANAGE: 'user:manage',
  ENQUIRY_READ: 'enquiry:read',
  ENQUIRY_WRITE: 'enquiry:write',
  CUSTOMER_READ: 'customer:read',
  CUSTOMER_WRITE: 'customer:write',
  PROJECT_READ: 'project:read',
  PROJECT_WRITE: 'project:write',
  STAGE_WRITE: 'stage:write',
  DRAWING_READ: 'drawing:read',
  DRAWING_WRITE: 'drawing:write',
  DRAWING_REVIEW: 'drawing:review',
  MATERIAL_READ: 'material:read',
  MATERIAL_WRITE: 'material:write',
  MATERIAL_SUPPLY_WRITE: 'material-supply:write',
  SITE_READ: 'site:read',
  SITE_WRITE: 'site:write',
  LABOUR_READ: 'labour:read',
  LABOUR_WRITE: 'labour:write',
  ATTENDANCE_WRITE: 'attendance:write',
  FINANCE_READ: 'finance:read',
  FINANCE_WRITE: 'finance:write',
  FINANCE_APPROVE: 'finance:approve',
  FILE_READ: 'file:read',
  FILE_WRITE: 'file:write',
  FILE_DELETE: 'file:delete',
  REPORT_READ: 'report:read',
  REPORT_WRITE: 'report:write',
  COMMUNICATION_READ: 'communication:read',
  COMMUNICATION_WRITE: 'communication:write',
  AUDIT_READ: 'audit:read'
});

const C = CAPABILITY;

/** Role -> capabilities. Order matters only for readability. */
export const ROLE_CAPABILITIES = {
  [ROLE.ADMIN]: ['*'],

  // Full operational access; still cannot mint invoices/payments as "received".
  [ROLE.MANAGER]: [
    C.ENQUIRY_READ, C.ENQUIRY_WRITE, C.CUSTOMER_READ, C.CUSTOMER_WRITE, C.PROJECT_READ, C.PROJECT_WRITE, C.STAGE_WRITE,
    C.DRAWING_READ, C.DRAWING_WRITE, C.DRAWING_REVIEW, C.MATERIAL_READ, C.MATERIAL_WRITE, C.MATERIAL_SUPPLY_WRITE,
    C.SITE_READ, C.SITE_WRITE, C.LABOUR_READ, C.LABOUR_WRITE, C.ATTENDANCE_WRITE, C.FINANCE_READ, C.FINANCE_WRITE,
    C.FILE_READ, C.FILE_WRITE, C.FILE_DELETE, C.REPORT_READ, C.REPORT_WRITE, C.COMMUNICATION_READ, C.COMMUNICATION_WRITE,
    C.AUDIT_READ
  ],

  [ROLE.ENGINEER]: [
    C.CUSTOMER_READ, C.PROJECT_READ, C.DRAWING_READ, C.DRAWING_WRITE, C.MATERIAL_READ, C.MATERIAL_WRITE,
    C.MATERIAL_SUPPLY_WRITE, C.SITE_READ, C.SITE_WRITE, C.FILE_READ, C.FILE_WRITE, C.REPORT_READ, C.REPORT_WRITE,
    C.COMMUNICATION_READ
  ],

  [ROLE.SUPERVISOR]: [
    C.CUSTOMER_READ, C.PROJECT_READ, C.MATERIAL_READ, C.MATERIAL_SUPPLY_WRITE, C.SITE_READ, C.SITE_WRITE,
    C.LABOUR_READ, C.ATTENDANCE_WRITE, C.FILE_READ, C.FILE_WRITE, C.REPORT_READ, C.DRAWING_READ
  ],

  [ROLE.ACCOUNTANT]: [
    C.CUSTOMER_READ, C.PROJECT_READ, C.FINANCE_READ, C.FINANCE_WRITE, C.FINANCE_APPROVE, C.FILE_READ, C.FILE_WRITE,
    C.MATERIAL_READ, C.REPORT_READ, C.DRAWING_READ
  ],

  [ROLE.SALES]: [C.ENQUIRY_READ, C.ENQUIRY_WRITE, C.CUSTOMER_READ, C.CUSTOMER_WRITE, C.PROJECT_READ, C.COMMUNICATION_READ, C.COMMUNICATION_WRITE, C.FILE_READ, C.REPORT_READ]
};

export function capabilitiesFor(role) {
  return ROLE_CAPABILITIES[role] || [];
}

export function hasCapability(role, capability) {
  const caps = capabilitiesFor(role);
  return caps.includes('*') || caps.includes(capability);
}
