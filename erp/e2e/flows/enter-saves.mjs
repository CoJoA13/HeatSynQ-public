// Owner ruling R7 (2026-10-22): Enter commits a single-line blur-save box as its blur would, the
// cursor stays in the box, a refused Enter does what a refused blur does, and one green Saved mark
// shows beside a box while it holds what was saved.
//
//   - The order hub's PO number, on an order this flow keys against the shipping fixture customer:
//     Enter stores the typed PO with one PATCH, the cursor stays in the box and "PO number saved"
//     shows. The cursor then leaves by Tab and nothing more is sent (the guard's fresh session after
//     an accepted Enter). Typing on takes the mark away. Between the two, the date boxes:
//   - The hub's date boxes save when they are left or on Enter, never on a change (the owner's
//     answer 1 of 2026-11-29; docs/execution/2026-11-29-date-boxes/probe.md). On that order, with
//     01/31 stored, the month typed over as `02` and the day as `15` with the keyboard sends
//     nothing and raises no banner while it is typed, though the edit passes through 02/31, which
//     the box reports as empty; leaving the box then sends one PATCH, of 02/15, and "Received date
//     saved" shows. The Target date the same: one PATCH of 02/15 and never a null. The Request date
//     the same, committed by Enter with the cursor kept. All three are then put back, the Received
//     date on Enter (one PATCH, the cursor kept, nothing more on leaving), the others by a fill and
//     a leave.
//   - A date picked from the calendar: the Target date's calendar is opened by a click on its icon,
//     the next day chosen with the keyboard, and the box left by a click into the PO number box.
//     Nothing is sent by the pick; leaving sends one PATCH of the date the box shows. The step
//     fails if the calendar did not open (the box's date unchanged after the keys).
//   - A date box left on a half-typed or impossible date (the owner's answer of 2026-11-29: it is
//     not a change). A Target date with none saved, a month typed and the box left: nothing is
//     sent and the box shows none, with nothing of the month left in it. A Target date left on
//     02/31: nothing is sent, no refusal shows, and the box shows the saved date. A Received date
//     left on 02/31, by a click into the PO number box as an operator leaves it: refused as
//     `Received date is required.`, nothing sent, and the box shows the saved date. Both dates are
//     then put back.
//   - Then the Received date emptied (ruling 17, T5): nothing is refused while the box has the
//     cursor, and on leaving it the banner reads `Received date is required.`, the box shows the
//     stored date again and no PATCH of the order is sent.
//   - The hold, on the same order (ruling 17, PR 7a, T1 and T4). A PO number of 201 characters is
//     not sent and not put back: it stays in the box, marked Not saved, with `PO number must be at
//     most 200 characters.` under it, the At a glance card goes on showing the stored PO, the
//     Overview tab is badged, and the traveler print and Print tags wait under their existing
//     titles. A sibling box's save lands under the held text. Restore puts the stored PO back,
//     takes the badge away and frees both prints. Enter holds the same text with the
//     cursor kept, and the text shortened is saved by the next Enter, with one PATCH. Order notes
//     of 4,001 characters are held under `Notes must be at most 4,000 characters.` and restored.
//   - The customer page's Credit limit, on the shipping fixture customer: Enter on a figure the
//     rule refuses names the box in the page's banner, puts back what the box held, keeps the
//     cursor in the box and sends nothing, and leaving it then sends nothing either (the commit's
//     `false`, which keeps the guard's session). No Saved mark shows. Before it, on the same page,
//     Customer name left blank (ruling 17, T-64) is refused in the banner as `Customer name is
//     required.`, the box shows the stored name again and nothing is sent.
//   - The hold on that customer page (ruling 17, PR 7b). A header box: a Phone of 51 characters is
//     kept in its box, marked Not saved, under `Phone must be at most 50 characters.`, the Overview
//     & notes tab is badged, nothing is sent, and Restore clears it (T-66). A row box: the fixture
//     address's Street of 201 characters is kept under `Address N: Street must be at most 200
//     characters.`, N being the row's place as drawn, and the Addresses & contacts tab is badged
//     (T-73). Then the two asks before a row that holds a text leaves the list without being
//     deleted (the owner's answer 4 of 2026-11-29), on an address this flow adds itself: unticking
//     its Active box while inactive rows are hidden, and unticking Show inactive while the row is
//     inactive. Each is cancelled first (the box stays ticked, the text stays held, nothing is
//     sent) and then agreed (the row goes, nothing reads Not saved, the badge goes).
//   - A contact marked inactive while inactive rows are hidden leaves the list at once (the
//     owner's answer 2 of 2026-11-29): the page reads its lists again after a contact's Active box
//     is saved, as it does for an address. On a contact this flow adds itself: its Active box
//     unticked sends one PUT, the page's own read of the contacts follows it, and the row is gone
//     with no reload of the page. Show inactive then shows it, inactive.
//
//   - Settings' Company phone, a box outside the edit guard (P8 step 5: it keeps its own record of
//     its text at focus): Enter stores it with one PUT, the cursor stays and "Company phone saved"
//     shows; Tab then sends nothing more. The fixture's phone is put back by an exact-value PUT,
//     armed before the write. Session timeout (minutes) left blank is refused on Enter in the page's
//     banner and sends nothing, and leaving it sends nothing either.
//
//   - The Customers list's "Paste from spreadsheet", on the way to the customer page (ruling 17, PR
//     5): the hint above the box names the four columns by their labels, and a paste whose three
//     rows are all refused shows each row's approved line as the server wrote it, with "0 row(s)
//     created.", and creates nothing.
//
// Each count is read after a barrier: a read of the record through the API, issued once the cursor
// has left the box, so any save the blur would send has gone out first. The writes are to this
// flow's own order, which fixture cleanup removes with that customer's other orders, and to one
// address of its own (below). The order's: its PO number
// (Enter, and in the hold step a shortened text, then the first PO put back), its Received date,
// Request date and Target date in the three date steps, each put back before its step ends and proven
// so by a read of the order (no later step of this flow reads any of them, and no other flow reads
// this order), and, in the hold step, its Customer job, put back before the step ends. A held text is never sent, and each is restored
// before the step returns, so the page holds no unsaved work when the flow leaves it. The refused
// Received date, Customer name and Credit limit write nothing, and the refused paste creates no
// customer, so there is nothing of them to reap. The customer page's hold steps send nothing for a
// held text. The asks need a row that can be made inactive, so that step adds one Ship To address
// of its own to the shipping fixture customer (never that customer's default: a second address of
// a kind is not), marks it inactive through the page and deletes it through the page before it
// returns, and proves the customer's address list reads as it did before the step. The fixture's
// own address is never written. The deleted row goes with the customer at teardown, and its
// history rows with it (`deletePartsAndCustomers`, e2e/lib/db-fixtures.ts). The contact step does
// the same with one contact of its own: added, marked inactive and deleted through the page, the
// customer's contact list proven to read as it did before, and its history rows swept at teardown
// by the same function.
import assert from "node:assert/strict";
import { createOrderViaUi, openOrderTab } from "../lib/orders.mjs";
import { readJson } from "../lib/order-entry-workspace.mjs";
import { assertNeverVisible, waitForChecked, waitForClosedUnder, waitForEnabled, waitForFocused, waitForState, waitForTitle, waitForValue } from "../lib/ui.mjs";
import { answerModal, modalBody, modalTitle, waitForModal } from "../lib/modal.mjs";
import { glanceValue } from "../lib/invoicing.mjs";
import { redLine, watchRequests } from "../lib/refusal-lines.mjs";
import { openRecordTab } from "../lib/record-tabs.mjs";
import { openCustomersView } from "../lib/customers.mjs";
import { openPartsView } from "../lib/parts.mjs";

export async function run(page, shot, ctx) {
  await hubPoNumber(page, shot, ctx);
  await customerCreditLimit(page, shot, ctx);
  await settingsBoxes(page, shot, ctx);
}

const focused = (box) => box.evaluate((el) => el === document.activeElement);

async function hubPoNumber(page, shot, ctx) {
  const { fixtures } = ctx;
  const order = await createOrderViaUi(page, ctx, {
    customerCode: fixtures.shipCustomerCode,
    lines: [{ partNumber: fixtures.certPartNumber, qty: 2 }],
  });
  const orderPath = `/api/orders/${order.id}`;
  // The hub's sections sit in tabs (the UX redesign's PR 2); Overview is the first, open by
  // default, and opened by name here so the box below is never on a hidden panel.
  await openOrderTab(page, "Overview");
  // The label holds the box, so the box is found inside the label.
  const box = page.locator("#overview label", { hasText: "PO number" }).locator("input");
  await box.waitFor({ state: "visible", timeout: 15000 });

  const patches = watchRequests(page, "PATCH", orderPath, { exact: true });
  await box.fill("E2E-ENTER-PO");
  const [saved] = await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname === orderPath && res.request().method() === "PATCH"),
    box.press("Enter"),
  ]);
  assert.equal(saved.ok(), true, "Enter must store the PO number");
  await page.getByRole("status", { name: "PO number saved" }).waitFor({ state: "visible" });
  assert.equal(await focused(box), true, "the cursor stays in the box after Enter");
  await shot("po-number-saved-on-enter");

  await box.press("Tab");
  assert.equal((await readJson(page, ctx, orderPath)).poNumber, "E2E-ENTER-PO", "the stored PO number is the one Enter sent");
  assert.equal(patches.count(), 1, "leaving the box after Enter stored it must send nothing more");
  patches.stop();

  // The three date steps come before the emptied-date step: each asserts that no refusal shows
  // where none belongs, and that last step leaves its refusal in the banner. The half-typed step
  // raises one of its own and clears it before it returns.
  await dateBoxesSaveOnLeaving(page, shot, ctx, orderPath);
  await dateBoxCalendarPick(page, shot, ctx, orderPath, box);
  await dateBoxesLeftHalfTyped(page, shot, ctx, orderPath, box);
  await refusedBlankReceivedDate(page, shot, ctx, orderPath);

  // Typing on takes the mark away: the box no longer holds what was saved.
  await box.fill("E2E-ENTER-PO2");
  await assertNeverVisible(page.getByRole("status", { name: "PO number saved" }),
    "the Saved mark must go once the box holds something else");
  await box.press("Escape");

  await heldPoNumberAndNotes(page, shot, ctx, box, orderPath);
}

// The two print controls' titles while anything they print from is unsaved, and Print tags' title
// on an order with no saved container row: the hub's own sentences, unchanged
// (DocumentsSection.tsx, src/lib/container-tags-gate.ts).
const PRINT_WAITS =
  "Save the changes first, restore a value marked Not saved, or press Remove again on a line marked Removal not confirmed — a print archives what the server holds";
const TAGS_WAIT =
  "Save the changes first, restore a value marked Not saved, or press Remove again on a line marked Removal not confirmed — the tags print what the server holds";
const TAGS_NO_ROWS = "Add a container row and save it first";

/** The traveler print, closed: it carries the waiting title and is disabled (the shared helper,
 *  which the saved shipment's held Route reads its prints through too). */
const printWaits = (print, what) => waitForClosedUnder(print, PRINT_WAITS, what);

/** The hub's PATCH of the order, awaited beside the key that sends it. */
const orderPatch = (page, orderPath) =>
  page.waitForResponse((res) => new URL(res.url()).pathname === orderPath && res.request().method() === "PATCH");

/** The hold (ruling 17, PR 7a): the hub's PO number and Order notes keep a text that is too long.
 *  It comes in with the cursor in the PO box over a typed, unsent text (the step before it), so its
 *  first act is the fill: the stored PO is still the one Enter saved, `E2E-ENTER-PO`. Every count
 *  is read after a read of the order through the API, issued once the screen has settled. It
 *  leaves the order's PO number and Customer job as it found them, and nothing held. */
async function heldPoNumberAndNotes(page, shot, ctx, box, orderPath) {
  const stored = () => readJson(page, ctx, orderPath);
  const before = await stored();
  assert.equal(before.poNumber, "E2E-ENTER-PO", "the hold step starts from the PO number Enter stored");

  const print = page.getByRole("region", { name: "At a glance", exact: true })
    .getByRole("button", { name: /^Print (\d+ travelers?|traveler)$/ });
  const notSaved = page.getByRole("alert", { name: "PO number not saved", exact: true });
  const sentence = page.locator('[id="held-poNumber"]');
  const longPo = "P".repeat(201);
  // The Overview tab's badge: a held box is unsaved work, and its tab says so.
  const badge = page.getByRole("tab", { name: /^Overview/ }).getByText("Unsaved changes", { exact: true });
  // Print tags sits on the Parts & containers tab, whose panel stays mounted while Overview is
  // open, so its title is read where it is (a title is read from an element on the page, shown or
  // not). This flow's order has no container row, so Print tags is closed before anything is held,
  // under its no-rows title; the gate asks about unsaved work first, so a held box changes the
  // TITLE, and that is what is asserted. Print tags opening as a link is the container-tags flow's.
  const tags = page.locator("span[aria-disabled='true']", { hasText: "Print tags" });
  assert.equal(before.containers.length, 0, "the hold step's order has no container row");
  await waitForEnabled(print, "the traveler print, before anything is held");
  await waitForTitle(tags, TAGS_NO_ROWS, "Print tags, before anything is held");
  await assertNeverVisible(badge, "the Overview tab must not be badged before anything is held", 500);

  const patches = watchRequests(page, "PATCH", orderPath, { exact: true });

  // --- 201 characters, and the box left: held, nothing sent. ---
  await box.fill(longPo);
  await box.press("Tab");
  await notSaved.waitFor({ state: "visible" });
  assert.equal((await sentence.innerText()).trim(), "PO number must be at most 200 characters.");
  assert.equal(await box.getAttribute("aria-invalid"), "true", "a held box must be marked invalid");
  assert.equal(await box.getAttribute("aria-describedby"), "held-poNumber", "a held box must name its sentence");
  await waitForValue(box, longPo);
  // The rest of the page reads the order, which holds the stored PO: the card says so, and the
  // long text is drawn nowhere outside its box (a box's value is not text on the page).
  assert.equal((await glanceValue(page, "PO").innerText()).trim(), "E2E-ENTER-PO", "the At a glance card must show the stored PO number");
  await assertNeverVisible(page.getByText(longPo), "a held PO number must be drawn nowhere but in its box", 500);
  await printWaits(print, "the traveler print, while the PO number is marked Not saved");
  await waitForTitle(tags, TAGS_WAIT, "Print tags, while the PO number is marked Not saved");
  await waitForState(badge, "visible", "the Overview tab must badge a PO number marked Not saved");
  await assertNeverVisible(page.getByRole("status", { name: "PO number saved" }), "a held box must not read Saved", 500);
  assert.equal((await stored()).poNumber, "E2E-ENTER-PO", "a held PO number must not change what is stored");
  assert.equal(patches.count(), 0, "a PO number that is too long must send nothing");
  await shot("po-number-held-not-saved");

  // --- A sibling box saves: its answer lands under the held text. ---
  const job = page.getByRole("textbox", { name: "Customer job", exact: true });
  await job.fill("E2E-HOLD-JOB");
  const [jobSaved] = await Promise.all([orderPatch(page, orderPath), job.press("Tab")]);
  assert.equal(jobSaved.ok(), true, "the Customer job must save beside a held PO number");
  await page.getByRole("status", { name: "Customer job saved" }).waitFor({ state: "visible" });
  await waitForValue(box, longPo);
  assert.equal(await notSaved.isVisible(), true, "the held PO number must still read Not saved after a sibling's save landed");
  assert.equal((await glanceValue(page, "PO").innerText()).trim(), "E2E-ENTER-PO");
  const afterJob = await stored();
  assert.deepEqual([afterJob.poNumber, afterJob.customerJobNo], ["E2E-ENTER-PO", "E2E-HOLD-JOB"]);
  assert.equal(patches.count(), 1, "the sibling's save is the one PATCH so far");

  // --- Restore: the stored PO back in the box, the mark gone, the print free; nothing sent. ---
  await page.getByRole("button", { name: "Restore PO number", exact: true }).click();
  await waitForValue(box, "E2E-ENTER-PO");
  await assertNeverVisible(notSaved, "Restore must clear the Not saved mark", 500);
  await assertNeverVisible(sentence, "Restore must clear the sentence under the box", 500);
  assert.equal(await box.getAttribute("aria-invalid"), null, "a restored box is no longer marked invalid");
  await waitForEnabled(print, "the traveler print, once the PO number is restored");
  await waitForTitle(tags, TAGS_NO_ROWS, "Print tags, once the PO number is restored");
  await assertNeverVisible(badge, "Restore must take the Overview tab's badge away", 500);
  assert.equal((await stored()).poNumber, "E2E-ENTER-PO");
  assert.equal(patches.count(), 1, "Restore must send nothing");

  // --- Enter: held with the cursor kept; shortened, the next Enter saves it. ---
  await box.fill(longPo);
  await box.press("Enter");
  await notSaved.waitFor({ state: "visible" });
  assert.equal(await focused(box), true, "an Enter the hold refuses keeps the cursor in the box");
  await waitForValue(box, longPo);
  assert.equal((await stored()).poNumber, "E2E-ENTER-PO");
  assert.equal(patches.count(), 1, "an Enter over a text that is too long must send nothing");
  await box.fill("E2E-HOLD-PO");
  const [poSaved] = await Promise.all([orderPatch(page, orderPath), box.press("Enter")]);
  assert.equal(poSaved.ok(), true, "the shortened PO number must save");
  await page.getByRole("status", { name: "PO number saved" }).waitFor({ state: "visible" });
  await assertNeverVisible(notSaved, "a saved PO number must no longer read Not saved", 500);
  assert.equal(await focused(box), true, "the cursor stays in the box after the Enter that saved");
  assert.equal((await stored()).poNumber, "E2E-HOLD-PO", "the stored PO number is the shortened one");
  assert.equal(patches.count(), 2, "the shortened PO number is one PATCH");
  await shot("po-number-held-then-saved");

  // --- Order notes, a textarea: 4,001 characters are held under the notes' sentence; Restore. ---
  // Found by its section, the one textarea under the Notes heading: the box carries no name of its
  // own, and a name read from a label that wraps a box holding 4,001 characters is not relied on.
  const notes = page.locator("section")
    .filter({ has: page.getByRole("heading", { name: "Notes", exact: true }) }).locator("textarea");
  const notesMark = page.getByRole("alert", { name: "Order notes not saved", exact: true });
  const longNotes = "n".repeat(4001);
  await notes.fill(longNotes);
  await notes.press("Tab");
  await notesMark.waitFor({ state: "visible" });
  assert.equal((await page.locator('[id="held-notes"]').innerText()).trim(), "Notes must be at most 4,000 characters.");
  await waitForValue(notes, longNotes);
  await printWaits(print, "the traveler print, while the Order notes are marked Not saved");
  await waitForState(badge, "visible", "the Overview tab must badge Order notes marked Not saved");
  await shot("order-notes-held-not-saved");
  await page.getByRole("button", { name: "Restore Order notes", exact: true }).click();
  await waitForValue(notes, before.notes);
  await assertNeverVisible(notesMark, "Restore must clear the notes' Not saved mark", 500);
  await waitForEnabled(print, "the traveler print, once the notes are restored");
  await assertNeverVisible(badge, "the Overview tab's badge must go once nothing is held", 500);
  assert.equal((await stored()).notes, before.notes, "held notes must not change what is stored");
  assert.equal(patches.count(), 2, "notes that are too long, and their Restore, must send nothing");

  // --- Put back what the step saved: the Customer job, then the PO number. ---
  await job.fill(before.customerJobNo);
  await Promise.all([orderPatch(page, orderPath), job.press("Tab")]);
  await box.fill(before.poNumber);
  await Promise.all([orderPatch(page, orderPath), box.press("Enter")]);
  const after = await stored();
  assert.deepEqual([after.poNumber, after.customerJobNo, after.notes], [before.poNumber, before.customerJobNo, before.notes],
    "the hold step must leave the order's PO number, Customer job and notes as it found them");
  assert.equal(patches.count(), 4, "putting the two values back is two PATCHes and no more");
  patches.stop();
}

/** Every PATCH of `path` the page sends from here on, by its body, so a step can say which date was
 *  saved and that nothing else was. Armed before the keys it watches. */
function watchPatchBodies(page, path) {
  const sent = [];
  const onRequest = (request) => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname === path) sent.push(request.postData());
  };
  page.on("request", onRequest);
  return { bodies: () => [...sent], stop: () => page.off("request", onRequest) };
}

/** A date box of the hub's Overview: the label holds the box, as the PO number's does. */
const dateBox = (page, label) => page.locator("#overview label", { hasText: label }).locator("input");

/** Leaves `box` and waits for the one PATCH of the order that leaving it sends. A date box is left
 *  with `blur()`, never Tab: inside a date input Tab walks its month, day and year parts. */
async function leaveAndSave(page, box, orderPath, what) {
  const [saved] = await Promise.all([orderPatch(page, orderPath), box.blur()]);
  assert.equal(saved.ok(), true, what);
}

/** The hub's date boxes save when they are left or on Enter, never on a change (the owner's answer
 *  1 of 2026-11-29). This is the probe's own sequence, on the real page, as an assertion
 *  (docs/execution/2026-11-29-date-boxes/probe.md): with 01/31 stored, the month typed over as `02`
 *  passes through 02/31, which is no date, so the box reports it as empty. Saving on each change,
 *  the page refused that, put 01/31 back into the box in the middle of the edit and saved 01/15
 *  where 02/15 was typed; the Target date was cleared, then saved twice.
 *
 *  For the Received date (which may not be blank) and the Target date (which may): the box is set
 *  to 01/31 by a fill and a leave, one PATCH. Then, with the cursor in the box, `02` and `15` are
 *  typed. Nothing is sent and no refusal shows while they are typed: the box holds 02/15, and a
 *  read of the order through the API, the barrier this flow uses throughout, still answers 01/31.
 *  Leaving the box sends one PATCH, of 02/15, the stored date is 02/15 and the box reads Saved.
 *
 *  Both dates are then put back to what the order held when the step began, and a read proves it.
 *  The Received date goes back on Enter: one PATCH, the cursor kept, and nothing more when the box
 *  is then left. The Target date goes back as it was found, emptied and left when the order had
 *  none. Every count is over a watcher armed before the first key of its box. */
async function dateBoxesSaveOnLeaving(page, shot, ctx, orderPath) {
  const stored = async () => {
    const order = await readJson(page, ctx, orderPath);
    return { receivedDate: order.receivedDate, requestDate: order.requestDate, targetDate: order.targetDate };
  };
  const before = await stored();
  assert.match(String(before.receivedDate), /^\d{4}-\d{2}-\d{2}$/, "the flow's order must hold a Received date");
  assert.match(String(before.requestDate), /^\d{4}-\d{2}-\d{2}$/, "the flow's order must hold a Request date");
  // The step's own dates are in a year no run falls in, so the order, received on the day of the
  // run, never already holds one: a fill of a date the box already holds would send nothing.
  for (const date of ["2024-01-31", "2024-02-15"]) {
    for (const field of ["receivedDate", "requestDate", "targetDate"]) {
      assert.notEqual(before[field], date, `the flow's order must not already hold ${date} as its ${field}`);
    }
  }
  // The hub's banner, where a date box's refusal goes (`redLine`: one element at most).
  const refusal = redLine(page);

  // The Request date is committed by Enter, the cursor kept in the box; the other two by leaving.
  const boxes = [
    { label: "Received date", field: "receivedDate", byEnter: false },
    { label: "Target date", field: "targetDate", byEnter: false },
    { label: "Request date", field: "requestDate", byEnter: true },
  ];
  for (const { label, field, byEnter } of boxes) {
    const box = dateBox(page, label);
    await box.waitFor({ state: "visible", timeout: 15000 });
    const patches = watchPatchBodies(page, orderPath);

    // 01/31 stored, by a fill and a leave. The fill alone sends nothing.
    await box.fill("2024-01-31");
    assert.equal((await stored())[field], before[field], `${label}: a date set in the box must not be saved before the box is left`);
    assert.deepEqual(patches.bodies(), [], `${label}: a date set in the box must send nothing before the box is left`);
    await leaveAndSave(page, box, orderPath, `${label}: leaving the box must store the date it holds`);
    assert.equal((await stored())[field], "2024-01-31");

    // The probe's keys: the cursor goes to the month part, `02` types over it and moves on to the
    // day, and `15` types over that. On the way the box holds 02/31, which it reports as empty.
    await box.focus();
    await page.keyboard.type("02");
    await page.keyboard.type("15");
    await waitForValue(box, "2024-02-15");
    await assertNeverVisible(refusal, `${label}: no refusal may show while a date is being typed`, 500);
    assert.equal((await stored())[field], "2024-01-31", `${label}: nothing may be saved while a date is being typed`);
    assert.deepEqual(patches.bodies(), [JSON.stringify({ [field]: "2024-01-31" })],
      `${label}: typing a date must send nothing, a cleared date and a half-typed one included`);

    if (byEnter) {
      // Enter on the typed date: one PATCH, the cursor kept, and nothing more when the box is left.
      const [onEnter] = await Promise.all([orderPatch(page, orderPath), page.keyboard.press("Enter")]);
      assert.equal(onEnter.ok(), true, `${label}: Enter must store the typed date`);
      await page.getByRole("status", { name: `${label} saved` }).waitFor({ state: "visible" });
      assert.equal(await focused(box), true, `${label}: the cursor stays in the box after Enter`);
      await box.blur();
    } else {
      await leaveAndSave(page, box, orderPath, `${label}: leaving the box must store the typed date`);
      await page.getByRole("status", { name: `${label} saved` }).waitFor({ state: "visible" });
    }
    await waitForValue(box, "2024-02-15");
    assert.equal((await stored())[field], "2024-02-15", `${label}: the stored date must be the one typed, 02/15`);
    assert.deepEqual(patches.bodies(), [JSON.stringify({ [field]: "2024-01-31" }), JSON.stringify({ [field]: "2024-02-15" })],
      `${label}: one edit is one PATCH, of the date the box held when it was committed`);
    if (field === "receivedDate") await shot("received-date-saved-on-leaving");
    patches.stop();
  }

  // Put both back. The Received date on Enter: stored with one PATCH, the cursor kept in the box,
  // and nothing more sent when the box is then left.
  const received = dateBox(page, "Received date");
  const receivedPatches = watchPatchBodies(page, orderPath);
  await received.fill(before.receivedDate);
  const [onEnter] = await Promise.all([orderPatch(page, orderPath), received.press("Enter")]);
  assert.equal(onEnter.ok(), true, "Enter must store the Received date");
  await page.getByRole("status", { name: "Received date saved" }).waitFor({ state: "visible" });
  assert.equal(await focused(received), true, "the cursor stays in the Received date box after Enter");
  await received.blur();
  assert.equal((await stored()).receivedDate, before.receivedDate);
  assert.deepEqual(receivedPatches.bodies(), [JSON.stringify({ receivedDate: before.receivedDate })],
    "leaving the Received date box after Enter stored it must send nothing more");
  receivedPatches.stop();

  // The Target date as it was found: a date, or none, which is the box emptied and left.
  const target = dateBox(page, "Target date");
  const targetPatches = watchPatchBodies(page, orderPath);
  await target.fill(before.targetDate ?? "");
  await leaveAndSave(page, target, orderPath, "leaving the Target date box must store what it holds, a date or none");
  assert.deepEqual(targetPatches.bodies(), [JSON.stringify({ targetDate: before.targetDate ?? null })]);
  targetPatches.stop();

  const request = dateBox(page, "Request date");
  await request.fill(before.requestDate);
  await leaveAndSave(page, request, orderPath, "leaving the Request date box must store the date it holds");

  assert.deepEqual(await stored(), before, "the date step must leave the order's three dates as it found them");
  await assertNeverVisible(refusal, "the date step must end with no refusal on the page", 500);
}

/** A date picked from the calendar is saved when the box is left, as a typed one is (the owner's
 *  answer 1 of 2026-11-29: "a date picked from the calendar is saved when the box is left").
 *
 *  On the Target date: 01/31 stored by a fill and a leave. A click on the box's calendar icon, at
 *  its right edge, opens the calendar; ArrowRight moves to the next day and Enter picks it. The
 *  step FAILS if the box still shows 01/31 after the keys: the calendar did not open, or the keys
 *  did not reach it, and nothing below would then be a pick. Nothing is sent by the pick (a read
 *  of the order still answers 01/31). The box is left by a click into the PO number box, as an
 *  operator leaves it (on a bare page a programmatic `blur()` straight after a pick fired nothing);
 *  that sends one PATCH, of the date the box shows, and the stored date is that date. The Target
 *  date is then put back as it was found and a read proves it. `po` is the PO number box.
 *
 *  One hole in "nothing is sent by the pick": it is read once, after the pick, from the stored
 *  order and the bodies seen so far. A PATCH of the picked date issued AFTER that read and before
 *  the click would satisfy the wait beside the click and leave the same two bodies, so the step
 *  would pass on a pick that saved late.
 *
 *  Two ways this step can go red that would not be a defect of saving on leaving. Enter may reach
 *  the date box as well as the calendar: the page commits on Enter, so the PATCH would go out at
 *  the pick, the "nothing yet" read would fail, and the page would still be doing what it is
 *  meant to. And the calendar's opening may blur the box: the focus that brings the cursor back
 *  would then be a new visit carrying the picked date, so leaving would send nothing and the wait
 *  beside the click would time out. The page's rule covers a focus on a box that still has the
 *  cursor; it does not cover that order, and a red there says the browser has it, not that the
 *  rule is wrong for the order it was written for. */
async function dateBoxCalendarPick(page, shot, ctx, orderPath, po) {
  const storedTarget = async () => (await readJson(page, ctx, orderPath)).targetDate;
  const before = await storedTarget();
  const target = dateBox(page, "Target date");
  await target.waitFor({ state: "visible", timeout: 15000 });
  const patches = watchPatchBodies(page, orderPath);

  await target.fill("2024-01-31");
  await leaveAndSave(page, target, orderPath, "leaving the Target date box must store the date it holds");
  assert.equal(await storedTarget(), "2024-01-31");

  // The calendar icon sits at the right edge of the box.
  const edge = await target.boundingBox();
  assert.ok(edge, "the Target date box must be on screen");
  // Nothing on the page says when the calendar is open, and keys pressed before it is go to the
  // box, where they change nothing (ArrowRight moves between the date's parts; Enter is a commit
  // of the date the box was given, which sends nothing). So the pick is tried up to three times,
  // each a click on the icon, a wait that grows, the two keys, and two seconds for the box to
  // show another date. A calendar that opened late and took only the Enter picks the date it
  // opened on, 01/31, and closes: the next try opens it again.
  // The pick: the box holds another date now. Unchanged after three tries, there was no pick, and
  // the step stops here.
  let picked = await target.inputValue();
  for (let attempt = 1; attempt <= 3 && picked === "2024-01-31"; attempt += 1) {
    await page.mouse.click(edge.x + edge.width - 12, edge.y + edge.height / 2);
    await new Promise((resolve) => { setTimeout(resolve, 300 * attempt); });
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    const deadline = Date.now() + 2000;
    picked = await target.inputValue();
    while (picked === "2024-01-31" && Date.now() < deadline) {
      await new Promise((resolve) => { setTimeout(resolve, 100); });
      picked = await target.inputValue();
    }
  }
  assert.notEqual(picked, "2024-01-31",
    "the calendar must have opened and taken the keys: the Target date box still shows the date it held, so no date was picked");
  assert.match(picked, /^\d{4}-\d{2}-\d{2}$/, "a pick from the calendar must leave a whole date in the box");
  assert.equal(await storedTarget(), "2024-01-31", "a date picked from the calendar must not be saved before the box is left");
  assert.deepEqual(patches.bodies(), [JSON.stringify({ targetDate: "2024-01-31" })],
    "a pick from the calendar must send nothing before the box is left");

  // Left by a click into another box.
  const [saved] = await Promise.all([orderPatch(page, orderPath), po.click()]);
  assert.equal(saved.ok(), true, "leaving the box after a pick must store the picked date");
  await page.getByRole("status", { name: "Target date saved" }).waitFor({ state: "visible" });
  await waitForValue(target, picked);
  assert.equal(await storedTarget(), picked, "the stored Target date must be the date picked");
  assert.deepEqual(patches.bodies(), [JSON.stringify({ targetDate: "2024-01-31" }), JSON.stringify({ targetDate: picked })],
    "a pick is one PATCH, of the date the box showed when it was left");
  await shot("target-date-picked-from-calendar");
  patches.stop();

  // Put the Target date back as it was found: a date, or none, which is the box emptied and left.
  await target.fill(before ?? "");
  await leaveAndSave(page, target, orderPath, "leaving the Target date box must store what it holds, a date or none");
  assert.equal(await storedTarget(), before, "the calendar step must leave the order's Target date as it found it");
  await assertNeverVisible(redLine(page), "the calendar step must end with no refusal on the page", 500);
}

/** A date box left on a half-typed or impossible date: it is not a change (the owner's answer of
 *  2026-11-29, WORDING.md "Two more answers on the date boxes"). The browser reports such a box as
 *  empty and says why (`validity.badInput`), which is what tells it from a box emptied whole.
 *
 *  - The Target date with none saved (asserted: the step is never skipped): a month typed, the box
 *    left. Nothing is sent, the stored date is still none, and the box holds nothing of the month
 *    (`badInput` false): the parts it drew were dropped.
 *  - The Target date on 01/31, the month typed over as `02` (02/31, no date), the box left by
 *    `blur()`: nothing is sent, no refusal shows, and the box shows 01/31 again.
 *  - The Received date on 01/31, the same keys, left by a click into the PO number box, as an
 *    operator leaves it: the banner reads `Received date is required.`, nothing is sent and the box
 *    shows 01/31 again.
 *
 *  Both dates are then put back and a read proves it; the Received date's save clears the banner,
 *  which the step after this one needs gone. `po` is the PO number box. The dates are the step
 *  before's, in a year no run falls in. */
async function dateBoxesLeftHalfTyped(page, shot, ctx, orderPath, po) {
  const stored = async () => {
    const order = await readJson(page, ctx, orderPath);
    return { receivedDate: order.receivedDate, targetDate: order.targetDate };
  };
  const before = await stored();
  const refusal = redLine(page);
  const badInput = (box) => box.evaluate((el) => el.validity.badInput);
  const target = dateBox(page, "Target date");
  const received = dateBox(page, "Received date");
  const patches = watchPatchBodies(page, orderPath);

  // A month typed into a Target date box that holds none, and the box left. This is the one browser
  // step that shows a half-typed box left over NO saved date dropping what it drew, so it must not
  // be skipped: the flow's order is keyed with no Target date, and a change to that fails here.
  assert.equal(before.targetDate, null,
    "the flow's order must hold no Target date when this step begins: the step types a month into an empty box");
  await target.focus();
  await page.keyboard.type("02");
  assert.equal(await badInput(target), true, "a month alone must read as a half-typed date");
  await target.blur();
  assert.equal(await badInput(target), false, "a half-typed Target date left over no saved date must leave nothing of itself in the box");
  await waitForValue(target, "");
  assert.equal((await stored()).targetDate, null);
  assert.deepEqual(patches.bodies(), [], "a half-typed Target date must send nothing");

  // 02/31 left in a Target date box that holds a saved date.
  await target.fill("2024-01-31");
  await leaveAndSave(page, target, orderPath, "leaving the Target date box must store the date it holds");
  await target.focus();
  await page.keyboard.type("02");
  assert.equal(await badInput(target), true, "02/31 must read as an impossible date");
  await waitForValue(target, "");
  await target.blur();
  await waitForValue(target, "2024-01-31");
  await assertNeverVisible(refusal, "a Target date left on an impossible date must show no refusal", 500);
  assert.equal((await stored()).targetDate, "2024-01-31", "a Target date left on an impossible date must stay as it was saved");
  assert.deepEqual(patches.bodies(), [JSON.stringify({ targetDate: "2024-01-31" })],
    "a Target date left on an impossible date must send nothing, a clearing PATCH least of all");

  // 02/31 left in the Received date box, by a click into another box.
  await received.fill("2024-01-31");
  await leaveAndSave(page, received, orderPath, "leaving the Received date box must store the date it holds");
  await received.focus();
  await page.keyboard.type("02");
  assert.equal(await badInput(received), true, "02/31 must read as an impossible date");
  await assertNeverVisible(refusal, "an impossible Received date must not be refused before the box is left", 500);
  await po.click();
  await refusal.waitFor({ state: "visible" });
  assert.equal((await refusal.innerText()).trim(), "Received date is required.");
  await waitForValue(received, "2024-01-31");
  await shot("received-date-left-half-typed");
  assert.equal((await stored()).receivedDate, "2024-01-31", "a refused Received date must not change what is stored");
  assert.deepEqual(patches.bodies(), [JSON.stringify({ targetDate: "2024-01-31" }), JSON.stringify({ receivedDate: "2024-01-31" })],
    "a refused Received date must send nothing");
  patches.stop();

  // Put both back. The Received date's save clears the banner.
  await received.fill(before.receivedDate);
  await leaveAndSave(page, received, orderPath, "leaving the Received date box must store the date it holds");
  await waitForState(refusal, "hidden", "a saved Received date must clear its refusal from the banner");
  await target.fill(before.targetDate ?? "");
  await leaveAndSave(page, target, orderPath, "leaving the Target date box must store what it holds, a date or none");
  assert.deepEqual(await stored(), before, "the half-typed step must leave the order's Received date and Target date as it found them");
}

/** The hub's Received date, emptied (ruling 17, T5): the page refuses it in the banner, the box
 *  shows the stored date again, and no PATCH of the order is sent. The box saves when it is left
 *  (the owner's answer 1 of 2026-11-29), so nothing is refused while the emptied box still has the
 *  cursor, and the refusal comes when it is left. The count is read after the barrier this flow
 *  uses throughout: a read of the record through the API, issued once the banner shows and the box
 *  holds the stored date again. */
async function refusedBlankReceivedDate(page, shot, ctx, orderPath) {
  const storedDate = async () => (await readJson(page, ctx, orderPath)).receivedDate;
  const before = await storedDate();
  assert.match(String(before), /^\d{4}-\d{2}-\d{2}$/, "the flow's order must hold a Received date");

  const box = dateBox(page, "Received date");
  await box.waitFor({ state: "visible", timeout: 15000 });
  await waitForValue(box, before);

  const patches = watchRequests(page, "PATCH", orderPath, { exact: true });
  const banner = page.locator("p.bg-red-50", { hasText: "Received date" });
  await box.fill("");
  // Emptied, the cursor still in it: the box stays empty and nothing is refused yet.
  await assertNeverVisible(banner, "an emptied Received date must not be refused before the box is left", 500);
  await waitForValue(box, "");
  await box.blur();
  await banner.waitFor({ state: "visible" });
  assert.equal((await banner.innerText()).trim(), "Received date is required.");
  await waitForValue(box, before);
  await shot("received-date-refused-blank");

  assert.equal(await storedDate(), before, "a refused blank Received date must not change what is stored");
  assert.equal(patches.count(), 0, "a refused blank Received date must send nothing");
  patches.stop();
}

// Ruling 17, PR 5 (WORDING-TABLE.md T-54, T-56 and T-60): the Customers list's paste panel. The
// server writes each refused row's whole line and the panel prints it as it arrived. Every row
// pasted here is refused before it could be created (a blank Code, a Code of 31 characters, a row
// of five cells), so the step leaves no customer behind. `listed` is the active list as it was
// read before the paste, and `listRead` waits for the list's next read.
async function refusedCustomersPaste(page, shot, { listed, listRead }) {
  const pasteButton = page.getByRole("button", { name: "Paste from spreadsheet", exact: true });
  await pasteButton.click();
  // The panel is the innermost block holding the hint: the hint, the box, the button and the
  // result. It is found by the hint's fixed words, which stay put while the button's name changes
  // for the length of the import.
  const panel = page.locator("div").filter({ hasText: "Paste from a spreadsheet. Columns, in order:" }).last();
  const importButton = panel.getByRole("button", { name: "Import rows", exact: true });
  await importButton.waitFor({ state: "visible", timeout: 15000 });
  assert.equal(
    await panel.locator("strong").innerText(), "Code · Name · Default PO · Order notes",
    "the hint above the paste box names the four columns by their labels, in the order they are pasted",
  );

  const rows = [
    "\tNo code",                                   // 1: a blank Code beside a Name
    `${"C".repeat(31)}\tLong code`,                 // 2: a Code of 31 characters
    // 3: a fifth cell. Its Code is too long as well, so the row could not be created even if the
    // column count stopped being checked: the step leaves nothing behind either way.
    `${"E".repeat(31)}\tFive cells\tPO-1\tNotes\textra`,
  ];
  // fill() sets the box's value whole, so the tabs and line ends arrive as a spreadsheet's would.
  await panel.locator("textarea").fill(rows.join("\n"));
  const pasted = page.waitForResponse((res) =>
    new URL(res.url()).pathname === "/api/customers/paste" && res.request().method() === "POST");
  // A landed paste reads the list again; that read is awaited so nothing is in flight afterwards.
  const reread = listRead(false);
  // If an assertion below fails first, this wait still ends by itself; it must not end the run.
  reread.catch(() => undefined);
  await importButton.click();
  const answer = await pasted;
  assert.equal(answer.status(), 200, "a paste whose every row is refused still answers, row by row");
  const lines = [
    "Row 1: Code is required.",
    "Row 2: Code must be at most 30 characters.",
    "Row 3: too many columns: expected 4 (Code, Name, Default PO, Order notes) but got 5.",
  ];
  assert.deepEqual(
    await answer.json(), { created: 0, errors: lines.map((message, index) => ({ row: index + 1, message })) },
    "the server writes each refused row's whole line and creates nothing",
  );
  await panel.locator("li").nth(lines.length - 1).waitFor({ state: "visible", timeout: 15000 });
  assert.deepEqual(
    (await panel.locator("li").allInnerTexts()).map((text) => text.trim()), lines,
    "the panel prints each line as the server wrote it, one to a row, with nothing in front",
  );
  await panel.getByText("0 row(s) created.", { exact: true }).waitFor({ state: "visible", timeout: 15000 });
  assert.deepEqual(
    (await (await reread).json()).map((customer) => customer.id), listed.map((customer) => customer.id),
    "the list read after the paste holds the customers it held before: nothing was created",
  );
  await shot("customers-paste-refused");

  await page.getByRole("button", { name: "Hide paste entry", exact: true }).click();
  await pasteButton.waitFor({ state: "visible", timeout: 15000 });
  await assertNeverVisible(page.getByRole("button", { name: "Import rows", exact: true }),
    "the paste panel must be gone once it is hidden");
}

async function customerCreditLimit(page, shot, ctx) {
  const { fixtures } = ctx;
  const customerPath = `/api/customers/${fixtures.shipCustomerId}`;
  const stored = async () => (await readJson(page, ctx, customerPath)).creditLimit;
  const before = await stored();

  // PR 9 of the UX redesign: the parts list's two views are the two states of its Show inactive box,
  // each a read of /api/parts, and Add part only takes the cursor to the inline row.
  const partRead = (inactive) => page.waitForResponse((res) => {
    const url = new URL(res.url());
    return url.pathname === "/api/parts" && (url.searchParams.get("includeInactive") === "1") === inactive
      && res.request().method() === "GET" && res.ok();
  });
  const partPosts = watchRequests(page, "POST", "/api/parts", { exact: true });
  const firstPartRead = partRead(false);
  await page.goto(`${ctx.baseURL}/parts`);
  await firstPartRead;
  const inactivePartRead = partRead(true);
  await openPartsView(page, "Include inactive");
  await inactivePartRead;
  const activePartRead = partRead(false);
  await openPartsView(page, "Active parts");
  await activePartRead;
  await page.getByRole("button", { name: "Add part", exact: true }).click();
  assert.equal(await focused(page.getByRole("combobox", { name: "Customer", exact: true })), true, "Add part puts the cursor in the inline row's Customer picker");
  await page.getByRole("combobox", { name: "Customer", exact: true }).press("Escape");
  assert.equal(partPosts.count(), 0, "Add part creates nothing by itself");
  partPosts.stop();

  // PR 8 of the UX redesign: the customers list on the way to the page. Its two views are the two
  // states of the Show inactive box the list always sent, each a read of /api/customers; the
  // header's Add customer only takes the cursor to the inline row's Code box and creates nothing.
  const listRead = (inactive) => page.waitForResponse((res) => {
    const url = new URL(res.url());
    return url.pathname === "/api/customers" && (url.searchParams.get("includeInactive") === "1") === inactive
      && res.request().method() === "GET" && res.ok();
  });
  const posts = watchRequests(page, "POST", "/api/customers", { exact: true });
  const firstRead = listRead(false);
  await page.goto(`${ctx.baseURL}/customers`);
  await firstRead;
  const inactiveRead = listRead(true);
  await openCustomersView(page, "Include inactive");
  await inactiveRead;
  const activeRead = listRead(false);
  await openCustomersView(page, "Active customers");
  const listed = await (await activeRead).json();
  await page.getByRole("button", { name: "Add customer", exact: true }).click();
  const codeBox = page.getByPlaceholder("Code", { exact: true });
  assert.equal(await focused(codeBox), true, "Add customer puts the cursor in the inline row's Code box");
  assert.equal(posts.count(), 0, "Add customer creates nothing by itself");
  await shot("customers-list-views");

  await refusedCustomersPaste(page, shot, { listed, listRead });
  assert.equal(posts.count(), 0, "a refused paste sends no single Add either");
  posts.stop();

  await page.goto(`${ctx.baseURL}/customers/${fixtures.shipCustomerId}`);
  await refusedBlankCustomerName(page, shot, ctx, customerPath);
  await heldCustomerPhone(page, shot, ctx, customerPath);
  await heldAddressStreet(page, shot, ctx, customerPath);
  await heldRowAsks(page, shot, ctx, customerPath);
  await contactMarkedInactiveLeaves(page, shot, ctx, customerPath);
  await openRecordTab(page, "Terms & billing"); // Credit limit is in Commercial settings (PR 8)
  const box = page.locator("label", { hasText: "Credit limit" }).locator("input");
  await box.waitFor({ state: "visible", timeout: 15000 });
  const held = await box.inputValue();

  const puts = watchRequests(page, "PUT", customerPath, { exact: true });
  await box.fill("1.234");
  await box.press("Enter");
  const banner = page.locator("p.bg-red-50", { hasText: "Credit limit:" });
  await banner.waitFor({ state: "visible" });
  assert.equal((await banner.innerText()).trim(), "Credit limit: use at most 2 digits after the point.");
  await waitForValue(box, held);
  assert.equal(await focused(box), true, "a refused Enter keeps the cursor in the box");
  await shot("credit-limit-refused-on-enter");

  await box.press("Tab");
  assert.equal(await stored(), before, "a refused Credit limit must not change what is stored");
  assert.equal(puts.count(), 0, "a refused Enter, and leaving the box after it, must send nothing");
  puts.stop();
  await assertNeverVisible(page.getByRole("status", { name: "Credit limit saved" }),
    "a refused Credit limit shows no Saved mark");
}

/** The customer page's Customer name, emptied and the box left (ruling 17, T-64): the page refuses
 *  it in the banner, the box shows the stored name again, and no PUT of the customer is sent. The
 *  count is read after the barrier this flow uses throughout: a read of the record through the API,
 *  issued once the cursor has left the box. */
async function refusedBlankCustomerName(page, shot, ctx, customerPath) {
  const storedName = async () => (await readJson(page, ctx, customerPath)).name;
  const before = await storedName();
  assert.equal(typeof before === "string" && before.trim() !== "", true, "the fixture customer must have a name");

  await openRecordTab(page, "Overview & notes"); // Identity holds the code and the name (PR 8)
  const box = page.getByRole("textbox", { name: "Customer name", exact: true });
  await box.waitFor({ state: "visible", timeout: 15000 });
  await waitForValue(box, before);

  const puts = watchRequests(page, "PUT", customerPath, { exact: true });
  await box.fill("");
  await box.press("Tab");
  const banner = page.locator("p.bg-red-50", { hasText: "Customer name" });
  await banner.waitFor({ state: "visible" });
  assert.equal((await banner.innerText()).trim(), "Customer name is required.");
  await waitForValue(box, before);
  await shot("customer-name-refused-blank");

  assert.equal(await storedName(), before, "a refused blank Customer name must not change what is stored");
  assert.equal(puts.count(), 0, "a refused blank Customer name must send nothing");
  puts.stop();
  await assertNeverVisible(page.getByRole("status", { name: "Customer name saved" }),
    "a refused Customer name shows no Saved mark");
}

/** The hold on the customer page's header (ruling 17, PR 7b, T-66): a Phone past its 50
 *  characters is not sent and not put back. It stays in its box, marked Not saved, with its
 *  sentence under it, and its tab is badged, until Restore. Nothing is written: the count is read
 *  after a read of the customer through the API, issued once the screen has settled. */
async function heldCustomerPhone(page, shot, ctx, customerPath) {
  const storedPhone = async () => (await readJson(page, ctx, customerPath)).phone;
  const before = await storedPhone();
  assert.equal(typeof before, "string", "the customer's stored phone must be a text, blank or not");

  await openRecordTab(page, "Overview & notes"); // Identity holds the phone
  const phone = page.getByRole("textbox", { name: "Customer phone", exact: true });
  const notSaved = page.getByRole("alert", { name: "Customer phone not saved", exact: true });
  const sentence = page.locator('[id="held-phone"]');
  const badge = page.getByRole("tab", { name: /^Overview & notes/ }).getByText("Unsaved changes", { exact: true });
  const longPhone = "5".repeat(51);
  await phone.waitFor({ state: "visible", timeout: 15000 });
  await waitForValue(phone, before);
  await assertNeverVisible(badge, "the Overview & notes tab must not be badged before anything is held", 500);

  const puts = watchRequests(page, "PUT", customerPath, { exact: true });
  await phone.fill(longPhone);
  await phone.press("Tab");
  await notSaved.waitFor({ state: "visible" });
  assert.equal((await sentence.innerText()).trim(), "Phone must be at most 50 characters.");
  assert.equal(await phone.getAttribute("aria-invalid"), "true", "a held box must be marked invalid");
  assert.equal(await phone.getAttribute("aria-describedby"), "held-phone", "a held box must name its sentence");
  await waitForValue(phone, longPhone);
  await waitForState(badge, "visible", "the Overview & notes tab must badge a Phone marked Not saved");
  await assertNeverVisible(page.getByRole("status", { name: "Phone saved" }), "a held box must not read Saved", 500);
  assert.equal(await storedPhone(), before, "a held Phone must not change what is stored");
  assert.equal(puts.count(), 0, "a Phone that is too long must send nothing");
  await shot("customer-phone-held-not-saved");

  await page.getByRole("button", { name: "Restore Customer phone", exact: true }).click();
  await waitForValue(phone, before);
  await assertNeverVisible(notSaved, "Restore must clear the Not saved mark", 500);
  await assertNeverVisible(sentence, "Restore must clear the sentence under the box", 500);
  assert.equal(await phone.getAttribute("aria-invalid"), null, "a restored box is no longer marked invalid");
  await assertNeverVisible(badge, "Restore must take the Overview & notes tab's badge away", 500);
  assert.equal(await storedPhone(), before, "Restore must not change what is stored");
  assert.equal(puts.count(), 0, "Restore must send nothing");
  puts.stop();
}

/** The customer page's Addresses card, and the pieces of it the hold steps read. A saved row is
 *  found by its Active box, the one control of a row that carries the address's name; its place
 *  is its position among the rows as drawn, which is what the page names it by (`Address 2`). The
 *  Street cell is the row's third: the cells carry no names of their own. */
const addressesCard = (page) => page.locator("section#addresses");
const activeBox = (card, name) => card.getByRole("checkbox", { name: `Address ${name} active`, exact: true });
const addressRow = (card, name) => card.locator("tbody tr").filter({ has: activeBox(card.page(), name) });
const placeOf = async (row) => `Address ${(await row.evaluate((tr) => [...tr.parentElement.children].indexOf(tr))) + 1}`;
const streetOf = (row) => row.locator("td").nth(2).locator("input");
/** The sentence under a held row box, found through the id the box itself names. */
async function sentenceUnder(box) {
  const id = await box.getAttribute("aria-describedby");
  assert.match(String(id), /^held-/, "a held box must name its sentence");
  return box.page().locator(`[id="${id}"]`);
}
/** Holds 201 characters in a row's Street and checks the row's sentence, mark and tab badge. */
async function holdStreet(page, row, place) {
  const street = streetOf(row);
  const longStreet = "S".repeat(201);
  await street.fill(longStreet);
  await street.press("Tab");
  const notSaved = page.getByRole("alert", { name: `${place} Street not saved`, exact: true });
  await notSaved.waitFor({ state: "visible" });
  assert.equal((await (await sentenceUnder(street)).innerText()).trim(), `${place}: Street must be at most 200 characters.`);
  assert.equal(await street.getAttribute("aria-invalid"), "true", "a held cell must be marked invalid");
  await waitForValue(street, longStreet);
  await waitForState(rowsBadge(page), "visible", "the Addresses & contacts tab must badge a row cell marked Not saved");
  return { street, longStreet, notSaved };
}
const rowsBadge = (page) => page.getByRole("tab", { name: /^Addresses & contacts/ }).getByText("Unsaved changes", { exact: true });
/** Nothing in the Addresses card reads Not saved, and its tab carries no badge. */
async function nothingHeld(page, card, what) {
  await assertNeverVisible(card.getByText("Not saved", { exact: true }), `${what}: nothing in the Addresses card may read Not saved`, 500);
  await assertNeverVisible(rowsBadge(page), `${what}: the Addresses & contacts tab's badge must be gone`, 500);
}

/** The hold on a saved address row (ruling 17, PR 7b, T-73), on the fixture customer's own
 *  address: a Street past its 200 characters stays in its cell under the row's sentence, the tab
 *  is badged, nothing is sent, and Restore clears it. Nothing is written. */
async function heldAddressStreet(page, shot, ctx, customerPath) {
  const listPath = `${customerPath}/addresses`;
  const storedList = () => readJson(page, ctx, `${listPath}?includeInactive=1`);
  const before = await storedList();
  const dock = before.find((address) => address.id === ctx.fixtures.shipToAddressId);
  assert.ok(dock, "the shipping fixture customer must list its fixture address");

  await openRecordTab(page, "Addresses & contacts");
  const card = addressesCard(page);
  const row = addressRow(card, dock.name);
  await row.waitFor({ state: "visible", timeout: 15000 });
  const place = await placeOf(row);
  await waitForValue(streetOf(row), dock.street);
  await nothingHeld(page, card, "before anything is held");

  const puts = watchRequests(page, "PUT", `${listPath}/`);
  const { street, notSaved } = await holdStreet(page, row, place);
  await assertNeverVisible(row.getByRole("status", { name: "Street saved" }), "a held cell must not read Saved", 500);
  assert.deepEqual(await storedList(), before, "a held Street must not change what is stored");
  assert.equal(puts.count(), 0, "a Street that is too long must send nothing");
  await shot("customer-address-street-held-not-saved");

  await page.getByRole("button", { name: `Restore ${place} Street`, exact: true }).click();
  await waitForValue(street, dock.street);
  await assertNeverVisible(notSaved, "Restore must clear the Not saved mark", 500);
  assert.equal(await street.getAttribute("aria-invalid"), null, "a restored cell is no longer marked invalid");
  await nothingHeld(page, card, "after Restore");
  assert.deepEqual(await storedList(), before, "Restore must not change what is stored");
  assert.equal(puts.count(), 0, "Restore must send nothing");
  puts.stop();
}

/** The address this flow adds for the asks. A Ship To beside the fixture's default Ship To, so it
 *  is never a default of its kind, and named to sort after the fixture's. */
const HOLD_ADDRESS = { name: "E2E Hold Dock", street: "1 Hold St", city: "Holdville", state: "TX", zip: "75002" };

/** The two asks before a row that holds a text leaves the list without being deleted (the
 *  owner's answer 4 of 2026-11-29), each cancelled and then agreed, on an address of this flow's
 *  own. It comes in with Addresses & contacts open and nothing held.
 *
 *  What each agreed outcome proves of the page, which no vitest case can (no effect runs there):
 *  an agreed ask acts only while the page's mounted mark is set, and the Mark inactive ask sends
 *  its save only when the row is found in the lists as the newest render drew them. So the row
 *  going inactive after the first Discard needs both of the page's effects, and the list being
 *  hidden after the second needs the first of them.
 *
 *  It writes one address and removes it: added, marked inactive and deleted through the page. The
 *  list is read through the API before and after and must be the same; a failure part-way still
 *  tries the delete, so a later flow does not meet a second address on this customer. */
async function heldRowAsks(page, shot, ctx, customerPath) {
  const listPath = `${customerPath}/addresses`;
  const storedList = () => readJson(page, ctx, `${listPath}?includeInactive=1`);
  const before = await storedList();
  assert.equal(before.some((address) => address.name === HOLD_ADDRESS.name), false, "the flow's own address must not exist before it is added");

  const card = addressesCard(page);
  const showInactive = card.getByRole("checkbox", { name: "Show inactive", exact: true });
  const ownActive = activeBox(card, HOLD_ADDRESS.name);
  const ownRow = addressRow(card, HOLD_ADDRESS.name);
  // Each response below is waited for from before the click that causes it and awaited after.
  // A step that fails in between leaves such a wait unawaited; it then ends by itself when the
  // page closes, and must not end the run, so it is given a handler here. Awaited, it still
  // rejects for the flow as any wait does.
  const armed = (wait) => { wait.catch(() => undefined); return wait; };
  const listRead = (inactive) => armed(page.waitForResponse((res) => {
    const url = new URL(res.url());
    return url.pathname === listPath && (url.searchParams.get("includeInactive") === "1") === inactive
      && res.request().method() === "GET" && res.ok();
  }));
  const rowAnswer = (id, method) => armed(page.waitForResponse((res) =>
    new URL(res.url()).pathname === `${listPath}/${id}` && res.request().method() === method && res.ok()));

  let ownId = null;
  let removed = false;
  try {
    // --- Add the address through the card's own Add row. ---
    await waitForChecked(showInactive, false);
    await card.getByPlaceholder("Name", { exact: true }).fill(HOLD_ADDRESS.name);
    await card.getByPlaceholder("Street", { exact: true }).fill(HOLD_ADDRESS.street);
    await card.getByPlaceholder("City", { exact: true }).fill(HOLD_ADDRESS.city);
    await card.getByPlaceholder("State", { exact: true }).fill(HOLD_ADDRESS.state);
    await card.getByPlaceholder("Zip", { exact: true }).fill(HOLD_ADDRESS.zip);
    const posted = armed(page.waitForResponse((res) =>
      new URL(res.url()).pathname === listPath && res.request().method() === "POST"));
    const readAfterAdd = listRead(false);
    // Ruling 3 of the 2026-11-26 screen review: Enter in the Add row's last box is its Add, and one
    // Enter sends exactly one POST (the row's button stays closed while it is out).
    const addPosts = watchRequests(page, "POST", listPath, { exact: true });
    await card.getByPlaceholder("Zip", { exact: true }).press("Enter");
    const answer = await posted;
    assert.equal(answer.ok(), true, `adding the flow's address: ${await answer.text()}`);
    ownId = (await answer.json()).id;
    assert.equal(typeof ownId, "string", "the Add must answer the new address's id");
    await readAfterAdd;
    await ownRow.waitFor({ state: "visible", timeout: 15000 });
    assert.equal(addPosts.count(), 1, "one Enter in the Add address row sent one POST");
    addPosts.stop();
    // Ruling 3, part B: the landed add puts the cursor in the new row's first box, its Use list.
    await waitForFocused(ownRow.locator("select").first(), "the new address row's first box");
    const added = (await storedList()).find((address) => address.id === ownId);
    assert.deepEqual(
      { kind: added.kind, isDefault: added.isDefault, active: added.active }, { kind: "SHIP_TO", isDefault: false, active: true },
      "the flow's address is an active Ship To and not the customer's default",
    );
    assert.deepEqual((await storedList()).filter((address) => address.id !== ownId), before, "adding it must leave every other address as it was");

    const puts = watchRequests(page, "PUT", `${listPath}/`);

    // --- Ask 1: its Active box unticked while inactive rows are hidden, over a held Street. ---
    let place = await placeOf(ownRow);
    let held = await holdStreet(page, ownRow, place);
    // A click, which asks: the box only changes once the question is agreed.
    await ownActive.click();
    await waitForModal(page, "unticking Active on a row that holds a text, with inactive rows hidden, must ask first");
    assert.equal(await modalTitle(page), `Mark ${place} inactive and discard them?`);
    assert.equal(await modalBody(page), `${place}: Street has unsaved changes. Mark ${place} inactive and discard them?`);
    await shot("customer-mark-inactive-ask");
    await answerModal(page, { confirm: false });
    await waitForChecked(ownActive, true);
    assert.equal(await held.notSaved.isVisible(), true, "Cancel must leave the Street marked Not saved");
    await waitForValue(held.street, held.longStreet);
    assert.equal((await storedList()).find((address) => address.id === ownId).active, true, "Cancel must not mark the address inactive");
    assert.equal(puts.count(), 0, "a held Street and a cancelled question must send nothing");

    await ownActive.click();
    await waitForModal(page, "the second untick must ask again");
    const markedInactive = rowAnswer(ownId, "PUT");
    const readAfterMark = listRead(false);
    await answerModal(page);
    await markedInactive;
    await readAfterMark;
    await waitForState(ownRow, "hidden", "an address marked inactive must leave a list that hides inactive rows");
    await nothingHeld(page, card, "after the agreed Mark inactive");
    assert.equal((await storedList()).find((address) => address.id === ownId).active, false, "the agreed question must mark the address inactive");
    assert.equal(puts.count(), 1, "the agreed Mark inactive is one PUT, and the discarded Street is never sent");

    // --- Ask 2: Show inactive unticked while the inactive row holds a Street. ---
    const readInactive = listRead(true);
    await showInactive.click(); // ticking never asks
    await readInactive;
    await waitForChecked(showInactive, true);
    await ownRow.waitFor({ state: "visible", timeout: 15000 });
    await waitForChecked(ownActive, false);
    place = await placeOf(ownRow);
    held = await holdStreet(page, ownRow, place);
    await shot("customer-inactive-address-held-not-saved");
    await showInactive.click();
    await waitForModal(page, "unticking Show inactive over an inactive row that holds a text must ask first");
    assert.equal(await modalTitle(page), "Hide inactive addresses and discard them?");
    assert.equal(await modalBody(page), `${place}: Street has unsaved changes. Hide inactive addresses and discard them?`);
    await shot("customer-hide-inactive-ask");
    await answerModal(page, { confirm: false });
    await waitForChecked(showInactive, true);
    assert.equal(await ownRow.isVisible(), true, "Cancel must leave the inactive row drawn");
    assert.equal(await held.notSaved.isVisible(), true, "Cancel must leave the Street marked Not saved");
    await waitForValue(held.street, held.longStreet);

    await showInactive.click();
    await waitForModal(page, "the second untick of Show inactive must ask again");
    const readHidden = listRead(false);
    await answerModal(page);
    await readHidden;
    await waitForChecked(showInactive, false);
    await waitForState(ownRow, "hidden", "the inactive row must go once inactive rows are hidden");
    await nothingHeld(page, card, "after the agreed Hide inactive");
    await shot("customer-inactive-row-discarded");
    assert.equal(puts.count(), 1, "hiding inactive rows, and the Street it discarded, must send nothing");
    puts.stop();

    // --- Remove the flow's address through the page, and leave the card as it was found. ---
    const readShown = listRead(true);
    await showInactive.click();
    await readShown;
    await ownRow.waitFor({ state: "visible", timeout: 15000 });
    const deleted = rowAnswer(ownId, "DELETE");
    await ownRow.getByRole("button", { name: "delete", exact: true }).click();
    await deleted;
    removed = true;
    await waitForState(ownRow, "hidden", "the deleted address must leave the list");
    const readActive = listRead(false);
    await showInactive.click(); // nothing is held, so nothing is asked
    await readActive;
    await waitForChecked(showInactive, false);
    assert.deepEqual(await storedList(), before, "the customer's addresses must read as they did before the step");
  } finally {
    if (ownId !== null && !removed) {
      // The step failed part-way: its own failure is the one reported. The delete is tried so the
      // address is not left for the flows that follow, and a failed try is only logged.
      try {
        const res = await ctx.apiMutate(page, `${ctx.baseURL}${listPath}/${ownId}`, { method: "DELETE" });
        assert.equal(res.ok(), true, await res.text());
      } catch (error) {
        console.error(`enter-saves: removing the flow's own address after a failed step failed: ${error}`);
      }
    }
  }
}

/** The contact this flow adds to be marked inactive. */
const LEAVING_CONTACT = { name: "E2E Leaving Contact", email: "e2e-leaving-contact@example.com", phone: "555-0142" };

/** A contact marked inactive while inactive rows are hidden leaves the list at once (the owner's
 *  answer 2 of 2026-11-29): a contact's Active save is followed by the page's own read of its
 *  lists, as an address's is. Before it the row stayed drawn, unticked, until something else read
 *  the page. It comes in with Addresses & contacts open and nothing held, and leaves the same way.
 *
 *  The row holds no text, so nothing asks: the untick is one PUT in the click. What proves the
 *  read is the page's own response to it, waited for from before the click: with the read taken
 *  out of the page that wait times out, and the row stays drawn. The page is never reloaded or
 *  navigated in this step.
 *
 *  It writes one contact and removes it: added, marked inactive and deleted through the page. The
 *  list is read through the API before and after and must be the same; a failure part-way still
 *  tries the delete, so a later flow does not meet a contact on this customer. */
async function contactMarkedInactiveLeaves(page, shot, ctx, customerPath) {
  const listPath = `${customerPath}/contacts`;
  const storedList = () => readJson(page, ctx, `${listPath}?includeInactive=1`);
  const before = await storedList();
  assert.equal(before.some((contact) => contact.name === LEAVING_CONTACT.name), false, "the flow's own contact must not exist before it is added");

  const card = page.locator("section#contacts");
  const showInactive = card.getByRole("checkbox", { name: "Show inactive", exact: true });
  const ownActive = card.getByRole("checkbox", { name: `Contact ${LEAVING_CONTACT.name} active`, exact: true });
  // The row is found by a checkbox named from the page: a filter's inner locator is matched from
  // the row itself, so one rooted at the card would never match inside a row.
  const ownRow = card.locator("tbody tr").filter({ has: page.getByRole("checkbox", { name: `Contact ${LEAVING_CONTACT.name} active`, exact: true }) });
  // As in the step above: a wait armed before a click is given a handler, so one left unawaited by
  // a step that failed in between does not end the run.
  const armed = (wait) => { wait.catch(() => undefined); return wait; };
  const listRead = (inactive) => armed(page.waitForResponse((res) => {
    const url = new URL(res.url());
    return url.pathname === listPath && (url.searchParams.get("includeInactive") === "1") === inactive
      && res.request().method() === "GET" && res.ok();
  }));
  const rowAnswer = (id, method) => armed(page.waitForResponse((res) =>
    new URL(res.url()).pathname === `${listPath}/${id}` && res.request().method() === method && res.ok()));

  let ownId = null;
  let removed = false;
  try {
    // --- Add the contact through the card's own Add row. ---
    await waitForChecked(showInactive, false);
    await card.getByPlaceholder("Name", { exact: true }).fill(LEAVING_CONTACT.name);
    await card.getByPlaceholder("Email", { exact: true }).fill(LEAVING_CONTACT.email);
    await card.getByPlaceholder("Phone", { exact: true }).fill(LEAVING_CONTACT.phone);
    const posted = armed(page.waitForResponse((res) =>
      new URL(res.url()).pathname === listPath && res.request().method() === "POST"));
    const readAfterAdd = listRead(false);
    await card.getByRole("button", { name: "Add contact", exact: true }).click();
    const answer = await posted;
    assert.equal(answer.ok(), true, `adding the flow's contact: ${await answer.text()}`);
    ownId = (await answer.json()).id;
    assert.equal(typeof ownId, "string", "the Add must answer the new contact's id");
    await readAfterAdd;
    await ownRow.waitFor({ state: "visible", timeout: 15000 });
    await waitForChecked(ownActive, true);
    assert.deepEqual((await storedList()).filter((contact) => contact.id !== ownId), before, "adding it must leave every other contact as it was");

    // --- Its Active box unticked while inactive rows are hidden: one PUT, the page reads its
    //     lists again, and the row is gone. ---
    const puts = watchRequests(page, "PUT", `${listPath}/`);
    const reloads = watchRequests(page, "GET", new URL(page.url()).pathname, { exact: true });
    const markedInactive = rowAnswer(ownId, "PUT");
    const readAfterMark = listRead(false);
    await ownActive.click();
    await assertNeverVisible(page.locator("dialog[open]"), "unticking Active on a contact that holds no text must not ask", 500);
    assert.deepEqual(JSON.parse((await markedInactive).request().postData() ?? "null"), { active: false }, "the untick sends the Active box alone");
    const answered = await readAfterMark;
    assert.equal((await answered.json()).some((contact) => contact.id === ownId), false,
      "the page's read after the save, with inactive rows hidden, must not list the contact");
    await waitForState(ownRow, "hidden", "a contact marked inactive must leave a list that hides inactive rows, with no reload of the page");
    await shot("customer-contact-marked-inactive-gone");
    assert.equal((await storedList()).find((contact) => contact.id === ownId).active, false, "the untick must mark the contact inactive");
    assert.equal(puts.count(), 1, "marking the contact inactive is one PUT");
    assert.equal(reloads.count(), 0, "the row must go without the page being loaded again");
    puts.stop();
    reloads.stop();

    // --- Show inactive shows it again, unticked; then it is deleted through the page and the card
    //     left as it was found. ---
    const readShown = listRead(true);
    await showInactive.click(); // ticking never asks
    await readShown;
    await waitForChecked(showInactive, true);
    await ownRow.waitFor({ state: "visible", timeout: 15000 });
    await waitForChecked(ownActive, false);
    const deleted = rowAnswer(ownId, "DELETE");
    await ownRow.getByRole("button", { name: "delete", exact: true }).click();
    await deleted;
    removed = true;
    await waitForState(ownRow, "hidden", "the deleted contact must leave the list");
    const readActive = listRead(false);
    await showInactive.click(); // nothing is held, so nothing is asked
    await readActive;
    await waitForChecked(showInactive, false);
    assert.deepEqual(await storedList(), before, "the customer's contacts must read as they did before the step");
  } finally {
    if (ownId !== null && !removed) {
      // The step failed part-way: its own failure is the one reported. The delete is tried so the
      // contact is not left for the flows that follow, and a failed try is only logged.
      try {
        const res = await ctx.apiMutate(page, `${ctx.baseURL}${listPath}/${ownId}`, { method: "DELETE" });
        assert.equal(res.ok(), true, await res.text());
      } catch (error) {
        console.error(`enter-saves: removing the flow's own contact after a failed step failed: ${error}`);
      }
    }
  }
}

const SETTINGS_PATH = "/api/admin/settings";

async function settingsBoxes(page, shot, ctx) {
  const stored = async (key) => (await readJson(page, ctx, SETTINGS_PATH)).find((r) => r.key === key)?.value;
  const phoneBefore = await stored("company_phone");
  const timeoutBefore = await stored("session_timeout_minutes");
  assert.equal(typeof phoneBefore, "string", "the fixture's company phone must be set");

  // Armed before the first write. An exact-value PUT is safe to send twice.
  const restorePhone = async () => {
    const res = await ctx.apiMutate(page, `${ctx.baseURL}${SETTINGS_PATH}`, {
      method: "PUT", data: { key: "company_phone", value: phoneBefore }, idempotent: true });
    assert.equal(res.ok(), true, `restoring the company phone: ${await res.text()}`);
    assert.equal(await stored("company_phone"), phoneBefore, "the company phone must be restored");
  };

  let failed = true;
  try {
    await page.goto(`${ctx.baseURL}/admin/settings`);
    const phone = page.getByLabel("Company phone", { exact: true });
    await phone.waitFor({ state: "visible", timeout: 15000 });
    await waitForValue(phone, phoneBefore);

    const puts = watchRequests(page, "PUT", SETTINGS_PATH, { exact: true });
    await phone.fill("555-0199");
    const [saved] = await Promise.all([
      page.waitForResponse((res) => new URL(res.url()).pathname === SETTINGS_PATH && res.request().method() === "PUT"),
      phone.press("Enter"),
    ]);
    assert.equal(saved.ok(), true, "Enter must store the company phone");
    await page.getByRole("status", { name: "Company phone saved" }).waitFor({ state: "visible" });
    assert.equal(await focused(phone), true, "the cursor stays in the box after Enter");
    await shot("company-phone-saved-on-enter");
    await phone.press("Tab");
    assert.equal(await stored("company_phone"), "555-0199", "the stored phone is the one Enter sent");
    assert.equal(puts.count(), 1, "leaving the box after Enter stored it must send nothing more");

    await openRecordTab(page, "System");
    const timeout = page.getByLabel("Session timeout (minutes)", { exact: true });
    await timeout.fill("");
    await timeout.press("Enter");
    await page.locator("p.bg-red-50", { hasText: "Session timeout (minutes) must be a whole number from 5 to 1440." }).waitFor({ state: "visible" });
    assert.equal(await focused(timeout), true, "a refused Enter keeps the cursor in the box");
    await timeout.press("Tab");
    assert.equal(await stored("session_timeout_minutes"), timeoutBefore, "a refused timeout must not change what is stored");
    assert.equal(puts.count(), 1, "a refused Enter, and leaving the box after it, must send nothing");
    puts.stop();
    failed = false;
  } finally {
    try {
      await restorePhone();
    } catch (error) {
      if (!failed) throw error;
      console.error(`enter-saves: restoring the company phone failed after the flow failed: ${error}`);
    }
  }
}
