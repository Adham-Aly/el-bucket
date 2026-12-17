"use client";

import {
  ArrowDownAZ,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  File as FileIcon,
  Film,
  Folder,
  FolderOpen,
  ImageIcon,
  RefreshCw,
  Scissors,
  Trash2,
} from "lucide-react";
import { createContext, use, useEffect, useMemo, useState } from "react";

import { formatBytes, formatRelativeTime } from "@/lib/format";
import type { FileNode, TreeNode } from "@/lib/tree";

import { fileKind } from "./media-viewer";

interface RowActions {
  fresh: ReadonlySet<string>;
  /** Reserve the chevron column for files only when there are folders to line up with. */
  gutter: boolean;
  onView: (file: FileNode) => void;
  onCopy: (file: FileNode) => Promise<boolean>;
  onEdit: (file: FileNode) => void;
  onDelete: (file: FileNode) => void;
}

const RowActionsContext = createContext<RowActions | null>(null);

type SortOrder = "name" | "recent";

interface FileTreeProps {
  tree: TreeNode[] | null;
  loading: boolean;
  error: string | null;
  fresh: ReadonlySet<string>;
  onRefresh: () => void;
  onView: (file: FileNode) => void;
  onCopy: (file: FileNode) => Promise<boolean>;
  onEdit: (file: FileNode) => void;
  onDelete: (file: FileNode) => void;
}

export function countFiles(nodes: TreeNode[]): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  for (const node of nodes) {
    if (node.type === "file") {
      count++;
      bytes += node.size;
    } else {
      const inner = countFiles(node.children);
      count += inner.count;
      bytes += inner.bytes;
    }
  }
  return { count, bytes };
}

function latest(node: TreeNode): string {
  if (node.type === "file") return node.updatedAt;
  return node.children.map(latest).sort().at(-1) ?? "";
}

function sortNodes(nodes: TreeNode[], order: SortOrder): TreeNode[] {
  return [...nodes]
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      if (order === "recent") return latest(b).localeCompare(latest(a));
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    })
    .map((node) => (node.type === "folder" ? { ...node, children: sortNodes(node.children, order) } : node));
}

export function FileTree({ tree, loading, error, fresh, onRefresh, onView, onCopy, onEdit, onDelete }: FileTreeProps) {
  const [order, setOrder] = useState<SortOrder>("recent");
  const sorted = useMemo(() => (tree ? sortNodes(tree, order) : null), [tree, order]);
  const totals = useMemo(() => countFiles(tree ?? []), [tree]);
  const gutter = useMemo(() => (tree ?? []).some((node) => node.type === "folder"), [tree]);
  const actions = useMemo(
    () => ({ fresh, gutter, onView, onCopy, onEdit, onDelete }),
    [fresh, gutter, onView, onCopy, onEdit, onDelete],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">In the bucket</h2>
        {tree && (
          <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted">
            {totals.count}
          </span>
        )}
        <div className="ml-auto flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setOrder(order === "name" ? "recent" : "name")}
            title={order === "name" ? "Sorted by name. Sort by most recent" : "Sorted by most recent. Sort by name"}
            aria-label={order === "name" ? "Sort by most recent" : "Sort by name"}
            className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            {order === "name" ? <ArrowDownAZ className="size-4" /> : <Clock className="size-4" />}
            {order === "name" ? "Name" : "Recent"}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh"
            title="Refresh"
            className="flex size-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2" role="tree" aria-label="Files in the bucket">
        {error && !sorted ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted">
            <p>{error}</p>
            <button type="button" onClick={onRefresh} className="font-medium text-accent hover:underline">
              Try again
            </button>
          </div>
        ) : !sorted ? (
          <TreeSkeleton />
        ) : sorted.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted">Nothing here yet. Uploads show up here.</p>
        ) : (
          <RowActionsContext value={actions}>
            {sorted.map((node) => (
              <TreeItem key={node.path} node={node} depth={0} />
            ))}
          </RowActionsContext>
        )}
      </div>

      {tree && totals.count > 0 && (
        <div className="border-t border-border px-4 py-2.5 text-xs text-muted tabular-nums">
          {totals.count} {totals.count === 1 ? "file" : "files"} · {formatBytes(totals.bytes)}
        </div>
      )}
    </div>
  );
}

function TreeItem({ node, depth }: { node: TreeNode; depth: number }) {
  const [open, setOpen] = useState(true);
  const indent = { paddingLeft: `${depth * 14 + 8}px` };

  if (node.type === "folder") {
    const Icon = open ? FolderOpen : Folder;
    return (
      <div role="treeitem" aria-expanded={open} aria-selected={false}>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          style={indent}
          className="flex w-full items-center gap-1.5 rounded-lg py-1.5 pr-2 text-left text-sm transition-colors hover:bg-surface-muted"
        >
          <ChevronRight className={`size-3.5 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
          <Icon className="size-4 shrink-0 text-muted" strokeWidth={1.75} />
          <span className="truncate font-medium">{node.name}</span>
          <span className="ml-auto pl-2 text-xs text-muted tabular-nums">{countFiles(node.children).count}</span>
        </button>
        {open && (
          <div role="group" className="relative">
            <span
              className="absolute top-0 bottom-1 w-px bg-border"
              style={{ left: `${depth * 14 + 15}px` }}
              aria-hidden
            />
            {node.children.map((child) => (
              <TreeItem key={child.path} node={child} depth={depth + 1} />
            ))}
          </div>
        )}
      </div>
    );
  }

  return <FileRow node={node} indent={indent} />;
}

function FileRow({ node, indent }: { node: FileNode; indent: React.CSSProperties }) {
  const { fresh, gutter, onView, onCopy, onEdit, onDelete } = use(RowActionsContext)!;
  const [copied, setCopied] = useState(false);
  const kind = fileKind(node);
  const Icon = kind === "video" ? Film : kind === "image" ? ImageIcon : FileIcon;
  const date = formatRelativeTime(node.updatedAt);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <div
      role="treeitem"
      aria-selected={false}
      style={indent}
      className={`group flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-surface-muted ${fresh.has(node.path) ? "fresh-row" : ""}`}
    >
      <button
        type="button"
        onClick={() => onView(node)}
        title={`${node.name}\n${formatBytes(node.size)} · ${node.updatedAt ? new Date(node.updatedAt).toLocaleString() : ""}`}
        className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left outline-none focus-visible:underline"
      >
        <span
          className={`flex size-7 shrink-0 items-center justify-center rounded-md ${gutter ? "ml-5" : ""} ${
            kind === "video" ? "bg-video/10 text-video" : kind === "image" ? "bg-image/10 text-image" : "bg-surface-muted text-muted"
          }`}
        >
          <Icon className="size-3.5" strokeWidth={2} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm leading-5">{node.name}</span>
          <span className="block truncate text-xs leading-4 text-muted tabular-nums">
            {formatBytes(node.size)}
            {date && ` · ${date}`}
          </span>
        </span>
      </button>
      {/* Copy · View · Edit · Delete. Images keep an empty Edit slot so every row's buttons line up. */}
      <div className="flex shrink-0 items-center">
        <RowButton label={copied ? "Link copied" : "Copy link"} onClick={async () => setCopied(await onCopy(node))}>
          {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
        </RowButton>
        <RowButton label="View" onClick={() => onView(node)}>
          <Eye className="size-4" />
        </RowButton>
        {kind === "video" ? (
          <RowButton label="Edit" onClick={() => onEdit(node)}>
            <Scissors className="size-4" />
          </RowButton>
        ) : (
          <span className="size-8 shrink-0" aria-hidden />
        )}
        <RowButton label="Delete" tone="danger" onClick={() => onDelete(node)}>
          <Trash2 className="size-4" />
        </RowButton>
      </div>
    </div>
  );
}

function RowButton({
  label,
  onClick,
  tone = "default",
  children,
}: {
  label: string;
  onClick: () => void;
  tone?: "default" | "danger";
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`flex size-8 shrink-0 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 ${
        tone === "danger"
          ? "text-danger hover:bg-danger/10 focus-visible:ring-danger/40"
          : "text-muted hover:bg-border/60 hover:text-foreground focus-visible:ring-accent/40"
      }`}
    >
      {children}
    </button>
  );
}

function TreeSkeleton() {
  return (
    <div className="flex flex-col gap-1 px-2 py-1" aria-hidden>
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex items-center gap-2.5 py-1.5 pl-5">
          <div className="size-7 animate-pulse rounded-md bg-surface-muted" />
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="h-3 animate-pulse rounded bg-surface-muted" style={{ width: `${55 + ((i * 17) % 35)}%` }} />
            <div className="h-2.5 w-1/3 animate-pulse rounded bg-surface-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}
