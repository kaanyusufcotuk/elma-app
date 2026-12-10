// The app's main sections, as listed on the home screen. Each is a
// placeholder until the milestone in docs/PLAN.md that builds it.

export interface Section {
  path: string;
  title: string;
  summary: string;
  milestone: number;
}

export const SECTIONS: readonly Section[] = [
  {
    path: "/browse",
    title: "Browse",
    summary: "Notes by type, full-text search and backlinks.",
    milestone: 2,
  },
  {
    path: "/maps",
    title: "Maps",
    summary: "The maps of Elma, their layers, markers and provinces.",
    milestone: 6,
  },
  {
    path: "/questions",
    title: "Questions and drafts",
    summary: "Open questions to answer and drafts awaiting a decision.",
    milestone: 4,
  },
  {
    path: "/claude",
    title: "Claude",
    summary: "Hand vault work to the Claude app and review its results.",
    milestone: 4,
  },
  {
    path: "/sync",
    title: "Sync",
    summary: "Commit, pull and push the vault with GitHub.",
    milestone: 2,
  },
];
