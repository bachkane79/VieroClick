import { NextResponse } from "next/server";
import { recoverFileMetadata } from "@/modules/file/file-intelligence";
import { isAgentRequest } from "@/server/lib/agent-auth";

export async function POST(request: Request) {
  if (!isAgentRequest(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ processed: await recoverFileMetadata() });
}
