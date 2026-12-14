export type TreeNode = FolderNode | FileNode;

export interface FolderNode {
  type: "folder";
  name: string;
  path: string;
  children: TreeNode[];
}

export interface FileNode {
  type: "file";
  name: string;
  path: string;
  size: number;
  mime: string;
  updatedAt: string;
  url: string;
}
