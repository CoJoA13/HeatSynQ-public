import Link from "next/link";
import { readCreditHoldRefusal } from "@/lib/credit-hold-refusal";

// A refusal's text as a screen shows it. Every message is drawn as it is but one: the shipment
// doors' credit-hold refusal, which arrives naming the path to the customer's record
// (src/lib/credit-hold-refusal.ts) and is shown with that record linked,
//
//   ACME · Acme Corp is on credit hold — see their record to lift it.
//
// Lifted from New shipment's banner (its `ErrorText`) for R5 of the 2026-11-26 screen review's
// wording, so the saved shipment shows the same line: its banner (Add order's refusals) and
// `PanelMessage` (Save lines') draw through it. It draws text and at most that one link, never an
// element of its own: the paragraph, its role and its classes stay the caller's.
export function RefusalText({ message }: { message: string }) {
  const hold = readCreditHoldRefusal(message);
  return hold
    ? <>{hold.lead} — <Link href={hold.href} className="underline">see their record</Link> to lift it.</>
    : <>{message}</>;
}
