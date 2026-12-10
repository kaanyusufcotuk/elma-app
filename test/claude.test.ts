import { test } from "node:test";
import assert from "node:assert/strict";
import { checkNote, imagePrompt, linkNote, processAnswers, status } from "../src/claude/handoff.ts";
import { isClaudes, patchLines, type PullRequest } from "../src/claude/results.ts";

test("hand-off requests name the repository, the note and the skill (docs/PLAN.md)", () => {
  assert.equal(checkNote("Canon/People/Clara.md").request, "In kaanyusufcotuk/elma, check `Canon/People/Clara.md` (edit skill).");
  assert.match(linkNote("Canon/People/Clara.md").request, /\(links skill\)\.$/);
  assert.match(imagePrompt("Canon/People/Clara.md").request, /image prompt for `Canon\/People\/Clara\.md` \(image-prompt skill\)/);
  assert.match(processAnswers().request, /^In kaanyusufcotuk\/elma, process the answered questions.*\(questions and drafts skills\)\.$/);
  assert.match(status().request, /\(status skill\)\.$/);
});

test("Claude's results are its claude/… branches", () => {
  const pr = (ref: string) => ({ head: { ref, sha: "x" } }) as PullRequest;
  assert.ok(isClaudes(pr("claude/edit-clara-123")));
  assert.ok(!isClaudes(pr("main")));
  assert.ok(!isClaudes(pr("feature/claude")));
});

test("diff lines are tagged", () => {
  assert.deepEqual(patchLines("@@ -1,2 +1,2 @@\n Clara.\n-Old\n+New").map((l) => l.kind), ["hunk", "ctx", "del", "add"]);
});
