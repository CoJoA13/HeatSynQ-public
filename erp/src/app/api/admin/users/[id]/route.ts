import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, HttpError, requireUser } from "@/server/http";
import { mustDo } from "@/server/permissions";
import { updateUserWithOverrides } from "@/server/users";
import { DISPLAY_NAME_BLANK, PASSWORD_MIN, USER_DISPLAY_NAME, USER_TITLE } from "@/lib/user-boxes";

const Body = z.object({
  // At most 200 characters, measured after the trim (the owner's answer 4 of 2026-11-29): the
  // limit is the one the Selected user's box states and checks first. Only a name that is SENT is
  // measured: a stored name over the limit is not rewritten, and another field of that user saves.
  displayName: z.string().trim().max(USER_DISPLAY_NAME.max).optional(),
  // The signature title (Phase 6 ruling 14) — blank is legal and clears it (blank prints nothing).
  // Its limit is the one the Selected user's box states and checks first (ruling 17, T-48).
  title: z.string().max(USER_TITLE.max).optional(),
  roleId: z.string().nullable().optional(),
  active: z.boolean().optional(),
  // The Set password dialog reads the same minimum before it sends (ruling 17, T-47).
  password: z.string().min(PASSWORD_MIN).optional(),
  overrides: z.array(z.object({ permission: z.string(), mode: z.enum(["GRANT", "DENY"]) })).optional(),
});

export const PUT = handle(async (req, ctx) => {
  mustDo(requireUser(), "manage_users");
  const { id } = await ctx.params;
  const body = Body.parse(await req.json());
  // Display name is a blur-save box on Selected user (owner, 2026-11-02, #827): its refusal is a
  // sentence the panel shows, not a field path. Add user says the same of its own box before it
  // sends (ruling 17, T-45), so the words are stated once, in src/lib/user-boxes.ts.
  if (body.displayName === "") throw new HttpError(400, DISPLAY_NAME_BLANK);
  const { overrides, ...rest } = body;
  // #237: ONE service call, ONE transaction — a body carrying fields + overrides used to run as
  // two transactions, so an overrides refusal left the field update already committed (and
  // audited) with only the 400 reported back.
  await updateUserWithOverrides(id, rest, overrides);
  return NextResponse.json({ ok: true });
});
