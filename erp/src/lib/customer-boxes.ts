// Client-safe, no imports but the leaves it names: the text boxes of the customers list's Add row
// and of the customer page's Addresses and Contacts, each stated once (owner ruling 17 of the
// 2026-11-26 screen review; sentences approved 2026-11-27,
// docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T-50 to T-53, T-77 to T-81 and T-87 to
// T-91), and the columns of the list's "Paste from spreadsheet" (T-54 to T-60). An Add row checks its boxes here before it sends, and the schemas in
// src/server/customers.ts, customer-addresses.ts and customer-contacts.ts read the same `max`, so a
// refusal's sentence is true of what the server would refuse. The customer page's self-saving
// boxes ask here too, for a blank or an invalid value alone (T-62, T-64, T-82 and T-84): its
// header's Customer code and Customer name, and a saved contact's Name and Email. Its eight header
// texts with a limit (T-63, T-65 to T-71) are `CUSTOMER_HEADER_TEXTS`: each keeps a text that is
// too long (the hold, ruling 17, PR 7b; src/lib/held-texts.ts) under the sentence its box words.
// A saved address's five texts and a saved contact's three (T-72 to T-76, T-83, T-85, T-86) keep
// one too, under the same boxes the Add rows read, led by the row's name
// (src/lib/customer-row-holds.ts).
//
// A label is the sentence's subject, as the row's column heading and placeholder read. `trim` is
// set exactly where the schema trims before it measures (`z.string().trim()...`): a customer's
// Code, Name and Phone, and a contact's Name. An address's boxes and a contact's Phone are measured
// as typed, and so are the customer's Standing notes, Default PO and Invoice folder (the folder
// normalised, as the page sends it).
// Three boxes are labelled `Name` and they are three boxes: each has its own schema.
import { INVOICE_FOLDER_LABEL } from "./customer-folder-words";
import { emailBox, emailRefusal, emailShapeRefusal } from "./email-entry";
import { requiredRefusal, textRefusal, type TextBox } from "./text-entry";

// ---- the customers list's Add row ----

/** A customer's code, as the list's Add row names it: CREATE's `code`. */
export const CUSTOMER_CODE: TextBox = { label: "Code", max: 30, trim: true };
/** A customer's name, as the list's Add row names it: CREATE's `name`. */
export const CUSTOMER_NAME: TextBox = { label: "Name", max: 200, trim: true };

/** The Add row's refusal, or null when it can be sent. Its line is the page's one-line banner, so
 *  this is the first refused box in the order the row draws them: Code, then Name. */
export function addCustomerRefusal(draft: { code: string; name: string }): string | null {
  return textRefusal(draft.code, CUSTOMER_CODE, { required: true })
    ?? textRefusal(draft.name, CUSTOMER_NAME, { required: true });
}

// ---- the customer page's header ----
// The same two columns under the page's own labels (rows T-62 and T-64): each reads the Add row's
// box, so the limit and the trim are stated once.

/** The customer page's Customer code box. */
export const CUSTOMER_PAGE_CODE: TextBox = { ...CUSTOMER_CODE, label: "Customer code" };
/** The customer page's Customer name box. */
export const CUSTOMER_PAGE_NAME: TextBox = { ...CUSTOMER_NAME, label: "Customer name" };

/** A header box left blank (spaces alone included: the schema trims), or null when it holds a
 *  text. The box saves when it is left, and the page asks this first (ruling 17, PR 6). A text
 *  past the box's limit answers null here: the page keeps that one in its box, unsent (the hold,
 *  PR 7b; `CUSTOMER_HEADER_TEXTS` below). */
export function customerHeaderRefusal(field: "code" | "name", text: string): string | null {
  return requiredRefusal(text, field === "code" ? CUSTOMER_PAGE_CODE : CUSTOMER_PAGE_NAME);
}

// ---- the customers list's "Paste from spreadsheet" ----

/** A customer's Default PO: CREATE's `defaultPo`. Not trimmed. */
export const CUSTOMER_DEFAULT_PO: TextBox = { label: "Default PO", max: 200 };
/** A customer's order notes as a pasted column names them: CREATE's `orderNotes`, under the Excel
 *  export's heading (WORDING-TABLE.md point 10). The customer page's own box for the same column
 *  is `At order entry`, under `Standing notes`, with its own sentence (T-67). Not trimmed. */
export const PASTED_ORDER_NOTES: TextBox = { label: "Order notes", max: 4000 };

/** The paste's columns as the hint above the grid and the too-many-columns sentence name them, in
 *  the order they are pasted (`CUSTOMER_PASTE_COLUMNS`, `customer-constants.ts`). */
export const CUSTOMER_PASTE_LABELS: readonly string[] = [
  CUSTOMER_CODE.label, CUSTOMER_NAME.label, CUSTOMER_DEFAULT_PO.label, PASTED_ORDER_NOTES.label,
];

/** A pasted row's refusal, or null when the row can be created: the first refused cell in the
 *  order the columns are pasted. Code and Name must hold a text; every cell must fit its box. */
export function pastedCustomerRefusal(row: { code: string; name: string; defaultPo: string; orderNotes: string }): string | null {
  return textRefusal(row.code, CUSTOMER_CODE, { required: true })
    ?? textRefusal(row.name, CUSTOMER_NAME, { required: true })
    ?? textRefusal(row.defaultPo, CUSTOMER_DEFAULT_PO)
    ?? textRefusal(row.orderNotes, PASTED_ORDER_NOTES);
}

// ---- the customer page's header texts that keep a text that is too long ----
// Rows T-63 and T-65 to T-71. Each box is the column's own schema in src/server/customers.ts
// (`CREATE`, which `updateCustomer` reads as a partial): `trim` where that schema trims (Customer
// code, Customer name and Phone), measured as sent otherwise.

/** The customer page's Phone box: the customer's own `phone`, whose schema trims. A contact's
 *  Phone (`CONTACT_PHONE`, below) is another column, measured as typed. */
export const CUSTOMER_PHONE: TextBox = { label: "Phone", max: 50, trim: true };
/** Standing notes, At order entry: `orderNotes`, the column a pasted row calls Order notes, so the
 *  limit is that box's. The heading leads the sentence (WORDING-TABLE.md point 9). Not trimmed. */
export const STANDING_ORDER_NOTES: TextBox = { label: "Standing notes: At order entry", max: PASTED_ORDER_NOTES.max };
/** Standing notes, At shipping: `shippingNotes`. Not trimmed. */
export const STANDING_SHIPPING_NOTES: TextBox = { label: "Standing notes: At shipping", max: 4000 };
/** Standing notes, At invoicing: `invoiceNotes`. Not trimmed. */
export const STANDING_INVOICE_NOTES: TextBox = { label: "Standing notes: At invoicing", max: 4000 };
/** The Invoice folder box (#588): `invoiceFolder`. The schema does not trim; the page sends the
 *  pasted text normalised (src/lib/invoice-folder-entry.ts), and it is that text the limit is of. */
export const CUSTOMER_INVOICE_FOLDER: TextBox = { label: INVOICE_FOLDER_LABEL, max: 1000 };

/**
 * The eight, by the field each saves. `box` words the sentence and holds the limit; its label is
 * also the name a held box registers under as unsaved work (the sentence's subject: `Customer
 * code`, `Standing notes: At order entry`), which src/lib/customer-tabs.ts lists so the box's tab
 * badges. `name` is the box's accessible name on the page, which its Not saved mark and Restore
 * control are named for: the `aria-label` of the five inputs (Phone's is `Customer phone`), and
 * for a Standing notes box the words of its own `<label>`, which the page draws from here.
 */
export const CUSTOMER_HEADER_TEXTS = {
  code: { box: CUSTOMER_PAGE_CODE, name: "Customer code" },
  name: { box: CUSTOMER_PAGE_NAME, name: "Customer name" },
  phone: { box: CUSTOMER_PHONE, name: "Customer phone" },
  orderNotes: { box: STANDING_ORDER_NOTES, name: "At order entry" },
  shippingNotes: { box: STANDING_SHIPPING_NOTES, name: "At shipping" },
  invoiceNotes: { box: STANDING_INVOICE_NOTES, name: "At invoicing" },
  defaultPo: { box: CUSTOMER_DEFAULT_PO, name: "Default PO" },
  invoiceFolder: { box: CUSTOMER_INVOICE_FOLDER, name: INVOICE_FOLDER_LABEL },
} as const satisfies Record<string, { box: TextBox; name: string }>;
export type CustomerHeaderText = keyof typeof CUSTOMER_HEADER_TEXTS;
/** The three Standing notes boxes, in the order the page draws them. */
export const STANDING_NOTES: readonly CustomerHeaderText[] = ["orderNotes", "shippingNotes", "invoiceNotes"];

// ---- a customer's addresses ----

/** An address's Name: `name`. Optional, and not trimmed. */
export const ADDRESS_NAME: TextBox = { label: "Name", max: 200 };
/** An address's Street: `street`. */
export const ADDRESS_STREET: TextBox = { label: "Street", max: 200 };
/** An address's City: `city`. */
export const ADDRESS_CITY: TextBox = { label: "City", max: 100 };
/** An address's State: `state`. */
export const ADDRESS_STATE: TextBox = { label: "State", max: 50 };
/** An address's Zip: `zip`. */
export const ADDRESS_ZIP: TextBox = { label: "Zip", max: 20 };

const lines = (refusals: (string | null)[]): string | null => {
  const refused = refusals.filter((line): line is string => line !== null);
  return refused.length > 0 ? refused.join("\n") : null;
};

/** Add address's refusals, one to a line in the order the row draws its boxes, or null when the
 *  row can be sent. Every box is optional. */
export function addAddressRefusal(draft: { name: string; street: string; city: string; state: string; zip: string }): string | null {
  return lines([
    textRefusal(draft.name, ADDRESS_NAME), textRefusal(draft.street, ADDRESS_STREET), textRefusal(draft.city, ADDRESS_CITY),
    textRefusal(draft.state, ADDRESS_STATE), textRefusal(draft.zip, ADDRESS_ZIP),
  ]);
}

// ---- a customer's contacts ----

/** A contact's Name: `name`, required. */
export const CONTACT_NAME: TextBox = { label: "Name", max: 200, trim: true };
/** A contact's Email: blank, or an address of at most 200 characters. Its `field` is the schema's
 *  own (`email-entry.ts`). */
export const CONTACT_EMAIL = emailBox("Email", 200);
/** A contact's Phone: `phone`. Not the customer header's Phone, whose schema trims. */
export const CONTACT_PHONE: TextBox = { label: "Phone", max: 50 };

/** Add contact's refusals, one to a line in the order the row draws its boxes, or null when the
 *  row can be sent. */
export function addContactRefusal(draft: { name: string; email: string; phone: string }): string | null {
  return lines([
    textRefusal(draft.name, CONTACT_NAME, { required: true }), emailRefusal(draft.email, CONTACT_EMAIL),
    textRefusal(draft.phone, CONTACT_PHONE),
  ]);
}

// A saved contact's Name and Email save when the box is left, and the page asks these first
// (ruling 17, PR 6; rows T-82 and T-84). `row` is the contact's name as the table lists it, which
// leads the sentence. Neither judges a length: a text past its box's limit answers null here, and
// the page keeps that one in its box, unsent (the hold, PR 7b). These two answer AHEAD of the
// hold (the owner's answer 3 of 2026-11-29): an Email that is too long and not an address is
// refused here as not an address, and is not kept.

/** A saved contact's Name left blank (spaces alone included: the schema trims), or null. */
export function savedContactNameRefusal(text: string, row: string): string | null {
  return requiredRefusal(text, CONTACT_NAME, row);
}
/** A saved contact's Email that is not an address, or null. A blank is none: it clears the email. */
export function savedContactEmailRefusal(text: string, row: string): string | null {
  return emailShapeRefusal(text, CONTACT_EMAIL, row);
}
