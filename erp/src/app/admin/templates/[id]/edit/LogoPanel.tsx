"use client";
// The logo panel (Phase 7 Task 17, spec §4.1/§5.5) — the one panel that isn't pure config, because
// the logo BYTES live on the draft version row, not in the config JSON: the config carries only the
// placement + width. So this panel does two separable things:
//   1. UPLOAD/CLEAR the bytes — a multipart POST/DELETE to /api/templates/[id]/logo (the Task 4
//      route that sniffs the magic bytes, caps at 512KB, and allow-lists PNG/JPEG). That write bumps
//      the draft's `updatedAt`, so on success we tell the orchestrator to refresh its save
//      precondition (`onLogoChanged`) — otherwise the next config save would 409 on a stale stamp.
//   2. PLACEMENT + WIDTH — plain config edits (`setLogoPlacement`/`setLogoWidth`/`clearLogoPlacement`),
//      saved with the rest of the config via the PATCH. The logo prints only when BOTH a placement is
//      chosen AND bytes are on file, so this panel makes both visible.
//
// The FormData fetch goes direct, not through `api()`: a multipart body needs the browser's own
// computed `multipart/form-data; boundary=...` Content-Type, and `api()` forces application/json
// (the `UserSignatureControl` / `AttachmentsSection` precedent).
import { useRef, useState } from "react";
import { logoSizeError } from "@/lib/upload-limits";
import { ApiError, trackedFetch } from "@/lib/fetcher";
import { FileChooser } from "@/components/FileChooser";
import { CONTENT_WIDTH, LOGO_PLACEMENTS, type LogoConfig, type LogoPlacement, type TemplateConfig } from "@/lib/template-contracts";
import { clearLogoPlacement, setLogoPlacement, setLogoWidth } from "@/lib/template-editor";
import { boxTypingAfter, logoWidthLine, pointsWidthInBounds, type BoxEvent } from "@/lib/template-boxes";
import { DESIGNER_WORDS } from "@/lib/canvas-designer";
import { INPUT_COMPACT } from "@/lib/ui-classes";

const PLACEMENT_LABELS: Record<LogoPlacement, string> = {
  "header-left": "Header — left",
  "header-center": "Header — center",
  "header-right": "Header — right",
};

/** The Width (pt) box, stateless. It reads a typed figure as it always has (any number, a blank as
 *  0, the top held to 564) and puts it straight into the working config; `onBox` is told of its
 *  focus, each keystroke and its blur with whether the figure is in bounds, so the panel can hold
 *  its refusal line until the box is left (`boxTypingAfter`). The blur saves nothing (listed in
 *  tests/enter-commit-census.test.ts): the commit is onChange's. */
export function LogoWidthBox({ logo, apply, disabled, editTitle, onBox }: {
  logo: LogoConfig | null;
  apply: (fn: (c: TemplateConfig) => TemplateConfig) => void;
  disabled: boolean;
  editTitle: string | undefined;
  onBox: (event: BoxEvent, inBounds: boolean) => void;
}) {
  const held = logo === null || pointsWidthInBounds(logo.width);
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-ink-500">Width (pt)</span>
      <input type="number" min={1} max={CONTENT_WIDTH} value={logo?.width ?? ""}
             disabled={disabled || logo === null}
             title={logo === null ? "Choose a placement first" : editTitle}
             aria-label="Logo width"
             onFocus={() => onBox("focus", held)}
             onBlur={() => onBox("blur", held)}
             onChange={(e) => {
               const n = Number(e.target.value);
               if (Number.isNaN(n)) return;
               // Clamp to the input's max (Task 18 minor) so a typed over-max value doesn't rely
               // on the server refusal; the config schema caps logo width at CONTENT_WIDTH.
               const width = Math.min(CONTENT_WIDTH, n);
               onBox("change", pointsWidthInBounds(width));
               apply((c) => setLogoWidth(c, width));
             }}
             className={`${INPUT_COMPACT} w-24 disabled:bg-surface-50`} />
    </label>
  );
}

export function LogoPanel({ templateId, logoMimeType, config, apply, disabled, editTitle, onLogoChanged, placementWithheld = false }: {
  templateId: string;
  logoMimeType: string | null;
  config: TemplateConfig;
  apply: (fn: (c: TemplateConfig) => TemplateConfig) => void;
  disabled: boolean;
  editTitle: string | undefined;
  onLogoChanged: () => void | Promise<void>;
  /** `editorWithholds(contract).logo`: the upload stays, the placement and width are not offered. */
  placementWithheld?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Whether the Width (pt) box is being typed in: its refusal line waits for the box to be left
  // (`logoWidthLine`). Save draft closes at once all the same (`boxBoundsError`).
  const [typingWidth, setTypingWidth] = useState(false);
  const widthLine = logoWidthLine(config, typingWidth);
  const fileRef = useRef<HTMLInputElement>(null);
  const path = `/api/templates/${templateId}/logo`;
  const logo = config.logo;

  async function readError(res: Response, fallback: string): Promise<never> {
    const body = await res.json().catch(() => ({}));
    throw new ApiError((body as { error?: string }).error ?? fallback, res.status);
  }

  async function onFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    // #688: a logo over 512 KB is refused here, with the server's own sentence, before the upload.
    const sizeError = logoSizeError(file.size, file.type);
    if (sizeError) {
      setError(sizeError);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.set("file", file, file.name);
      const res = await trackedFetch(path, { method: "POST", body: form });
      if (!res.ok) await readError(res, `Upload failed (${res.status})`); // surfaces the route's sniff/size/MIME 400
      setError(null);
      await onLogoChanged(); // the upload bumped the draft's updatedAt — refresh the save precondition
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      // Reset so choosing the SAME file again still fires onChange (the signature-control precedent).
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function removeBytes() {
    setBusy(true);
    try {
      const res = await trackedFetch(path, { method: "DELETE" });
      if (!res.ok) await readError(res, `Clear failed (${res.status})`);
      setError(null);
      await onLogoChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 border-t border-line pt-3">
      <h3 className="text-sm font-semibold">Logo</h3>
      <p className="mt-0.5 mb-3 text-xs text-ink-500">
        {config.layout !== null
          ? DESIGNER_WORDS.logoPrintsCanvas
          : <>The logo prints only when an image is on file <em>and</em> a header placement is chosen.</>} PNG or
        JPEG, up to 512&nbsp;KB.
      </p>

      {/* 1. The bytes */}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="text-sm text-ink-800">
          {logoMimeType ? `Image on file (${logoMimeType})` : "No image uploaded"}
        </span>
        <FileChooser inputRef={fileRef} accept="image/png,image/jpeg"
                     disabled={disabled || busy} title={editTitle} onChange={onFileChosen}
                     ariaLabel="Upload logo image" />
        {logoMimeType && (
          <button type="button" onClick={() => void removeBytes()} disabled={disabled || busy} title={editTitle}
                  className="text-xs text-red-600">
            Remove image
          </button>
        )}
      </div>

      {/* 2. Placement + width (config). A canvas template places its logo by the Logo item on the
          Design tab (PR C of #926), so the two boxes give way to the sentence that says so. */}
      {config.layout !== null ? <p className="text-sm text-ink-500">{DESIGNER_WORDS.logoPlaced}</p> : placementWithheld ? null : (
      <>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-ink-500">Placement</span>
          <select value={logo?.placement ?? "none"} disabled={disabled} title={editTitle} aria-label="Logo placement"
                  className={`${INPUT_COMPACT} disabled:bg-surface-50`}
                  onChange={(e) => {
                    const v = e.target.value;
                    apply((c) => (v === "none" ? clearLogoPlacement(c) : setLogoPlacement(c, v as LogoPlacement)));
                  }}>
            <option value="none">Not printed</option>
            {LOGO_PLACEMENTS.map((p) => <option key={p} value={p}>{PLACEMENT_LABELS[p]}</option>)}
          </select>
        </label>
        <LogoWidthBox logo={logo} apply={apply} disabled={disabled} editTitle={editTitle}
                      onBox={(event, inBounds) => setTypingWidth((cur) => boxTypingAfter(cur, event, inBounds))} />
      </div>
      {/* A width the config schema's bounds refuse (owner ruling 1 of 2026-11-27), under the row its
          box stands in, as a type size's line stands under its row. */}
      {widthLine !== null && (
        <p className="mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700" role="alert">{widthLine}</p>
      )}
      </>
      )}

      {error && <p className="mt-2 text-xs text-red-700" role="alert">{error}</p>}
    </div>
  );
}
