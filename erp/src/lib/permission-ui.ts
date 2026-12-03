// Pure functions over the flat permission-key array /api/auth/me returns. Client-safe:
// no server imports (importing src/server/** would drag Prisma into the browser bundle).
import type { SpecialAction } from "./permission-constants";
import { denialSentence } from "./permission-words";

/** A permission read that failed, carrying the read's own error. Deliberately not an array: an
 *  empty list after a failure would read as an account with no grants, and every `.includes` or
 *  copy of it would turn the failure into a denial (`usePermissions`' header). */
export type PermissionsFailed = { readonly failedRead: string };

/** What a page holds of the signed-in user's permissions: `undefined` while the read is out, the
 *  keys once it lands, or the failure. */
export type HeldPermissions = readonly string[] | undefined | PermissionsFailed;

/** The keys a read that landed holds; none while it is out or after it failed. */
export function heldKeys(held: HeldPermissions): readonly string[] {
  return held === undefined || !Array.isArray(held) ? [] : held;
}

/** Whether `held` is a failed read. */
export function permissionsFailed(held: HeldPermissions): held is PermissionsFailed {
  return held !== undefined && !Array.isArray(held);
}

/** A closed control's tooltip while the permission read is out, and after it failed (ruling 13, the
 *  owner's answer of 2026-11-30). */
export const PERMISSIONS_LOADING = "Loading…";
export const PERMISSIONS_UNREAD = "Your permissions could not be loaded.";

/** The notice's sentence for a failed permission read (WORDING.md 2.3, approved 2026-11-27), the
 *  read's own error after the colon. */
export function permissionsUnreadSentence(error: string): string {
  return `Your permissions could not be loaded: ${error}`;
}

/** Why a gate is closed before any permission was read: the read is out, or it failed with this
 *  error. Absent on a gate a landed read decided, open or closed. */
export type GateUnread = { kind: "pending" } | { kind: "failed"; error: string };

export type Gate = { allowed: boolean; disabled: boolean; title: string | undefined; unread?: GateUnread };

// A closed gate's title is the one denial sentence (ruling 13), the server's refusal too. Before the
// read lands it is `Loading…`, and after a failed read `Your permissions could not be loaded.`, with
// `unread` saying which, so a notice can draw the approved three states from the gate alone.
function decide(held: HeldPermissions, key: string): Gate {
  if (held === undefined) return { allowed: false, disabled: true, title: PERMISSIONS_LOADING, unread: { kind: "pending" } };
  if (permissionsFailed(held)) {
    return { allowed: false, disabled: true, title: PERMISSIONS_UNREAD, unread: { kind: "failed", error: held.failedRead } };
  }
  const allowed = held.includes(key);
  return { allowed, disabled: !allowed, title: allowed ? undefined : denialSentence(key) };
}

/** Gate a control on an area permission, e.g. gate(me.permissions, "customers.delete"). */
export function gate(held: HeldPermissions, key: string): Gate {
  return decide(held, key);
}

/** Gate on a named special action. /api/auth/me keys these as `action.<name>`; the title names the
 *  action the way the Roles screen does (`Requires the "void shipper" special action.`). */
export function gateDo(held: HeldPermissions, special: SpecialAction): Gate {
  return decide(held, `action.${special}`);
}

/** Whether the permission read is still out: no array has landed and no error has been reported
 *  (`usePermissions`, src/lib/use-permissions.ts). `gate()` reads that beat as no grants, so a
 *  page that would rather not render its controls in it asks this first. A failed read is not
 *  pending, so a page that waits on this answer does not wait for good after a failure: the saved
 *  shipment page then renders, and its banner can show the error (#483). */
export function permissionsPending(held: HeldPermissions, error: string | null): boolean {
  return held === undefined && error === null;
}
