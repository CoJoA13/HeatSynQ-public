// The one permission notice (ruling 13 of the 2026-11-26 screen review; WORDING.md 2.3, approved
// 2026-11-27): what a page or section shows in place of content its viewer cannot see, decided by
// the gate alone (`permission-ui.ts`). While the permission read is out, `Loading…`; after it failed,
// `Your permissions could not be loaded: <the read's own error>` in the red refusal style; denied,
// the one denial sentence; allowed, nothing (the caller draws its content).
import { permissionsUnreadSentence, type Gate } from "@/lib/permission-ui";
import { NOTICE, TEXT_MUTED } from "@/lib/ui-classes";

export function PermissionNotice({ gate }: { gate: Gate }) {
  if (gate.allowed) return null;
  if (gate.unread?.kind === "pending") return <p className={TEXT_MUTED}>Loading…</p>;
  if (gate.unread?.kind === "failed") return <p role="alert" className={NOTICE.refusal}>{permissionsUnreadSentence(gate.unread.error)}</p>;
  return <p className={TEXT_MUTED}>{gate.title}</p>;
}
