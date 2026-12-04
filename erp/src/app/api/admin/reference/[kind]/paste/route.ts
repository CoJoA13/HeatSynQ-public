import { NextResponse } from "next/server";
import { handle, requireUser } from "@/server/http";
import { mustCan } from "@/server/permissions";
import { pastedText } from "@/server/tsv";
import { pasteReference } from "@/server/paste";

export const POST = handle(async (req, { params }) => {
  mustCan(requireUser(), "admin", "create");
  const { kind } = await params;
  const text = pastedText(await req.json());
  return NextResponse.json(await pasteReference(kind, text));
});
