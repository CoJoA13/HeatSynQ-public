"use client";
import { useState } from "react";
import { api, UnreadableAnswerError } from "@/lib/fetcher";
import { pasteTooLong } from "@/lib/paste-entry";
import { BUTTON_PRIMARY_COMPACT } from "@/lib/ui-classes";

type Result = { created: number; errors: { row: number; message: string }[] };
/** What the panel shows: the server's answer, or a failure in its place. `created` is null when
 *  there is no count to show: the import ran but its answer could not be read (#547), or the paste
 *  was refused before anything was sent. */
export type PasteShown = { created: number | null; errors: Result["errors"] };

/**
 * A paste's result: the count, then one line per error. Each line is printed as it arrived
 * (ruling 17, PR 5): the server writes a row's whole line (`Row 3: Code is required.`, `Row 3,
 * Each weight (lb): must be greater than zero.`), so nothing is written in front of it here. A
 * fixed `Row <n>: ` could not produce the decimal line's comma, and printed the row of the two
 * quoted-cell sentences twice. The list is keyed by place: a failed request and a paste refused
 * before it was sent have no row.
 */
export function PasteOutcome({ result }: { result: PasteShown }) {
  return (
    <div className="mt-3 text-sm">
      {result.created !== null && <p className="text-success-700">{result.created} row(s) created.</p>}
      {result.errors.length > 0 && (
        <ul className="mt-1 text-red-700">
          {result.errors.map((e, index) => <li key={index}>{e.message}</li>)}
        </ul>
      )}
    </div>
  );
}

/** `columns` are the paste's columns as the operator reads them, in order: the labels the server's
 *  too-many-columns sentence names (`CUSTOMER_PASTE_LABELS`, `PART_PASTE_LABELS`,
 *  `referencePasteLabels`). */
export function PasteGrid(
  { endpoint, columns, onDone }: { endpoint: string; columns: string[]; onDone: () => void },
) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<PasteShown | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    // The paste box's limit (ruling 17, T-61, T-109, T-141): a text the route would refuse is
    // refused here, before anything is sent, measured as typed, as the route measures it. Nothing
    // was created and nothing was sent, so no count shows and the list is not read again.
    const tooLong = pasteTooLong(text);
    if (tooLong !== null) {
      setResult({ created: null, errors: [{ row: 0, message: tooLong }] });
      return;
    }
    setBusy(true);
    try {
      setResult(await api<Result>(endpoint, {
        method: "POST", body: JSON.stringify({ text }),
      }));
      onDone();
    } catch (e) {
      // #547: a 2xx whose answer could not be read means the import ran, but how many rows it
      // created, and which it refused, were in that answer. Its sentence shows with no count, and
      // `onDone` runs as after a landed import, so the list shows the rows that were created (the
      // owner's answer of 2026-10-18 to the plan's question 5).
      if (e instanceof UnreadableAnswerError) {
        setResult({ created: null, errors: [{ row: 0, message: e.message }] });
        onDone();
        return;
      }
      setResult({ created: 0, errors: [{ row: 0, message: (e as Error).message }] });
    } finally { setBusy(false); }
  }

  return (
    <div className="mt-4 rounded border bg-surface-0 p-3">
      <p className="mb-2 text-sm">
        Paste from a spreadsheet. Columns, in order: <strong>{columns.join(" · ")}</strong>
      </p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6}
                placeholder={`4010\tHeat Treat Revenue`}
                className="w-full rounded border p-2 font-mono text-xs" />
      <button onClick={submit} disabled={busy || !text.trim()}
              className={`${BUTTON_PRIMARY_COMPACT} mt-2`}>
        {busy ? "Importing…" : "Import rows"}
      </button>
      {result && <PasteOutcome result={result} />}
    </div>
  );
}
