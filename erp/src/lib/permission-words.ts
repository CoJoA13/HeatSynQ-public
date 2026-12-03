// The one sentence for a missing permission (ruling 13 of the 2026-11-26 screen review; the wording
// the owner approved on 2026-11-27, WORDING.md section 2.2): the permission named in the Roles page's
// own words. An area permission is its area and action as that page's Area permissions table shows
// them (`Orders` and `view`); a special action is its key with the underscores spaced, as the Special
// actions tab shows it (`void shipper`), in quotes. Client-safe and import-free but for the key lists:
// the screens' `gate()` and `gateDo()` (`permission-ui.ts`) and the server's `mustCan` and `mustDo`
// (`src/server/permissions.ts`) read it, so a closed control's title and the server's refusal are one
// sentence (ruling 1).
import { AREAS, type Area } from "./permission-constants";

/** A special action's name as the Roles page shows it: the key with its underscores spaced. */
export const specialActionName = (action: string): string => action.replaceAll("_", " ");

/** An area as the Roles page's Area permissions table shows it: `orders` → `Orders`. */
export const areaWord = (area: string): string => area.charAt(0).toUpperCase() + area.slice(1);

type Named = { kind: "area"; words: string } | { kind: "special"; words: string };

/** One permission key (`orders.view`, or `action.void_shipper` / the bare `void_shipper`), named. */
function named(key: string): Named {
  const special = key.startsWith("action.") ? key.slice("action.".length) : null;
  const dot = key.indexOf(".");
  if (special === null && dot > 0 && (AREAS as readonly string[]).includes(key.slice(0, dot))) {
    return { kind: "area", words: `${areaWord(key.slice(0, dot) as Area)} ${key.slice(dot + 1)}` };
  }
  return { kind: "special", words: `"${specialActionName(special ?? key)}"` };
}

/** The permission or permissions `keys` name, after "the": `the Orders view permission`, `the Parts
 *  view and Processes view permissions`, `the Orders view or Quotes view permission`, `the "void
 *  shipper" special action`. `either` joins with "or" (one of them is enough), else "and" (all are
 *  needed). Keys of the two kinds are not mixed in one phrase. */
export function permissionPhrase(keys: readonly string[], either = false): string {
  if (keys.length === 0) throw new Error("permissionPhrase needs a key");
  const all = keys.map(named);
  const kind = all[0].kind;
  if (all.some((n) => n.kind !== kind)) throw new Error("permissionPhrase does not mix area permissions and special actions");
  const words = all.map((n) => n.words);
  const joined = words.length === 1 ? words[0]
    : `${words.slice(0, -1).join(", ")} ${either ? "or" : "and"} ${words[words.length - 1]}`;
  const noun = kind === "area" ? "permission" : "special action";
  const plural = words.length > 1 && !either ? `${noun === "permission" ? "permissions" : "special actions"}` : noun;
  return `the ${joined} ${plural}`;
}

/** The denial sentence: `Requires the Receivables view permission.`, `Requires the "void shipper"
 *  special action.`, `Requires the Parts view and Processes view permissions.` */
export function denialSentence(keys: readonly string[] | string, either = false): string {
  return `Requires ${permissionPhrase(typeof keys === "string" ? [keys] : keys, either)}.`;
}
