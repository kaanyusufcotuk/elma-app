// End to end, the phone's way: the native (Java) streamed clone, then
// isomorphic-git syncs on it, with every fetched pack exploded natively.
// Java's code is the app's own (android/…/git), run on the JVM here.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "isomorphic-git/http/node";
import { startGitServer, gitCli, type GitServer } from "./helpers/git-server.ts";
import { sync, setIdentity, changedFiles } from "../src/git/sync.ts";
import { statLike } from "../src/git/stat.ts";

const javaSrc = "android/app/src/main/java/com/kaanyusufcotuk/elma";
let server: GitServer;
let classes: string;

function hasJavac(): boolean {
  try {
    execFileSync("javac", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const java = (...args: string[]): string =>
  execFileSync("java", ["-cp", classes, "NativeGit", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

before(async () => {
  server = await startGitServer();
  classes = mkdtempSync(join(tmpdir(), "elma-classes-"));
  if (hasJavac()) {
    const sources = [...readdirSync(`${javaSrc}/git`).map((f) => `${javaSrc}/git/${f}`), `${javaSrc}/files/VaultFiles.java`, "test/helpers/NativeGit.java"];
    execFileSync("javac", ["-d", classes, ...sources], { stdio: "ignore" });
  }
});
after(async () => server.close());

/** Node's fs, but stat reports what the phone's native file system reports. */
function phoneFs(reads: string[]): typeof fs {
  const p = fs.promises;
  const stat = async (path: string) => {
    const s = await p.stat(path);
    return statLike(s.isDirectory() ? "dir" : "file", s.isDirectory() ? 0 : s.size, s.mtimeMs - (s.mtimeMs % 1));
  };
  const readFile = async (path: string, opts?: unknown) => {
    if (!path.includes("/.git/")) reads.push(path);
    return p.readFile(path, opts as never);
  };
  return { ...fs, promises: { ...p, stat, lstat: stat, readFile } } as unknown as typeof fs;
}

test("native clone, then sync with isomorphic-git", { skip: !hasJavac() && "no JDK" }, async () => {
  const scratch = mkdtempSync(join(tmpdir(), "elma-e2e-"));
  const seed = join(scratch, "seed");
  fs.mkdirSync(join(seed, "Canon/People"), { recursive: true });
  fs.mkdirSync(join(seed, "Maps"), { recursive: true });
  writeFileSync(join(seed, "Canon/People/Clara.md"), "Clara.\n");
  writeFileSync(join(seed, "Maps/map.png"), Buffer.alloc(2_000_000, 7));
  gitCli(seed, "init", "-q", "-b", "main");
  gitCli(seed, "add", "-A");
  gitCli(seed, "commit", "-q", "-m", "one");
  gitCli(scratch, "clone", "-q", "--bare", seed, join(server.root, "e2e.git"));
  const pc = join(scratch, "pc");
  gitCli(scratch, "clone", "-q", server.url("e2e.git"), pc);

  const work = join(scratch, "phone");
  const head = java("clone", server.url("e2e.git"), "main", work);
  assert.equal(head, gitCli(pc, "rev-parse", "HEAD"));

  const reads: string[] = [];
  const ctx = { fs: phoneFs(reads), http, dir: work, afterFetch: async () => void java("explode", join(work, ".git")) };
  await setIdentity(ctx, { name: "The Author", email: "1+author@users.noreply.github.com" });

  // The native index matches native stats: status reads no file of the vault.
  assert.deepEqual(await changedFiles(ctx), []);
  assert.deepEqual(reads, [], "status should trust the index the clone wrote");

  writeFileSync(join(pc, "Canon/People/Simon.md"), "Simon.\n");
  gitCli(pc, "add", "-A");
  gitCli(pc, "commit", "-q", "-m", "pc");
  gitCli(pc, "push", "-q");
  writeFileSync(join(work, "Canon/People/Clara.md"), "Clara, from the phone.\n");
  const r = await sync(ctx);
  assert.deepEqual([r.committed, r.pulled, r.pushed], [1, 1, 1]);
  assert.equal(readdirSync(join(work, ".git/objects/pack")).length, 0, "fetched packs are exploded");
  assert.equal(readFileSync(join(work, "Canon/People/Simon.md"), "utf8"), "Simon.\n");

  gitCli(pc, "pull", "-q", "--rebase");
  assert.equal(readFileSync(join(pc, "Canon/People/Clara.md"), "utf8"), "Clara, from the phone.\n");
  gitCli(work, "fsck", "--no-dangling");
  assert.equal(gitCli(work, "status", "--porcelain"), "");
});
