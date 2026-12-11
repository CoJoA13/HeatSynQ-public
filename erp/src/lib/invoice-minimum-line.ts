// #1111 (owner rulings 2026-12-03, on the issue): an invoice charges a step code's minimum ONCE per
// order, not once per part line. Each part's operation line bills its own extended price and setup,
// and when the work on a step code's lines comes to less than the highest minimum among them, one
// line under that process carries the shortfall: the MINIMUM LINE. It is stored right after that step's
// operation line in the last part carrying the step, tied to that part (#1133; `minimumPlacement`, pricing.ts).
//
// Client-safe and import-free, so the invoice screen and the server read one test. A minimum line is
// an OPERATION line (so subtotal, tax, the surcharge base, the GL export, the PDF and a credit's copy
// take it as they take any operation) that names a step code, belongs to no order line, has no price
// basis (`pricePer`), and is marked `minimumApplied`. No other line has that shape: the engine's
// operation lines name their order line and carry their row's basis (a part line floored under the
// old per-line rule keeps its basis even if its order line is later deleted), a step picked on a
// Needs price line is never marked `minimumApplied`, and an operator adds only CHARGE lines by hand.

export type MinimumLineShape = {
  kind: string;
  orderLineId: string | null;
  processStepCodeId: string | null;
  pricePer: string | null;
  minimumApplied: boolean;
};

export function isMinimumLine(l: MinimumLineShape): boolean {
  return l.kind === "OPERATION" && l.orderLineId === null && l.processStepCodeId !== null
    && l.pricePer === null && l.minimumApplied;
}

/** The words a minimum line prints, by its step's name. */
export function minimumLineDescription(stepName: string): string {
  return stepName === "" ? "Minimum charge" : `Minimum charge, ${stepName}`;
}

/** The note Save lines shows under itself for a minimum line it ADDED (#1134, owner rulings
 *  2026-12-08), one per line, named by its step. The words are the owner's, approved word for word.
 *  A held line raised, lowered or dropped by Save lines says nothing, and Recalculate says nothing. */
export function minimumAddedNote(stepName: string): string {
  return `Minimum charge, ${stepName} added: the lines on ${stepName} come to less than its minimum. Remove the line to waive it.`;
}
