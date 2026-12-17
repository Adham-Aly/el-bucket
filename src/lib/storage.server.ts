import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { BUCKET } from "./config";
import { extensionOf } from "./media-types";
import type { TreeNode } from "./tree";

let client: SupabaseClient | undefined;

function supabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set");
  }
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

const bucket = () => supabase().storage.from(BUCKET);

/**
 * Public URL of an object, tagged with a version. Supabase's CDN keeps serving
 * a deleted object for about a minute, so a name reused right after a delete
 * (edit, delete the original, edit again) would otherwise hand out the old
 * file, and chat apps can cache that preview for good.
 */
function publicUrl(path: string, version: string): string {
  return `${bucket().getPublicUrl(path).data.publicUrl}?v=${encodeURIComponent(version)}`;
}

const PAGE_SIZE = 1000;
/** Supabase creates these so an empty folder can exist; they are not real files. */
const PLACEHOLDER = ".emptyFolderPlaceholder";

/** Lists the whole bucket, descending into folders, as a tree. */
export async function listTree(prefix = ""): Promise<TreeNode[]> {
  const entries = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await bucket().list(prefix, {
      limit: PAGE_SIZE,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw error;
    entries.push(...data);
    if (data.length < PAGE_SIZE) break;
  }

  return Promise.all(
    entries
      .filter((entry) => entry.name !== PLACEHOLDER)
      .map(async (entry): Promise<TreeNode> => {
        const path = prefix ? `${prefix}/${entry.name}` : entry.name;
        // Folders are listed with a null id and no metadata.
        if (entry.id === null) {
          return { type: "folder", name: entry.name, path, children: await listTree(path) };
        }
        const metadata = (entry.metadata ?? {}) as { size?: number; mimetype?: string };
        const updatedAt = entry.updated_at ?? entry.created_at ?? "";
        return {
          type: "file",
          name: entry.name,
          path,
          size: metadata.size ?? 0,
          mime: metadata.mimetype ?? "",
          updatedAt,
          url: publicUrl(path, (Date.parse(updatedAt) || 0).toString(36)),
        };
      }),
  );
}

/**
 * Turns a user's file name into a valid Storage object key. Storage only
 * accepts a narrow ASCII character set, so accents are folded and anything
 * else becomes an underscore.
 */
export function sanitizeFileName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\w\-. ()]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+/, "")
    .trim();
  const extension = extensionOf(cleaned);
  const stem = (extension ? cleaned.slice(0, -(extension.length + 1)) : cleaned).slice(0, 180).trim();
  return `${stem || "upload"}${extension ? `.${extension}` : ""}`;
}

/** Picks `name`, or `name (1)`, `name (2)`… so an upload never overwrites an existing file. */
async function uniqueKey(name: string): Promise<string> {
  const extension = extensionOf(name);
  const stem = extension ? name.slice(0, -(extension.length + 1)) : name;
  const { data, error } = await bucket().list("", { limit: PAGE_SIZE, search: stem });
  if (error) throw error;
  const taken = new Set(data.map((entry) => entry.name.toLowerCase()));
  const suffix = extension ? `.${extension}` : "";
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? name : `${stem} (${n})${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export async function createUploadUrl(fileName: string) {
  const path = await uniqueKey(sanitizeFileName(fileName));
  const { data, error } = await bucket().createSignedUploadUrl(path, { upsert: false });
  if (error) throw error;
  return { path: data.path, signedUrl: data.signedUrl, publicUrl: publicUrl(data.path, Date.now().toString(36)) };
}

/**
 * Whether `path` can name a single object: non-empty slash-separated segments,
 * no `.`/`..`, no control characters and no `*`, so it can never stand for a
 * folder, a prefix or a pattern.
 */
export function isObjectKey(path: unknown): path is string {
  if (typeof path !== "string" || path.length === 0 || path.length > 1024) return false;
  if (/[\u0000-\u001f\u007f*]/.test(path)) return false;
  const segments = path.split("/");
  const name = segments.at(-1);
  return segments.every((segment) => segment.trim() && segment !== "." && segment !== "..") && name !== PLACEHOLDER;
}

/**
 * Deletes exactly one file. Resolves false when no file has that key (a folder
 * of that name doesn't count), so nothing but the named object is ever removed.
 */
export async function deleteObject(path: string): Promise<boolean> {
  const slash = path.lastIndexOf("/");
  const folder = slash === -1 ? "" : path.slice(0, slash);
  const name = path.slice(slash + 1);
  const { data: entries, error: listError } = await bucket().list(folder, { limit: PAGE_SIZE, search: name });
  if (listError) throw listError;
  // Folders are listed with a null id; only a real object with this exact name may go.
  if (!entries.some((entry) => entry.name === name && entry.id !== null)) return false;
  const { data, error } = await bucket().remove([path]);
  if (error) throw error;
  return data.length > 0;
}
