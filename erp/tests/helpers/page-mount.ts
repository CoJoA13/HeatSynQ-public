// A page mounted under plain node, for the suites that must run a page's OWN handlers and effects
// over its own state (ruling 17, PR 7c, Task 2: tests/user-held-boxes.test.tsx,
// tests/step-code-held-boxes.test.tsx, tests/surcharge-held-boxes.test.tsx and
// tests/part-field-held-boxes.test.tsx).
//
// vitest runs in node with no DOM, and the repo has no DOM library. `renderToStaticMarkup` runs a
// component once: no effect, no handler, no second render. So the suites before this one either
// lifted a page's functions from its source and ran them over a hand-built scope
// (tests/helpers/source-lift.ts), or replaced a few `useState` slots by their place
// (tests/pick-list-held-boxes.test.tsx). Both hand a page pieces of its own state. This helper
// hands it none: it is a small hook runtime and a tree walker. A suite mocks `react` so the hooks
// below answer while a mount is rendering (`hooksOver`), mounts the page's element (`mountPage`),
// reads the host tree it drew (`all`), calls the handlers the page put on its own elements, and
// renders again (`flush`).
//
// WHAT IT KEEPS OF REACT, because the pages rest on it:
//  - A component's state, refs, memos and ids live as long as the component is drawn at the same
//    place with the same type and key, and are thrown away when it is not (a `key` that changes is
//    another mount).
//  - A state setter queues its update; the component reads it at its next render. An updater
//    function is run then, over the state as the updates before it left it.
//  - Effects run after the whole tree has rendered, children before parents: every cleanup of an
//    effect that runs again first, then the effects. An effect runs on the mount, when one of its
//    dependencies changed, or after every render when it has no dependency list. A component that
//    is no longer drawn has its cleanups run, and its setters do nothing from then on.
//  - `useSyncExternalStore` reads its snapshot at render and asks for another render when the
//    store says it changed.
//
// WHAT IT DOES NOT KEEP, so no suite may rest on it:
//  - Nothing renders by itself. A handler's updates wait for `flush()`, where React renders at
//    the end of a click or a keystroke, and before its next one. A suite that calls two handlers
//    with no flush between them is running a sequence React would have rendered in the middle
//    of, and says so where it does that on purpose (reading a store before any effect has run).
//  - Every component renders again on every flush: there is no bail-out for unchanged props or
//    state. A component that is correct under React is correct here; one that counts renders is
//    not this helper's to test.
//  - No DOM. A host element (`input`, `button`) is a record of its type, props and children, with
//    a stand-in object in its `ref` (`element`) that holds the drawn `value` and answers `focus()`.
//    Nothing is laid out, nothing bubbles, and no event is dispatched: a suite calls a prop.
//  - No Suspense, no context value but a context's default, no transitions, no error boundaries.
//
// Not named `*.test.ts`, so it is type-checked and linted but vitest never runs it as a suite.

type Deps = readonly unknown[] | undefined;
type Cleanup = (() => void) | undefined;
type StateHook = { kind: "state"; state: unknown; queue: unknown[]; set: (action: unknown) => void };
type RefHook = { kind: "ref"; ref: { current: unknown } };
type MemoHook = { kind: "memo"; value: unknown; deps: Deps };
type EffectHook = { kind: "effect"; fn: () => unknown; deps: Deps; cleanup: Cleanup; pending: boolean };
type IdHook = { kind: "id"; id: string };
type StoreHook = { kind: "store"; get: () => unknown; value: unknown };
type Hook = StateHook | RefHook | MemoHook | EffectHook | IdHook | StoreHook;
type Fiber = { path: string; type: unknown; hooks: Hook[]; at: number; live: boolean; pass: number };

/** What stands in a host element's `ref`: the value it was last drawn with, and `focus()`. */
export type Stub = {
  tagName: string; value: unknown; checked: unknown; offsetParent: object | null;
  focus(): void; blur(): void; scrollIntoView(): void; querySelector(): null;
};
/** One host element the page drew: its tag, the props the page gave it, and what it holds. */
export type Host = { type: string; props: Record<string, unknown>; children: (Host | string)[]; element: Stub };

type Runtime = {
  root: unknown; fibers: Map<string, Fiber>; stubs: Map<string, Stub>; current: Fiber | null;
  dirty: boolean; pass: number; done: Fiber[]; tree: (Host | string)[]; ids: number;
  document: { activeElement: Stub | null };
};
let rt: Runtime | null = null;

const sameDeps = (a: Deps, b: Deps): boolean =>
  a !== undefined && b !== undefined && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));

function slot<H extends Hook>(make: (fiber: Fiber) => H): H {
  const fiber = rt!.current!;
  const at = fiber.at++;
  return (fiber.hooks[at] ??= make(fiber)) as H;
}

function stateHook(initial: unknown): [unknown, (action: unknown) => void] {
  const hook = slot<StateHook>((fiber) => {
    const made: StateHook = {
      kind: "state", queue: [],
      state: typeof initial === "function" ? (initial as () => unknown)() : initial,
      set: (action) => {
        if (!fiber.live || rt === null) return;
        made.queue.push(action);
        rt.dirty = true;
      },
    };
    return made;
  });
  for (const action of hook.queue.splice(0)) {
    hook.state = typeof action === "function" ? (action as (before: unknown) => unknown)(hook.state) : action;
  }
  return [hook.state, hook.set];
}

function reducerHook(reducer: (state: unknown, action: unknown) => unknown, initial: unknown): [unknown, (action: unknown) => void] {
  const [state, set] = stateHook(initial);
  const dispatch = callbackHook((action: unknown) => set((before: unknown) => reducer(before, action)), [set, reducer]);
  return [state, dispatch as (action: unknown) => void];
}

function refHook(initial: unknown): { current: unknown } {
  return slot<RefHook>(() => ({ kind: "ref", ref: { current: initial } })).ref;
}

function memoHook<T>(make: () => T, deps: Deps): T {
  const hook = slot<MemoHook>(() => ({ kind: "memo", value: make(), deps }));
  if (!sameDeps(hook.deps, deps)) { hook.value = make(); hook.deps = deps; }
  return hook.value as T;
}
function callbackHook<T>(fn: T, deps: Deps): T {
  return memoHook(() => fn, deps);
}

function effectHook(fn: () => unknown, deps?: Deps): void {
  let made = false;
  const hook = slot<EffectHook>(() => { made = true; return { kind: "effect", fn, deps, cleanup: undefined, pending: true }; });
  if (made || sameDeps(hook.deps, deps)) return;
  hook.fn = fn; hook.deps = deps; hook.pending = true;
}

function idHook(): string {
  return slot<IdHook>(() => ({ kind: "id", id: `:m${rt!.ids++}:` })).id;
}

function storeHook(subscribe: (listener: () => void) => () => void, getSnapshot: () => unknown): unknown {
  const hook = slot<StoreHook>(() => ({ kind: "store", get: getSnapshot, value: undefined }));
  hook.get = getSnapshot;
  hook.value = getSnapshot();
  const fiber = rt!.current!;
  effectHook(() => {
    const changed = () => { if (fiber.live && rt !== null && !Object.is(hook.get(), hook.value)) rt.dirty = true; };
    const unsubscribe = subscribe(changed);
    changed();
    return unsubscribe;
  }, [subscribe]);
  return hook.value;
}

function handleHook(ref: unknown, create: () => unknown, deps?: Deps): void {
  effectHook(() => {
    if (typeof ref === "function") (ref as (value: unknown) => void)(create());
    else if (ref !== null && typeof ref === "object") (ref as { current: unknown }).current = create();
  }, deps);
}

/** The hooks a suite's mock of `react` answers with: this runtime's while a mount is rendering a
 *  component, React's own at any other time (a static render elsewhere in the same file). */
export function hooksOver(real: typeof import("react")): Record<string, unknown> {
  const mine = { useState: stateHook, useReducer: reducerHook, useRef: refHook, useMemo: memoHook, useCallback: callbackHook, useEffect: effectHook, useLayoutEffect: effectHook, useId: idHook, useSyncExternalStore: storeHook, useImperativeHandle: handleHook };
  return Object.fromEntries(Object.entries(mine).map(([name, hook]) => [name, (...args: unknown[]) =>
    (rt !== null && rt.current !== null
      ? (hook as (...a: unknown[]) => unknown)(...args)
      : (real as unknown as Record<string, (...a: unknown[]) => unknown>)[name](...args))]));
}

// ---- the walker ----

type ElementLike = { $$typeof?: symbol; type?: unknown; key?: string | null; props?: Record<string, unknown> };
const FRAGMENT = Symbol.for("react.fragment");
const SUSPENSE = Symbol.for("react.suspense");
const MEMO = Symbol.for("react.memo");
const FORWARD_REF = Symbol.for("react.forward_ref");
const CONTEXT = Symbol.for("react.context");

function stubAt(path: string, tagName: string): Stub {
  const r = rt!;
  let stub = r.stubs.get(path);
  if (!stub) {
    const made: Stub = {
      tagName: tagName.toUpperCase(), value: undefined, checked: undefined, offsetParent: {},
      focus: () => { r.document.activeElement = made; },
      blur: () => { if (r.document.activeElement === made) r.document.activeElement = null; },
      scrollIntoView: () => {}, querySelector: () => null,
    };
    stub = made;
    r.stubs.set(path, stub);
  }
  return stub;
}

function fiberAt(path: string, type: unknown): Fiber {
  const r = rt!;
  let fiber = r.fibers.get(path);
  if (fiber && fiber.type !== type) { unmount(fiber); fiber = undefined; }
  if (!fiber) { fiber = { path, type, hooks: [], at: 0, live: true, pass: 0 }; r.fibers.set(path, fiber); }
  fiber.pass = r.pass;
  return fiber;
}

function unmount(fiber: Fiber): void {
  fiber.live = false;
  for (const hook of fiber.hooks) if (hook.kind === "effect") { hook.cleanup?.(); hook.cleanup = undefined; }
  if (rt!.fibers.get(fiber.path) === fiber) rt!.fibers.delete(fiber.path);
}

function component(type: (props: Record<string, unknown>, ref?: unknown) => unknown, identity: unknown, el: ElementLike, path: string, out: (Host | string)[]): void {
  const r = rt!;
  const name = (type as { displayName?: string }).displayName ?? type.name ?? "component";
  const fiber = fiberAt(`${path}/<${name}>`, identity);
  fiber.at = 0;
  const outer = r.current;
  r.current = fiber;
  let drawn: unknown;
  try { drawn = type(el.props ?? {}, el.props?.ref); } finally { r.current = outer; }
  walk(drawn, fiber.path, out);
  r.done.push(fiber);
}

function walk(node: unknown, path: string, out: (Host | string)[]): void {
  if (node === null || node === undefined || typeof node === "boolean") return;
  if (typeof node === "string" || typeof node === "number") { out.push(String(node)); return; }
  if (Array.isArray(node)) {
    node.forEach((child, index) => {
      const key = (child as ElementLike | null)?.key;
      walk(child, `${path}.${key === null || key === undefined ? index : `k:${key}`}`, out);
    });
    return;
  }
  const el = node as ElementLike;
  const here = el.key === null || el.key === undefined || path.endsWith(`.k:${el.key}`) ? path : `${path}#${el.key}`;
  const { type } = el;
  const props = el.props ?? {};
  if (typeof type === "string") {
    const host: Host = { type, props, children: [], element: stubAt(`${here}/${type}`, type) };
    if ("value" in props) host.element.value = props.value;
    if ("checked" in props) host.element.checked = props.checked;
    const ref = props.ref;
    if (typeof ref === "function") (ref as (value: unknown) => void)(host.element);
    else if (ref !== null && typeof ref === "object") (ref as { current: unknown }).current = host.element;
    walk(props.children, `${here}/${type}`, host.children);
    out.push(host);
    return;
  }
  if (type === FRAGMENT || type === SUSPENSE) { walk(props.children, `${here}/~`, out); return; }
  if (typeof type === "function") { component(type as (props: Record<string, unknown>) => unknown, type, el, here, out); return; }
  const exotic = type as { $$typeof?: symbol; type?: unknown; render?: unknown } | null;
  if (exotic?.$$typeof === MEMO && typeof exotic.type === "function") {
    component(exotic.type as (props: Record<string, unknown>) => unknown, type, el, here, out); return;
  }
  if (exotic?.$$typeof === FORWARD_REF && typeof exotic.render === "function") {
    component(exotic.render as (props: Record<string, unknown>, ref?: unknown) => unknown, type, el, here, out); return;
  }
  if (exotic?.$$typeof === CONTEXT) { walk(props.children, `${here}/~`, out); return; }
  throw new Error(`page-mount: an element type this helper does not draw (${String(exotic?.$$typeof ?? type)})`);
}

function renderOnce(): void {
  const r = rt!;
  r.pass += 1;
  r.done = [];
  const tree: (Host | string)[] = [];
  walk(r.root, "root", tree);
  r.tree = tree;
  // A component that was not drawn this time is gone: its children's cleanups before its own.
  for (const fiber of [...r.fibers.values()].reverse()) if (fiber.pass !== r.pass) unmount(fiber);
  const pending = r.done.flatMap((fiber) => fiber.hooks.filter((hook): hook is EffectHook => hook.kind === "effect" && hook.pending));
  for (const hook of pending) { hook.cleanup?.(); hook.cleanup = undefined; }
  for (const hook of pending) {
    hook.pending = false;
    const answer = hook.fn();
    hook.cleanup = typeof answer === "function" ? answer as () => void : undefined;
  }
}

export type Mounted = {
  /** Renders again while anything asked for it: every queued state update, every store change. */
  flush(): void;
  /** Every host element the last render drew that `test` accepts, in the order drawn. */
  all(test: (host: Host) => boolean): Host[];
  /** The stand-in `document`: the suite sets `activeElement` as a browser would. */
  document: { activeElement: Stub | null };
  /** Every component's cleanups, and the end of this mount. */
  unmount(): void;
};

const BROWSER = ["window", "document", "requestAnimationFrame", "cancelAnimationFrame"] as const;

/** Mounts `element` (a page's `<Page />`) and renders it until nothing asks for another render.
 *  One mount at a time. For as long as it is mounted the page finds the few browser globals its
 *  effects and handlers read: a `window` with a location (`pathname`) and a history that takes
 *  `replaceState`, a `document` with an `activeElement`, and `requestAnimationFrame` as a timer.
 *  They are put back as they were on `unmount`. */
export function mountPage(element: unknown, { pathname }: { pathname: string }): Mounted {
  if (rt !== null) throw new Error("page-mount: unmount the last page first");
  const nothing = () => {};
  const r: Runtime = {
    root: element, fibers: new Map(), stubs: new Map(), current: null, dirty: true, pass: 0, done: [], tree: [], ids: 0,
    document: { activeElement: null },
  };
  const before = BROWSER.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  const browser: Record<(typeof BROWSER)[number], unknown> = {
    window: {
      location: { pathname, search: "", hash: "" }, history: { state: null, replaceState: nothing },
      addEventListener: nothing, removeEventListener: nothing, innerHeight: 800,
    },
    document: Object.assign(r.document, { getElementById: () => null, addEventListener: nothing, removeEventListener: nothing }),
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
    cancelAnimationFrame: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  };
  for (const name of BROWSER) Object.defineProperty(globalThis, name, { value: browser[name], configurable: true, writable: true });
  rt = r;
  const flush = () => {
    if (rt !== r) return;
    for (let rounds = 0; r.dirty; rounds += 1) {
      if (rounds > 50) throw new Error("page-mount: the page asks for another render without end");
      r.dirty = false;
      renderOnce();
    }
  };
  flush();
  const collect = (nodes: (Host | string)[], test: (host: Host) => boolean): Host[] => nodes.flatMap((node) =>
    (typeof node === "string" ? [] : [...(test(node) ? [node] : []), ...collect(node.children, test)]));
  return {
    flush,
    all: (test) => collect(r.tree, test),
    document: r.document,
    unmount: () => {
      if (rt !== r) return;
      for (const fiber of [...r.fibers.values()].reverse()) unmount(fiber);
      rt = null;
      for (const [name, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete (globalThis as Record<string, unknown>)[name];
      }
    },
  };
}

/** Everything a host element holds as text, in the order drawn. */
export function textOf(node: Host | string): string {
  return typeof node === "string" ? node : node.children.map(textOf).join("");
}

/** The page's own events on one host element, each followed by the render React would run before
 *  the next event. `find` is asked anew for every event: a render hands an element new props, and
 *  a handler is the one the LAST render built. `raw` is the same events with no render after, for
 *  the cases that must read what a handler left before any effect has run. */
export function userOf(m: Mounted, find: () => Host) {
  const event = (host: Host, more: Record<string, unknown> = {}) => ({ target: host.element, currentTarget: host.element, ...more });
  const call = (host: Host, handler: string, e: unknown): unknown => {
    const fn = host.props[handler];
    if (typeof fn !== "function") throw new Error(`page-mount: this <${host.type}> has no ${handler}`);
    return (fn as (e: unknown) => unknown)(e);
  };
  const raw = {
    focus: () => { const host = find(); host.element.focus(); return call(host, "onFocus", event(host)); },
    type: (text: string) => { const host = find(); host.element.value = text; return call(host, "onChange", event(host)); },
    blur: () => { const host = find(); const e = event(host); host.element.blur(); return call(host, "onBlur", e); },
    key: (key: string) => { const host = find(); return call(host, "onKeyDown", event(host, { key, preventDefault: () => {}, nativeEvent: {} })); },
    click: () => { const host = find(); return call(host, "onClick", event(host, { preventDefault: () => {} })); },
    change: (more: Record<string, unknown>) => { const host = find(); Object.assign(host.element, more); return call(host, "onChange", event(host)); },
  };
  const then = <A extends unknown[]>(act: (...args: A) => unknown) => (...args: A): unknown => { const answer = act(...args); m.flush(); return answer; };
  return {
    host: find,
    /** What the box shows: the `value` the last render drew it with. */
    shown: () => find().props.value,
    focus: then(raw.focus), type: then(raw.type), blur: then(raw.blur), key: then(raw.key), click: then(raw.click), change: then(raw.change),
    raw,
  };
}

/** One turn of the event loop, then a render: every promise a handler was waiting on has been
 *  answered, and the page has drawn what the answers left. Repeated, since an answer's own
 *  continuation may wait on another. */
export async function settle(m: Mounted, turns = 4): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    m.flush();
  }
}

/** What a mounted page shows, read from the host tree of its last render: the pieces the hold's
 *  suites ask about on every page. */
export function screenOf(m: Mounted) {
  const texts = (test: (host: Host) => boolean) => m.all(test).map(textOf);
  const className = (host: Host) => String(host.props.className ?? "");
  return {
    /** The sentences drawn under held boxes, in the order drawn (`HeldSentence`). */
    sentences: () => texts((host) => host.type === "p" && String(host.props.id ?? "").startsWith("held-")),
    /** The Not saved marks drawn, by the name each is an alert for. */
    marks: () => m.all((host) => host.props.role === "alert" && textOf(host) === "Not saved").map((host) => host.props["aria-label"]),
    /** The Saved marks drawn, by the name each is a status for. */
    saved: () => m.all((host) => host.props.role === "status" && textOf(host) === "Saved").map((host) => host.props["aria-label"]),
    /** The Restore control named `Restore <name>`. */
    restore: (name: string) => userOf(m, () => m.all((host) => host.type === "button" && host.props["aria-label"] === `Restore ${name}`)[0]),
    /** The page's own line: its red notice above the tabs. */
    banner: () => texts((host) => host.type === "p" && className(host).includes("bg-red-50")),
    /** A panel's message (`PanelMessage`). */
    panelMessages: () => texts((host) => host.type === "p" && host.props.role === "alert"),
    /** A tab's whole text: its label, then `Unsaved changes` while it is badged. */
    tab: (label: string) => textOf(m.all((host) => host.props.role === "tab" && textOf(host).startsWith(label))[0]),
    /** The label of the tab that is shown. */
    shownTab: () => textOf(m.all((host) => host.props.role === "tab" && host.props["aria-selected"] === true)[0]).replace("Unsaved changes", ""),
    /** A tab, to click. */
    tabButton: (label: string) => userOf(m, () => m.all((host) => host.props.role === "tab" && textOf(host).startsWith(label))[0]),
    /** The `index`th host that `test` accepts, with the page's events on it. */
    control: (test: (host: Host) => boolean, index = 0) => userOf(m, () => m.all(test)[index]),
  };
}

/** A request, or any other promise, the case answers by hand. */
export function deferred<T = unknown>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void; let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
