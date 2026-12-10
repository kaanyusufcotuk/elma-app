// What the native file system reports to isomorphic-git for stat/lstat.

export interface StatLike {
  type: "file" | "dir";
  mode: number;
  size: number;
  ino: number;
  uid: number;
  gid: number;
  dev: number;
  mtimeMs: number;
  ctimeMs: number;
  mtimeSeconds: number;
  mtimeNanoseconds: number;
  ctimeSeconds: number;
  ctimeNanoseconds: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

/** The fields android/…/IndexWriter.java writes for a fresh clone; the two must agree. */
export function statLike(type: "file" | "dir", size: number, mtimeMs: number): StatLike {
  const seconds = Math.floor(mtimeMs / 1000);
  const nanos = (mtimeMs % 1000) * 1_000_000;
  return {
    type,
    mode: type === "dir" ? 0o40000 : 0o100644,
    size,
    ino: 0,
    uid: 0,
    gid: 0,
    dev: 0,
    mtimeMs,
    ctimeMs: mtimeMs,
    mtimeSeconds: seconds,
    mtimeNanoseconds: nanos,
    ctimeSeconds: seconds,
    ctimeNanoseconds: nanos,
    isFile: () => type === "file",
    isDirectory: () => type === "dir",
    isSymbolicLink: () => false,
  };
}
