// Flow: Users and Roles in their tabs (the UX redesign PR 12, owner 2026-11-02 on #827). No other
// flow drives either page's controls. It creates one user and one role, both reaped by exact name
// (`peopleUsername`, `peopleRoleName`), and proves what vitest cannot render: a row opening its tab,
// Display name's blur-save and refusal, Set password's dialog staying open on a refusal, a tick on
// each permission tab, and Delete unused role through the reason dialog.
//
// The hold on Selected user's Title (ruling 17, PR 7c, T-48), and the question before another user
// is picked (the owner's ruling 13 of 2026-11-27), on the user this flow created. A Title of 201
// characters is not sent and not put back: it stays in its box, marked Not saved, under `Title
// must be at most 200 characters.`, and the Selected user tab is badged. Restore clears it. Held
// again: picking the SAME user asks nothing and keeps the text; picking another (the fixture
// admin, who is only looked at) asks `Title has unsaved changes. Choose another user and discard
// them?`. Cancelled, the same user is still shown and the text still held; agreed, the other user
// shows and nothing reads Not saved. The step sends no PUT of the user and reads the stored title
// back unchanged, so it leaves nothing to reap, and it ends with the flow's own user picked again
// for the steps after it.
//
// The hold on Selected user's Display name (the owner's answer 4 of 2026-11-29), on the same user,
// straight after step 3's name has landed, so its box reads Saved: a Display name of 201
// characters is not sent and not put back. It stays in its box, marked Not saved, under `Display
// name must be at most 200 characters.`, the Saved mark goes, the Selected user tab is badged, and
// the card's heading still reads the stored name. Restore clears it. The step sends no PUT of the
// user and reads the stored name back unchanged.
import assert from "node:assert/strict";
import { fillPasswordModal, modalBody, modalTitle, answerModal, waitForModal } from "../lib/modal.mjs";
import { readJson } from "../lib/order-entry-workspace.mjs";
import { openRecordTab } from "../lib/record-tabs.mjs";
import { watchRequests } from "../lib/refusal-lines.mjs";
import { anyNotSaved, holdText, notSavedMark, restoreHeldText } from "../lib/held-box.mjs";
import { assertNeverVisible, waitForFocused, waitForState, waitForValue } from "../lib/ui.mjs";

// A row's first box, as the cursor rule reads it (src/lib/focus-new-row.ts's FIRST_BOX).
const FIRST_BOX = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

/** The hold on the Selected user's Display name (the owner's answer 4 of 2026-11-29). It comes in
 *  with the flow's own user picked, Selected user open, and the Display name the step before it
 *  saved still in its box, reading Saved; it leaves the same way with nothing held. Nothing is
 *  written: the count of the user's PUTs is read after a read of the users through the API, issued
 *  once the screen has settled. */
async function heldDisplayNameIsNotSaved(page, shot, ctx, username) {
  const users = () => readJson(page, ctx, "/api/admin/users");
  const own = (await users()).find((u) => u.username === username);
  assert.ok(own, `the flow's user ${username} must be listed`);
  const before = own.displayName;
  const storedName = async () => (await users()).find((u) => u.id === own.id)?.displayName;

  const markName = `Display name for ${username}`;
  const box = page.getByLabel(markName, { exact: true });
  const saved = page.getByRole("status", { name: "Display name saved", exact: true });
  const badge = page.getByRole("tab", { name: /^Selected user/ }).getByText("Unsaved changes", { exact: true });
  const heading = page.getByRole("heading", { name: `${username} — ${before}`, exact: true });
  const held = { text: "D".repeat(201), markName, sentence: "Display name must be at most 200 characters." };
  await waitForValue(box, before);
  // The name was saved in this visit, so its box reads Saved: the mark a held box must lose.
  await waitForState(saved, "visible", "the Display name saved by the step before must read Saved");
  await assertNeverVisible(badge, "the Selected user tab must not be badged before anything is held", 500);

  // Every write of a user from this page is a PUT of the user's own path.
  const puts = watchRequests(page, "PUT", `/api/admin/users/${own.id}`, { exact: true });

  await holdText(page, box, held);
  await waitForState(saved, "hidden", "a held Display name must not read Saved");
  await waitForState(badge, "visible", "the Selected user tab must badge a Display name marked Not saved");
  // The card's heading and the list read the stored name, never the held text.
  await waitForState(heading, "visible", "the card's heading must still read the stored name");
  assert.equal(await storedName(), before, "a held Display name must not change what is stored");
  assert.equal(puts.count(), 0, "a Display name that is too long must send nothing");
  await shot("user-display-name-held-not-saved");

  await restoreHeldText(page, box, { markName, stored: before });
  await assertNeverVisible(badge, "Restore must take the Selected user tab's badge away", 500);
  await box.press("Tab");
  assert.equal(await storedName(), before, "Restore, and leaving the box after it, must not change the stored name");
  assert.equal(puts.count(), 0, "a held Display name, Restore and leaving the box must send nothing");
  puts.stop();
  await assertNeverVisible(anyNotSaved(page), "nothing may read Not saved once the Display name is restored", 500);
}

/** The hold on the Selected user's Title, and the pick question, cancelled then agreed. It comes
 *  in with the flow's own user picked and Selected user open, and leaves the same way with nothing
 *  held. Nothing is written: the count of the user's PUTs is read after a read of the users
 *  through the API, issued once the screen has settled. */
async function heldTitleAsksBeforeAnotherUser(page, shot, ctx, username) {
  const users = () => readJson(page, ctx, "/api/admin/users");
  const listed = await users();
  const own = listed.find((u) => u.username === username);
  const other = listed.find((u) => u.username === ctx.fixtures.adminUsername);
  assert.ok(own, `the flow's user ${username} must be listed`);
  assert.ok(other, "the fixture admin must be listed, as the other user to pick");
  const storedTitle = async () => (await users()).find((u) => u.id === own.id)?.title ?? "";
  const before = own.title ?? "";

  const markName = `Title for ${username}`;
  const title = page.getByLabel(markName, { exact: true });
  const notSaved = notSavedMark(page, markName);
  const badge = page.getByRole("tab", { name: /^Selected user/ }).getByText("Unsaved changes", { exact: true });
  const dialog = page.locator("dialog[open]");
  const rowButton = (name) => page.locator("#user-list").getByRole("button", { name, exact: true });
  const heading = (user) => page.getByRole("heading", { name: `${user.username} — ${user.displayName}`, exact: true });
  const held = { text: "T".repeat(201), markName, sentence: "Title must be at most 200 characters." };
  await waitForValue(title, before);
  await assertNeverVisible(badge, "the Selected user tab must not be badged before anything is held", 500);

  // Every write of a user from this page is a PUT of the user's own path.
  const puts = watchRequests(page, "PUT", `/api/admin/users/${own.id}`, { exact: true });

  // --- Held, and restored. ---
  await holdText(page, title, held);
  await waitForState(badge, "visible", "the Selected user tab must badge a Title marked Not saved");
  await assertNeverVisible(page.getByRole("status", { name: "Title saved", exact: true }), "a held box must not read Saved", 500);
  assert.equal(await storedTitle(), before, "a held Title must not change what is stored");
  assert.equal(puts.count(), 0, "a Title that is too long must send nothing");
  await shot("user-title-held-not-saved");
  await restoreHeldText(page, title, { markName, stored: before });
  await assertNeverVisible(badge, "Restore must take the Selected user tab's badge away", 500);

  // --- Held again: the SAME user picked again asks nothing and keeps the text. ---
  await holdText(page, title, held);
  await openRecordTab(page, "User list");
  await rowButton(username).click();
  await assertNeverVisible(dialog, "picking the user already shown must not ask", 500);
  await heading(own).waitFor({ state: "visible", timeout: 15000 });
  await waitForState(notSaved, "visible", "picking the user already shown must keep the Title marked Not saved");
  await waitForValue(title, held.text);

  // --- Another user picked: asked first. Cancel changes nothing. ---
  await openRecordTab(page, "User list");
  await rowButton(other.username).click();
  await waitForModal(page, "picking another user over a Title marked Not saved must ask first");
  assert.equal(await modalTitle(page), "Choose another user and discard them?");
  assert.equal(await modalBody(page), "Title has unsaved changes. Choose another user and discard them?");
  await shot("user-pick-ask");
  await answerModal(page, { confirm: false });
  await openRecordTab(page, "Selected user");
  await heading(own).waitFor({ state: "visible", timeout: 15000 });
  await waitForState(notSaved, "visible", "Cancel must leave the Title marked Not saved");
  await waitForValue(title, held.text);
  await waitForState(badge, "visible", "Cancel must leave the Selected user tab badged");

  // --- Asked again, and agreed: the other user shows, and nothing reads Not saved. ---
  await openRecordTab(page, "User list");
  await rowButton(other.username).click();
  await waitForModal(page, "picking another user again must ask again");
  await answerModal(page);
  await heading(other).waitFor({ state: "visible", timeout: 15000 });
  await assertNeverVisible(anyNotSaved(page), "the other user's card must show nothing marked Not saved", 500);
  await assertNeverVisible(badge, "the agreed pick must take the Selected user tab's badge away", 500);

  // --- Back to the flow's own user: nothing asks, and nothing is held. ---
  await openRecordTab(page, "User list");
  await rowButton(username).click();
  await assertNeverVisible(dialog, "picking a user with nothing held must not ask", 500);
  await heading(own).waitFor({ state: "visible", timeout: 15000 });
  await waitForValue(title, before);
  await assertNeverVisible(anyNotSaved(page), "back on the first user nothing may read Not saved", 500);
  assert.equal(await storedTitle(), before, "the questions and the picks must not change the stored Title");
  assert.equal(puts.count(), 0, "a held Title, a cancelled question and an agreed one must send nothing");
  puts.stop();
}

export async function run(page, shot, ctx) {
  const { fixtures } = ctx;
  const username = fixtures.peopleUsername;
  const roleName = fixtures.peopleRoleName;

  // --- 1. Add user takes the cursor to the form, and the new row reads the list's five columns. ---
  await page.goto(`${ctx.baseURL}/admin/users`);
  await page.getByRole("heading", { name: "Users", exact: true }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Add user", exact: true }).click();
  const usernameBox = page.getByPlaceholder("Username", { exact: true });
  await waitForFocused(usernameBox, "the Add user form's Username box");
  await usernameBox.fill(username);
  await page.getByPlaceholder("Display name", { exact: true }).fill("E2E Person");
  await page.getByPlaceholder("Password", { exact: true }).fill("e2e-people-pass-1");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  // Ruling 3, part B (the owner's answer of 2026-11-30): the new user opens in Selected user, with
  // the cursor in its first box. The list is then read from its own tab.
  await page.getByRole("heading", { name: `${username} — E2E Person`, exact: true }).waitFor({ state: "visible" });
  await waitForFocused(page.locator("#panel-selected").locator(FIRST_BOX).first(), "the new user's first box in Selected user");
  await openRecordTab(page, "User list");
  const row = page.getByRole("row").filter({ hasText: username });
  await row.waitFor({ state: "visible" });
  assert.equal((await row.getByRole("cell").allTextContents()).join("|"), `${username}|E2E Person|—|Yes|Not set`);
  assert.equal(await row.locator("input, select").count(), 0, "the list holds no box");
  await shot("users-list");

  // --- 2. The row opens Selected user. ---
  await row.getByRole("button", { name: username, exact: true }).click();
  await page.getByRole("heading", { name: `${username} — E2E Person`, exact: true }).waitFor({ state: "visible" });

  // --- 3. Display name refuses a blank in its panel, keeps it out of the store, and saves a name. ---
  const nameBox = page.getByLabel(`Display name for ${username}`, { exact: true });
  await nameBox.fill("  ");
  await nameBox.blur();
  await page.getByText("Display name cannot be blank.", { exact: true }).waitFor({ state: "visible" });
  await nameBox.fill("E2E Person Two");
  await nameBox.blur();
  await page.getByRole("heading", { name: `${username} — E2E Person Two`, exact: true }).waitFor({ state: "visible" });
  assert.equal(await page.getByText("Display name cannot be blank.", { exact: true }).count(), 0, "a landed save clears the refusal");

  // --- 3a. Display name keeps a text that is too long, as Title does. ---
  await heldDisplayNameIsNotSaved(page, shot, ctx, username);

  // --- 3b. Title keeps a text that is too long, and picking another user asks before it goes. ---
  await heldTitleAsksBeforeAnotherUser(page, shot, ctx, username);

  // --- 4. Set password stays open on a password under eight characters, then lands a longer one. ---
  // The page refuses the short one itself, in its own sentence (ruling 17); the dialog shows it as
  // it shows a refusal of the write. This flow does not watch for the request that is not sent.
  await page.getByRole("button", { name: "Set password", exact: true }).click();
  assert.equal(await modalTitle(page), `Set password for ${username}`);
  await fillPasswordModal(page, "short");
  const refusal = page.locator("dialog[open]").getByRole("alert");
  await refusal.waitFor({ state: "visible" });
  assert.equal(await refusal.textContent(), "Password must be at least 8 characters.");
  // The button that was clicked is closed while the dialog waits on its answer, so the cursor goes
  // back to the box.
  await waitForFocused(page.locator("dialog[open]").getByLabel("New password", { exact: true }), "Set password's box after a refusal");
  await shot("users-set-password");
  await fillPasswordModal(page, "e2e-people-pass-2");
  await page.locator("dialog[open]").waitFor({ state: "hidden" });

  // --- 5. Active saves on click and the list reads it. ---
  await page.getByLabel(`Active for ${username}`, { exact: true }).click();
  await openRecordTab(page, "User list");
  await row.getByRole("cell", { name: "No", exact: true }).waitFor({ state: "visible" });

  // --- 6. Add role takes the cursor to its row; a row opens Area permissions. ---
  await page.goto(`${ctx.baseURL}/admin/roles`);
  await page.getByRole("heading", { name: "Roles", exact: true }).waitFor({ state: "visible" });
  const deleteRole = page.getByRole("button", { name: "Delete unused role", exact: true });
  // The title follows the page's permission read, so it is waited on rather than read at once.
  await page.locator('button[title="Select a role first."]').waitFor({ state: "visible" });
  assert.equal(await deleteRole.isDisabled(), true, "Delete unused role waits for a role");
  await page.getByRole("button", { name: "Add role", exact: true }).click();
  const roleBox = page.getByPlaceholder("New role name", { exact: true });
  await waitForFocused(roleBox, "the Add role row's name box");
  await roleBox.fill(roleName);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  // Ruling 3, part B: the new role opens in Area permissions, the cursor in its first box.
  await page.getByRole("heading", { name: `${roleName} — permissions`, exact: true }).waitFor({ state: "visible" });
  await waitForFocused(page.locator("#panel-area").locator(FIRST_BOX).first(), "the new role's first box in Area permissions");
  await openRecordTab(page, "Roles");
  const roleRow = page.getByRole("row").filter({ hasText: roleName });
  await roleRow.waitFor({ state: "visible" });
  await roleRow.getByRole("button", { name: roleName, exact: true }).click();
  await page.getByRole("heading", { name: `${roleName} — permissions`, exact: true }).waitFor({ state: "visible" });

  // --- 7. A tick on each permission tab saves on its own, and both survive a reload of the role. ---
  // A tick shows once its PUT and the read after it land, so each waits on the box being checked.
  const viewOrders = page.getByLabel("orders view", { exact: true });
  await viewOrders.click();
  await page.locator('input[aria-label="orders view"]:checked').waitFor({ state: "visible" });
  await openRecordTab(page, "Special actions");
  await page.getByRole("heading", { name: `${roleName} — special actions`, exact: true }).waitFor({ state: "visible" });
  await page.getByLabel("manage users", { exact: true }).click();
  await page.locator('input[aria-label="manage users"]:checked').waitFor({ state: "visible" });
  await shot("roles-special-actions");
  await page.goto(`${ctx.baseURL}/admin/roles`);
  await roleRow.getByRole("button", { name: roleName, exact: true }).click();
  await page.getByRole("heading", { name: `${roleName} — permissions`, exact: true }).waitFor({ state: "visible" });
  assert.equal(await viewOrders.isChecked(), true, "the area tick was stored");
  await openRecordTab(page, "Special actions");
  assert.equal(await page.getByLabel("manage users", { exact: true }).isChecked(), true, "the special tick was stored");

  // --- 8. Delete unused role asks for a reason, a blank one held, and the row goes. ---
  await deleteRole.click();
  assert.equal(await modalTitle(page), `Delete role "${roleName}"?`);
  await page.locator("dialog[open]").getByRole("button", { name: "Continue", exact: true }).click();
  await page.locator("dialog[open]").getByRole("alert").waitFor({ state: "visible" });
  await answerModal(page, { reason: "people-admin flow" });
  await openRecordTab(page, "Roles");
  await roleRow.waitFor({ state: "hidden" });
}
