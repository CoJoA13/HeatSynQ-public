// A self-saving text box that keeps a text that is too long (owner ruling 17, "the hold";
// src/lib/held-texts.ts, src/components/HeldMark.tsx): nothing is sent, the text stays in the box,
// and under the box are its sentence, a Not saved mark and a Restore control. These are the checks
// a flow makes of such a box, whatever page draws it. The mark and Restore are named for the box
// (`markName`, the name the page gives them: the box's own accessible name, or its row's place and
// label where the box has no name of its own), and the sentence is found through the id the box
// itself names as its description, so a box with no accessible name is checked the same way.
//
// Nothing here says that no request was sent: a flow arms its own request watcher before it types,
// on the method and path of that box's save, and reads the count after a read of the record through
// the API. Swept suite source: no routing, no raw requests, assertions through node:assert.
import assert from "node:assert/strict";
import { assertNeverVisible, waitForValue } from "./ui.mjs";

/** The sentence under a held box, found through the id the box itself names. */
export async function heldSentenceUnder(box) {
  const id = await box.getAttribute("aria-describedby");
  assert.match(String(id), /^held-/, "a held box must name its sentence");
  return box.page().locator(`[id="${id}"]`);
}

/** The Not saved mark of the box whose mark is named `markName`. */
export const notSavedMark = (page, markName) => page.getByRole("alert", { name: `${markName} not saved`, exact: true });

/** Every Not saved mark on the page, for "nothing reads Not saved". */
export const anyNotSaved = (page) => page.getByText("Not saved", { exact: true });

/** Types `text` into `box`, leaves it by Tab, and checks that the box is held: its mark, its
 *  sentence word for word, that it is marked invalid, and that it still shows the text. */
export async function holdText(page, box, { text, markName, sentence }) {
  await box.fill(text);
  await box.press("Tab");
  await notSavedMark(page, markName).waitFor({ state: "visible" });
  assert.equal((await (await heldSentenceUnder(box)).innerText()).trim(), sentence);
  assert.equal(await box.getAttribute("aria-invalid"), "true", "a held box must be marked invalid");
  await waitForValue(box, text);
}

/** Presses the box's Restore and checks that the box shows `stored` again with nothing of the
 *  hold left on it. */
export async function restoreHeldText(page, box, { markName, stored }) {
  await page.getByRole("button", { name: `Restore ${markName}`, exact: true }).click();
  await waitForValue(box, stored);
  await assertNeverVisible(notSavedMark(page, markName), "Restore must clear the Not saved mark", 500);
  assert.equal(await box.getAttribute("aria-invalid"), null, "a restored box is no longer marked invalid");
  assert.equal(await box.getAttribute("aria-describedby"), null, "a restored box names no sentence");
}
