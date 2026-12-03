// Client-safe: the board's one text box with a limit, stated once (owner ruling 17 of the
// 2026-11-26 screen review; the sentence was approved on 2026-11-27,
// docs/execution/2026-11-26-ux-review/WORDING-TABLE.md row T18). The board's Save view checks the
// name through `textRefusal` (`text-entry.ts`) before it sends, and `NAME` in
// src/server/saved-views.ts reads the same `max`, so the sentence is true of what the server
// would refuse.
import type { TextBox } from "./text-entry";

/** The save panel's name box. It has no visible label; its placeholder reads `View name`, which
 *  is the sentence's subject. The schema trims before it measures (`z.string().trim().min(1)
 *  .max(80)`), so the box does too. */
export const VIEW_NAME: TextBox = { label: "View name", max: 80, trim: true };
