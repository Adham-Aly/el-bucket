"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { classify, type MediaKind } from "@/lib/media-types";

import { prepareForUpload } from "./compress";
import { isAbortError } from "./compress/errors";
import { uploadToBucket, type StoredObject } from "./upload";

export type UploadStatus = "rejected" | "preparing" | "compressing" | "uploading" | "done" | "error" | "canceled";

export interface UploadItem {
  id: string;
  file: File;
  kind: MediaKind | null;
  status: UploadStatus;
  /** 0–1, or null when indeterminate. */
  progress: number | null;
  detail: string | null;
  /** Size actually sent (differs from file.size when compressed). */
  uploadedSize: number | null;
  /** Stored object path once uploaded. */
  path: string | null;
  /** Public URL once uploaded. */
  url: string | null;
  error: string | null;
  /** Files added together (one drop, one pick, one paste) share a batch. */
  batch: number;
}

export interface UploadedEvent {
  stored: StoredObject;
  /** Public URLs of every finished upload in the same batch so far, in the order they were added. */
  batchUrls: string[];
}

const ACTIVE: UploadStatus[] = ["preparing", "compressing", "uploading"];
export const isActive = (item: UploadItem) => ACTIVE.includes(item.status);

let nextId = 0;
let nextBatch = 0;

export function useUploadQueue(onUploaded: (event: UploadedEvent) => void) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  const controllers = useRef(new Map<string, AbortController>());
  const onUploadedRef = useRef(onUploaded);
  useEffect(() => {
    onUploadedRef.current = onUploaded;
  }, [onUploaded]);

  const update = useCallback((id: string, patch: Partial<UploadItem>) => {
    setItems((all) => all.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const process = useCallback(
    async (id: string, file: File) => {
      const classified = classify(file.name, file.type);
      if (!classified) return;
      const controller = new AbortController();
      controllers.current.set(id, controller);
      const { signal } = controller;
      try {
        update(id, { status: "preparing", progress: null, detail: null, error: null });
        const prepared = await prepareForUpload(
          file,
          classified,
          ({ progress, detail }) => update(id, { status: "compressing", progress: progress ?? null, detail: detail ?? null }),
          signal,
        );
        update(id, {
          status: "uploading",
          progress: 0,
          detail: prepared.compressed ? `Compressed to ${prepared.name}` : null,
          uploadedSize: prepared.blob.size,
        });
        const stored = await uploadToBucket(prepared.blob, prepared.name, (progress) => update(id, { progress }), signal);
        update(id, { status: "done", progress: 1, path: stored.path, url: stored.publicUrl });
        const batch = itemsRef.current.find((item) => item.id === id)?.batch;
        const batchUrls = itemsRef.current
          .filter((item) => item.batch === batch && (item.id === id || (item.status === "done" && item.url)))
          .reverse() // newest batches are listed first, but within a batch keep the order files were added
          .map((item) => (item.id === id ? stored.publicUrl : item.url!));
        onUploadedRef.current({ stored, batchUrls });
      } catch (error) {
        if (signal.aborted || isAbortError(error)) {
          update(id, { status: "canceled", progress: null, detail: null });
        } else {
          console.error(`Uploading ${file.name} failed`, error);
          update(id, { status: "error", progress: null, error: error instanceof Error ? error.message : String(error) });
        }
      } finally {
        controllers.current.delete(id);
      }
    },
    [update],
  );

  const add = useCallback(
    (files: File[]) => {
      const batch = nextBatch++;
      const added: UploadItem[] = files.map((file) => {
        const classified = classify(file.name, file.type);
        return {
          id: `upload-${nextId++}`,
          file,
          kind: classified?.kind ?? null,
          status: classified ? "preparing" : "rejected",
          progress: null,
          detail: null,
          uploadedSize: null,
          path: null,
          url: null,
          batch,
          error: classified ? null : "Only images and videos can be uploaded",
        };
      });
      setItems((all) => [...added.reverse(), ...all]);
      for (const item of added) if (item.kind) void process(item.id, item.file);
    },
    [process],
  );

  const cancel = useCallback((id: string) => controllers.current.get(id)?.abort(), []);

  const retry = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id);
      if (item?.kind) void process(item.id, item.file);
    },
    [items, process],
  );

  const dismiss = useCallback((id: string) => {
    controllers.current.get(id)?.abort();
    setItems((all) => all.filter((item) => item.id !== id));
  }, []);

  const clearFinished = useCallback(() => setItems((all) => all.filter(isActive)), []);

  const busy = items.some(isActive);

  // Leaving mid-upload would silently lose the file.
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  // Long compressions on phones die if the screen locks; keep it awake while working.
  useEffect(() => {
    if (!busy || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let released = false;
    const acquire = () =>
      navigator.wakeLock.request("screen").then(
        (sentinel) => (released ? void sentinel.release() : (lock = sentinel)),
        () => {},
      );
    const onVisible = () => document.visibilityState === "visible" && void acquire();
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      released = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release();
    };
  }, [busy]);

  return { items, add, cancel, retry, dismiss, clearFinished, busy };
}
