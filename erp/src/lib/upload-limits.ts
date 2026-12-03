// Client-safe leaf (#38, #687, #688): the caps, the allowed types and the refusal sentences of the
// three upload screens (attachments on a part or order, a user's signature, a template's logo). A
// client component must not import src/server/** (CLAUDE.md "Constraints that will bite you"), so
// the screens read this file, and the SERVER (`attachments.ts`, `users.ts`, `templates.ts`) reads
// the same file for its own checks, so the two halves cannot drift: tests/upload-limits.test.ts
// pins that each server module reads it rather than carrying a copy. Each screen checks before it
// builds the FormData, so a file that can only be refused is never uploaded, and shows the server's
// own words. The server's checks stay the enforcement; `accept` is only a hint.

/** The byte-length cap on any one attachment (src/server/attachments.ts's `MAX_SIZE`). */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** The server's refusal for an oversized attachment, verbatim, or null when the size is acceptable. */
export function attachmentSizeError(bytes: number): string | null {
  return bytes > MAX_ATTACHMENT_BYTES ? "Attachments cannot exceed 20 MB" : null;
}

/** The attachment kinds, in the order the refusal names them: images and PDF render in a browser
 *  tab, the rest download. Widening this set takes a ruling (tests/attachments.test.ts pins it). */
export const ATTACHMENT_TYPES: readonly string[] = [
  "image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf",
  "text/plain", "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
];

/** The attachment refusal (ruling R21, #687): the old words first, then the allowed kinds. */
export const ATTACHMENT_TYPE_REFUSAL =
  "That file type is not allowed. Attachments must be one of: PNG, JPEG, GIF, WebP, PDF, text, CSV, Word (.docx), Excel (.xlsx)";

/** The picker's `accept`: each MIME type and the extensions a dialog filters on. A hint only. */
export const ATTACHMENT_ACCEPT = [...ATTACHMENT_TYPES, ".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".txt", ".csv", ".docx", ".xlsx"].join(",");

/** The server's refusal for a type outside the set, verbatim, or null when the type is allowed. */
export function attachmentTypeError(mimeType: string): string | null {
  return ATTACHMENT_TYPES.includes(mimeType) ? null : ATTACHMENT_TYPE_REFUSAL;
}

/** The signature and logo image types: png and jpeg, the ones pdfkit embeds (users.ts's history). */
export const IMAGE_UPLOAD_MIME = ["image/png", "image/jpeg"] as const;
export type ImageUploadMime = (typeof IMAGE_UPLOAD_MIME)[number];

/** Each image type as a sentence names it. The two type refusals and the not-what-it-claims
 *  refusal below read this map and nothing else (owner ruling 17 of the 2026-11-26 screen review,
 *  rows T-170 to T-173): a refusal never shows a MIME type. */
export const IMAGE_UPLOAD_FORMATS: Record<ImageUploadMime, string> = { "image/png": "PNG", "image/jpeg": "JPEG" };
const IMAGE_FORMAT_WORDS = IMAGE_UPLOAD_MIME.map((mimeType) => IMAGE_UPLOAD_FORMATS[mimeType]).join(" or ");

/** The server's refusal for a signature that is not one of those types (T-170). */
export const SIGNATURE_TYPE_REFUSAL = `Signature images must be ${IMAGE_FORMAT_WORDS}.`;
/** The same for a template logo (T-172). */
export const LOGO_TYPE_REFUSAL = `Logo images must be ${IMAGE_FORMAT_WORDS}.`;

/** The server's refusal for a file whose bytes are not the type it was sent as (T-171, T-173). */
export function imageContentRefusal(mimeType: ImageUploadMime): string {
  return `The uploaded file is not a valid ${IMAGE_UPLOAD_FORMATS[mimeType]} image.`;
}

/** 2 MB: small enough that an audit snapshot never carries it, large enough for a scanned signature. */
export const SIGNATURE_MAX_BYTES = 2 * 1024 * 1024;
/** 512 KB (spec §4.1): a header logo, not an archive. */
export const LOGO_MAX_BYTES = 512 * 1024;

/** Whether `mimeType` is one of the two image types: the server's own type check. */
export function isImageUpload(mimeType: string): mimeType is ImageUploadMime {
  return (IMAGE_UPLOAD_MIME as readonly string[]).includes(mimeType);
}

/** The server's size refusal for a signature image, verbatim, or null when the size fits or the
 *  type is not png or jpeg: the server checks the type first, so a screen's pre-check leaves that
 *  refusal to it rather than naming the size of a file the type would have refused. */
export function signatureSizeError(bytes: number, mimeType: string): string | null {
  if (!isImageUpload(mimeType) || bytes <= SIGNATURE_MAX_BYTES) return null;
  return `Signature images cannot exceed ${SIGNATURE_MAX_BYTES / (1024 * 1024)} MB`;
}

/** The same for a template logo. */
export function logoSizeError(bytes: number, mimeType: string): string | null {
  if (!isImageUpload(mimeType) || bytes <= LOGO_MAX_BYTES) return null;
  return `Logo images cannot exceed ${LOGO_MAX_BYTES / 1024} KB`;
}
