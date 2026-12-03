"use client";
// The React half of the hold (ruling 17, PR 7a): one mount's overlay of held texts, built once,
// and the render's snapshot of it. The store and the wiring over the edit guard are
// src/lib/held-boxes.ts, which stays free of React at run time so its suite needs no DOM (the
// use-edit-guard.ts / unsaved-guard.ts split); the decisions are src/lib/held-texts.ts.
import { useState, useSyncExternalStore } from "react";
import { makeHeldStore, type HeldStore } from "./held-boxes";
import type { HeldTexts } from "./held-texts";

export type HeldTextsState = {
  /** The live overlay, for the page's event handlers (`heldBoxes`). */
  store: HeldStore;
  /** The overlay as this render sees it: what each box shows, and which are marked. */
  held: HeldTexts;
};

export function useHeldTexts(): HeldTextsState {
  // Built once by the lazy initializer, never set (the `useEditGuard` reasoning): a store built per
  // render would start empty on every render and forget every held text.
  const [store] = useState(makeHeldStore);
  const held = useSyncExternalStore(store.subscribe, store.get, store.get);
  return { store, held };
}
