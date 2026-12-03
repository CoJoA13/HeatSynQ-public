-- The listing of an install's users stored with a display name over 200 characters (the owner's
-- answer 4 of 2026-11-29, docs/execution/2026-11-26-ux-review/WORDING.md, "Five answers after the
-- lane": a Display name takes at most 200 characters, and a stored name over that is listed
-- read-only first and stays as stored until someone edits it). It only reads: one SELECT that
-- answers one row of one text column, printed straight to the screen, in the form of
-- scripts/stored-negatives.sql. Its first line counts the users; then one line for each: the
-- username, the name's length, and whether the user is active, inactive or deleted. The name
-- itself is not printed.
--
-- A name is measured as both users routes measure one that is sent (src/lib/user-boxes.ts,
-- `USER_DISPLAY_NAME`): with the white space at both ends left out, as JavaScript's trim leaves
-- it out, and in UTF-16 code units, so a character outside the Basic Multilingual Plane (most
-- emoji) counts as two. The length printed is that measure.
--
-- Nothing rewrites such a name. Every other field of that user still saves; the Display name box
-- keeps an edit of it that is still over the limit, unsent and marked Not saved, until it is
-- shortened. tests/stored-long-display-names-listing.test.ts runs it.
WITH trimmed AS (
  SELECT u."id", u."username", u."active", u."deletedAt",
    regexp_replace(u."displayName",
      '^[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+|[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+$',
      '', 'g') AS name
  FROM "User" u
), measured AS (
  SELECT t."id", t."username", t."active", t."deletedAt",
    char_length(t.name) + char_length(regexp_replace(t.name, '[^\U00010000-\U0010FFFF]', '', 'g')) AS units
  FROM trimmed t
), lines AS (
  SELECT row_number() OVER (ORDER BY m."username", m."id") AS seq,
    concat_ws(' | ', 'user', m."username", m.units || ' characters',
      CASE WHEN m."deletedAt" IS NOT NULL THEN 'deleted'
           WHEN m."active" THEN 'active'
           ELSE 'inactive' END) AS line
  FROM measured m
  WHERE m.units > 200
)
SELECT concat(count(*), ' user(s) stored with a display name over 200 characters',
  chr(10) || string_agg(line, chr(10) ORDER BY seq)) AS listing
FROM lines;
