// One assertion for a schema's ceiling: `run` is refused by zod for exactly one reason, the value
// at `path` being past `maximum`. A boundary test spells its figure out and hands it here, so a
// limit moved in the leaf the schema reads reds the test. The order, shipment, certification,
// invoice and receivables suites share this one copy.
//
// Not named `*.test.ts`, so vitest never runs it as a suite.
import { expect } from "vitest";
import { ZodError } from "zod";

export async function refusedTooBig(run: () => Promise<unknown>, path: (string | number)[], maximum: number): Promise<void> {
  const error = await run().then(() => null, (thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(ZodError);
  expect((error as ZodError).issues).toEqual([expect.objectContaining({ code: "too_big", path, maximum })]);
}
