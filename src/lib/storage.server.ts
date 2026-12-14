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
        return {
          type: "file",
          name: entry.name,
          path,
          size: metadata.size ?? 0,
          mime: metadata.mimetype ?? "",
          updatedAt: entry.updated_at ?? entry.created_at ?? "",
          url: bucket().getPublicUrl(path).data.publicUrl,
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
  return { path: data.path, signedUrl: data.signedUrl, publicUrl: bucket().getPublicUrl(data.path).data.publicUrl };
}
