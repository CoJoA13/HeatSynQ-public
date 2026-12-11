// A template version's Status reads in plain words (#1147 item 5b, owner ruling 2026-12-07):
// "Published (current)" for the one in force, then "Published", "Draft" and "Discarded".
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TemplateVersions, type VersionSummary } from "@/app/admin/templates/TemplateVersions";

const version = (versionNumber: number, status: VersionSummary["status"]): VersionSummary =>
  ({ versionNumber, status, publishedAt: null, publishedBy: null, hasLogo: false });

describe("the versions table's Status", () => {
  it("names each status in plain words, the published pointer's version as current", () => {
    const html = renderToStaticMarkup(<TemplateVersions publishedVersionNumber={3}
      versions={[version(4, "DRAFT"), version(3, "PUBLISHED"), version(2, "PUBLISHED"), version(1, "DISCARDED")]} />);
    const status = [...html.matchAll(/<tr\b[^>]*><td[^>]*>v\d+<\/td><td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(status).toEqual(["Draft", "Published (current)", "Published", "Discarded"]);
  });
});
