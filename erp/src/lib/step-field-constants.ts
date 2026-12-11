// Pure constants — safe to import from client components (no server imports).
export const STEP_FIELD_TYPES = ["NUMBER", "TEXT", "DATE", "CHECKBOX"] as const;
export type StepFieldType = (typeof STEP_FIELD_TYPES)[number];
/** Each type as Process step codes' Suggested parameters name it (#1147 item 5c). */
export const STEP_FIELD_TYPE_LABELS: Record<StepFieldType, string> = { TEXT: "Text", NUMBER: "Number", DATE: "Date", CHECKBOX: "Checkbox" };
