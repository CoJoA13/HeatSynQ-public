import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, requireUser } from "@/server/http";
import { mustCan, mustDo } from "@/server/permissions";
import { listRoles, createRole } from "@/server/roles";
import { textAsSent } from "@/server/text-as-sent";

export const GET = handle(async () => {
  mustCan(requireUser(), "admin", "view");
  return NextResponse.json(await listRoles());
});

// Ruling R8 (#648 part 2, #718): creating, editing and deleting a role is managing users, so the
// three role mutations take action.manage_users alone, as the users routes do. Reading stays on
// admin.view.
export const POST = handle(async (req) => {
  mustDo(requireUser(), "manage_users");
  // Add role trims its name before it asks for a character (owner ruling 3 of 2026-11-27): the
  // trimmed text is what is stored, and a name of spaces alone is refused as an empty one is, as
  // the page says first (src/lib/user-boxes.ts). Only Add trims: a rename (the [id] route) stores
  // what it is sent. The name as it was sent goes to the duplicate lookup beside the trimmed one,
  // and nowhere else (text-as-sent.ts says why).
  const body: unknown = await req.json();
  const { name } = z.object({ name: z.string().trim().min(1) }).parse(body);
  return NextResponse.json(await createRole(name, { nameAsSent: textAsSent(body, "name") }));
});
