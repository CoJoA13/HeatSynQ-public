import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, requireUser } from "@/server/http";
import { mustDo } from "@/server/permissions";
import { listUsers, createUser } from "@/server/users";
import { textAsSent } from "@/server/text-as-sent";
import { PASSWORD_MIN, PASSWORD_TOO_SHORT, USER_DISPLAY_NAME } from "@/lib/user-boxes";

export const GET = handle(async () => {
  mustDo(requireUser(), "manage_users");
  return NextResponse.json(await listUsers());
});

// Add user trims Username and Display name before it asks for a character (owner ruling 3 of
// 2026-11-27): the trimmed text is what is stored, and a box of spaces alone is refused as an empty
// one is, as the page says first (src/lib/user-boxes.ts). Only this create path trims. Sign-in
// matches a stored username exactly and is untouched, so a username stored before the ruling keeps
// any outer spaces it has and still signs in as it reads. A password is not a name: as sent.
// A Display name takes at most 200 characters, measured after that trim (the owner's answer 4 of
// 2026-11-29): the limit is the one Add user's form states and checks first (`USER_DISPLAY_NAME`).
const CreateBody = z.object({
  username: z.string().trim().min(1),
  displayName: z.string().trim().min(1).max(USER_DISPLAY_NAME.max),
  // The minimum and its words are src/lib/user-boxes.ts's, which Add user reads before it sends
  // (ruling 17, T-46).
  password: z.string().min(PASSWORD_MIN, PASSWORD_TOO_SHORT),
  roleId: z.string().optional(),
});

export const POST = handle(async (req) => {
  mustDo(requireUser(), "manage_users");
  const body: unknown = await req.json();
  const data = CreateBody.parse(body);
  // The username as it was sent goes to the duplicate lookup beside the trimmed one, and nowhere
  // else (text-as-sent.ts says why).
  return NextResponse.json(await createUser(data, { usernameAsSent: textAsSent(body, "username") }));
});
