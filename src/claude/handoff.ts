// Hand-offs: ready requests for the Claude app, naming the repository, the
// note and the vault skill (docs/PLAN.md, feature 6). Each syncs first, so
// Claude sees what the phone has; then Android's share sheet sends the text.
import { REPO } from "../config.ts";

export interface HandOff {
  id: "process" | "status" | "check" | "link" | "image" | "conflict";
  label: string;
  /** What the button does, in a few words. */
  summary: string;
  request: string;
}

export function processAnswers(): HandOff {
  return {
    id: "process",
    label: "Process answers",
    summary: "Answers to questions and decisions on drafts go into the notes.",
    request: `In ${REPO}, process the answered questions in Questions/ and apply the decisions in Drafts/ (questions and drafts skills).`,
  };
}

/** After a conflict was handed off to a side branch: Claude merges it into main. */
export function mergeConflict(branch: string, files: string[]): HandOff {
  const named = files.length ? `, resolving the clashes in ${files.map((f) => `\`${f}\``).join(", ")}` : "";
  return {
    id: "conflict",
    label: "Ask Claude to merge it",
    summary: "Claude merges the phone's changes into main, discarding no one's work.",
    request: `In ${REPO}, a sync from the phone conflicted: merge the branch \`${branch}\` into main${named}, without discarding anyone's work, then delete the branch.`,
  };
}

export function status(): HandOff {
  return {
    id: "status",
    label: "Status",
    summary: "What is pending: answers and decisions to apply, open questions and drafts, notes to create.",
    request: `In ${REPO}, tell me the status of the vault: what is pending (status skill).`,
  };
}

export function checkNote(path: string): HandOff {
  return {
    id: "check",
    label: "Check this note",
    summary: "Against its template, the World Rules and canon, with reminders about ages and dates.",
    request: `In ${REPO}, check \`${path}\` (edit skill).`,
  };
}

export function linkNote(path: string): HandOff {
  return {
    id: "link",
    label: "Link this note",
    summary: "Adds wiki links without changing the wording.",
    request: `In ${REPO}, add links to \`${path}\` (links skill).`,
  };
}

export function imagePrompt(path: string): HandOff {
  return {
    id: "image",
    label: "Image prompt",
    summary: "One image prompt, after an interview that closes the gaps canon leaves.",
    request: `In ${REPO}, write an image prompt for \`${path}\` (image-prompt skill).`,
  };
}

export const noteHandOffs = (path: string): HandOff[] => [checkNote(path), linkNote(path), imagePrompt(path)];
