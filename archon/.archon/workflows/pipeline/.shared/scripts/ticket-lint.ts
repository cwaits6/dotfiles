// Deterministic checks on a drafted ticket, so the reviewer spends its judgment
// on meaning, not on counting words. Reads $ARTIFACTS_DIR/shape/ticket.md and
// ticket.json; prints { ok, errors, warnings } and always exits 0.
const dir = `${process.env.ARTIFACTS_DIR}/shape`;
const order = (process.env.INPUTS_SECTIONS ||
  "Problem,Who,Proposal,Decisions,Copy,Acceptance,Out of scope,Constraints,References,Agent notes")
  .split(",")
  .map((s) => s.trim());
const required = (process.env.INPUTS_REQUIRED_SECTIONS || "Problem,Who,Proposal,Acceptance")
  .split(",")
  .map((s) => s.trim());
const maxWords = Number(process.env.INPUTS_MAX_SENTENCE_WORDS || 25);

const errors: string[] = [];
const warnings: string[] = [];

const md = await Bun.file(`${dir}/ticket.md`).text().catch(() => "");
const meta: any = await Bun.file(`${dir}/ticket.json`).json().catch(() => null);
if (!md.trim()) errors.push("ticket.md is missing or empty");
if (!meta) errors.push("ticket.json is missing or not valid JSON");

// Sections: `## Name`, plus the collapsible `>>> Agent notes` block, which Linear stores as `+++`.
const found: { name: string; start: number }[] = [];
const lines = md.split("\n");
lines.forEach((l, i) => {
  const h = l.match(/^##\s+(.+?)\s*$/);
  const c = l.match(/^(?:>>>|\+\+\+)\s+(.+?)\s*$/);
  if (h) found.push({ name: h[1], start: i });
  else if (c) found.push({ name: c[1], start: i });
});
for (const r of required) if (!found.some((f) => f.name === r)) errors.push(`missing section "${r}"`);
for (const f of found) if (!order.includes(f.name)) errors.push(`section "${f.name}" is not in the template`);
const positions = found.filter((f) => order.includes(f.name)).map((f) => order.indexOf(f.name));
if (positions.some((p, i) => i > 0 && p < positions[i - 1])) errors.push(`sections are out of order; use: ${order.join(", ")}`);

const sectionOf = (i: number) => [...found].reverse().find((f) => f.start <= i)?.name ?? "";
const accStart = found.find((f) => f.name === "Acceptance")?.start ?? -1;
if (accStart >= 0) {
  const next = found.find((f) => f.start > accStart)?.start ?? lines.length;
  if (!lines.slice(accStart, next).some((l) => /^\s*- \[ \] \S/.test(l))) errors.push("Acceptance has no `- [ ]` items");
}

// Sentence length and parentheses, outside Copy, code fences and tables.
let fence = false;
lines.forEach((raw, i) => {
  if (/^\s*```/.test(raw)) fence = !fence;
  // The writing rules are for people: Copy holds the app's own words, Agent notes are for the build.
  if (fence || ["Copy", "Agent notes"].includes(sectionOf(i)) || /^\s*\|/.test(raw) || /^#|^>>>|^\+\+\+/.test(raw)) return;
  const text = raw.replace(/`[^`]*`/g, "X").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*([-*]|\d+\.)\s+(\[ \]\s+)?/, "");
  for (const s of text.split(/(?<=[.!?:])\s+/)) {
    const words = s.trim().split(/\s+/).filter(Boolean).length;
    if (words > maxWords) warnings.push(`line ${i + 1}: ${words} words in one sentence (max ${maxWords}): "${s.trim().slice(0, 80)}…"`);
  }
  for (const m of text.matchAll(/\(([^)]+)\)/g)) {
    if (m[1].trim().split(/\s+/).length > 3) warnings.push(`line ${i + 1}: information in parentheses: "(${m[1].slice(0, 60)})"`);
  }
});

// Run coordination belongs to the workflow, never to the ticket.
// An existing migration is a fair reference; a file name that does not exist yet is a
// plan for one, and the order of new migrations is worked out when a run starts.
const { existsSync, readdirSync } = await import("node:fs");
const migDir = [process.env.INPUTS_MIGRATIONS_DIR?.trim(), "migrations", "db/migrations"].find((d) => d && existsSync(d));
const existing = new Set(migDir ? readdirSync(migDir) : []);
for (const m of md.matchAll(/\b\d{14}_[a-z0-9_]+\.sql\b/gi)) {
  if (!existing.has(m[0])) errors.push(`run coordination in the ticket: names a new migration file ${m[0]}`);
}
const coordination: [RegExp, string][] = [
  [/migration slot/i, "mentions the migration slot"],
  [/\bwait (for|until) (branch|the branch|pr|#\d+)/i, "tells the run to wait for another branch"],
];
for (const [re, why] of coordination) if (re.test(md)) errors.push(`run coordination in the ticket: ${why}`);

if (meta) {
  const t: string = meta.title ?? "";
  if (!t) errors.push("ticket.json has no title");
  if (t.length > 70) warnings.push(`title is ${t.length} characters (keep under 70)`);
  if (/[.]$/.test(t)) errors.push("title ends with a period");
  if (/^\w+(\([^)]*\))?!?:/.test(t)) errors.push("title has a type prefix; the PR adds it");
  if (!Array.isArray(meta.labels) || meta.labels.length === 0) errors.push("ticket.json has no labels");
}

console.log(JSON.stringify({ ok: errors.length === 0, errors, warnings }));
