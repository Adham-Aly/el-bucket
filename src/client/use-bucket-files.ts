"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { TreeNode } from "@/lib/tree";

interface State {
  tree: TreeNode[] | null;
  error: string | null;
  loading: boolean;
}

export function useBucketFiles() {
  const [state, setState] = useState<State>({ tree: null, error: null, loading: true });
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState((s) => ({ ...s, loading: true }));
    try {
      const response = await fetch("/api/files", { cache: "no-store", signal: controller.signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not load files");
      setState({ tree: body.tree, error: null, loading: false });
    } catch (error) {
      if (controller.signal.aborted) return;
      setState((s) => ({ ...s, error: error instanceof Error ? error.message : String(error), loading: false }));
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => request.current?.abort();
  }, [refresh]);

  return { ...state, refresh };
}
