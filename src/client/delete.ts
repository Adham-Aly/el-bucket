/** Deletes one file from the bucket by its object key. */
export async function deleteFromBucket(path: string): Promise<void> {
  const response = await fetch("/api/files", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (response.ok || response.status === 404) return; // Already gone is as good as deleted.
  const body = await response.json().catch(() => ({}));
  throw new Error(body.error ?? `Delete failed (${response.status})`);
}
