// Client-safe, no React at run time: the live half of the hold (ruling 17, PR 7a). The decisions
// are src/lib/held-texts.ts, pure; this file holds the overlay a page's handlers read and write,
// the applier of a commit's decision, which needs no edit guard (`commitHeld`), and the wiring of a
// held box over the edit guard (src/lib/use-edit-guard.ts, `heldBoxes`), built on that applier. So
// each page states only what is its own: the box, where its stored value is, and its commit.
//
// A PAGE WITH NO EDIT GUARD (a pick list's inline box, an Inspections row, a draft map, the Users
// Title box) calls `typeHeld`, `commitHeld`, `restoreHeld` and the prunes below from its own
// handlers, and none of `heldBoxes`: everything under "THE WIRING" is about the guard's sessions.
//
// THE STORE. `makeHeldStore` is one mount's overlay, built once (`useHeldTexts`,
// src/lib/use-held-texts.ts). An event handler reads the LIVE overlay through `get()`, never the
// render's copy: a handler decides "is this box held" by what the handlers before it wrote. A
// render reads the same overlay as a snapshot (`useSyncExternalStore`). Every write goes through
// `set`, with an overlay one of held-texts.ts's transitions returned, and listeners hear only a
// change of identity, so a tab-through that changes nothing renders nothing.
//
// THE WIRING, for a box that commits through the edit guard (`heldBoxes`).
//
//  - A box that is NOT held types into the page's record and registers with the guard as it always
//    did. Its commit is asked whether the text fits. Too long: nothing is sent, the text goes into
//    the overlay, and the record's field is written back to the newest value the guard says the
//    box was given, the stored one. The commit answers `false`, so after a refused Enter the guard
//    keeps the session the box was entered with (see below).
//  - A HELD box types into the overlay, and its record holds the stored value. When it takes focus
//    it registers with the guard under its own key, as holding the STORED value, not the held text
//    it shows. Three things follow, each needed:
//      1. A payload lands whole under it. The guard keeps a focused field only while the RECORD's
//         value is not one the box was given; the record's value here is always one (at focus, by
//         a payload, or by the put-back above), so the record takes every payload's new stored
//         value, and the box goes on showing the overlay.
//      2. Restore, or a text typed back to the stored value, leaves the box showing a value the
//         guard knows it was given, so leaving the box then sends nothing.
//      3. After a release with the cursor still in the box, typing goes to the record again under
//         a keyed session, so a payload landing beside it keeps the keystrokes.
//    Registering a held box with a null key and its held text (the no-op test alone) gives the
//    first and loses the other two: its only snapshot is the held text, so a Restore followed by a
//    blur would PATCH the stored value, and typing after a release would be unprotected.
//  - The guard sends nothing for a text the box was given. A held box whose text is typed back to
//    the stored value is therefore never handed to the commit, and its release is decided here,
//    beside the guard's call (`typedBack`).
//  - Before each commit of a held box (a blur, or Enter) the box is registered again as holding
//    the stored value the page shows NOW. The guard's set of given values only grows within a
//    session, and a payload can change the stored value while a held box has the cursor: a text
//    that reads as an older stored value would be passed over as given, and stay held though it
//    fits. Entered again, the guard is asked about the present stored value alone.
//
// WHY A REFUSED ENTER ANSWERS `false`. The guard replaces the session before an Enter's commit
// runs, with one whose only snapshot is the text being sent, and puts the old session back only
// when the commit answers `false`. Left on the new session, the record's field (just written back
// to the stored value) would read as typed text, and the next payload would be kept OUT of that
// field: the record would hold a stale stored value under the held text.
//
// The stored value a handler compares against is the record as the render that drew the box holds
// it (`stored`). It is read in the handler, and nothing is set from it but the guard's registration.
//
// A KNOWN RESIDUAL, at `enterHeld`. A held box registers with the guard as holding `stored(key)`,
// the record as the last render holds it. A payload dispatched but not yet rendered when the box
// takes focus is therefore missing from the new session, and the record's value (that payload's)
// then reads to the guard as typed text: the NEXT payload is kept out of that one field, until the
// box's next commit registers it again. It takes two changes to the stored value from outside,
// inside one visit of a held box, the first landing in the gap between its dispatch and the
// render; what it leaves is a stale stored value under a held text, corrected at the next commit
// or payload after it. It is the edit guard's own documented residual (a payload whose updater
// commits after a focus change), reached from this side, and no reading of the render's copy can
// close it.
import type { FocusEvent } from "react";
import { isEnterCommit, type EnterKeyEvent } from "./enter-commit";
import {
  NONE_HELD, holdDecision, holding, isHeld, pruned, prunedUnder, prunedWhere, released, typedBack, typedInto,
  type HeldTexts, type HoldQuestion,
} from "./held-texts";
import type { TextBox } from "./text-entry";
import type { EditGuard } from "./use-edit-guard";

export type HeldStore = {
  /** The live overlay: for an event handler, and the render's snapshot. */
  get: () => HeldTexts;
  /** Replaces the overlay. Listeners hear a change of identity and nothing else. */
  set: (next: HeldTexts) => void;
  subscribe: (listener: () => void) => () => void;
};

export function makeHeldStore(): HeldStore {
  let held: HeldTexts = NONE_HELD;
  const listeners = new Set<() => void>();
  return {
    get: () => held,
    set: (next) => {
      if (next === held) return;
      held = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

// ---- what any page calls, with or without an edit guard ----

/**
 * A keystroke into box `key`. True when the box is held and the overlay took the text; false when
 * it is not, and the page then types where it always did:
 * `if (!typeHeld(store, key, text)) patchDraft({ … })`.
 */
export function typeHeld(store: HeldStore, key: string, text: string): boolean {
  const held = store.get();
  if (!isHeld(held, key)) return false;
  store.set(typedInto(held, key, text));
  return true;
}

/**
 * Restore: box `key`'s held text goes, and the box shows the record's stored value again. It is
 * handed the store and nothing else, so it cannot send: no save is in its reach. With the cursor
 * in the box (Restore's pointer-down keeps it there) the guard already holds the box as showing
 * its stored value, so leaving it afterwards sends nothing either.
 */
export function restoreHeld(store: HeldStore, key: string): void {
  store.set(released(store.get(), key));
}

/** Drops every entry whose box the page no longer draws (held-texts.ts, "an entry exists only
 *  while its mark is mounted"): by the keys that survive a payload, by a prefix (a row, a user or
 *  a list that is gone), or by the page's own test of a key. Each is a prune, never a reset. */
export function pruneHeld(store: HeldStore, surviving: Iterable<string>): void {
  store.set(pruned(store.get(), surviving));
}
export function pruneHeldUnder(store: HeldStore, prefix: string): void {
  store.set(prunedUnder(store.get(), prefix));
}
export function pruneHeldWhere(store: HeldStore, keep: (key: string) => boolean): void {
  store.set(prunedWhere(store.get(), keep));
}

/** What a page hands `commitHeld` beside the question: its own two writes, as plain callbacks. */
export type HoldActions<R> = {
  /** Writes the page's record back to the stored value. Called on a box's FIRST refusal only, and
   *  left out by a page whose typing never reaches its record (a local text, a draft map). */
  putBack?: () => void;
  /** The page's existing commit of the box, unedited: its own checks, its request, its rollback
   *  and its message. Its answer is `commitHeld`'s. */
  save: () => R;
};

/**
 * One commit (a blur, or Enter) of box `key`, decided by `holdDecision` and applied: the store is
 * written, and the page's two callbacks are called, as the decision says. No edit guard is needed
 * or touched.
 *
 * It answers `false` when the text was held and nothing was sent (what an edit guard's commit
 * answers for a box it put back, and what a focus record reads as "not saved"), `undefined` when a
 * held box was released with nothing to send, and otherwise whatever the page's commit answered.
 * `question.held` is read from the store here, as the handlers before this one left it.
 */
export function commitHeld<R>(
  store: HeldStore, key: string, question: Omit<HoldQuestion, "held">, actions: HoldActions<R>,
): R | false | undefined {
  const decision = holdDecision({ ...question, held: isHeld(store.get(), key) });
  if (decision.kind === "hold") {
    store.set(holding(store.get(), key, question.text));
    if (decision.putBack) actions.putBack?.();
    return false;
  }
  if (decision.kind === "release") { store.set(released(store.get(), key)); return undefined; }
  if (decision.kind === "release-and-save") store.set(released(store.get(), key));
  return actions.save();
}

// ---- the wiring over the edit guard ----

type Box = HTMLInputElement | HTMLTextAreaElement;
type BoxFocus = FocusEvent<Box>;

export type HeldBoxDeps<K extends string> = {
  guard: EditGuard;
  store: HeldStore;
  /** The box's sentence subject and limit, as its schema holds them (`trim` where it trims). */
  box: (key: K) => TextBox;
  /** The record's value for the box, as the render that drew the box holds it. */
  stored: (key: K) => string;
  /** The page's own registration of the box with the guard: `guard.onFocusField(key)`, or
   *  `guard.onFocusCell(collection, rowId, field)` for a cell of a keyed row. */
  focus: (key: K) => (e: BoxFocus) => void;
  /** Writes the record's field back to `stored` through the page's functional setter (its
   *  `patchDraft`, or a keyed row's updater). Called on a box's FIRST refusal only. */
  putBack: (key: K, stored: string) => void;
  /** The page's existing commit of this box, unedited: its own checks (a blank required box, a
   *  shape), its optimistic write, its queue, its request, its rollback read and its banner. It is
   *  handed what the guard hands a commit, the text and the newest value the box was given, and
   *  its answer goes back to the guard as it always did: `false` when it put the box back, a
   *  string when it shows other text than it was handed. */
  save: (key: K, text: string, atFocus: string) => void | false | string;
  /** The text as the page measures and sends it, for a box that is normalised by more than a trim
   *  before it is compared and sent (the customer's Invoice folder). `HoldQuestion.normalize`. */
  normalize?: (key: K) => ((text: string) => string) | undefined;
  /** Whether the page's own check refuses this text and answers ahead of the hold (PR 6's blank
   *  and shape checks). `HoldQuestion.pageRefuses`: the text then goes to `save`, which refuses it
   *  in its own words and puts the box back. */
  pageRefuses?: (key: K, text: string) => boolean;
};

export type HeldBoxes<K extends string> = {
  /** The box's `onFocus`. */
  onFocus: (key: K) => (e: BoxFocus) => void;
  /** The box's blur commit. */
  onBlur: (e: BoxFocus, key: K) => void;
  /** The box's Enter commit (an `<input>` only: a textarea takes none). */
  onEnter: (e: EnterKeyEvent & { currentTarget: { value: string } }, key: K) => void;
};

/** Registers held box `key` with the guard as holding the stored value the page shows now. The
 *  header's "A KNOWN RESIDUAL" is about the `stored(key)` read here. */
function enterHeld<K extends string>(deps: Pick<HeldBoxDeps<K>, "stored" | "focus">, key: K): void {
  // The guard's focus handlers read the event's `target.value` and nothing else.
  deps.focus(key)({ target: { value: deps.stored(key) } } as unknown as BoxFocus);
}

/**
 * A box's `onFocus`, by itself: `heldBoxes(...).onFocus` is this. A box that is not held registers
 * as the page registers it; a held one registers as holding its stored value. It reads the store,
 * the record and the guard's registration and nothing else, so a page whose save closes over a
 * ref can build it in its render (`onFocus={noteFocus("poNumber")}`) where it asks for the rest of
 * the wiring in its handlers.
 */
export function heldFocus<K extends string>(deps: Pick<HeldBoxDeps<K>, "store" | "stored" | "focus">): HeldBoxes<K>["onFocus"] {
  return (key) => (e) => {
    if (isHeld(deps.store.get(), key)) enterHeld(deps, key);
    else deps.focus(key)(e);
  };
}

export function heldBoxes<K extends string>(deps: HeldBoxDeps<K>): HeldBoxes<K> {
  const { guard, store } = deps;
  const options = (key: K) => ({ trim: deps.box(key).trim === true });
  /** The question for box `key` over `text`, less `held`, which each asker reads from the store. */
  const question = (key: K, text: string): Omit<HoldQuestion, "held"> => ({
    text, stored: deps.stored(key), box: deps.box(key), normalize: deps.normalize?.(key),
    pageRefuses: deps.pageRefuses?.(key, text) ?? false,
  });
  const backToStored = (key: K, text: string) => typedBack({ ...question(key, text), held: isHeld(store.get(), key) });

  /** The guard's commit for box `key`: `value` is the text as the page would send it, `atFocus`
   *  the newest value the guard says the box was given. */
  const commit = (key: K) => (value: string, atFocus: string): void | false | string =>
    commitHeld(store, key, question(key, value), {
      putBack: () => deps.putBack(key, atFocus),
      save: () => deps.save(key, value, atFocus),
    });

  return {
    onFocus: heldFocus(deps),

    onBlur: (e, key) => {
      // A held box is entered again first, so the guard's no-op test asks about the stored value as
      // it is now and nothing else: a payload may have changed it since the box took focus, and a
      // text that reads as an OLDER stored value is a change to save, not one to pass over.
      if (isHeld(store.get(), key)) enterHeld(deps, key);
      const back = backToStored(key, e.target.value);
      guard.onBlurSave(e, commit(key), options(key));
      if (back) store.set(released(store.get(), key));
    },

    onEnter: (e, key) => {
      if (!isEnterCommit(e)) return;
      if (isHeld(store.get(), key)) enterHeld(deps, key);
      const back = backToStored(key, e.currentTarget.value);
      guard.onEnterCommit(e, commit(key), options(key));
      if (back) store.set(released(store.get(), key));
    },
  };
}

// ---- what a held box carries ----

/**
 * The id of the sentence under box `key`, which the box names in `aria-describedby`. Namespaced
 * (`held-…`), and safe for any key: an id may hold no space (`aria-describedby` is a list of ids
 * split on spaces), and a row's key holds colons, so every character but a letter, a digit and a
 * hyphen is written as its code point between underscores. Two keys never share an id.
 */
export function heldSentenceId(key: string): string {
  return `held-${[...key].map((c) => (/[A-Za-z0-9-]/.test(c) ? c : `_${c.codePointAt(0)!.toString(16)}_`)).join("")}`;
}

/**
 * What a box carries while it is held: `aria-invalid`, and the sentence under it as its
 * description. `own` is what the page already says of the box for a reason of its own (a refusal
 * that marks the box, a hint it is described by): hand it here and spread the answer, never set
 * the two attributes beside the spread, where the later one would silently win. The box is
 * invalid when either says so, and is described by the page's ids and then the held sentence's.
 * Nothing for a box that is not held and has nothing of its own.
 */
export function heldBoxAttributes(
  held: HeldTexts, key: string, own: { invalid?: boolean; describedBy?: string } = {},
): { "aria-invalid"?: true; "aria-describedby"?: string } {
  const isHeldNow = isHeld(held, key);
  const describedBy = [own.describedBy, isHeldNow ? heldSentenceId(key) : undefined].filter(Boolean).join(" ");
  return {
    ...(own.invalid || isHeldNow ? { "aria-invalid": true as const } : {}),
    ...(describedBy !== "" ? { "aria-describedby": describedBy } : {}),
  };
}
