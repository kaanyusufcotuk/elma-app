// A smart-HTTP git server for tests: git's own http-backend behind node:http,
// the same protocol GitHub speaks. Repositories live under a temporary root.
import { spawn, execFileSync, fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface GitServer {
  root: string;
  url(repo: string): string;
  close(): Promise<void>;
}

/** Serves `root` on a free port; used in a child process (see startGitServer). */
export function serve(root: string, onListening: (port: number) => void): http.Server {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://localhost");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_PROJECT_ROOT: root,
      GIT_HTTP_EXPORT_ALL: "1",
      REQUEST_METHOD: req.method,
      PATH_INFO: decodeURIComponent(u.pathname),
      QUERY_STRING: u.search.slice(1),
      CONTENT_TYPE: req.headers["content-type"] ?? "",
      REMOTE_USER: "test",
      REMOTE_ADDR: "127.0.0.1",
    };
    if (req.headers["content-encoding"]) env.HTTP_CONTENT_ENCODING = String(req.headers["content-encoding"]);
    const cgi = spawn("git", ["-c", "http.receivepack=true", "http-backend"], { env });
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0);
    let started = false;
    cgi.stdout.on("data", (c: Buffer) => {
      if (started) return void res.write(c);
      head = Buffer.concat([head, c]);
      const i = head.indexOf("\r\n\r\n");
      if (i < 0) return;
      started = true;
      let status = 200;
      for (const line of head.subarray(0, i).toString().split("\r\n")) {
        const k = line.slice(0, line.indexOf(":"));
        const v = line.slice(line.indexOf(":") + 1).trim();
        if (k.toLowerCase() === "status") status = parseInt(v, 10);
        else res.setHeader(k, v);
      }
      res.writeHead(status);
      res.write(head.subarray(i + 4));
    });
    cgi.stdout.on("end", () => res.end());
  });
  server.listen(0, "127.0.0.1", () => onListening((server.address() as AddressInfo).port));
  return server;
}

/**
 * Starts the server in a child process: the tests run git synchronously
 * (execFileSync), which would block a server living in the same event loop.
 */
export async function startGitServer(): Promise<GitServer> {
  const root = mkdtempSync(join(tmpdir(), "elma-git-"));
  const child = fork(fileURLToPath(new URL("./git-server-main.ts", import.meta.url)), [root], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const port = await new Promise<number>((resolve, reject) => {
    child.once("message", (m) => resolve(Number(m)));
    child.once("exit", (code) => reject(new Error(`git server exited (${code})`)));
  });
  return {
    root,
    url: (repo) => `http://127.0.0.1:${port}/${repo}`,
    close: () =>
      new Promise((r) => {
        child.once("exit", () => {
          rmSync(root, { recursive: true, force: true });
          r();
        });
        child.kill();
      }),
  };
}

/** Runs git with a fixed identity; returns trimmed stdout. */
export function gitCli(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=PC", "-c", "user.email=pc@example.com", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();
}
