// The app's main sections, as listed on the home screen. A section with a
// milestone is a placeholder until that milestone in docs/PLAN.md builds it.

export interface Section {
  path: string;
  title: string;
  summary: string;
  /** The milestone that builds the section; sections already built have none. */
  milestone?: number;
}

export const SECTIONS: readonly Section[] = [
  {
    path: "/browse",
    title: "Browse",
    summary: "Notes by type, full-text search and backlinks.",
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
  },
];
