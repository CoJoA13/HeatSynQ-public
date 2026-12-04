import { NextResponse } from "next/server";
import { handle, requireUser } from "@/server/http";
import { mustCan } from "@/server/permissions";
import { pastedText } from "@/server/tsv";
import { pasteParts } from "@/server/parts";

export const POST = handle(async (req) => {
  mustCan(requireUser(), "parts", "create");
  const text = pastedText(await req.json());
  return NextResponse.json(await pasteParts(text));
});
