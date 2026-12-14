import { MAX_UPLOAD_BYTES } from "@/lib/config";
import { classify } from "@/lib/media-types";
import { createUploadUrl } from "@/lib/storage.server";

interface UploadRequest {
  name?: unknown;
  type?: unknown;
  size?: unknown;
}

/** Hands out a one-time signed URL the browser uploads the file to directly. */
export async function POST(request: Request) {
  let body: UploadRequest;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body" }, { status: 400 });
  }

  const { name, type, size } = body;
  if (typeof name !== "string" || !name.trim() || typeof size !== "number") {
    return Response.json({ error: "name and size are required" }, { status: 400 });
  }
  const classified = classify(name, typeof type === "string" ? type : "");
  if (!classified) {
    return Response.json({ error: "Only images and videos can be uploaded" }, { status: 415 });
  }
  if (size > MAX_UPLOAD_BYTES) {
    return Response.json({ error: "File is larger than 50 MB" }, { status: 413 });
  }

  try {
    const { path, signedUrl, publicUrl } = await createUploadUrl(classified.name);
    return Response.json({ path, signedUrl, publicUrl, contentType: classified.mime });
  } catch (error) {
    console.error("Creating a signed upload URL failed", error);
    return Response.json({ error: "Could not prepare the upload" }, { status: 502 });
  }
}
