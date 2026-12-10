#!/usr/bin/env python3
"""Mechanical checks for the Elma vault.

Subcommands:
  notes [PATH ...] [--all]   check notes against their templates, the note
                             conventions in CLAUDE.md and each other
                             (default: notes changed since the last commit)
  questions                  list open, answered and malformed questions
  drafts                     list drafts and the decisions waiting to be applied
  names NAME [NAME ...]      find notes, aliases and text already using a name
  missing                    links to notes not yet written, most-linked first

Years before Sacrificandus are held as negative numbers; there is no year 0 (D7),
so spans that cross it are one year shorter than plain subtraction gives.

The script reads and reports; it never edits a note. Judgement (World Rules,
tone, canon facts in prose) is left to Claude and the author.
"""
import argparse
import difflib
import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

try:
    import yaml
except ImportError:
    sys.exit("vault.py needs PyYAML: pip install pyyaml")

SEASONS = ("Winter", "Spring", "Summer", "Autumn")
CONTENT_DIRS = ("Canon", "Drafts", "Questions", "Research")
SKIP_DIRS = {".git", ".obsidian", ".claude", ".trash", "Templates"}
REGISTER_TYPES = {"agenda"}  # World Rules, Technology Timeline: registers, not template notes

# Properties holding a single date or year (D3, D4).
DATE_KEYS = {
    "born", "died", "as-of", "start", "end", "founded", "ended", "established",
    "abolished", "built", "destroyed", "made", "introduced", "first-recorded",
    "date", "extinct", "lost",
}
# Properties that change over time: every entry carries its years.
YEAR_LIST_KEYS = {
    "person": {"offices", "institutions", "family"},
    "city": {"state", "population"},
    "state": {"government", "capital", "ruler", "culture", "religion",
              "population", "part-of", "currency"},
    "region": {"state", "part-of", "seat", "culture", "religion", "population"},
    "institution": {"state", "seat", "leader", "part-of", "religion"},
    "object": {"owner", "location"},
    "place": {"located-in", "state", "owner"},
    "technology": {"spread"},
    "occupation": {"wage"},
}
LINK_KEYS = {"continent", "culture"}
# The entry's media (Elma Entry plugin): a profile image, music and a gallery, vault files or web links.
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".avif"}
AUDIO_EXT = {".mp3", ".ogg", ".oga", ".opus", ".wav", ".m4a", ".aac", ".flac", ".webm"}
URL_RE = re.compile(r"^(?:\[[^\]]*\]\()?https?://\S+?\)?$")
FAMILIES = ("Sensing", "Shaping", "Moving", "Exchanging")  # B4
BRANCHES = ("Inner", "Other", "Outer")
SUBTYPES = {
    "institution": ("guild", "company", "school", "party", "union", "secret society", "state institution"),
    "belief": ("religion", "denomination", "order", "cult", "philosophy", "ideology"),
}
# Sections whose ### headings are dated (life and history sections).
DATED_SECTIONS = {"Life", "History"}

LINK_RE = re.compile(r"\[\[([^\]|#^\\]+)(?:[#^][^\]|\\]*)?(?:\\?\|[^\]]*)?\]\]")
YEAR = r"\d{1,4}(?: B\.S\.)?"
DATE_RE = re.compile(
    rf"^(?:(?P<season>[A-Z][a-z]+) (?P<day>\d{{1,2}}), |(?P<yearday>Year Day), )?(?P<year>{YEAR})$"
)
HEADING_RANGE_RE = re.compile(rf"^(?P<a>{YEAR})(?:\s*(?P<dash>[–-])\s*(?P<b>{YEAR})?)?\s*·\s*\S")
HYPHEN_RANGE_RE = re.compile(r"\d\s?-\s?(\d|\)|$)")
QUESTION_RE = re.compile(r"^- \[(?P<state>[ xX])\] (?P<text>.*)$")
ANSWER_RE = re.compile(r"^\s+ANSWER =(?P<answer>.*)$")


# ---------------------------------------------------------------- parsing

def year_value(text):
    """'905', 'Winter 19, 905', '838–849', '120 B.S.' -> first year as int (B.S. negative). None if none."""
    if text is None:
        return None
    if isinstance(text, int):
        return text
    s = re.sub(r"^\s*(?:[A-Z][a-z]+ \d{1,2}|Year Day), ", "", str(text))
    m = re.search(r"(\d{1,4})( B\.S\.)?", s)
    if not m:
        return None
    return -int(m.group(1)) if m.group(2) else int(m.group(1))


def date_parts(text):
    """-> (year, day of the year 1–365 or None). Winter 1 is day 1, Year Day is day 365 (D3)."""
    y = year_value(text)
    if y is None or isinstance(text, int):
        return y, None
    m = DATE_RE.match(str(text).strip())
    if not m:
        return y, None
    if m.group("yearday"):
        return y, 365
    if m.group("season") in SEASONS:
        return y, SEASONS.index(m.group("season")) * 91 + int(m.group("day"))
    return y, None


def years_between(a, b):
    """Whole years from year a to year b. There is no year 0: 1 B.S. is followed by 1 (D7)."""
    return b - a - (1 if a < 0 < b else 0)


def age_at(birth, event):
    """Age at an event: exact when both days are known, otherwise '44 or 45'."""
    (by, bd), (ey, ed) = date_parts(birth), date_parts(event)
    if by is None or ey is None:
        return None
    n = years_between(by, ey)
    if bd is not None and ed is not None:
        return str(n - 1 if ed < bd else n)
    return f"{n - 1} or {n}" if n > 0 else str(n)


def split_note(text):
    """Return (frontmatter text or None, body text, body start line)."""
    lines = text.split("\n")
    if lines and lines[0].strip() == "---":
        for i in range(1, len(lines)):
            if lines[i].strip() == "---":
                return "\n".join(lines[1:i]), "\n".join(lines[i + 1:]), i + 2
    return None, text, 1


def parse_frontmatter(fm_text, template=False):
    if fm_text is None:
        return None, "no frontmatter"
    if template:
        fm_text = re.sub(r"<%.*?%>", "", fm_text)
    try:
        data = yaml.safe_load(fm_text) or {}
    except yaml.YAMLError as e:
        return None, f"frontmatter is not valid YAML: {str(e).splitlines()[0]}"
    if not isinstance(data, dict):
        return None, "frontmatter is not a list of properties"
    return data, None


def headings(body):
    """[(level, text, line_index)] for markdown headings outside code fences."""
    out, fence = [], False
    for i, line in enumerate(body.split("\n")):
        if line.startswith("```"):
            fence = not fence
            continue
        m = re.match(r"^(#{1,6})\s+(.*?)\s*$", line)
        if m and not fence:
            out.append((len(m.group(1)), m.group(2), i))
    return out


def section(body, heading_text, level=2):
    """Lines of the first section with this heading, up to the next heading of the same or higher level."""
    lines = body.split("\n")
    hs = headings(body)
    for n, (lvl, text, idx) in enumerate(hs):
        if lvl == level and text == heading_text:
            end = len(lines)
            for lvl2, _, idx2 in hs[n + 1:]:
                if lvl2 <= level:
                    end = idx2
                    break
            return lines[idx + 1:end]
    return None


def split_row(line):
    """Split a table row on '|' outside [[links]] and escapes."""
    cells, cur, depth, i = [], "", 0, 0
    line = line.strip()
    while i < len(line):
        if line.startswith("[[", i):
            depth += 1; cur += "[["; i += 2; continue
        if line.startswith("]]", i) and depth:
            depth -= 1; cur += "]]"; i += 2; continue
        c = line[i]
        if c == "\\" and i + 1 < len(line):
            cur += line[i:i + 2]; i += 2; continue
        if c == "|" and depth == 0:
            cells.append(cur.strip()); cur = ""
        else:
            cur += c
        i += 1
    cells.append(cur.strip())
    if cells and cells[0] == "":
        cells = cells[1:]
    if cells and cells[-1] == "":
        cells = cells[:-1]
    return cells


def first_table(lines):
    """(header cells, [row cells]) of the first table in these lines, or (None, [])."""
    if not lines:
        return None, []
    rows = []
    started = False
    for line in lines:
        if line.strip().startswith("|"):
            rows.append(split_row(line))
            started = True
        elif started:
            break
    if not rows:
        return None, []
    body = [r for r in rows[2:] if any(c for c in r)]
    return rows[0], body


def links_in(value):
    if isinstance(value, list):
        return [l for v in value for l in links_in(v)]
    if isinstance(value, str):
        return [m.group(1).strip() for m in LINK_RE.finditer(value)]
    return []


def fold(name):
    s = unicodedata.normalize("NFKD", name)
    return "".join(c for c in s if not unicodedata.combining(c)).casefold()


def has_nested_list(value):
    return isinstance(value, list) and any(isinstance(v, (list, dict)) for v in value)


# ---------------------------------------------------------------- vault

class Vault:
    def __init__(self, root):
        self.root = root
        self.notes = {}  # fold(basename) -> Path
        self.media = {}  # fold(file name) and fold(path) -> Path, for images and music
        for p in root.rglob("*"):
            rel = p.relative_to(root)
            if rel.parts[0] in SKIP_DIRS or not p.is_file():
                continue
            if p.suffix == ".md":
                self.notes.setdefault(fold(p.stem), p)
            else:
                self.media.setdefault(fold(p.name), p)
                self.media.setdefault(fold(rel.as_posix()), p)
        self.templates = {}  # template file stem -> info
        self.type_templates = {}  # type -> info
        for p in sorted((root / "Templates").glob("*.md")):
            fm, body, _ = split_note(p.read_text(encoding="utf-8"))
            data, err = parse_frontmatter(fm, template=True)
            if err:
                continue
            info = {"path": p, "data": data, "body": body, "headings": headings(body)}
            self.templates[p.stem] = info
            if data.get("type"):
                self.type_templates[data["type"]] = info
        self.folder_templates = []
        cfg = root / ".obsidian/plugins/templater-obsidian/data.json"
        if cfg.exists():
            for pair in json.loads(cfg.read_text(encoding="utf-8")).get("folder_templates", []):
                stem = Path(pair["template"]).stem
                if stem in self.templates:
                    self.folder_templates.append((pair["folder"], self.templates[stem]))
        self._cache = {}

    def load(self, path):
        if path not in self._cache:
            text = path.read_text(encoding="utf-8")
            fm, body, body_line = split_note(text)
            data, err = parse_frontmatter(fm)
            self._cache[path] = {"text": text, "data": data or {}, "err": err,
                                 "body": body, "body_line": body_line}
        return self._cache[path]

    def resolve(self, name):
        key = fold(name.strip())
        return self.notes.get(key) or self.media.get(key)

    def note_data(self, name):
        p = self.resolve(name)
        return (p, self.load(p)) if p else (None, None)

    def folder_template(self, rel):
        best = None
        for folder, info in self.folder_templates:
            if rel.as_posix().startswith(folder.rstrip("/") + "/"):
                if best is None or len(folder) > len(best[0]):
                    best = (folder, info)
        return best[1] if best else None

    def near(self, name, cutoff=0.85):
        keys = list(self.notes)
        hits = difflib.get_close_matches(fold(name), keys, n=3, cutoff=cutoff)
        return [self.notes[k].stem for k in hits if k != fold(name)]


# ---------------------------------------------------------------- reports

class Report:
    def __init__(self):
        self.items = {}

    def add(self, path, level, msg):
        self.items.setdefault(path, []).append((level, msg))

    def print(self, root):
        order = {"ERROR": 0, "WARN": 1, "INFO": 2}
        counts = {"ERROR": 0, "WARN": 0, "INFO": 0}
        for path in sorted(self.items, key=str):
            print(path.relative_to(root).as_posix())
            for level, msg in sorted(self.items[path], key=lambda x: order[x[0]]):
                counts[level] += 1
                print(f"  {level:<5}  {msg}")
            print()
        print(f"{counts['ERROR']} errors, {counts['WARN']} warnings, {counts['INFO']} notes")
        return counts["ERROR"]


# ---------------------------------------------------------------- note checks

def check_date_value(key, value, add):
    if value in (None, ""):
        return
    if isinstance(value, bool) or isinstance(value, (list, dict)):
        add("ERROR", f"`{key}` should be a single date or year, not {type(value).__name__}")
        return
    if year_value(value) == 0:
        add("ERROR", f"`{key}: {value}`: there is no year 0; 1 B.S. is followed by 1 (D7)")
        return
    if isinstance(value, int):
        if value < 0:
            add("ERROR", f"`{key}: {value}`: years before Sacrificandus are written `{-value} B.S.` (D4)")
        return
    s = str(value).strip()
    m = DATE_RE.match(s)
    if not m:
        if re.match(r"^-\d", s):
            add("ERROR", f"`{key}: {s}`: years before Sacrificandus are written `{s[1:]} B.S.` (D4)")
        else:
            add("WARN", f"`{key}: {s}` is not in the form `Winter 19, 905` or `905` (D4)")
        return
    if m.group("season"):
        if m.group("season") not in SEASONS:
            add("WARN", f"`{key}: {s}`: season should be one of {', '.join(SEASONS)} (D3)")
        day = int(m.group("day"))
        if not 1 <= day <= 91:
            add("ERROR", f"`{key}: {s}`: a season has days 1–91; the day after Autumn 91 is Year Day (D3)")


def check_note(vault, path, report):
    rel = path.relative_to(vault.root)
    note = vault.load(path)

    def add(level, msg):
        report.add(path, level, msg)

    if rel.parts[0] == "Questions":
        check_question_file(vault, path, add)
        return

    if path.stem[:1].isalpha() and not path.stem[:1].isupper():
        add("WARN", "the filename (the note's title) should begin with a capital letter")

    if note["err"]:
        add("ERROR", note["err"])
        return
    data, body = note["data"], note["body"]
    ntype = data.get("type")

    if ntype in REGISTER_TYPES:
        check_links(vault, path, note, add)
        check_timeline(vault, path, note, add)
        return

    tpl = vault.folder_template(rel)
    if rel.parts[0] == "Drafts" and ntype in vault.type_templates:
        tpl = vault.type_templates[ntype]  # e.g. a document drafted for approval
    if tpl is None:
        add("WARN", "no folder template applies here; is the note in the right folder?")
        tpl = vault.type_templates.get(ntype)
        if tpl is None:
            check_links(vault, path, note, add)
            return
    ttype = tpl["data"].get("type")
    if ntype != ttype:
        add("ERROR", f"`type: {ntype}` but notes in {rel.parent.as_posix()}/ are `{ttype}`")

    # properties
    tkeys = list(tpl["data"].keys())
    missing = [k for k in tkeys if k not in data]
    if missing:
        add("WARN", "missing properties (every property stays, even when empty): " + ", ".join(missing))
    extra = [k for k in data if k not in tkeys and not (rel.parts[0] == "Drafts" and k == "status")]
    if extra:
        add("INFO", "properties not in the template: " + ", ".join(extra))
    if rel.parts[0] == "Drafts":
        status = data.get("status")
        if status not in ("proposal", "approved", "rejected"):
            add("ERROR", f"`status: {status}`: a draft is proposal, approved or rejected")

    for key in tkeys:
        if key not in data:
            continue
        val = data[key]
        tval = tpl["data"][key]
        if has_nested_list(val):
            add("ERROR", f"`{key}`: a link is unquoted; write `\"[[Name]]\"` in quotes")
            continue
        if isinstance(tval, list) and val is not None and not isinstance(val, list):
            add("WARN", f"`{key}` should be a list: `{key}: [\"…\"]`")
        if key in DATE_KEYS:
            check_date_value(key, val, add)
        if key in LINK_KEYS and val not in (None, "", []):
            for v in (val if isinstance(val, list) else [val]):
                if not (isinstance(v, str) and LINK_RE.search(v)):
                    add("WARN", f"`{key}: {v}` should be a link, e.g. `\"[[Name]]\"`")
        if key in YEAR_LIST_KEYS.get(ttype, ()) and isinstance(val, list):
            for v in val:
                s = LINK_RE.sub("", str(v))
                if not re.search(r"\d", s):
                    add("WARN", f"`{key}`: `{v}` has no years; time-varying properties carry them, e.g. `(853–883)`")
                elif HYPHEN_RANGE_RE.search(s):
                    add("WARN", f"`{key}`: `{v}`: write year ranges with an en dash (–)")

    check_media(vault, data, add)

    for v in data.get("magic-families") or []:
        m = re.match(r"^(\w+) \((\w+)\)$", str(v))
        if not m or m.group(1) not in FAMILIES or m.group(2) not in BRANCHES:
            add("WARN", f"`magic-families`: `{v}` should read `Family (Branch)`: "
                        f"{', '.join(FAMILIES)}; {', '.join(BRANCHES)} (B4)")
    if ttype in SUBTYPES and data.get("subtype") not in (None, "") and data.get("subtype") not in SUBTYPES[ttype]:
        add("WARN", f"`subtype: {data.get('subtype')}`: the {ttype} subtypes are {', '.join(SUBTYPES[ttype])}")

    # sections and tables
    check_sections(tpl, ttype, body, add, draft=rel.parts[0] == "Drafts")
    check_dated_headings(ttype, data, body, add)

    if ttype == "person":
        check_person(vault, path, note, add)
    elif ttype == "office":
        check_office(vault, path, note, add)
    elif ttype == "technology":
        check_technology(vault, path, note, add)
    check_links(vault, path, note, add)


def check_sections(tpl, ttype, body, add, draft=False):
    th = [(lvl, text) for lvl, text, _ in tpl["headings"]]
    nh = [(lvl, text) for lvl, text, _ in headings(body)]
    if ttype == "moods":
        th = [h for h in th if h[1] not in ("Period", "Climate", "Moods")]
        hs = headings(body)
        for n, (lvl, text, _) in enumerate(hs):
            if lvl == 2 and HEADING_RANGE_RE.match(text + " · x"):
                subs = []
                for lvl2, t2, _ in hs[n + 1:]:
                    if lvl2 <= 2:
                        break
                    subs.append(t2)
                for need in ("Climate", "Moods"):
                    if need not in subs:
                        add("WARN", f"period `## {text}` has no `### {need}`")
    missing = [f"{'#' * l} {t}" for l, t in th if (l, t) not in nh]
    if missing:
        add("WARN", "missing sections (empty sections stay): " + "; ".join(missing))
    allowed = set(th) | ({(2, "Decision")} if draft else set())
    extra = [f"{'#' * l} {t}" for l, t in nh
             if (l, t) not in allowed and l == 2 and not HEADING_RANGE_RE.match(t + " · x")]
    if extra:
        add("INFO", "sections not in the template: " + "; ".join(extra))
    present = [h for h in nh if h in set(th)]
    expected = [h for h in th if h in set(nh)]
    if present != expected:
        add("INFO", "sections are not in the template's order")
    # standard tables
    for lvl, text, _ in tpl["headings"]:
        theader, _ = first_table(section(tpl["body"], text, lvl))
        if not theader:
            continue
        lines = section(body, text, lvl)
        if lines is None:
            continue
        nheader, _ = first_table(lines)
        if nheader is None:
            add("WARN", f"`{text}` has no table; standard columns: {' · '.join(theader)}")
        elif nheader != theader:
            add("WARN", f"`{text}` table columns are {' · '.join(nheader)}; standard: {' · '.join(theader)}")


def check_dated_headings(ttype, data, body, add):
    for name in DATED_SECTIONS:
        lines = section(body, name, 2)
        if not lines:
            continue
        prev = None
        for sub in headings("\n".join(lines)):
            lvl, text, _ = sub
            if lvl != 3 or (ttype == "magic"):
                continue
            m = HEADING_RANGE_RE.match(text)
            if not m:
                add("WARN", f"`### {text}` under {name}: dated headings read `### 838–849 · Childhood in Fourneval`")
                continue
            if m.group("dash") == "-":
                add("WARN", f"`### {text}`: write the range with an en dash (–)")
            a, b = year_value(m.group("a")), year_value(m.group("b"))
            if b is not None and b < a:
                add("ERROR", f"`### {text}`: the range ends before it starts")
            if prev is not None and a < prev:
                add("INFO", f"`### {text}` starts before the heading above it")
            prev = a
            if ttype == "person":
                born, died = year_value(data.get("born")), year_value(data.get("died"))
                if born is not None and a < born:
                    add("WARN", f"`### {text}` starts before `born` ({data.get('born')})")
                if died is not None and (b or a) > died:
                    add("WARN", f"`### {text}` runs past `died` ({data.get('died')})")


def check_person(vault, path, note, add):
    data, body = note["data"], note["body"]
    me = path.stem
    born, died = year_value(data.get("born")), year_value(data.get("died"))
    asof = year_value(data.get("as-of"))
    if born is not None and died is not None:
        if died < born:
            add("ERROR", f"`died` ({data.get('died')}) is before `born` ({data.get('born')})")
        else:
            add("INFO", f"lifespan {fmt(born)}–{fmt(died)}: died aged {age_at(data.get('born'), data.get('died'))}")
    if asof is not None and born is not None:
        if asof < born:
            add("ERROR", f"`as-of` ({data.get('as-of')}) is before `born`")
        else:
            add("INFO", f"age at `as-of` {fmt(asof)}: {age_at(data.get('born'), data.get('as-of'))}")
    if asof is not None and died is not None and asof > died:
        add("INFO", f"`as-of` ({fmt(asof)}) is after `died` ({fmt(died)})")

    # Whereabouts
    _, rows = first_table(section(body, "Whereabouts"))
    for r in rows:
        if len(r) < 2:
            continue
        f, t = year_value(r[0]), year_value(r[1])
        place = r[2] if len(r) > 2 else ""
        if f is not None and t is not None and t < f:
            add("ERROR", f"Whereabouts `{r[0]} – {r[1]}` at {place}: ends before it starts")
        if born is not None and f is not None and f < born:
            add("WARN", f"Whereabouts from {r[0]} at {place}: before `born`")
        if died is not None and (t or f or died) > died:
            add("WARN", f"Whereabouts at {place} runs past `died`")

    # Secrets: who learned what, and when
    _, rows = first_table(section(body, "Secrets"))
    for r in rows:
        if len(r) < 3:
            continue
        since = year_value(r[1])
        for m in re.finditer(r"\[\[([^\]|#]+)[^\]]*\]\]\s*\(([^)]*)\)", r[2]):
            who, when = m.group(1), year_value(m.group(2))
            if when is None:
                continue
            if since is not None and when < since:
                add("WARN", f"Secret “{r[0][:40]}”: {who} learns it ({m.group(2)}) before it exists ({r[1]})")
            _, other = vault.note_data(who)
            if other:
                ob, od = year_value(other["data"].get("born")), year_value(other["data"].get("died"))
                if ob is not None and when < ob:
                    add("WARN", f"Secret “{r[0][:40]}”: {who} learns it in {m.group(2)}, before being born ({fmt(ob)})")
                elif ob is not None:
                    add("INFO", f"Secret “{r[0][:40]}”: {who} learns it aged {age_at(other['data'].get('born'), m.group(2))}")
                if od is not None and when > od:
                    add("WARN", f"Secret “{r[0][:40]}”: {who} learns it in {m.group(2)}, after dying ({fmt(od)})")

    # Family: reciprocity and ages
    for role in ("father", "mother"):
        for parent in links_in(data.get(role)):
            p, pn = vault.note_data(parent)
            if not pn:
                continue
            if fold(me) not in [fold(x) for x in links_in(pn["data"].get("children"))]:
                add("WARN", f"{parent} is `{role}`, but {parent}'s `children` does not list {me}")
            pb, pd = year_value(pn["data"].get("born")), year_value(pn["data"].get("died"))
            if born is not None and pb is not None:
                age = years_between(pb, born)
                level = "WARN" if age < 13 or (role == "mother" and age > 50) else "INFO"
                add(level, f"{parent} ({role}) is {age_at(pn['data'].get('born'), data.get('born'))} at {me}'s birth")
            if born is not None and pd is not None:
                if pd < born and (role == "mother" or years_between(pd, born) >= 2):
                    add("ERROR", f"{parent} ({role}) died in {fmt(pd)}, before {me} was born ({fmt(born)})")
    for child in links_in(data.get("children")):
        c, cn = vault.note_data(child)
        if cn and fold(me) not in [fold(x) for x in links_in(cn["data"].get("father")) + links_in(cn["data"].get("mother"))]:
            add("WARN", f"{child} is listed in `children`, but names neither parent as {me}")
    for key in ("spouse", "siblings"):
        for other in links_in(data.get(key)):
            o, on = vault.note_data(other)
            if on and fold(me) not in [fold(x) for x in links_in(on["data"].get(key))]:
                add("WARN", f"{other} is in `{key}`, but {other}'s `{key}` does not list {me}")

    # Offices: must agree with the office's Holders table
    for entry in data.get("offices") or []:
        m = re.match(r"^\s*(?:\[\[)?([^\]:]+?)(?:\]\])?\s*:\s*(.+)$", str(entry))
        if not m:
            add("WARN", f"`offices`: `{entry}` should read `Office: 900–`")
            continue
        office, years = m.group(1), m.group(2)
        o, on = vault.note_data(office)
        if not on:
            continue
        _, rows = first_table(section(on["body"], "Holders"))
        mine = [r for r in rows if r and fold(me) in [fold(x) for x in links_in(r[0])]]
        if not mine:
            add("WARN", f"`offices`: {office} ({years}), but the office's Holders table has no row for {me}")
        elif year_value(years) is not None and all(year_value(r[1] if len(r) > 1 else "") != year_value(years) for r in mine):
            add("WARN", f"`offices`: {office} from {years}, but the Holders table gives "
                        + ", ".join(r[1] if len(r) > 1 else "?" for r in mine))


def check_office(vault, path, note, add):
    me = path.stem
    _, rows = first_table(section(note["body"], "Holders"))
    for r in rows:
        for who in links_in(r[0] if r else ""):
            p, pn = vault.note_data(who)
            if not pn:
                continue
            entries = [str(e) for e in pn["data"].get("offices") or []]
            match = [e for e in entries if fold(LINK_RE.sub(lambda m: m.group(1), e)).startswith(fold(me))]
            if not match:
                add("WARN", f"Holders: {who}, but {who}'s `offices` does not list {me}")
            elif len(r) > 1 and year_value(r[1]) is not None and \
                    all(year_value(e.split(":", 1)[-1]) != year_value(r[1]) for e in match):
                add("WARN", f"Holders: {who} from {r[1]}, but {who}'s `offices` gives " + ", ".join(match))


def timeline_rows(vault):
    p = vault.resolve("Technology Timeline")
    if not p:
        return {}
    _, rows = first_table(vault.load(p)["body"].split("\n"))
    out = {}
    for r in rows:
        for name in links_in(r[0] if r else ""):
            elma = re.sub(r"\*?\((?:tentative)\)\*?", "", r[1] if len(r) > 1 else "").strip()
            out[fold(name)] = (name, elma)
    return out


def check_technology(vault, path, note, add):
    rows = timeline_rows(vault)
    introduced = note["data"].get("introduced")
    row = rows.get(fold(path.stem))
    if not row:
        add("WARN", "not in [[Technology Timeline]]; every invention's year is kept there")
        return
    if introduced in (None, ""):
        if row[1]:
            add("WARN", f"`introduced` is empty; the Technology Timeline gives {row[1]}")
    elif str(introduced).strip() != row[1]:
        add("ERROR", f"`introduced: {introduced}` but the Technology Timeline gives {row[1] or 'no year'}")


def check_timeline(vault, path, note, add):
    if path.stem != "Technology Timeline":
        return
    for key, (name, elma) in timeline_rows(vault).items():
        p, tn = vault.note_data(name)
        if tn and str(tn["data"].get("introduced") or "").strip() not in ("", elma):
            add("ERROR", f"{name}: the timeline gives {elma}, the note's `introduced` is {tn['data'].get('introduced')}")


def check_media(vault, data, add):
    """`image` names one image, `music` lists audio files or web links, `gallery` lists images or web links."""
    image = data.get("image")
    if image not in (None, ""):
        if isinstance(image, list):
            add("WARN", "`image` holds one image, not a list")
        else:
            names = links_in(image)
            if re.search(r"drive\.google\.com/drive/(?:u/\d+/)?folders/", str(image)):
                add("WARN", "`image` is a Google Drive folder link; use the image file's own share link")
            elif not names and not URL_RE.match(str(image).strip()):
                add("WARN", f"`image: {image}` should be a link, e.g. `\"[[Name.png]]\"`")
            for n in names:
                f = vault.resolve(n)
                if f and f.suffix.lower() not in IMAGE_EXT:
                    add("WARN", f"`image`: [[{n}]] is not an image file")
    music = data.get("music")
    if music not in (None, "", []):
        if not isinstance(music, list):
            add("WARN", "`music` should be a list: `music: [\"…\"]`")
            music = [music]
        for v in music:
            names = links_in(v)
            if not names and not URL_RE.match(str(v).strip()):
                add("WARN", f"`music`: `{v}` should be a vault audio file (`\"[[Name.mp3]]\"`) "
                            "or a link (`\"[Title](https://…)\"`)")
            for n in names:
                f = vault.resolve(n)
                if f and f.suffix.lower() not in AUDIO_EXT:
                    add("WARN", f"`music`: [[{n}]] is not an audio file")
    gallery = data.get("gallery")
    if gallery not in (None, "", []):
        if not isinstance(gallery, list):
            add("WARN", "`gallery` should be a list: `gallery: [\"…\"]`")
            gallery = [gallery]
        for v in gallery:
            names = links_in(v)
            if re.search(r"drive\.google\.com/drive/(?:u/\d+/)?folders/", str(v)):
                add("WARN", f"`gallery`: `{v}` is a Google Drive folder link; use the image file's own share link")
            elif not names and not URL_RE.match(str(v).strip()):
                add("WARN", f"`gallery`: `{v}` should be a vault image (`\"[[Name.png|Caption]]\"`) "
                            "or a link (`\"[Caption](https://…)\"`)")
            for n in names:
                f = vault.resolve(n)
                if f and f.suffix.lower() not in IMAGE_EXT:
                    add("WARN", f"`gallery`: [[{n}]] is not an image file")


def check_links(vault, path, note, add):
    seen = set()
    for name in links_in(note["text"]):
        if fold(name) in seen:
            continue
        seen.add(fold(name))
        if vault.resolve(name):
            continue
        near = vault.near(name)
        if near:
            add("WARN", f"[[{name}]] does not exist; did you mean " + " or ".join(f"[[{n}]]" for n in near) + "?")
        else:
            add("INFO", f"[[{name}]] is not written yet")


def check_question_file(vault, path, add):
    rel = path.relative_to(vault.root)
    if rel.parts[1] == "Archive":
        return
    if rel.parts[1] == "Questionnaires":
        if not path.stem.endswith(" Questionnaire"):
            add("WARN", "questionnaires are named `<Subject> Questionnaire.md`")
        return
    if not path.stem.endswith(" Questions"):
        add("WARN", "question files are named `<Topic> Questions.md`")
    for q in parse_questions(path):
        where = f"line {q['line']}"
        if q["answer_line"] is None:
            add("ERROR", f"{where}: question has no `ANSWER =` line below it")
        if q["checked"]:
            add("WARN", f"{where}: question is marked [x] but not yet moved to Questions/Archive/")
        if not re.match(r"^\*\*[^*]+\.\*\*", q["text"]):
            add("WARN", f"{where}: a question opens with its topic in bold: `**Topic.**`")
        for word in ("Known:", "Options:"):
            if word not in q["text"]:
                add("INFO", f"{where}: no `{word}`")


# ---------------------------------------------------------------- questions, drafts, names

def parse_questions(path):
    lines = path.read_text(encoding="utf-8").split("\n")
    out, section_name = [], None
    for i, line in enumerate(lines):
        h = re.match(r"^##\s+(.*)", line)
        if h:
            section_name = h.group(1).strip()
        m = QUESTION_RE.match(line)
        if not m:
            continue
        ans_line, answer = None, None
        for j in range(i + 1, min(i + 4, len(lines))):
            a = ANSWER_RE.match(lines[j])
            if a:
                ans_line, answer = j + 1, a.group("answer").strip()
                break
            if QUESTION_RE.match(lines[j]) or lines[j].startswith("#"):
                break
        topic = re.match(r"^\*\*([^*]+?)\.?\*\*", m.group("text"))
        out.append({"line": i + 1, "checked": m.group("state") != " ", "text": m.group("text"),
                    "topic": topic.group(1) if topic else m.group("text")[:50],
                    "answer_line": ans_line, "answer": answer, "section": section_name})
    return out


def cmd_questions(vault, args):
    qdir = vault.root / "Questions"
    total = 0
    for path in sorted(qdir.glob("*.md")):
        qs = parse_questions(path)
        if not qs:
            continue
        print(path.relative_to(vault.root).as_posix())
        for q in qs:
            total += 1
            if q["answer_line"] is None:
                state = "MALFORMED (no ANSWER line)"
            elif q["checked"]:
                state = "DONE, not archived"
            elif q["section"] == "Deferred questions":
                state = "deferred"
            elif q["answer"]:
                state = "ANSWERED"
            else:
                state = "open"
            print(f"  {q['line']:>4}  {state:<12}  {q['topic']}")
            if q["answer"] and not q["checked"]:
                print(f"        ANSWER = {q['answer']}")
        print()
    for path in sorted((qdir / "Questionnaires").glob("*.md")) if (qdir / "Questionnaires").exists() else []:
        text = path.read_text(encoding="utf-8")
        answers = [a.group("answer").strip() for a in map(ANSWER_RE.match, text.split("\n")) if a]
        if not answers:
            continue
        total += 1
        filled = sum(1 for a in answers if a)
        state = "APPLIED" if re.search(r"^> \*\*Applied", text, re.M) else ("ANSWERED" if filled else "open")
        print(path.relative_to(vault.root).as_posix())
        print(f"        {state:<12}  {filled} answered, {len(answers) - filled} blank")
        print()
    if not total:
        print("No questions in Questions/.")


def cmd_drafts(vault, args):
    ddir = vault.root / "Drafts"
    found = False
    for path in sorted(ddir.rglob("*.md")):
        found = True
        note = vault.load(path)
        status = note["data"].get("status", "?")
        decision = [l for l in (section(note["body"], "Decision") or []) if l.strip()]
        state = status
        if decision and status == "proposal":
            state = "DECIDED, not applied"
        print(f"{state:<22} {path.relative_to(vault.root).as_posix()}")
        if decision and status == "proposal":
            for l in decision:
                print(f"    {l}")
    if not found:
        print("No drafts in Drafts/.")


def cmd_names(vault, args):
    texts = {}
    for p in vault.root.rglob("*.md"):
        rel = p.relative_to(vault.root)
        if rel.parts[0] in SKIP_DIRS:
            continue
        texts[p] = vault.load(p)
    alias_index = {}
    for p, n in texts.items():
        alias_index.setdefault(fold(p.stem), set()).add(f"note: {p.relative_to(vault.root).as_posix()}")
        for a in n["data"].get("aliases") or []:
            alias_index.setdefault(fold(str(a)), set()).add(f"alias of [[{p.stem}]]")
    for name in args.name:
        print(f"{name}")
        exact = alias_index.get(fold(name))
        for e in sorted(exact or []):
            print(f"  IN USE   {e}")
        close = difflib.get_close_matches(fold(name), list(alias_index), n=6, cutoff=0.75)
        for c in close:
            if c != fold(name):
                for e in sorted(alias_index[c]):
                    print(f"  CLOSE    {c}: {e}")
        pat = re.compile(rf"\b{re.escape(fold(name))}\b")
        hits = [p for p, n in texts.items() if pat.search(fold(n["text"]))]
        for p in sorted(hits):
            print(f"  TEXT     {p.relative_to(vault.root).as_posix()}")
        if not exact and not hits and not [c for c in close if c != fold(name)]:
            print("  unused in the vault")
        print()


def cmd_missing(vault, args):
    """Links to notes not yet written, most-linked first."""
    counts, where = {}, {}
    for d in CONTENT_DIRS + ("World Rules.md",):
        base = vault.root / d
        files = [base] if base.is_file() else sorted(base.rglob("*.md")) if base.exists() else []
        for p in files:
            for name in links_in(vault.load(p)["text"]):
                if vault.resolve(name):
                    continue
                key = fold(name)
                counts[key] = counts.get(key, 0) + 1
                where.setdefault(key, (name, set()))[1].add(p.stem)
    if not counts:
        print("Every link resolves.")
    for key, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])):
        name, notes = where[key]
        print(f"{n:>4}  [[{name}]]  ← {', '.join(sorted(notes))}")


def changed_notes(root):
    def git(*a):
        r = subprocess.run(["git", "-c", "core.quotepath=false", *a], cwd=root,
                           capture_output=True, text=True, encoding="utf-8")
        return r.stdout.splitlines() if r.returncode == 0 else []
    names = set(git("diff", "--name-only", "HEAD")) | set(git("ls-files", "--others", "--exclude-standard"))
    return sorted(root / n for n in names if n.endswith(".md") and (root / n).exists()
                  and n.split("/")[0] in CONTENT_DIRS + ("World Rules.md",))


def cmd_notes(vault, args):
    root = vault.root
    if args.paths in (["all"], ["changed"]):
        args.all, args.paths = args.paths == ["all"], []
    if args.all:
        paths = sorted(p for d in CONTENT_DIRS if (root / d).exists() for p in (root / d).rglob("*.md"))
    elif args.paths:
        paths = []
        for a in args.paths:
            p = Path(a)
            p = p if p.is_absolute() else (Path.cwd() / p)
            if not p.exists():
                hit = vault.resolve(Path(a).stem)
                if not hit:
                    print(f"not found: {a}", file=sys.stderr)
                    continue
                p = hit
            paths.extend(sorted(p.rglob("*.md")) if p.is_dir() else [p.resolve()])
    else:
        paths = changed_notes(root)
        if not paths:
            print("No notes changed since the last commit. Pass paths or --all.")
            return 0
    report = Report()
    for p in paths:
        if p.relative_to(root).parts[0] in SKIP_DIRS:
            continue
        check_note(vault, p, report)
    print(f"Checked {len(paths)} note(s).\n")
    return 1 if report.print(root) else 0


def fmt(y):
    return f"{-y} B.S." if y is not None and y < 0 else str(y)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", help="vault root (default: the git root of the current directory)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("notes"); n.add_argument("paths", nargs="*"); n.add_argument("--all", action="store_true")
    sub.add_parser("questions")
    sub.add_parser("drafts")
    nm = sub.add_parser("names"); nm.add_argument("name", nargs="+")
    sub.add_parser("missing")
    args = ap.parse_args()
    if args.root:
        root = Path(args.root).resolve()
    else:
        # git prints paths in UTF-8; the Windows default codepage would garble non-ASCII folder names
        r = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, encoding="utf-8")
        root = Path(r.stdout.strip()).resolve() if r.returncode == 0 else Path.cwd()
    vault = Vault(root)
    rc = {"notes": cmd_notes, "questions": cmd_questions, "drafts": cmd_drafts, "names": cmd_names, "missing": cmd_missing}[args.cmd](vault, args)
    sys.exit(rc or 0)


if __name__ == "__main__":
    main()
