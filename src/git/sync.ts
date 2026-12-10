// Sync, as Elma Sync does it on the PC (reference/plugins/elma-sync/main.js):
// commit local changes as "Vault sync (<date>): …" → pull with rebase → push.
// Nothing is ever discarded: on a conflict the rebase is abandoned, the local
// commit stays as it was, nothing is pushed, and the clashing files are named.
//
// isomorphic-git has no rebase, so the local commits are replayed here: each is
// merged onto the new tip without touching the branch, the working tree or the
// index, and recommitted with a single parent. Only when every commit replays
// cleanly does the branch move, so an "abort" leaves everything untouched.
import git, { Errors, type PromiseFsClient, type HttpClient } from "isomorphic-git";

export interface Identity {
  name: string;
  email: string;
}

export interface GitContext {
  fs: PromiseFsClient;
  http: HttpClient;
  /** Working tree; the git directory is dir/.git. */
  dir: string;
  /** Runs after each fetch, before anything reads the new objects (on the phone: explode packs). */
  afterFetch?: () => Promise<void>;
}

export interface SyncResult {
  committed: number;
  changedFiles: string[];
  pulled: number;
  pushed: number;
}

export type SyncStep = "before starting" | "while committing changes" | "while pulling from GitHub" | "while pushing to GitHub";

export class SyncError extends Error {
  readonly step: SyncStep;
  /** Files changed both here and on GitHub. */
  readonly conflicts: string[];

  constructor(step: SyncStep, message: string, conflicts: string[] = []) {
    super(message);
    this.step = step;
    this.conflicts = conflicts;
  }
}

/** The marker line that says a commit came from the phone (the author's choice, PLAN.md). */
export const PHONE_MARKER = "Synced from the Elma app (phone).";

const MOVE_MARKER = ".git/elma-sync-move";

const pad = (n: number): string => String(n).padStart(2, "0");

export function syncStamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Elma Sync's message: one file names it (without .md), several are counted. */
export function syncMessage(changed: string[], d: Date): string {
  const summary =
    changed.length === 1 ? changed[0]!.replace(/^.*\//, "").replace(/\.md$/, "") : `${changed.length} files`;
  return `Vault sync (${syncStamp(d)}): ${summary}\n\n${PHONE_MARKER}\n`;
}

async function readText(ctx: GitContext, path: string): Promise<string | null> {
  try {
    return (await ctx.fs.promises.readFile(`${ctx.dir}/${path}`, { encoding: "utf8" })) as string;
  } catch {
    return null;
  }
}

export async function identity(ctx: GitContext): Promise<Identity | null> {
  const name = (await git.getConfig({ fs: ctx.fs, dir: ctx.dir, path: "user.name" })) as string | undefined;
  const email = (await git.getConfig({ fs: ctx.fs, dir: ctx.dir, path: "user.email" })) as string | undefined;
  return name && email ? { name, email } : null;
}

export async function setIdentity(ctx: GitContext, who: Identity): Promise<void> {
  await git.setConfig({ fs: ctx.fs, dir: ctx.dir, path: "user.name", value: who.name });
  await git.setConfig({ fs: ctx.fs, dir: ctx.dir, path: "user.email", value: who.email });
}

/** Files that differ from HEAD (added, modified or deleted), as git status lists them. */
export async function changedFiles(ctx: GitContext, cache: object = {}): Promise<string[]> {
  const matrix = await git.statusMatrix({ fs: ctx.fs, dir: ctx.dir, cache });
  return matrix.filter(([, head, work, stage]) => !(head === 1 && work === 1 && stage === 1)).map(([f]) => f);
}

/**
 * Puts the working tree and index on newHead after the branch moved there.
 * A marker records the move first, so a crash between moving the branch and
 * writing the files is finished on the next sync instead of being mistaken
 * for local edits (which would be committed as a revert).
 */
async function moveBranch(ctx: GitContext, branch: string, from: string, to: string): Promise<void> {
  await ctx.fs.promises.writeFile(`${ctx.dir}/${MOVE_MARKER}`, `${from}\n${to}\n`);
  await git.writeRef({ fs: ctx.fs, dir: ctx.dir, ref: `refs/heads/${branch}`, value: to, force: true });
  await finishMove(ctx, branch, from, to);
}

async function finishMove(ctx: GitContext, branch: string, from: string, to: string): Promise<void> {
  const cache = {};
  const paths = await diffPaths(ctx, from, to, cache);
  if (paths.length) {
    await git.checkout({ fs: ctx.fs, dir: ctx.dir, ref: branch, force: true, filepaths: paths, cache });
  }
  await ctx.fs.promises.unlink(`${ctx.dir}/${MOVE_MARKER}`);
}

async function diffPaths(ctx: GitContext, a: string, b: string, cache: object): Promise<string[]> {
  const out: string[] = [];
  await git.walk({
    fs: ctx.fs,
    dir: ctx.dir,
    cache,
    trees: [git.TREE({ ref: a }), git.TREE({ ref: b })],
    map: async (filepath, [x, y]) => {
      if (filepath === ".") return true;
      const tx = x ? await x.type() : undefined;
      const ty = y ? await y.type() : undefined;
      if (tx === "tree" || ty === "tree") {
        if (tx === ty && (await x!.oid()) === (await y!.oid())) return null; // same subtree: skip it
        if (tx === "tree" && ty === "tree") return true;
      }
      if ((tx === "blob" || ty === "blob") && (tx !== ty || (await x!.oid()) !== (await y!.oid()))) out.push(filepath);
      return true;
    },
  });
  return out;
}

/** Commits reachable from `to` but not from `from`, newest first (first parents; capped). */
async function commitsBetween(ctx: GitContext, from: string | null, to: string, cache: object, cap = 1000): Promise<string[]> {
  const stop = new Set<string>();
  if (from) {
    // What `from` reaches, back 300 commits (a branch forked earlier than that is counted in full).
    const queue = [from];
    while (queue.length && stop.size < 300) {
      const oid = queue.pop()!;
      if (stop.has(oid)) continue;
      stop.add(oid);
      try {
        const { commit } = await git.readCommit({ fs: ctx.fs, dir: ctx.dir, oid, cache });
        queue.push(...commit.parent);
      } catch {
        // Beyond the shallow boundary.
      }
    }
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const queue = [to];
  while (queue.length && out.length < cap) {
    const oid = queue.shift()!;
    if (stop.has(oid) || seen.has(oid)) continue;
    seen.add(oid);
    out.push(oid);
    try {
      const { commit } = await git.readCommit({ fs: ctx.fs, dir: ctx.dir, oid, cache });
      queue.push(...commit.parent);
    } catch {
      // Beyond the shallow boundary.
    }
  }
  return out;
}

/** Replays `local` (oldest first) onto `onto`; returns the new tip. Throws MergeConflictError untouched. */
async function replay(ctx: GitContext, onto: string, local: string[], who: Identity): Promise<string> {
  let tip = onto;
  const cache = {};
  for (const oid of local) {
    const { commit } = await git.readCommit({ fs: ctx.fs, dir: ctx.dir, oid, cache });
    if (commit.parent.length !== 1) throw new Error(`Commit ${oid.slice(0, 7)} is a merge; the phone only replays its own commits.`);
    const merged = await git.merge({
      fs: ctx.fs,
      dir: ctx.dir,
      cache,
      ours: tip,
      theirs: oid,
      noUpdateBranch: true,
      abortOnConflict: true,
      fastForward: false,
      author: who,
      message: "replay",
    });
    if (merged.alreadyMerged || !merged.tree) continue;
    const now = Math.floor(Date.now() / 1000);
    tip = await git.writeCommit({
      fs: ctx.fs,
      dir: ctx.dir,
      commit: {
        tree: merged.tree,
        parent: [tip],
        author: commit.author,
        committer: { ...who, timestamp: now, timezoneOffset: new Date().getTimezoneOffset() },
        message: commit.message,
      },
    });
  }
  return tip;
}

/** Finishes a move a crash interrupted; call before anything reads the working tree. */
export async function recover(ctx: GitContext, branch: string): Promise<boolean> {
  const marker = await readText(ctx, MOVE_MARKER);
  if (marker === null) return false;
  const [from, to] = marker.trim().split("\n");
  if (from && to) await finishMove(ctx, branch, from, to);
  else await ctx.fs.promises.unlink(`${ctx.dir}/${MOVE_MARKER}`);
  return true;
}

export async function sync(ctx: GitContext, now: Date = new Date()): Promise<SyncResult> {
  const { fs, dir } = ctx;
  let step: SyncStep = "before starting";
  try {
    const branch = await git.currentBranch({ fs, dir });
    if (!branch) throw new SyncError(step, "The vault is not on a branch (detached HEAD). Ask Claude to put it back on main.");
    await recover(ctx, branch);
    const who = await identity(ctx);
    if (!who) throw new SyncError(step, "The app does not know who you are on GitHub yet. Open Sync settings and check the token.");

    step = "while committing changes";
    const changed = await changedFiles(ctx);
    if (changed.length) {
      for (const filepath of changed) {
        const exists = await fs.promises.stat(`${dir}/${filepath}`).then(
          () => true,
          () => false,
        );
        if (exists) await git.add({ fs, dir, filepath });
        else await git.remove({ fs, dir, filepath });
      }
      await git.commit({ fs, dir, message: syncMessage(changed, now), author: who, committer: who });
    }

    step = "while pulling from GitHub";
    const before = await git.resolveRef({ fs, dir, ref: "HEAD" });
    const remoteRef = `refs/remotes/origin/${branch}`;
    const oldRemote = await git.resolveRef({ fs, dir, ref: remoteRef }).catch(() => null);
    await git.fetch({ fs, http: ctx.http, dir, remote: "origin", ref: branch, singleBranch: true, tags: false });
    await ctx.afterFetch?.();
    const remote = await git.resolveRef({ fs, dir, ref: remoteRef });

    const cache = {};
    const local = (await commitsBetween(ctx, remote, before, cache)).reverse();
    const pulled = oldRemote === remote ? 0 : (await commitsBetween(ctx, oldRemote ?? before, remote, cache)).length;
    let head = before;
    if (remote !== before) {
      const incoming = await commitsBetween(ctx, before, remote, cache, 1);
      if (incoming.length) {
        // GitHub has commits the phone lacks: fast-forward, or replay the phone's commits on top.
        let tip: string;
        try {
          tip = local.length ? await replay(ctx, remote, local, who) : remote;
        } catch (e) {
          if (e instanceof Errors.MergeConflictError) {
            const files = [...new Set(e.data.filepaths)].sort();
            throw new SyncError(
              step,
              "Conflict: the same note changed both here and on GitHub. Your changes are committed and safe on the phone, " +
                "but nothing was pushed. Ask Claude to resolve the conflict.",
              files,
            );
          }
          throw e;
        }
        await moveBranch(ctx, branch, before, tip);
        head = tip;
      }
    }

    step = "while pushing to GitHub";
    let pushed = 0;
    if (head !== remote) {
      pushed = (await commitsBetween(ctx, remote, head, {})).length;
      const res = await git.push({ fs, http: ctx.http, dir, remote: "origin", ref: branch });
      const refResult = res.refs[`refs/heads/${branch}`];
      if (!res.ok || (refResult && !refResult.ok)) {
        throw new SyncError(step, `GitHub refused the push: ${refResult?.error || res.error || "unknown reason"}. Sync again to pull first.`);
      }
    }
    return { committed: changed.length, changedFiles: changed, pulled, pushed };
  } catch (e) {
    if (e instanceof SyncError) throw e;
    throw new SyncError(step, describe(e));
  }
}

function describe(e: unknown): string {
  if (e instanceof Errors.HttpError) {
    const status = (e.data as { statusCode?: number }).statusCode;
    if (status === 401 || status === 403) return "GitHub refused the token. It may have expired; enter a new one in Sync settings.";
    return `GitHub answered HTTP ${status}.`;
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/Failed to fetch|Unable to resolve host|ENOTFOUND|timed out|Network|ECONNREFUSED/i.test(msg)) {
    return "No connection to GitHub. Your changes are committed on the phone; sync again when online.";
  }
  return msg;
}

/** The side branch a conflicting phone commit goes to: `phone/conflict-2026-12-10-1405`. */
export function conflictBranch(d: Date): string {
  return `phone/conflict-${syncStamp(d).replace(" ", "-").replace(":", "")}`;
}

export interface HandedOff {
  branch: string;
  commits: number;
  /** The files the phone's commits change. */
  files: string[];
}

/**
 * After a conflict (the author's choice, docs/PLAN.md): pushes the phone's
 * unpushed commits to a side branch `phone/conflict-<date>` (never main), so
 * Claude can merge them; once GitHub has them, the phone's main goes back to
 * GitHub's main. Nothing leaves the phone's main before the push succeeded.
 */
export async function handOffConflict(ctx: GitContext, now: Date = new Date()): Promise<HandedOff> {
  const { fs, dir } = ctx;
  const branch = await git.currentBranch({ fs, dir });
  if (!branch) throw new Error("The vault is not on a branch.");
  await recover(ctx, branch);
  if ((await changedFiles(ctx)).length) throw new Error("There are changes not yet committed. Sync first; it commits them.");
  const head = await git.resolveRef({ fs, dir, ref: "HEAD" });
  const remote = await git.resolveRef({ fs, dir, ref: `refs/remotes/origin/${branch}` });
  const cache = {};
  const local = await commitsBetween(ctx, remote, head, cache);
  if (!local.length) throw new Error("The phone has no commits that GitHub lacks.");
  const [base] = await git.findMergeBase({ fs, dir, cache, oids: [head, remote] });
  const files = base ? await diffPaths(ctx, base, head, cache) : [];

  const side = conflictBranch(now);
  const res = await git.push({ fs, http: ctx.http, dir, remote: "origin", ref: branch, remoteRef: `refs/heads/${side}` });
  const refResult = res.refs[`refs/heads/${side}`];
  if (!res.ok || (refResult && !refResult.ok)) {
    throw new Error(`GitHub refused the branch ${side}: ${refResult?.error || res.error || "unknown reason"}. Nothing changed on the phone.`);
  }
  // GitHub has the commits now: the phone's main returns to GitHub's.
  await moveBranch(ctx, branch, head, remote);
  return { branch: side, commits: local.length, files: files.sort() };
}

/** A plain-words summary of a sync, as Elma Sync's notice says it. */
export function describeResult(r: SyncResult): string {
  const parts: string[] = [];
  if (r.committed) parts.push(`${r.committed} change${r.committed === 1 ? "" : "s"} committed`);
  if (r.pulled) parts.push(`${r.pulled} commit${r.pulled === 1 ? "" : "s"} pulled from GitHub`);
  if (r.pushed) parts.push(`${r.pushed} commit${r.pushed === 1 ? "" : "s"} pushed`);
  return parts.length ? `Synced: ${parts.join(", ")}.` : "Already in sync; no changes.";
}
