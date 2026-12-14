interface SignedUpload {
  path: string;
  signedUrl: string;
  publicUrl: string;
  contentType: string;
}

export interface StoredObject {
  path: string;
  publicUrl: string;
}

export class UploadError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

async function requestSignedUpload(name: string, type: string, size: number, signal: AbortSignal): Promise<SignedUpload> {
  const response = await fetch("/api/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, type, size }),
    signal,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new UploadError(body.error ?? `Upload could not start (${response.status})`, response.status);
  return body as SignedUpload;
}

/** PUTs the bytes to the signed URL. XHR rather than fetch, because only XHR reports upload progress. */
function put(target: SignedUpload, body: Blob, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", target.signedUrl);
    xhr.setRequestHeader("Content-Type", target.contentType);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("Cache-Control", "max-age=3600");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = `Upload failed (${xhr.status})`;
      try {
        message = JSON.parse(xhr.responseText).message ?? message;
      } catch {}
      reject(new UploadError(message, xhr.status));
    };
    xhr.onerror = () => reject(new UploadError("Network error while uploading"));
    xhr.onabort = () => reject(new DOMException("Upload canceled", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

const MAX_PARALLEL_UPLOADS = 3;
let running = 0;
const waiting: (() => void)[] = [];

async function acquireSlot(signal: AbortSignal): Promise<() => void> {
  while (running >= MAX_PARALLEL_UPLOADS) {
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    signal.throwIfAborted();
  }
  running++;
  return () => {
    running--;
    // Wake everyone; each re-checks for a free slot (canceled waiters simply leave).
    for (const wake of waiting.splice(0)) wake();
  };
}

/** Uploads to the bucket (at most three at a time) and resolves with where the object was stored. */
export async function uploadToBucket(
  body: Blob,
  name: string,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<StoredObject> {
  const release = await acquireSlot(signal);
  try {
    return await uploadWithRetry(body, name, onProgress, signal);
  } finally {
    release();
  }
}

async function uploadWithRetry(
  body: Blob,
  name: string,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<StoredObject> {
  // A name can be taken between choosing it and finishing the upload; ask for a fresh one then.
  for (let attempt = 0; ; attempt++) {
    const target = await requestSignedUpload(name, body.type, body.size, signal);
    try {
      await put(target, body, onProgress, signal);
      return { path: target.path, publicUrl: target.publicUrl };
    } catch (error) {
      const duplicate = error instanceof UploadError && (error.status === 409 || /exists|duplicate/i.test(error.message));
      if (!duplicate || attempt >= 2) throw error;
    }
  }
}
