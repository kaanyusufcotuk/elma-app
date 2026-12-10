import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FIXTURE_ROOT, fixtureSource } from "./helpers/fixture-source.ts";
import { VaultIndex } from "../src/vault/index.ts";
import { parseQuestions, setAnswer, setDecision, decisionOf, draftsOf, pending, questionsOf, EditConflict } from "../src/vault/questions.ts";

const monsplana = readFileSync(`${FIXTURE_ROOT}/Questions/Monsplana Questions.md`, "utf8");

const draft = [
  "---",
  "type: draft",
  "status: proposal",
  "related: []",
  "source: claude",
  "created: 2026-12-08",
  "---",
  "",
  "## Draft",
  "A proposal.",
  "",
  "## Decision",
  "",
].join("\n");

describe("questions", () => {
  test("parses open questions with their topic and answer line, as vault.py", () => {
    const qs = parseQuestions("Questions/Monsplana Questions.md", monsplana);
    const open = qs.filter((q) => q.section === "Open questions");
    assert.ok(open.length >= 4);
    assert.equal(open[0]!.topic, "Continent notes");
    assert.equal(open[0]!.state, "open");
    assert.equal(open[0]!.answerLine, open[0]!.line + 1);
    assert.ok(qs.some((q) => q.state === "deferred") || !monsplana.includes("- [ ]", monsplana.indexOf("## Deferred")));
  });

  test("archive files are not listed", async () => {
    const index = await VaultIndex.build(fixtureSource());
    const qs = questionsOf(index);
    assert.ok(qs.length > 0);
    assert.ok(qs.every((q) => !q.path.includes("Archive")));
  });

  test("an answer changes only its ANSWER line", () => {
    const q = parseQuestions("x", monsplana)[1]!;
    const out = setAnswer(monsplana, q, "  A, seated in [[Civitas]]\n");
    const a = monsplana.split("\n");
    const b = out.split("\n");
    assert.equal(a.length, b.length);
    const diff = a.map((l, i) => (l === b[i] ? null : i + 1)).filter((x) => x !== null);
    assert.deepEqual(diff, [q.answerLine]);
    assert.equal(b[q.answerLine! - 1], "  ANSWER = A, seated in [[Civitas]]");
    assert.equal(parseQuestions("x", out)[1]!.state, "answered");
    // Clearing it restores the line exactly.
    assert.equal(setAnswer(out, q, ""), monsplana);
  });

  test("Windows line endings are kept", () => {
    const crlf = monsplana.replace(/\n/g, "\r\n");
    const q = parseQuestions("x", crlf)[0]!;
    assert.equal(q.topic, "Continent notes");
    const out = setAnswer(crlf, q, "C");
    assert.equal(out.split("\r\n").length, crlf.split("\r\n").length);
    assert.ok(!/[^\r]\n/.test(out));
  });

  test("a question moved since it was shown is found by its text; a changed one is refused", () => {
    const q = parseQuestions("x", monsplana)[0]!;
    const shifted = `\n\n${monsplana}`;
    assert.match(setAnswer(shifted, q, "B"), /ANSWER = B/);
    const changed = monsplana.replace(q.text, `${q.text} (edited)`);
    assert.throws(() => setAnswer(changed, q, "B"), EditConflict);
  });
});

describe("drafts", () => {
  test("Decision text is written into its section, nothing else changes", () => {
    const out = setDecision(draft, "Approved, with the name Lumen.");
    assert.equal(out, draft.replace("## Decision\n", "## Decision\nApproved, with the name Lumen.\n"));
    assert.equal(decisionOf(out.split("---\n").pop()!), "Approved, with the name Lumen.");
    assert.equal(setDecision(out, ""), draft);
  });

  test("a section after Decision stays, after a blank line", () => {
    const withMore = `${draft}\n## Notes\nKeep me.\n`;
    const out = setDecision(withMore, "Rejected.");
    assert.match(out, /## Decision\nRejected\.\n\n## Notes\nKeep me\.\n$/);
  });

  test("drafts and the counts for the home screen", async () => {
    const index = await VaultIndex.build(
      fixtureSource(undefined, {
        "Drafts/Lumen.md": setDecision(draft, "Approved."),
        "Drafts/Other.md": draft,
      }),
    );
    const ds = draftsOf(index);
    assert.deepEqual(ds.map((d) => [d.note.title, d.status, d.decided]), [["Lumen", "proposal", true], ["Other", "proposal", false]]);
    const p = pending(index);
    assert.equal(p.decided, 1);
    assert.equal(p.drafts, 2);
    assert.ok(p.open >= 4);
  });
});
