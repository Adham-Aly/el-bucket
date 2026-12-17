import { connection } from "next/server";

import { deleteObject, isObjectKey, listTree } from "@/lib/storage.server";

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

/** Deletes one file, named by its full object key: `{ "path": "folder/name.mp4" }`. */
export async function DELETE(request: Request) {
  let path: unknown;
  try {
    ({ path } = await request.json());
  } catch {
    return Response.json({ error: "Expected a JSON body" }, { status: 400 });
  }
  if (!isObjectKey(path)) {
    return Response.json({ error: "path must name a single file" }, { status: 400 });
  }

  try {
    if (!(await deleteObject(path))) return Response.json({ error: "No such file" }, { status: 404 });
    return Response.json({ deleted: path });
  } catch (error) {
    console.error("Deleting from the bucket failed", error);
    return Response.json({ error: "Could not delete the file" }, { status: 502 });
  }
}
