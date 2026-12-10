/* Elma Sync: syncs the vault with its GitHub repository in one click.
 * Order: commit local changes → pull the remote (pull --rebase) → push.
 * Nothing is ever discarded: if the pull conflicts, the rebase is aborted,
 * the local commit stays as it was, and the author is told to ask Claude.
 * Desktop only: it runs the git installed on the computer, with the
 * credentials git already has (Git Credential Manager on Windows). */
const { Plugin, Notice, FileSystemAdapter } = require("obsidian");
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");

const GIT_CANDIDATES = [
  "git",
  "C:\\Program Files\\Git\\cmd\\git.exe",
  "C:\\Program Files\\Git\\bin\\git.exe",
  "/usr/bin/git",
  "/usr/local/bin/git",
  "/opt/homebrew/bin/git",
];

const pad = (n) => String(n).padStart(2, "0");
const lines = (s) => s.split("\n").map((l) => l.trim()).filter(Boolean);

module.exports = class ElmaSync extends Plugin {
  async onload() {
    this.running = false;
    this.ribbon = this.addRibbonIcon("refresh-cw", "Sync with GitHub", () => this.sync());
    this.statusItem = this.addStatusBarItem();
    this.statusItem.addClass("mod-clickable");
    this.statusItem.setAttr("aria-label", "Sync with GitHub");
    this.statusItem.onClickEvent(() => this.sync());
    this.setStatus("⇅ Sync");

    this.addCommand({ id: "sync", name: "Sync with GitHub", callback: () => this.sync() });
    this.addCommand({ id: "status", name: "Show Git status", callback: () => this.showStatus() });
  }

  setStatus(text) { this.statusItem.setText(text); }

  root() {
    const a = this.app.vault.adapter;
    return a instanceof FileSystemAdapter ? a.getBasePath() : null;
  }

  git(args) {
    const cwd = this.root();
    return new Promise((resolve, reject) => {
      const attempt = (i) => {
        const bin = GIT_CANDIDATES[i];
        if (!bin) return reject(new Error("git was not found. Is Git for Windows installed?"));
        if (bin !== "git" && !fs.existsSync(bin)) return attempt(i + 1);
        execFile(bin, ["-c", "core.quotepath=false", ...args],
          { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
          (err, stdout, stderr) => {
            if (err && err.code === "ENOENT") return attempt(i + 1);
            if (err) { err.output = (stderr || stdout || err.message).trim(); return reject(err); }
            GIT_CANDIDATES.splice(0, i); // remember the path that worked
            resolve(stdout.trim());
          });
      };
      attempt(0);
    });
  }

  /* A rebase or merge left unfinished (by a crash, or by hand) must be settled
   * before anything is committed, or conflict markers would be committed too. */
  async unfinishedOperation() {
    const gitDir = path.resolve(this.root(), await this.git(["rev-parse", "--git-dir"]));
    if (["rebase-merge", "rebase-apply"].some((d) => fs.existsSync(path.join(gitDir, d)))) return "A rebase";
    if (fs.existsSync(path.join(gitDir, "MERGE_HEAD"))) return "A merge";
    if (fs.existsSync(path.join(gitDir, "CHERRY_PICK_HEAD"))) return "A cherry-pick";
    return null;
  }

  async currentBranch() {
    try { return await this.git(["symbolic-ref", "--short", "HEAD"]); } catch { return null; }
  }

  async hasUpstream() {
    try { await this.git(["rev-parse", "--abbrev-ref", "@{u}"]); return true; } catch { return false; }
  }

  async aheadBehind() {
    const [behind, ahead] = (await this.git(["rev-list", "--left-right", "--count", "@{u}...HEAD"])).split(/\s+/).map(Number);
    return { ahead, behind };
  }

  async showStatus() {
    if (!this.root()) { new Notice("Elma Sync works on desktop only."); return; }
    try {
      await this.git(["fetch", "--quiet"]);
      const branch = (await this.currentBranch()) || "none (detached HEAD)";
      const local = lines(await this.git(["status", "--porcelain"])).length;
      let remote = "No GitHub branch is linked yet; the first sync will create it.";
      if (await this.hasUpstream()) {
        const { ahead, behind } = await this.aheadBehind();
        remote = `On GitHub but not here: ${behind} commits\nHere but not on GitHub: ${ahead} commits`;
      }
      const pending = await this.unfinishedOperation();
      new Notice(`Branch: ${branch}\nUncommitted changes: ${local}\n${remote}` +
        (pending ? `\n\n${pending} is unfinished; ask Claude to settle it.` : ""), 10000);
    } catch (e) {
      new Notice("Could not read the Git status:\n" + (e.output || e.message), 10000);
    }
  }

  async sync() {
    if (this.running) { new Notice("A sync is already running."); return; }
    if (!this.root()) { new Notice("Elma Sync works on desktop only."); return; }
    this.running = true;
    this.ribbon.addClass("elma-sync-spinning");
    this.setStatus("⇅ Syncing…");
    const progress = new Notice("Syncing with GitHub…", 0);
    let step = "before starting";
    try {
      const branch = await this.currentBranch();
      if (!branch) throw Object.assign(new Error(), { output: "The vault is not on a branch (detached HEAD). Ask Claude to put it back on main." });
      const pending = await this.unfinishedOperation();
      if (pending) throw Object.assign(new Error(), { output: `${pending} is unfinished in the vault. Nothing was committed; ask Claude to settle it first.` });

      step = "while committing changes";
      await this.git(["add", "-A"]);
      const changed = lines(await this.git(["diff", "--cached", "--name-only"]));
      if (changed.length) {
        const d = new Date();
        const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
        const summary = changed.length === 1
          ? changed[0].replace(/^.*\//, "").replace(/\.md$/, "")
          : `${changed.length} files`;
        await this.git(["commit", "-q", "-m", `Vault sync (${stamp}): ${summary}`]);
      }

      let pulled = 0, pushed = 0;
      if (await this.hasUpstream()) {
        step = "while pulling from GitHub";
        const before = await this.git(["rev-parse", "HEAD"]);
        try {
          await this.git(["pull", "--rebase", "--quiet"]);
        } catch (e) {
          await this.git(["rebase", "--abort"]).catch(() => {});
          e.output = "Conflict: the same note changed both here and on GitHub. " +
            "Your changes are committed and safe, but nothing was pushed. Ask Claude to resolve the conflict.\n\n" + (e.output || "");
          throw e;
        }
        const after = await this.git(["rev-parse", "HEAD"]);
        if (before !== after) {
          pulled = Number(await this.git(["rev-list", "--count", `${before}..${after}`]).catch(() => 0));
        }

        step = "while pushing to GitHub";
        pushed = (await this.aheadBehind()).ahead;
        if (pushed > 0) await this.git(["push", "--quiet"]);
      } else {
        step = "while pushing to GitHub";
        pushed = Number(await this.git(["rev-list", "--count", "HEAD", "--not", "--remotes"]));
        await this.git(["push", "--quiet", "-u", "origin", branch]);
      }

      progress.hide();
      const parts = [];
      if (changed.length) parts.push(`${changed.length} changes committed`);
      if (pulled) parts.push(`${pulled} commits pulled from GitHub`);
      if (pushed) parts.push(`${pushed} commits pushed`);
      new Notice(parts.length ? "Synced: " + parts.join(", ") + "." : "Already in sync; no changes.", 6000);
      this.setStatus("⇅ In sync");
    } catch (e) {
      progress.hide();
      new Notice(`Sync stopped (${step}):\n${e.output || e.message}`, 15000);
      this.setStatus("⇅ Sync failed");
      console.error("[Elma Sync]", e);
    } finally {
      this.running = false;
      this.ribbon.removeClass("elma-sync-spinning");
    }
  }
};
