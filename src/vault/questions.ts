// Questions and drafts, read as reference/vault.py reads them (parse_questions,
// cmd_drafts), and the two edits the phone makes: an answer after `ANSWER =`,
// and a draft's Decision section. Each edit changes only those lines and keeps
// the rest of the file byte for byte (line endings included).
import type { Note, VaultIndex } from "./index.ts";

const QUESTION_RE = /^- \[([ xX])\] (.*)$/;
const ANSWER_RE = /^(\s+)ANSWER =(.*)$/;

export type QuestionState = "open" | "answered" | "deferred" | "done" | "malformed";

export interface Question {
  path: string;
  /** 1-based line of the `- [ ]` line. */
  line: number;
  /** 1-based line of `ANSWER =`, or null when missing. */
  answerLine: number | null;
  checked: boolean;
  text: string;
  topic: string;
  answer: string;
  section: string | null;
  state: QuestionState;
}

export function parseQuestions(path: string, source: string): Question[] {
  const lines = source.split("\n").map((l) => l.replace(/\r$/, ""));
  const out: Question[] = [];
  let section: string | null = null;
  lines.forEach((line, i) => {
    const h = /^##\s+(.*)/.exec(line);
    if (h) section = h[1]!.trim();
    const m = QUESTION_RE.exec(line);
    if (!m) return;
    let answerLine: number | null = null;
    let answer = "";
    for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
      const a = ANSWER_RE.exec(lines[j]!);
      if (a) {
        answerLine = j + 1;
        answer = a[2]!.trim();
        break;
      }
      if (QUESTION_RE.test(lines[j]!) || lines[j]!.startsWith("#")) break;
    }
    const text = m[2]!;
    const topic = /^\*\*([^*]+?)\.?\*\*/.exec(text);
    const checked = m[1] !== " ";
    const state: QuestionState =
      answerLine === null ? "malformed" : checked ? "done" : section === "Deferred questions" ? "deferred" : answer ? "answered" : "open";
    out.push({ path, line: i + 1, answerLine, checked, text, topic: topic ? topic[1]! : text.slice(0, 50), answer, section, state });
  });
  return out;
}

/** Question files: Questions/*.md, without the archive and questionnaires (as vault.py). */
export function isQuestionFile(note: Note): boolean {
  return /^Questions\/[^/]+\.md$/.test(note.path);
}

export function questionsOf(index: VaultIndex): Question[] {
  return index.notes
    .filter(isQuestionFile)
    .sort((a, b) => a.path.localeCompare(b.path))
    .flatMap((n) => parseQuestions(n.path, n.raw));
}

export class EditConflict extends Error {}

/**
 * Writes `answer` after the question's `ANSWER =`. The question is found again
 * in the current text (by its line, else by its text), so an edit made since
 * the list was drawn is never overwritten by mistake.
 */
export function setAnswer(source: string, question: Pick<Question, "line" | "text">, answer: string): string {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(eol);
  const target = `- [ ] ${question.text}`;
  let qi = question.line - 1;
  if (lines[qi] !== target) {
    qi = lines.indexOf(target);
    if (qi < 0) throw new EditConflict("This question changed in the file since it was shown. Reopen the list and try again.");
  }
  for (let j = qi + 1; j < Math.min(qi + 4, lines.length); j++) {
    const a = ANSWER_RE.exec(lines[j]!);
    if (a) {
      const clean = answer.replace(/\s*\n\s*/g, " ").trim();
      lines[j] = `${a[1]}ANSWER =${clean ? ` ${clean}` : ""}`;
      return lines.join(eol);
    }
    if (QUESTION_RE.test(lines[j]!) || lines[j]!.startsWith("#")) break;
  }
  throw new EditConflict("This question has no `ANSWER =` line below it.");
}

// ------------------------------------------------------------------ drafts

export interface Draft {
  note: Note;
  status: string;
  decision: string;
  /** Decided while still a proposal: waiting for Claude to apply it (vault.py's "DECIDED, not applied"). */
  decided: boolean;
}

function decisionRange(lines: string[]): { start: number; end: number } | null {
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.startsWith("```")) fence = !fence;
    if (!fence && /^##\s+Decision\s*$/.test(lines[i]!)) {
      let end = lines.length;
      for (let j = i + 1; j < lines.length; j++) {
        if (/^#{1,2}\s/.test(lines[j]!)) {
          end = j;
          break;
        }
      }
      return { start: i, end };
    }
  }
  return null;
}

export function decisionOf(body: string): string | null {
  const lines = body.split("\n").map((l) => l.replace(/\r$/, ""));
  const r = decisionRange(lines);
  if (!r) return null;
  return lines.slice(r.start + 1, r.end).join("\n").trim();
}

export function draftsOf(index: VaultIndex): Draft[] {
  return index.notes
    .filter((n) => n.path.startsWith("Drafts/") && n.path.endsWith(".md"))
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((note) => {
      const status = typeof note.data.status === "string" && note.data.status ? note.data.status : "?";
      const decision = decisionOf(note.body) ?? "";
      return { note, status, decision, decided: decision !== "" && status === "proposal" };
    });
}

/** Replaces the Decision section's text; the heading and the sections after it stay as they are. */
export function setDecision(source: string, decision: string): string {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(eol);
  const r = decisionRange(lines);
  if (!r) throw new EditConflict("This draft has no “## Decision” section.");
  const text = decision.replace(/\r\n/g, "\n").trim();
  const body = text ? text.split("\n") : [];
  const head = lines.slice(0, r.start + 1);
  const after = lines.slice(r.end);
  const endsWithNewline = lines[lines.length - 1] === "";
  // A blank line before the next heading; a file ending with a newline keeps it.
  const out = after.length ? [...head, ...body, "", ...after] : [...head, ...body, ...(endsWithNewline ? [""] : [])];
  return out.join(eol);
}

/** What the home screen counts next to "Process answers". */
export function pending(index: VaultIndex): { answered: number; decided: number; open: number; drafts: number } {
  const qs = questionsOf(index);
  const ds = draftsOf(index);
  return {
    answered: qs.filter((q) => q.state === "answered").length,
    open: qs.filter((q) => q.state === "open").length,
    decided: ds.filter((d) => d.decided).length,
    drafts: ds.filter((d) => d.status === "proposal").length,
  };
}
