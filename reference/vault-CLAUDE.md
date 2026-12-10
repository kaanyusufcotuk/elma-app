# Elma — Working Instructions

## Purpose and roles
This vault is the encyclopedia of Elma and the source for every product made from it: tabletop campaigns, novels and stories, games, short videos and films. The working language is English; novels are written outside the vault, first in Turkish. Refer to the vault's owner as **the author**.

The author writes every note. Claude:
- checks notes against canon and [[World Rules]];
- reminds the author of numerical and chronological facts that are hard to track: ages, dates, whereabouts, and who knows what by when;
- asks questions and records them under `Questions/`;
- builds tools and exports;
- drafts ideas or text only when the author asks for ideas, and never drafts novel prose.

The first vault, on the `main` branch, is a source the author consults. Claude does not copy notes or compile drafts from it.

## Folders
| Folder | Contents |
|---|---|
| `Canon/<Type>/` | Everything true in the world, one folder per note type (`People`, `Cultures`, `Cities`, …). Continent is a property, not a folder. |
| `Drafts/` | Proposals awaiting the author's approval. |
| `Maps/` | The author's world and continental maps, one `Map of <Continent>` note each, opened with the Elma Map plugin. |
| `Questions/` | Open questions for the author; `Questions/Questionnaires/` holds questionnaires the author brings from elsewhere, answered from canon. |
| `Research/` | Real-world research. |
| `Templates/` | One template per note type; Templater applies it to new notes in that type's folder. |
| `Workshop/` | Products (added later). |
| `Music/` | Audio files listed in notes' `music` property. |

Generated exports are kept outside git.

The vault syncs with GitHub (`kaanyusufcotuk/elma`, branch `main`) through the Elma Sync plugin: its ribbon button or status-bar item commits local changes as `Vault sync (<date>): …`, pulls with rebase, then pushes. On a conflict it aborts the rebase, keeps the local commit and pushes nothing; Claude then resolves the conflict, discarding no one's work.

## How facts enter canon
- What the author states or approves goes directly into `Canon/`.
- A new fact that Claude proposes, such as a name, event, institution, date or relationship, goes into `Drafts/` first (`type: draft`) and enters canon only once the author approves it. Rearranging what the author has already written creates no new fact.
- A draft that conflicts with canon is never deleted; its `status` becomes `rejected`.
- What the author's novels establish becomes canon. Games, films and other products are interpretations (P1).
- An unresolved point is recorded as a question in `Questions/`, one file per topic (`<Topic> Questions.md`, by continent or area, not by note type). Each question asks for one decision, states what is known, and offers options:
  ```
  - [ ] **Topic.** Known: … ([[Note]]). Question? Options: A …, B …
    ANSWER =
  ```
  The author answers after `ANSWER =`. Claude writes the answer into its note, marks the question `[x]`, and moves it, with the answer unchanged, to `Questions/Archive/<year>-<month>.md`.
- A draft's "Decision" section holds the author's verdict; Claude then applies it, and sets `status` to `approved` or `rejected`.

## Note conventions
- The filename is the note's title, in English, beginning with a capital letter.
- Every note starts from its type's template. Every property stays, even when empty, and empty sections stay.
- `continent` and `culture` are links (`"[[Monsplana]]"`). Properties that change over time are lists with years: `state: ["[[Lakujen Empire]] (853–883)"]`, `population: ["500000 (900)"]`, `offices: ["Crown-Bearer: 900–"]`. A person's memberships live in their own `institutions` property, not in the institution's note. Likewise `family: ["[[Ardencourt]] (838–)"]` records the house a person belongs to, by birth or by marriage; the family tree itself comes from `father` and `mother`. Clans, dynasties and senatorial houses are all `family` notes.
- An institution's `subtype` is one of: guild, company, school, party, union, secret society, state institution. Churches and orders are beliefs.
- Dates are written `Winter 19, 905`; where only the year is known, the year alone (`start: 883`). Years before Sacrificandus are written `120 B.S.`, in properties as well (D4).
- Life and history sections use dated headings (`### 838–849 · Childhood in Fourneval`), and each tells only its own years. Undated sections describe the year given in `as-of`. Every canon template except Document, Magic and Language has a "Timeline" table after the section that tells its story ("Life", "History", "Course"), with one short row per dated event, in order; cities keep their "Chronicle" instead.
- Standard tables:
  - Relationships: Person · Relationship · From · To · Attitude
  - Whereabouts: From · To · Place · Notes
  - Secrets: Secret · Since · Known to (learned) · Suspected by
  - Chronicle (cities): Date · Event
  - Timeline: Date · Event
  - Rulers (states): Ruler · Title · From · To
  - Relations with other states: State · Relation · From · To · Notes
  - Leaders (institutions): Leader · Title · From · To
  - Relations (institutions): Party · Relation · From · To · Notes
  - Participants (events): Participant · Role · Notes
  - Belligerents (wars): Side · Party · From · To · Notes
  - Commanders (wars): Commander · Side · Role · From · To
  - Holy days (beliefs): Date · Name · Meaning
  - Owners (objects): Owner · From · To · How acquired
  - Heads (families): Head · From · To
  - Holders (offices): Holder · From · To · Notes
  - Encounters (beings): Date · Place · Witness · Notes
  - Words and phrases (languages): Word · Meaning · Notes
  - Moods (cities): Class · Occupation · Culture · Mood · Attitudes
  - Relations with other beliefs: Belief · Relation · From · To · Notes
- Battles are event notes linked to their war through `part-of`.
- Magic notes in `Canon/Magic/` cover types, families, branches and practices; the central [[Magic]] note there explains the three components, limits and mutation.
- [[Technology Timeline]] in `Canon/Technology/` holds the year of every invention on Elma; a technology note's `introduced` must agree with it.
- Documents are in-world texts. Their existence and contents are canon; their claims need not be true, and "Reliability" says which are. They are written in English; a phrase may stay in its original language. A document Claude writes goes to `Drafts/` first (`status: proposal`) and moves to `Canon/Documents/` once approved; the author's documents go straight to canon.
- Offices sit beside what they belong to, in an `Offices/` subfolder: `Canon/States/Offices/`, `Canon/Institutions/Offices/` or `Canon/Beliefs/Offices/`. Holders appear both in the office's Holders table and in each person's `offices` property, and the two must agree.
- Money is written in the currency of its place, named as the state names it (`currency: []` in state notes, with years). An occupation's `wage` gives place and year: `"12 … a week (Nova Ville, 890)"`.
- A note's position on a map is `map-location: [y, x]` on its continent's map and `world-location: [y, x]` on the world map; the Elma Map plugin writes both, and a continental map shows only notes whose `continent` matches it. Object notes keep `location` for their whereabouts.
- Every Canon note has an entry header, which the Elma Entry plugin draws in reading view: an infobox of the note's non-empty properties, with `image` (a Google Drive share link to one picture, shared with "Anyone with the link"; a picture in the vault, `"[[Name.png]]"`, also works) and its `caption`; an `epigraph` with its `epigraph-source`; and `music`, a list of audio files in `Music/` (`"[[Name.mp3]]"`) or links (`"[Title](https://…)"`), which play in a player docked at the bottom right of the window for YouTube, Spotify, SoundCloud, Apple Music and Google Drive. `gallery` lists further pictures, Drive share links or vault images, each with an optional caption (`"[Caption](https://…)"`, `"[[Name.png|Caption]]"`), shown as a grid under a "Gallery" heading at the end of the note. The infobox groups its rows under headings by note type and gives a person's age at death. The epigraph is the author's; when it quotes an in-world text, `epigraph-source` links to its document note.
- Places are sites that are neither cities nor regions (a factory, fortress, street, mausoleum, club, mine). Districts and quarters stay in their city's "Geography and districts" section.
- Mutated people (B8) are person notes. Supernatural beings are being notes; their true-canon nature goes only in "Truth" (G1).
- Concepts are non-religious laws, doctrines, social orders and groups (the Exhausted, for example), and phenomena as Elma sees them (the Dream Dimension, for example), whose true nature goes in a true-canon note. Ideologies and philosophies are beliefs.
- A language spoken by one culture is described in that culture's "Language" section; a language shared by several cultures gets its own note in `Canon/Languages/`, and the culture's `language` property links to it. The real-world language used on screen (P4) is recorded only in the Production Bible.
- Each city has one moods note in `Canon/Moods/` (`<City> Moods`), with a dated heading per period (`## 884–890`), a "Climate" summary linked to the city's Chronicle, and a Moods table. Moods are written in free text; "Attitudes" records how such people regard other cultures and sides.
- True-canon notes (`type: true-canon`) live in `Canon/True Canon/`. Their "Reveal in products" section records which product may reveal them, and in which finale (P2).
- Sacred humans (Sacrificandus, apostles, martyrs, saints) are person notes; gods and spirits are deity notes in `Canon/Deities/`.
- Beliefs cover religions, denominations, orders, cults, philosophies and ideologies; a belief's `subtype` is one of these six. Every religion has a Kalsar tale (R5); a denomination, order, cult, philosophy or ideology may leave the sections under "Teachings" empty.
- Magic: `magic-type`; `magic-families`, written as "Family (Branch)". The families are Sensing, Shaping, Moving and Exchanging; the branches are Inner (own body), Other (another living thing) and Outer (the inanimate world); see B4. The soul's power is never a number (B2).
- Real-world names appear only in "Inspiration" (A1, R6). The true canon appears only where G1 allows.
- Link a concept the first time it is mentioned. A link to a note not yet written is allowed and marks a note to create.

## World Rules
[[World Rules]] holds the author's binding rules (T, B, S, E, R, D, A, G, P). Check every proposal and new note against them, and name any rule a proposal crosses by its number. When the author sets a general principle, add it to the register: at the end of its section (T, B, S, E, R, D, A, G, P), numbered one higher than the last, in the author's words, after checking it against existing rules and notes. Rule numbers are permanent: an amended rule keeps its number, a retired rule is struck through with the date, and no number is reused.

Before proposing anything, check:
1. **Tone (T1–T5):** Does it keep the world's silence, giving no answer about the soul, the Moon or the machine? Does it carry a cost?
2. **Magic (B1–B16):** Does it keep cost and limits, and the rule that only the caster decides (B7)? Does it respect that most people cannot use magic (B1)? Does it make the soul measurable (B2)?
3. **Technology (S1–S7):** Is it within the Victorian level and Elma's timeline ([[Technology Timeline]])? What magic labour does it replace?
4. **The Promise (T3, P3):** Does it declare the Promise of the Machine true or false?
5. **The soul and the Moon (R2, G1):** Does an in-world account claim to know the soul's journey or the Moon's nature?
6. **Time (D3–D7):** Does it agree with existing dates and ages, with Year Day and B.S. dating (no year 0), and with the Rot?
7. **Names (A1):** Does the name come from its culture's language? Is the name, or one very close to it, already in use?
8. **Canon:** Does it add a fact the author has not established? If so, it goes to `Drafts/`.

## Tools and skills
Skills in `.claude/skills/` hold the step-by-step procedures; this file stays binding.
- `questions`: recording questions and processing `ANSWER =` replies into notes and the archive; answering a questionnaire the author brings from elsewhere (such as ChatGPT) from canon, with options where canon is silent, and applying the author's answers.
- `links`: adding wiki links to the author's notes (properties, prose, tables) without changing their wording.
- `drafts`: writing proposals and in-world documents in `Drafts/`, and applying the author's Decision.
- `status`: what is pending: answers and decisions to apply, open questions and drafts, notes to create.
- `research`: real-world research as sourced notes in `Research/`.
- `edit`: proofreading the author's notes and manuscript passages and checking translations, only when asked; and checking notes against their template, World Rules and canon, with reminders about ages, dates, whereabouts and knowledge.
- `voice`: proposing a culture's voice sheet as a draft, only when asked.
- `image-prompt`: one ChatGPT image prompt for an Elma subject (portraits, paintings, prints, photographs, posters, flags and heraldry, ephemera), after an interview that closes every gap canon leaves; new visual details are offered as drafts.

Scripts live in `.claude/scripts/`; each tool is added when a need calls for it, and the needs and their candidates are listed in `.claude/plans/narrative-database.md`.
- `vault.py` (needs PyYAML) reads the vault and never edits it: `notes` checks notes mechanically (template, conventions, dates with D7, family, offices, Technology Timeline, ages and secrets); `questions` and `drafts` list what is open, answered or decided; `names` finds a name already in use; `missing` lists notes to create. The skills say when to run it.

Until a search tool exists, read notes directly.
