import { NextResponse } from "next/server";
import { handle, requireUser } from "@/server/http";
import { mustCan } from "@/server/permissions";
import { pastedText } from "@/server/tsv";
import { pasteCustomers } from "@/server/customers";

export const POST = handle(async (req) => {
  mustCan(requireUser(), "customers", "create");
  const text = pastedText(await req.json());
  return NextResponse.json(await pasteCustomers(text));
});
