// The one permission notice (ruling 13; WORDING.md 2.3): its three states and its silence when allowed.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PermissionNotice } from "@/components/PermissionNotice";
import { gate } from "@/lib/permission-ui";

const html = (g: Parameters<typeof PermissionNotice>[0]["gate"]) => renderToStaticMarkup(<PermissionNotice gate={g} />);

describe("PermissionNotice", () => {
  it("says Loading… while the read is out", () => {
    expect(html(gate(undefined, "reports.view"))).toBe('<p class="text-sm text-ink-500">Loading…</p>');
  });
  it("says the permissions could not be loaded, with the read's error, in the refusal style", () => {
    const out = html(gate({ failedRead: "Request failed (502)" }, "reports.view"));
    expect(out).toContain('role="alert"');
    expect(out).toContain("Your permissions could not be loaded: Request failed (502)");
  });
  it("says the denial sentence when the read landed without the permission", () => {
    expect(html(gate([], "reports.view"))).toContain("Requires the Reports view permission.");
  });
  it("draws nothing when allowed", () => {
    expect(html(gate(["reports.view"], "reports.view"))).toBe("");
  });
});

// The seventeen "You do not have permission to view …" fallbacks never rendered (a closed gate
// always carries a title) and are gone, and no notice spells its own loading word again.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
describe("no page keeps a dead denial fallback or a loading word of its own", () => {
  const SRC = fileURLToPath(new URL("../src", import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
  const all = files(SRC).map((p) => [p, readFileSync(p, "utf8")] as const);
  it.each([
    "You do not have permission",
    "Checking access to this editor",
    "Checking access to process steps",
    "Checking access to custom fields",
    "Checking template access",
    "Confirming your session",
    "Loading history",
  ])("no source says %j", (text) => {
    expect(all.filter(([, s]) => s.includes(text)).map(([p]) => p)).toEqual([]);
  });
});
