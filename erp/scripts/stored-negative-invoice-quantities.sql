-- The listing of an install's invoice and credit memo lines stored with a quantity below zero
-- (owner ruling 17 of the 2026-11-26 screen review, row T59; the owner's sentence of 2026-11-27).
-- It only reads: one SELECT that answers one row of one text column, printed straight to the
-- screen, in the form of scripts/stored-negatives.sql. Its first line counts the lines; then one
-- line for each: the document, its order, its customer, the row as the invoice page names it (its
-- table and its number in that table), the line's kind, the quantity as stored, and whether the
-- document is a draft, finalized or a discarded draft.
--
-- Save lines refuses a quantity below zero from that ruling on, and it sends every line of the
-- draft, so a draft holding one is refused until that row's quantity is corrected. A finalized
-- invoice holding one hands it to any credit memo raised from it later. With today's code only an
-- operator's typing (or a hand-made request) originates one; shipment rows older than the reversal
-- guards could also have given a part line a negative net quantity, which this lists too.
-- tests/stored-negative-invoice-quantities-listing.test.ts runs it.
WITH named AS (
  SELECT l."id", l."invoiceId", l."position", l."kind", l."qty",
    CASE WHEN l."kind" IN ('PART', 'OPERATION') THEN 'Part / operation' ELSE 'Surcharges' END AS tbl,
    row_number() OVER (PARTITION BY l."invoiceId", l."kind" IN ('PART', 'OPERATION') ORDER BY l."position") AS row_in_table
  FROM "InvoiceLine" l
), lines AS (
  SELECT row_number() OVER (ORDER BY o."orderNumber", i."kind", i."creditNumber" NULLS FIRST, i."id", n."position") AS seq,
    concat_ws(' | ', 'invoice line',
      CASE i."kind" WHEN 'CREDIT' THEN concat_ws(' ', 'credit', i."creditNumber"::text) ELSE 'invoice' END,
      '#' || o."orderNumber", c."code",
      n.tbl || ' line ' || n.row_in_table, lower(n."kind"::text), n."qty"::text,
      CASE WHEN i."deletedAt" IS NOT NULL THEN 'discarded'
           WHEN i."status" = 'FINALIZED' THEN 'finalized'
           ELSE 'draft' END) AS line
  FROM named n
  JOIN "Invoice" i ON i."id" = n."invoiceId"
  JOIN "Order" o ON o."id" = i."orderId"
  JOIN "Customer" c ON c."id" = i."customerId"
  WHERE n."qty" < 0
)
SELECT concat(count(*), ' invoice line(s) stored with a quantity below zero',
  chr(10) || string_agg(line, chr(10) ORDER BY seq)) AS listing
FROM lines;
