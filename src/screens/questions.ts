// Questions and drafts: every open question in Questions/ with its ANSWER to
// fill in place, and every draft with its Decision. The next Sync commits them;
// "Process answers" hands them to Claude.
import { backLink, h, notice, rendered } from "../dom.ts";
import { noteHref } from "../links.ts";
import { renderBody, renderInline } from "../render/markdown.ts";
import { editNote, vault } from "../state.ts";
import { draftsOf, pending, questionsOf, setAnswer, setDecision, type Draft, type Question } from "../vault/questions.ts";
import type { VaultIndex } from "../vault/index.ts";
import { handOffButton } from "../claude/send.ts";
import { processAnswers } from "../claude/handoff.ts";

const STATE_LABEL: Record<Question["state"], string> = {
  open: "Open",
  answered: "Answered",
  deferred: "Deferred",
  done: "Done, not archived",
  malformed: "No ANSWER line",
};

function saveRow(save: () => Promise<void>, input: HTMLInputElement | HTMLTextAreaElement, initial: string): HTMLElement {
  const button = h("button", { type: "button", class: "elma-button", disabled: true }, "Save");
  const msg = h("span", { class: "elma-save-status", role: "status" });
  input.addEventListener("input", () => {
    button.disabled = input.value.trim() === initial.trim();
    msg.textContent = "";
  });
  button.addEventListener("click", async () => {
    button.disabled = true;
    msg.textContent = "Saving…";
    try {
      await save();
      msg.textContent = "Saved. Sync sends it to GitHub.";
    } catch (e) {
      msg.textContent = (e as Error).message;
      button.disabled = false;
    }
  });
  return h("div", { class: "elma-save-row" }, button, msg);
}

function questionCard(q: Question, index: VaultIndex): HTMLElement {
  const note = index.byPath(q.path);
  const card = h("li", { class: `elma-question is-${q.state}` });
  card.append(
    h("p", { class: "elma-question-state" }, STATE_LABEL[q.state]),
    rendered("p", "elma-question-text", renderInline(q.text, index, note)),
  );
  if (q.answerLine !== null && !q.checked) {
    const input = h("textarea", { class: "elma-answer", rows: "2", placeholder: "Your answer: a letter, or in your words", "aria-label": `Answer to ${q.topic}` });
    input.value = q.answer;
    card.append(
      h("label", { class: "elma-field" }, h("span", { class: "elma-field-label" }, "Answer ="), input),
      saveRow(() => editNote(q.path, (text) => setAnswer(text, q, input.value)), input, q.answer),
    );
  }
  return card;
}

function draftCard(d: Draft, index: VaultIndex): HTMLElement {
  const input = h("textarea", { class: "elma-answer", rows: "3", placeholder: "Your decision: approved, rejected, or what to change" });
  input.value = d.decision;
  const proposal = h("details", { class: "elma-draft-text" }, h("summary", {}, "Read the draft"));
  proposal.addEventListener("toggle", () => {
    if (proposal.open && proposal.childElementCount === 1) proposal.append(rendered("div", "markdown-rendered", renderBody(d.note, index)));
  });
  return h(
    "li",
    { class: `elma-question ${d.decided ? "is-answered" : ""}` },
    h("p", { class: "elma-question-state" }, d.decided ? "Decided, not applied" : `Status: ${d.status}`),
    h("p", { class: "elma-draft-title" }, h("a", { href: noteHref(d.note.path) }, d.note.title)),
    proposal,
    d.status === "proposal"
      ? h(
          "div",
          {},
          h("label", { class: "elma-field" }, h("span", { class: "elma-field-label" }, "Decision"), input),
          saveRow(() => editNote(d.note.path, (text) => setDecision(text, input.value)), input, d.decision),
        )
      : null,
  );
}

export async function questionsScreen(): Promise<HTMLElement> {
  const index = await vault();
  const screen = h("main", { class: "elma-screen elma-questions" }, backLink(), h("h1", { class: "elma-page-title" }, "Questions and drafts"));
  if (!index) {
    screen.append(notice("No vault yet", h("p", {}, h("a", { href: "#/sync" }, "Open Sync →"))));
    return screen;
  }
  const p = pending(index);
  const questions = questionsOf(index).filter((q) => q.state !== "done");
  const drafts = draftsOf(index);
  const ready = p.answered + p.decided;
  screen.append(
    h("p", { class: "elma-lede" }, `${p.open} open question${p.open === 1 ? "" : "s"}, ${p.answered} answered; ${p.drafts} draft${p.drafts === 1 ? "" : "s"} to decide, ${p.decided} decided.`),
  );
  if (ready) screen.append(handOffButton(processAnswers(), ` (${ready})`));

  const byFile = new Map<string, Question[]>();
  for (const q of questions) {
    if (!byFile.has(q.path)) byFile.set(q.path, []);
    byFile.get(q.path)!.push(q);
  }
  screen.append(h("h2", { class: "elma-section-title" }, "Questions"));
  if (!byFile.size) screen.append(h("p", { class: "elma-empty" }, "No open questions."));
  for (const [path, qs] of byFile) {
    const title = path.replace(/^Questions\//, "").replace(/\.md$/, "");
    screen.append(
      h(
        "details",
        { class: "elma-type-group", open: byFile.size <= 2 },
        h("summary", {}, h("span", { class: "elma-type-group-title" }, title), h("span", { class: "elma-type-group-count" }, String(qs.length))),
        h("ul", { class: "elma-question-list" }, ...qs.map((q) => questionCard(q, index))),
      ),
    );
  }
  screen.append(h("h2", { class: "elma-section-title" }, "Drafts"));
  if (!drafts.length) screen.append(h("p", { class: "elma-empty" }, "No drafts."));
  else screen.append(h("ul", { class: "elma-question-list" }, ...drafts.map((d) => draftCard(d, index))));
  return screen;
}
