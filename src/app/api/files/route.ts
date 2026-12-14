import { connection } from "next/server";

import { listTree } from "@/lib/storage.server";

export async function GET() {
  await connection();
  try {
    const tree = await listTree();
    return Response.json({ tree }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Listing the bucket failed", error);
    return Response.json({ error: "Could not list the bucket" }, { status: 502 });
  }
}
