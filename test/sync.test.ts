// Sync against a real git server (git http-backend), with isomorphic-git on
// Node's file system: the same code the phone runs over the native plugin.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import git from "isomorphic-git";
import http from "isomorphic-git/http/node";
import { startGitServer, gitCli, type GitServer } from "./helpers/git-server.ts";
import { sync, syncMessage, setIdentity, recover, SyncError, PHONE_MARKER, describeResult, handOffConflict, conflictBranch, type GitContext } from "../src/git/sync.ts";

let server: GitServer;
let work: string;
let pc: string;
let ctx: GitContext;
let n = 0;

before(async () => {
  server = await startGitServer();
});
after(async () => {
  await server.close();
});

/** A bare remote with a small vault, a PC clone of it, and a depth-1 phone clone. */
beforeEach(async () => {
  n++;
  const scratch = mkdtempSync(join(tmpdir(), "elma-sync-"));
  const seed = join(scratch, "seed");
  fs.mkdirSync(join(seed, "Canon/People"), { recursive: true });
  writeFileSync(join(seed, "Canon/People/Clara.md"), "---\ntype: person\n---\nClara.\n\nSecond paragraph.\n");
  writeFileSync(join(seed, "Canon/People/Simon.md"), "Simon.\n");
  gitCli(seed, "init", "-q", "-b", "main");
  gitCli(seed, "add", "-A");
  gitCli(seed, "commit", "-q", "-m", "one");
  writeFileSync(join(seed, "Canon/People/Simon.md"), "Simon of Ferranido.\n");
  gitCli(seed, "commit", "-q", "-am", "two");
  gitCli(scratch, "clone", "-q", "--bare", seed, join(server.root, `elma${n}.git`));
  pc = join(scratch, "pc");
  gitCli(scratch, "clone", "-q", server.url(`elma${n}.git`), pc);
  work = join(scratch, "phone");
  await git.clone({ fs, http, dir: work, url: server.url(`elma${n}.git`), ref: "main", singleBranch: true, depth: 1, noTags: true });
  ctx = { fs, http, dir: work };
  await setIdentity(ctx, { name: "The Author", email: "1+author@users.noreply.github.com" });
});

const remoteLog = (): string[] => gitCli(pc, "log", "--format=%s", "origin/main").split("\n");
const pcPull = (): string => gitCli(pc, "pull", "-q", "--rebase");

function pcCommit(file: string, text: string, msg: string): void {
  writeFileSync(join(pc, file), text);
  gitCli(pc, "add", "-A");
  gitCli(pc, "commit", "-q", "-m", msg);
  gitCli(pc, "push", "-q");
}

describe("sync message", () => {
  test("follows Elma Sync, with the phone marker in the body", () => {
    const d = new Date(2026, 11, 10, 9, 5);
    assert.equal(syncMessage(["Canon/People/Clara.md"], d), `Vault sync (2026-12-10 09:05): Clara\n\n${PHONE_MARKER}\n`);
    assert.match(syncMessage(["a.md", "Maps/b.png"], d), /^Vault sync \(2026-12-10 09:05\): 2 files\n/);
    assert.match(syncMessage(["Maps/World_Map.png"], d), /: World_Map\.png\n/);
  });
});

describe("sync", () => {
  test("does nothing when nothing changed", async () => {
    const r = await sync(ctx);
    assert.deepEqual([r.committed, r.pulled, r.pushed], [0, 0, 0]);
    assert.equal(describeResult(r), "Already in sync; no changes.");
  });

  test("commits a local edit and pushes it", async () => {
    writeFileSync(join(work, "Canon/People/Clara.md"), "---\ntype: person\n---\nClara, edited on the phone.\n\nSecond paragraph.\n");
    const r = await sync(ctx, new Date(2026, 11, 10, 14, 5));
    assert.deepEqual([r.committed, r.pulled, r.pushed], [1, 0, 1]);
    gitCli(pc, "fetch", "-q");
    assert.equal(remoteLog()[0], "Vault sync (2026-12-10 14:05): Clara");
    assert.equal(gitCli(pc, "log", "-1", "--format=%an <%ae>|%b", "origin/main"), `The Author <1+author@users.noreply.github.com>|${PHONE_MARKER}`);
    assert.equal(describeResult(r), "Synced: 1 change committed, 1 commit pushed.");
  });

  test("commits new and deleted files", async () => {
    writeFileSync(join(work, "Canon/People/New.md"), "New.\n");
    rmSync(join(work, "Canon/People/Simon.md"));
    const r = await sync(ctx);
    assert.equal(r.committed, 2);
    pcPull();
    assert.ok(existsSync(join(pc, "Canon/People/New.md")));
    assert.ok(!existsSync(join(pc, "Canon/People/Simon.md")));
    assert.match(remoteLog()[0]!, /: 2 files$/);
  });

  test("pulls GitHub's commits (fast-forward) into the working tree", async () => {
    pcCommit("Canon/People/Simon.md", "Simon, changed on the PC.\n", "Vault sync (pc): Simon");
    const r = await sync(ctx);
    assert.deepEqual([r.committed, r.pulled, r.pushed], [0, 1, 0]);
    assert.equal(readFileSync(join(work, "Canon/People/Simon.md"), "utf8"), "Simon, changed on the PC.\n");
    assert.deepEqual(await statusClean(), true);
  });

  test("rebases a phone edit onto GitHub's commits and pushes a linear history", async () => {
    pcCommit("Canon/People/Simon.md", "Simon, changed on the PC.\n", "Vault sync (pc): Simon");
    writeFileSync(join(work, "Canon/People/Clara.md"), "---\ntype: person\n---\nClara, edited on the phone.\n\nSecond paragraph.\n");
    const r = await sync(ctx);
    assert.deepEqual([r.committed, r.pulled, r.pushed], [1, 1, 1]);
    pcPull();
    assert.deepEqual(remoteLog().slice(0, 3), [remoteLog()[0], "Vault sync (pc): Simon", "two"]);
    assert.match(remoteLog()[0]!, /^Vault sync \(.*\): Clara$/);
    assert.equal(gitCli(pc, "log", "--format=%p", "-1").split(" ").length, 1, "no merge commit");
    assert.equal(readFileSync(join(pc, "Canon/People/Clara.md"), "utf8"), "---\ntype: person\n---\nClara, edited on the phone.\n\nSecond paragraph.\n");
    assert.equal(readFileSync(join(work, "Canon/People/Simon.md"), "utf8"), "Simon, changed on the PC.\n");
    assert.deepEqual(await statusClean(), true);
  });

  test("merges edits to different parts of the same note", async () => {
    pcCommit("Canon/People/Clara.md", "---\ntype: person\n---\nClara.\n\nSecond paragraph, from the PC.\n", "pc edit");
    writeFileSync(join(work, "Canon/People/Clara.md"), "---\ntype: person\n---\nClara, from the phone.\n\nSecond paragraph.\n");
    await sync(ctx);
    assert.equal(
      readFileSync(join(work, "Canon/People/Clara.md"), "utf8"),
      "---\ntype: person\n---\nClara, from the phone.\n\nSecond paragraph, from the PC.\n",
    );
  });

  test("on a conflict: keeps the local commit, pushes nothing, names the files", async () => {
    pcCommit("Canon/People/Simon.md", "Simon, PC version.\n", "pc edit");
    writeFileSync(join(work, "Canon/People/Simon.md"), "Simon, phone version.\n");
    const remoteBefore = gitCli(pc, "rev-parse", "origin/main");
    await assert.rejects(sync(ctx), (e: unknown) => {
      assert.ok(e instanceof SyncError);
      assert.equal(e.step, "while pulling from GitHub");
      assert.deepEqual(e.conflicts, ["Canon/People/Simon.md"]);
      assert.match(e.message, /nothing was pushed/);
      return true;
    });
    gitCli(pc, "fetch", "-q");
    assert.equal(gitCli(pc, "rev-parse", "origin/main"), remoteBefore, "nothing pushed");
    const head = await git.log({ fs, dir: work, depth: 1 });
    assert.match(head[0]!.commit.message, /^Vault sync .*: Simon/, "local commit kept");
    assert.equal(readFileSync(join(work, "Canon/People/Simon.md"), "utf8"), "Simon, phone version.\n", "working tree untouched");
    assert.deepEqual(await statusClean(), true);
    // A second attempt stops the same way and adds nothing.
    await assert.rejects(sync(ctx), SyncError);
    assert.equal((await git.log({ fs, dir: work, depth: 3 })).filter((c) => c.commit.message.startsWith("Vault sync")).length, 1);
  });

  test("after a conflict, hands the phone's commit to a side branch and returns to GitHub's main", async () => {
    pcCommit("Canon/People/Simon.md", "Simon, PC version.\n", "pc edit");
    writeFileSync(join(work, "Canon/People/Simon.md"), "Simon, phone version.\n");
    await assert.rejects(sync(ctx), SyncError);
    const when = new Date(2026, 11, 10, 14, 5);
    const r = await handOffConflict(ctx, when);
    assert.equal(r.branch, "phone/conflict-2026-12-10-1405");
    assert.equal(conflictBranch(when), r.branch);
    assert.equal(r.commits, 1);
    assert.deepEqual(r.files, ["Canon/People/Simon.md"]);
    // GitHub has the phone's commit on the side branch, untouched main.
    gitCli(pc, "fetch", "-q");
    assert.equal(gitCli(pc, "show", `origin/${r.branch}:Canon/People/Simon.md`), "Simon, phone version.");
    assert.match(gitCli(pc, "log", "-1", "--format=%s", `origin/${r.branch}`), /^Vault sync .*: Simon$/);
    assert.equal(gitCli(pc, "log", "-1", "--format=%s", "origin/main"), "pc edit");
    // The phone is on GitHub's main, clean, and syncs normally again.
    assert.equal(readFileSync(join(work, "Canon/People/Simon.md"), "utf8"), "Simon, PC version.\n");
    assert.equal(await statusClean(), true);
    const after = await sync(ctx);
    assert.deepEqual([after.committed, after.pushed], [0, 0]);
    await assert.rejects(handOffConflict(ctx), /no commits that GitHub lacks/);
  });

  test("replays several unpushed commits in order", async () => {
    // Two syncs made offline leave two local commits.
    const offline = { ...ctx, http: { request: async () => Promise.reject(new Error("Failed to fetch")) } };
    writeFileSync(join(work, "Canon/People/A.md"), "A\n");
    await assert.rejects(sync(offline), /No connection to GitHub/);
    writeFileSync(join(work, "Canon/People/B.md"), "B\n");
    await assert.rejects(sync(offline), SyncError);
    pcCommit("Canon/People/Simon.md", "Simon, PC.\n", "pc edit");
    const r = await sync(ctx);
    assert.deepEqual([r.committed, r.pulled, r.pushed], [0, 1, 2]);
    pcPull();
    assert.deepEqual(remoteLog().slice(0, 3).map((s) => s.replace(/\(.*\)/, "()")), ["Vault sync (): B", "Vault sync (): A", "pc edit"]);
  });

  test("finishes a branch move a crash interrupted, instead of committing a revert", async () => {
    pcCommit("Canon/People/Simon.md", "Simon, PC.\n", "pc edit");
    const from = await git.resolveRef({ fs, dir: work, ref: "HEAD" });
    await git.fetch({ fs, http, dir: work, ref: "main", singleBranch: true });
    const to = await git.resolveRef({ fs, dir: work, ref: "refs/remotes/origin/main" });
    // The crash: marker written and branch moved, files not yet.
    writeFileSync(join(work, ".git/elma-sync-move"), `${from}\n${to}\n`);
    await git.writeRef({ fs, dir: work, ref: "refs/heads/main", value: to, force: true });
    assert.equal(await recover(ctx, "main"), true);
    assert.equal(readFileSync(join(work, "Canon/People/Simon.md"), "utf8"), "Simon, PC.\n");
    const r = await sync(ctx);
    assert.equal(r.committed, 0);
  });
});

async function statusClean(): Promise<boolean> {
  const m = await git.statusMatrix({ fs, dir: work });
  return m.every(([, h, w, s]) => h === 1 && w === 1 && s === 1);
}
