// A short log of the last clone, kept on the phone: each step with the seconds
// it started at, GitHub's own progress lines, and how it ended. It survives the
// app being closed or crashing mid-clone, so the Sync screen can say where the
// last clone stopped, and the log can be copied into a message.

export interface CloneLog {
  started: string;
  state: "running" | "done" | "failed";
  lines: string[];
}

const KEY = "elma.cloneLog";
let current: CloneLog | null = null;
let t0 = 0;
let lastSaved = 0;

function save(force = false): void {
  if (!current) return;
  const now = Date.now();
  if (!force && now - lastSaved < 1000) return;
  lastSaved = now;
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Storage unavailable: the log lives only on screen.
  }
}

export function readCloneLog(): CloneLog | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as CloneLog) : null;
  } catch {
    return null;
  }
}

export function startCloneLog(): void {
  t0 = Date.now();
  current = { started: new Date().toISOString(), state: "running", lines: [] };
  logLine(`Clone started (${navigator.userAgent.replace(/^.*Android/, "Android").replace(/\).*$/, ")")})`);
  save(true);
}

/** Adds a line; a GitHub progress line replaces the previous one of the same kind ("Counting objects: 40%" → "…: 45%"). */
export function logLine(text: string, replaceSameKind = false): void {
  if (!current) return;
  const line = `${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${text}`;
  const kind = text.replace(/:.*$/, "");
  const last = current.lines[current.lines.length - 1];
  if (replaceSameKind && last && last.slice(10).replace(/:.*$/, "") === kind) current.lines[current.lines.length - 1] = line;
  else current.lines.push(line);
  if (current.lines.length > 200) current.lines.splice(1, current.lines.length - 200);
  save();
}

export function endCloneLog(ok: boolean, text: string): void {
  if (!current) return;
  logLine(text);
  current.state = ok ? "done" : "failed";
  save(true);
  current = null;
}

export const cloneLogText = (log: CloneLog): string => [`Elma clone log, ${log.started} (${log.state})`, ...log.lines].join("\n");
