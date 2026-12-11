// What a History panel and the Audit log call a stored audit row's action and entity (#1172, owner
// go 2026-12-10). The stored words (`create`, `customerAddress`) stay as they are: the route still
// filters on them; these are the screen's names for them. Client-safe leaf (no src/server imports).
import { REFERENCE_LABELS } from "./reference-constants";

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  create: "Created",
  update: "Changed",
  delete: "Deleted",
};

/** Every entity an audit row is written under: each `AuditableModel` (src/server/audit.ts), plus
 *  `backup` (`auditBackupRun`). `tests/audit-words.test.ts` holds the keys to that list. */
export const AUDIT_ENTITY_LABELS: Record<string, string> = {
  user: "User",
  role: "Role",
  setting: "Setting",
  glAccount: REFERENCE_LABELS.glAccount.singular,
  material: REFERENCE_LABELS.material.singular,
  inspectionScale: REFERENCE_LABELS.inspectionScale.singular,
  inspectionCode: REFERENCE_LABELS.inspectionCode.singular,
  containerType: REFERENCE_LABELS.containerType.singular,
  carrier: REFERENCE_LABELS.carrier.singular,
  terms: REFERENCE_LABELS.terms.singular,
  paymentType: REFERENCE_LABELS.paymentType.singular,
  commentSnippet: REFERENCE_LABELS.commentSnippet.singular,
  specification: REFERENCE_LABELS.specification.singular,
  endingStatement: REFERENCE_LABELS.endingStatement.singular,
  processStepCode: "Process step code",
  customer: "Customer",
  customerAddress: "Customer address",
  customerContact: "Customer contact",
  part: "Part",
  partSpecification: "Part specification",
  partInspection: "Part inspection",
  partPrice: "Part price",
  partPriceBreak: "Part price break",
  partFieldDef: "Part field",
  partFieldValue: "Part custom field",
  partProcessRevision: "Part process steps",
  order: "Order",
  partAttachment: "Part attachment",
  orderAttachment: "Order attachment",
  savedView: "Saved view",
  storedDocument: "Printed document",
  cert: "Certification",
  shipper: "Shipment",
  surcharge: "Surcharge",
  surchargeStepCode: "Surcharge step code",
  customerSurcharge: "Customer surcharge override",
  invoice: "Invoice",
  invoiceLine: "Invoice line",
  billingConfig: "Accounting settings",
  setupState: "Setup",
  updateHold: "Update hold",
  receiptBatch: "Receipt batch",
  payment: "Payment",
  application: "Payment application",
  closePeriod: "Month-end close",
  glExportBatch: "GL export",
  quote: "Quote",
  documentTemplate: "Document template",
  documentTemplateVersion: "Document template version",
  customerTemplateAssignment: "Customer template",
  backup: "Backup",
};

/** A word the table does not hold (a row written before a rename) shows as stored, never blank. */
export function auditActionLabel(action: string): string {
  return Object.hasOwn(AUDIT_ACTION_LABELS, action) ? AUDIT_ACTION_LABELS[action] : action;
}

export function auditEntityLabel(entity: string): string {
  return Object.hasOwn(AUDIT_ENTITY_LABELS, entity) ? AUDIT_ENTITY_LABELS[entity] : entity;
}

/** The Audit log's Entity filter options, by name. */
export const AUDIT_ENTITY_OPTIONS: readonly { value: string; label: string }[] = Object.entries(AUDIT_ENTITY_LABELS)
  .map(([value, label]) => ({ value, label }))
  .sort((a, b) => a.label.localeCompare(b.label));
