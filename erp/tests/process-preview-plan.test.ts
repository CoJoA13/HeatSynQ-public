import { describe, expect, it } from "vitest";
import {
  PREVIEW_VIEW_PERMISSIONS, PreviewDenied, SAMPLE_NO_ORDER, SAMPLE_NO_ORDERS_VIEW, contextKeyOf, previewAvailable, previewRequestBody, readPreviewResponse, resolvePreviewTarget,
  type PreviewContext, type PreviewTarget,
} from "../src/lib/process-preview-plan";
import { PROCESS_DOCUMENT_MAX_BYTES, PROCESS_TOO_LONG, PROCESS_TOO_LONG_TO_PREVIEW, assertProcessSize } from "../src/lib/process-document";
import { readProcessDocumentRequest } from "../src/server/process-document-request";

const A: PreviewContext = { orderId: "order-1200", orderNumber: 1200, loadNumber: 1 };
const B: PreviewContext = { orderId: "order-1200", orderNumber: 1200, loadNumber: 2 };
const listed = { ordersAllowed: true, error: null, listed: true, items: [A, B], selected: "", filtered: false, query: "" };

describe("resolvePreviewTarget — which header the preview renders around the draft (spec 2026-09-26 §5)", () => {
  it("without orders.view the preview is a SAMPLE with that reason, whatever the list would hold", () => {
    expect(resolvePreviewTarget({ ...listed, ordersAllowed: false })).toEqual({ kind: "sample", reason: SAMPLE_NO_ORDERS_VIEW });
    expect(SAMPLE_NO_ORDERS_VIEW).toBe("A real order requires the Orders view permission, so this preview has a SAMPLE header.");
  });
  it("a list that failed renders nothing and says why; one still loading is pending", () => {
    expect(resolvePreviewTarget({ ...listed, error: "Request failed (500)" })).toEqual({ kind: "none", reason: "Request failed (500)" });
    expect(resolvePreviewTarget({ ...listed, listed: false })).toEqual({ kind: "pending" });
  });
  it("the first item (the newest order, its lowest load) is the default; a selection present in the list wins; a stale one falls back", () => {
    expect(resolvePreviewTarget(listed)).toEqual({ kind: "order", context: A });
    expect(resolvePreviewTarget({ ...listed, selected: contextKeyOf(B) })).toEqual({ kind: "order", context: B });
    expect(resolvePreviewTarget({ ...listed, selected: "order-9:9" })).toEqual({ kind: "order", context: A });
    expect(contextKeyOf(B)).toBe("order-1200:2");
  });
  it("an empty UNFILTERED list means no eligible order: a SAMPLE with that reason", () => {
    expect(resolvePreviewTarget({ ...listed, items: [] })).toEqual({ kind: "sample", reason: SAMPLE_NO_ORDER });
    // The owner's wording (2026-09-27): the list holds only orders with a load, so "no saved order"
    // was untrue for a lead-part order that has none yet.
    expect(SAMPLE_NO_ORDER).toBe("No order for this part has a load yet, so this preview has a SAMPLE header.");
  });
  it("an empty search result or a later page is not a SAMPLE (pre-flight M13): nothing renders, and the text says what was looked for", () => {
    expect(resolvePreviewTarget({ ...listed, items: [], filtered: true, query: "1200" })).toEqual({ kind: "none", reason: "No saved order 1200 leads with this part and has a load." });
    expect(resolvePreviewTarget({ ...listed, items: [], filtered: true, query: "" })).toEqual({ kind: "none", reason: "No more orders." });
  });
});

describe("previewAvailable — when a render may be requested at all", () => {
  const base = { open: true, viewAllowed: true, denied: false, target: { kind: "order", context: A } as PreviewTarget, hasDocument: true, unavailableReason: undefined };
  it("is true only while the dialog is open: no request on page load, on an edit while closed, or after Escape (pre-flight M8)", () => {
    expect(previewAvailable(base)).toBe(true);
    expect(previewAvailable({ ...base, open: false })).toBe(false);
  });
  it("needs parts.view and processes.view, a document, no refusal, no unavailable reason and a resolved target (order or SAMPLE)", () => {
    expect(PREVIEW_VIEW_PERMISSIONS).toEqual(["parts.view", "processes.view"]);
    expect(previewAvailable({ ...base, viewAllowed: false })).toBe(false);
    expect(previewAvailable({ ...base, denied: true })).toBe(false);
    expect(previewAvailable({ ...base, hasDocument: false })).toBe(false);
    expect(previewAvailable({ ...base, unavailableReason: "Refresh process access before previewing." })).toBe(false);
    expect(previewAvailable({ ...base, target: { kind: "pending" } })).toBe(false);
    expect(previewAvailable({ ...base, target: { kind: "none", reason: "No more orders." } })).toBe(false);
    expect(previewAvailable({ ...base, target: { kind: "sample", reason: SAMPLE_NO_ORDER } })).toBe(true);
  });
});

describe("readPreviewResponse — the checks carried over from the side panel", () => {
  const pdf = (headers: Record<string, string> = {}, init: { status?: number; body?: string } = {}) => new Response(init.body ?? "%PDF-1.7 fixture", {
    status: init.status ?? 200,
    headers: { "content-type": "application/pdf", "X-Preview-Page-Count": "2", "X-Preview-Generation": "7", "X-Preview-Template-Name": encodeURIComponent("Standard traveler"),
      "X-Preview-Template-Id": "template", "X-Preview-Sample": "1", ...headers },
  });
  it("accepts a PDF whose headers carry this generation, a page count and the template identity", async () => {
    const result = await readPreviewResponse(pdf(), 7);
    expect(result.pages).toBe(2); expect(result.templateName).toBe("Standard traveler"); expect(result.sample).toBe(true);
    expect(await result.blob.text()).toBe("%PDF-1.7 fixture");
    expect((await readPreviewResponse(pdf({ "X-Preview-Sample": "0" }), 7)).sample).toBe(false);
  });
  it("401 and 403 refuse the caller — its own kind, so the dialog can say so rather than offer a retry", async () => {
    await expect(readPreviewResponse(pdf({}, { status: 403, body: '{"error":"Previewing an order requires the Orders view permission."}' }), 7)).rejects.toBeInstanceOf(PreviewDenied);
    await expect(readPreviewResponse(pdf({}, { status: 401, body: "" }), 7)).rejects.toBeInstanceOf(PreviewDenied);
  });
  it("a failed status carries the server's message, or a generic one", async () => {
    await expect(readPreviewResponse(new Response('{"error":"Part not found"}', { status: 404 }), 7)).rejects.toThrow("Part not found");
    await expect(readPreviewResponse(new Response("", { status: 500 }), 7)).rejects.toThrow("Preview failed (500)");
  });
  it("a refusal of several lines is carried whole, line breaks included (ruling 17, T-2: one line per unnamed parameter)", async () => {
    const lines = "Step 1, parameter 2 needs a name.\nStep 3, parameter 1 needs a name.";
    const refused = await readPreviewResponse(new Response(JSON.stringify({ error: lines }), { status: 400 }), 7).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Error); expect(refused).not.toBeInstanceOf(PreviewDenied);
    expect((refused as Error).message).toBe(lines);
  });
  it("a stale generation, a non-PDF body type or a bad page count is an invalid preview with the retry message", async () => {
    const invalid = "The server returned an invalid PDF preview. Retry the preview.";
    await expect(readPreviewResponse(pdf({ "X-Preview-Generation": "6" }), 7)).rejects.toThrow(invalid);
    await expect(readPreviewResponse(pdf({ "content-type": "application/json" }, { body: "{}" }), 7)).rejects.toThrow(invalid);
    await expect(readPreviewResponse(pdf({ "X-Preview-Page-Count": "0" }), 7)).rejects.toThrow(invalid);
    await expect(readPreviewResponse(pdf({ "X-Preview-Page-Count": "many" }), 7)).rejects.toThrow(invalid);
    await expect(readPreviewResponse(pdf({ "content-type": "application/pdf; charset=binary" }), 7)).resolves.toMatchObject({ pages: 2 });
  });
  it("a missing template identity has its own message, and bytes that are not a PDF are invalid", async () => {
    await expect(readPreviewResponse(pdf({ "X-Preview-Template-Name": "" }), 7)).rejects.toThrow("The preview template could not be identified.");
    await expect(readPreviewResponse(pdf({ "X-Preview-Template-Id": "" }), 7)).rejects.toThrow("The preview template could not be identified.");
    await expect(readPreviewResponse(pdf({}, { body: "<html>not a pdf</html>" }), 7)).rejects.toThrow("The server returned an invalid PDF preview.");
  });
});

// Ruling 17, the lane's choice under the owner's delegation of 2026-11-28 (WORDING.md, "Choices
// delegated on 2026-11-28", row 1): Preview traveler on a draft too long to post says so in its own
// sentence and sends nothing, where the request reader's 413 text showed. What is measured is the
// body the dialog would post (the draft with its context and generation) in UTF-8 bytes, against
// the reader's own limit, so each case here is also put to the real reader.
describe("previewRequestBody — what the dialog posts, and the draft it refuses to post", () => {
  const SENTENCE = "The process steps are too long to preview. Shorten the instructions.";
  const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
  // 250 full instruction boxes carry the bulk, as a screen would; the token is padded to the byte.
  const steps = Array.from({ length: 250 }, (_, i) => ({ clientId: String(i), stepId: String(i), codeId: "code", instruction: "x".repeat(4000), parameters: [] }));
  /** The draft whose request body, around `context` at generation 7, is exactly `total` bytes. */
  const draft = (total: number, context: PreviewContext | null, token = (n: number) => "t".repeat(n)) => {
    const empty = bytes(JSON.stringify({ expectedBaselineToken: "", steps, context, generation: 7 }));
    return JSON.stringify({ expectedBaselineToken: token(total - empty), steps });
  };
  /** The body the dialog posted before it measured anything: what a refused draft would have sent. */
  const unchecked = (payload: string, context: PreviewContext | null, generation: number) => JSON.stringify({ ...JSON.parse(payload), context, generation });
  const reader = (body: string) => readProcessDocumentRequest(new Request("http://t", { method: "POST", body }));
  const READER_REFUSAL = { status: 413, message: "Request exceeds the 1 MiB UTF-8 limit" };

  it("the sentence is Save's with one word changed", () => {
    expect(PROCESS_TOO_LONG_TO_PREVIEW).toBe(SENTENCE);
    expect(PROCESS_TOO_LONG).toBe("The process steps are too long to save. Shorten the instructions.");
    const words = (text: string) => text.split(" ");
    expect(words(PROCESS_TOO_LONG_TO_PREVIEW).filter((word, i) => word !== words(PROCESS_TOO_LONG)[i])).toEqual(["preview."]);
  });
  it("the body is the draft with its context and this generation, an order's or a SAMPLE's", () => {
    const payload = JSON.stringify({ expectedBaselineToken: "token", steps: [{ clientId: "a", stepId: "a", codeId: "code", instruction: "é\n", parameters: [] }] });
    expect(previewRequestBody(payload, A, 7)).toBe(unchecked(payload, A, 7));
    expect(JSON.parse(previewRequestBody(payload, null, 12))).toEqual({ ...JSON.parse(payload), context: null, generation: 12 });
  });
  it("a body of exactly what the reader accepts is posted; one byte more is refused in the sentence, where the reader would answer 413", async () => {
    const at = previewRequestBody(draft(PROCESS_DOCUMENT_MAX_BYTES, A), A, 7);
    expect(bytes(at)).toBe(1024 * 1024);
    await expect(reader(at)).resolves.toMatchObject({ context: A, generation: 7 });
    const over = draft(PROCESS_DOCUMENT_MAX_BYTES + 1, A);
    expect(bytes(unchecked(over, A, 7))).toBe(1024 * 1024 + 1);
    const refused = (() => { try { previewRequestBody(over, A, 7); } catch (error) { return error; } })();
    expect(refused).toBeInstanceOf(Error); expect(refused).not.toBeInstanceOf(PreviewDenied);
    expect((refused as Error).message).toBe(SENTENCE);
    await expect(reader(unchecked(over, A, 7))).rejects.toMatchObject(READER_REFUSAL);
  });
  it("counts bytes, not characters: a two-byte character in place of a one-byte one is one byte over", async () => {
    const accented = draft(PROCESS_DOCUMENT_MAX_BYTES, A, n => `é${"t".repeat(n - 1)}`);
    expect(unchecked(accented, A, 7)).toHaveLength(unchecked(draft(PROCESS_DOCUMENT_MAX_BYTES, A), A, 7).length);
    expect(bytes(unchecked(accented, A, 7))).toBe(1024 * 1024 + 1);
    expect(() => previewRequestBody(accented, A, 7)).toThrow(SENTENCE);
    await expect(reader(unchecked(accented, A, 7))).rejects.toMatchObject(READER_REFUSAL);
    // Fewer characters at exactly the limit are posted: one three-byte character for three.
    const wide = draft(PROCESS_DOCUMENT_MAX_BYTES, A, n => `界${"t".repeat(n - 3)}`);
    expect(bytes(previewRequestBody(wide, A, 7))).toBe(1024 * 1024);
    await expect(reader(previewRequestBody(wide, A, 7))).resolves.toMatchObject({ generation: 7 });
  });
  it("measures the body, not the document: a document Save would take is refused when its context and generation carry it over", () => {
    const payload = draft(PROCESS_DOCUMENT_MAX_BYTES + 1, A);
    expect(bytes(payload)).toBeLessThan(PROCESS_DOCUMENT_MAX_BYTES);
    expect(() => assertProcessSize(JSON.parse(payload))).not.toThrow();
    expect(() => previewRequestBody(payload, A, 7)).toThrow(SENTENCE);
    // The same draft around a SAMPLE header is a shorter body, and is posted.
    expect(bytes(previewRequestBody(payload, null, 7))).toBeLessThanOrEqual(PROCESS_DOCUMENT_MAX_BYTES);
    // And the generation's own digits count: one more digit on a body at the limit is one byte over.
    const at = draft(PROCESS_DOCUMENT_MAX_BYTES, A);
    expect(() => previewRequestBody(at, A, 7)).not.toThrow();
    expect(() => previewRequestBody(at, A, 70)).toThrow(SENTENCE);
  });
});
