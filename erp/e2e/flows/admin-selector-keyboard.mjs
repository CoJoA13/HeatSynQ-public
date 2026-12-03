// Keyboard regression for the five admin master-list selectors. Templates are exercised in
// templates-admin.mjs because that flow owns its dynamically created template row; this read-only
// flow uses only fixture rows that already exist before the browser opens.
//
// While the fixture surcharge is selected, its Position box is given `1.5` (ruling 17, T-156): the
// page's banner says the box's one sentence, the box shows the stored figure again and no PUT is
// sent. The step writes nothing, so the flow stays read-only and nothing of it is reaped.
//
// The hold (ruling 17, PR 7c), on the same fixture rows, and the question before another row is
// picked (the owner's ruling 13 of 2026-11-27). Both steps send nothing and read what is stored
// back unchanged, so the flow is still read-only.
//   - The Selected surcharge's Name (T-153) given 61 characters stays in its box, marked Not saved,
//     under `Name must be at most 60 characters.`, the Selected surcharge tab is badged, and
//     Restore clears it. The fixtures hold ONE surcharge, so there is no other to pick: the pick
//     question is driven on Process step codes, below, and `Choose another surcharge` is proven by
//     tests/surcharge-held-boxes.test.tsx alone.
//   - The fixture step code's first suggested parameter's Name (T-146) given 61 characters is held
//     under `Suggested parameter 1: Name must be at most 60 characters.` and the Selected code tab
//     is badged. Picking the SAME code asks nothing and keeps the text. Picking the other fixture
//     code asks `Suggested parameter 1: Name has unsaved changes. Choose another code and discard
//     them?`: cancelled, the first code is still shown with its text held; agreed, the other code
//     shows and nothing reads Not saved. The step ends with the first code picked again.
import assert from "node:assert/strict";
import { readJson } from "../lib/order-entry-workspace.mjs";
import { openRecordTab } from "../lib/record-tabs.mjs";
import { watchRequests } from "../lib/refusal-lines.mjs";
import { answerModal, modalBody, modalTitle, waitForModal } from "../lib/modal.mjs";
import { anyNotSaved, holdText, notSavedMark, restoreHeldText } from "../lib/held-box.mjs";
import { assertNeverVisible, waitForFocused, waitForState, waitForValue } from "../lib/ui.mjs";

async function activateSelector(page, selector, outcome, description) {
  assert.equal(await selector.count(), 1, `${description} must expose one native selector button`);
  await selector.focus();
  await page.keyboard.press("Enter");
  await outcome.waitFor({ state: "visible", timeout: 15000 });
  assert.equal(await selector.getAttribute("aria-current"), "true",
    `${description} must expose current state after keyboard selection`);
}

/** The Selected surcharge's Position, `1.5` typed and the box left: refused by the page in the
 *  approved sentence, the stored figure back in the box, and nothing sent. The count is read after
 *  a barrier, a read of the surcharges through the API issued once the cursor has left the box, so
 *  a save the blur would have sent has gone out first. */
async function refusedSurchargePosition(page, shot, ctx) {
  const listPath = "/api/admin/surcharges";
  const storedPosition = async () => (await readJson(page, ctx, `${listPath}?includeInactive=1`))
    .find((row) => row.name === ctx.fixtures.invSurchargeName)?.position;
  const before = await storedPosition();
  assert.equal(Number.isInteger(before), true, "the fixture surcharge must hold a whole-number Position");

  const position = page.getByRole("textbox", { name: "Position", exact: true });
  await position.waitFor({ state: "visible", timeout: 15000 });
  await waitForValue(position, String(before));

  // Every write of a surcharge is a PUT under the list's path (the row's own, or its step codes).
  const puts = watchRequests(page, "PUT", `${listPath}/`);
  await position.fill("1.5");
  await position.press("Tab");
  const banner = page.locator("p.bg-red-50", { hasText: "Position" });
  await banner.waitFor({ state: "visible" });
  assert.equal((await banner.innerText()).trim(), "Position must be a whole number of at least 0.");
  await waitForValue(position, String(before));
  await shot("surcharge-position-refused");

  assert.equal(await storedPosition(), before, "a refused Position must not change what is stored");
  assert.equal(puts.count(), 0, "a refused Position must send nothing");
  puts.stop();
}

/** The hold on the Selected surcharge's Name: 61 characters stay in the box, marked Not saved,
 *  with the tab badged, and Restore clears them. It comes in with the fixture surcharge picked and
 *  Selected surcharge open. Nothing is written: the count is read after a read of the surcharges
 *  through the API, issued once the screen has settled. */
async function heldSurchargeName(page, shot, ctx) {
  const listPath = "/api/admin/surcharges";
  const name = ctx.fixtures.invSurchargeName;
  const storedNames = async () => (await readJson(page, ctx, `${listPath}?includeInactive=1`)).map((row) => row.name).sort();
  const before = await storedNames();
  assert.equal(before.includes(name), true, "the fixture surcharge must be listed by its name");

  const nameBox = page.getByRole("textbox", { name: "Name", exact: true });
  const badge = page.getByRole("tab", { name: /^Selected surcharge/ }).getByText("Unsaved changes", { exact: true });
  await nameBox.waitFor({ state: "visible", timeout: 15000 });
  await waitForValue(nameBox, name);
  await assertNeverVisible(badge, "the Selected surcharge tab must not be badged before anything is held", 500);

  // Every write of a surcharge is a PUT under the list's path (the row's own, or its step codes).
  const puts = watchRequests(page, "PUT", `${listPath}/`);
  await holdText(page, nameBox, { text: "S".repeat(61), markName: "Name", sentence: "Name must be at most 60 characters." });
  await waitForState(badge, "visible", "the Selected surcharge tab must badge a Name marked Not saved");
  await assertNeverVisible(page.getByRole("status", { name: "Name saved", exact: true }), "a held box must not read Saved", 500);
  assert.deepEqual(await storedNames(), before, "a held Name must not change what is stored");
  assert.equal(puts.count(), 0, "a Name that is too long must send nothing");
  await shot("surcharge-name-held-not-saved");

  await restoreHeldText(page, nameBox, { markName: "Name", stored: name });
  await assertNeverVisible(badge, "Restore must take the Selected surcharge tab's badge away", 500);
  await assertNeverVisible(anyNotSaved(page), "after Restore nothing may read Not saved", 500);
  assert.deepEqual(await storedNames(), before, "Restore must not change what is stored");
  assert.equal(puts.count(), 0, "Restore must send nothing");
  puts.stop();
}

/** The hold on a saved suggested parameter's Name, and the question before another code is picked,
 *  cancelled then agreed. It comes in with the first fixture code picked and Selected code open,
 *  and leaves the same way with nothing held. A suggestion's Name box has no name of its own, so
 *  it is found by its place: the first cell of the first row of the card's one table, which the
 *  page names `Suggested parameter 1`. Nothing is written: the count is read after a read of the
 *  codes through the API, issued once the screen has settled. */
async function heldSuggestionAsksBeforeAnotherCode(page, shot, ctx, { ownSelector, ownHeading }) {
  const listPath = "/api/admin/step-codes";
  const { stepCodeA, stepCodeB } = ctx.fixtures;
  const storedLabels = async () => (await readJson(page, ctx, `${listPath}?includeInactive=1`))
    .find((code) => code.id === stepCodeA.id)?.fields.map((field) => field.label);
  const before = await storedLabels();
  assert.equal(Array.isArray(before) && before.length > 0, true, "the fixture step code must hold a suggested parameter");

  const place = "Suggested parameter 1";
  const markName = `${place} Name`;
  const nameBox = page.locator("#selected-code tbody tr").first().locator("td").first().locator("input");
  const notSaved = notSavedMark(page, markName);
  const badge = page.getByRole("tab", { name: /^Selected code/ }).getByText("Unsaved changes", { exact: true });
  const dialog = page.locator("dialog[open]");
  const otherSelector = page.getByRole("row").filter({ hasText: stepCodeB.code }).getByRole("button", { name: stepCodeB.code, exact: true });
  const otherHeading = page.getByRole("heading", { name: `${stepCodeB.code} — ${stepCodeB.name}`, exact: true });
  const held = { text: "P".repeat(61), markName, sentence: `${place}: Name must be at most 60 characters.` };
  const question = `${place}: Name has unsaved changes. Choose another code and discard them?`;
  await nameBox.waitFor({ state: "visible", timeout: 15000 });
  await waitForValue(nameBox, before[0]);
  await assertNeverVisible(badge, "the Selected code tab must not be badged before anything is held", 500);

  // Every write of a step code, its suggested parameters included, is a PUT under the list's path.
  const puts = watchRequests(page, "PUT", `${listPath}/`);

  // --- Held. ---
  await holdText(page, nameBox, held);
  await waitForState(badge, "visible", "the Selected code tab must badge a suggestion's Name marked Not saved");
  assert.deepEqual(await storedLabels(), before, "a held Name must not change what is stored");
  assert.equal(puts.count(), 0, "a suggestion's Name that is too long must send nothing");
  await shot("step-code-suggestion-name-held-not-saved");

  // --- The SAME code picked again asks nothing and keeps the text. ---
  await openRecordTab(page, "Codes");
  await ownSelector.click();
  await assertNeverVisible(dialog, "picking the code already shown must not ask", 500);
  await ownHeading.waitFor({ state: "visible", timeout: 15000 });
  await waitForState(notSaved, "visible", "picking the code already shown must keep the Name marked Not saved");
  await waitForValue(nameBox, held.text);

  // --- Another code picked: asked first. Cancel changes nothing. ---
  await openRecordTab(page, "Codes");
  await otherSelector.click();
  await waitForModal(page, "picking another code over a suggestion's Name marked Not saved must ask first");
  assert.equal(await modalTitle(page), "Choose another code and discard them?");
  assert.equal(await modalBody(page), question);
  await shot("step-code-pick-ask");
  await answerModal(page, { confirm: false });
  assert.equal(await ownSelector.getAttribute("aria-current"), "true", "Cancel must leave the first code picked");
  await openRecordTab(page, "Selected code");
  await ownHeading.waitFor({ state: "visible", timeout: 15000 });
  await waitForState(notSaved, "visible", "Cancel must leave the Name marked Not saved");
  await waitForValue(nameBox, held.text);

  // --- Asked again, and agreed: the other code shows, and nothing reads Not saved. ---
  await openRecordTab(page, "Codes");
  await otherSelector.click();
  await waitForModal(page, "picking another code again must ask again");
  assert.equal(await modalBody(page), question);
  await answerModal(page);
  await otherHeading.waitFor({ state: "visible", timeout: 15000 });
  await assertNeverVisible(anyNotSaved(page), "the other code's card must show nothing marked Not saved", 500);
  await assertNeverVisible(badge, "the agreed pick must take the Selected code tab's badge away", 500);

  // --- Back to the first code: nothing asks, and nothing is held. ---
  await openRecordTab(page, "Codes");
  await ownSelector.click();
  await assertNeverVisible(dialog, "picking a code with nothing held must not ask", 500);
  await ownHeading.waitFor({ state: "visible", timeout: 15000 });
  await waitForValue(nameBox, before[0]);
  await assertNeverVisible(anyNotSaved(page), "back on the first code nothing may read Not saved", 500);
  assert.deepEqual(await storedLabels(), before, "the questions and the picks must not change what is stored");
  assert.equal(puts.count(), 0, "a held Name, a cancelled question and an agreed one must send nothing");
  puts.stop();
}

export async function run(page, shot, ctx) {
  const { fixtures } = ctx;

  await page.goto(`${ctx.baseURL}/admin/roles`);
  await page.getByRole("heading", { name: "Roles", exact: true }).waitFor({ state: "visible" });
  // PR 12: the Roles tab's table, whose row opens Area permissions; delete is the title row's.
  const roleRow = page.getByRole("row").filter({ hasText: fixtures.adminRoleName });
  await roleRow.waitFor({ state: "visible" });
  const roleSelector = roleRow.getByRole("button", { name: fixtures.adminRoleName, exact: true });
  assert.equal(await roleRow.getByRole("button").count(), 1, "the row's one control is its selector");
  await roleSelector.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: `${fixtures.adminRoleName} — permissions`, exact: true }).waitFor({ state: "visible", timeout: 15000 });
  await openRecordTab(page, "Roles");
  assert.equal(await roleSelector.getAttribute("aria-current"), "true", "the fixture role must expose current state");

  await page.goto(`${ctx.baseURL}/admin/surcharges`);
  await page.getByRole("heading", { name: "Surcharges", exact: true }).waitFor({ state: "visible" });
  // PR 11: the list's table, whose row opens Selected surcharge; the row sits on the first tab.
  const surchargeRow = page.getByRole("row").filter({ hasText: fixtures.invSurchargeName });
  await surchargeRow.waitFor({ state: "visible" });
  const surchargeSelector = surchargeRow.getByRole("button", { name: fixtures.invSurchargeName, exact: true });
  const surchargeHeading = page.getByRole("heading", { name: fixtures.invSurchargeName, exact: true });
  await surchargeSelector.focus();
  await page.keyboard.press("Enter");
  await surchargeHeading.waitFor({ state: "visible", timeout: 15000 });
  await refusedSurchargePosition(page, shot, ctx);
  await heldSurchargeName(page, shot, ctx);
  await openRecordTab(page, "Surcharge list");
  assert.equal(await surchargeSelector.getAttribute("aria-current"), "true", "the fixture surcharge must expose current state");
  await page.getByRole("button", { name: "Add surcharge", exact: true }).click();
  await waitForFocused(page.getByPlaceholder("Name", { exact: true }), "the Add surcharge row's Name box");

  await page.goto(`${ctx.baseURL}/admin/step-codes`);
  await page.getByRole("heading", { name: "Process step codes", exact: true }).waitFor({ state: "visible" });
  // PR 9: the Codes tab's table, the row's one selector its Code cell's button. A row opens Selected
  // code, and opens it again after going back to Codes.
  const stepRow = page.getByRole("row").filter({ hasText: fixtures.stepCodeA.code });
  await stepRow.waitFor({ state: "visible" });
  const stepSelector = stepRow.getByRole("button", { name: fixtures.stepCodeA.code, exact: true });
  const stepHeading = page.getByRole("heading", { name: `${fixtures.stepCodeA.code} — ${fixtures.stepCodeA.name}`, exact: true });
  // With no code picked the header's Add parameter suggestion is closed, and says why.
  const addSuggestion = page.getByRole("button", { name: "Add parameter suggestion", exact: true });
  assert.equal(await addSuggestion.isDisabled(), true, "Add parameter suggestion waits for a code");
  assert.equal(await addSuggestion.getAttribute("title"), "Select a process step code first.");
  await stepSelector.focus();
  await page.keyboard.press("Enter");
  await stepHeading.waitFor({ state: "visible", timeout: 15000 });
  await openRecordTab(page, "Codes"); // the row sits on Codes, which the selection left
  assert.equal(await stepSelector.getAttribute("aria-current"), "true", "the fixture step code must expose current state");
  await stepSelector.click();
  await stepHeading.waitFor({ state: "visible", timeout: 15000 });
  await heldSuggestionAsksBeforeAnotherCode(page, shot, ctx, { ownSelector: stepSelector, ownHeading: stepHeading });
  // Each header button opens its panel, hidden when it was clicked, and the cursor lands in its row.
  await openRecordTab(page, "Codes");
  await addSuggestion.click();
  await waitForFocused(page.getByPlaceholder("Parameter name", { exact: true }), "the Add parameter suggestion row's name box");
  await page.getByRole("button", { name: "Add step code", exact: true }).click();
  await waitForFocused(page.getByPlaceholder("Code", { exact: true }), "the Add step code row's Code box");

  await page.goto(`${ctx.baseURL}/admin/reference`);
  await page.getByRole("heading", { name: "Pick lists", exact: true }).waitFor({ state: "visible" });
  await page.getByText("Ending statements", { exact: true }).waitFor({ state: "visible" });
  const referenceSelector = page.getByRole("button", { name: "Ending statements", exact: true });
  await activateSelector(page, referenceSelector, page.getByPlaceholder("Text"), "Ending statements");
  // A list change remounts the table around the selector (PR 11's review): the cursor stays on it.
  await waitForFocused(referenceSelector, "the Ending statements selector, after choosing it from the keyboard");

  await shot("admin-selectors-keyboard");
}
