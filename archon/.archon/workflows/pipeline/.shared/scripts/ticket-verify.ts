// Read the filed ticket back from Linear and compare it with what the draft asked for.
// Linear rewrites some markdown (a `>>>` collapsible becomes `+++`, `-` bullets become `*`),
// so this compares structure and fields, never the raw text.
import { getIssue, listComments } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/shape`;
const filed: any = await Bun.file(`${dir}/filed.json`).json();
const meta: any = await Bun.file(`${dir}/ticket.json`).json();
const draft = await Bun.file(`${dir}/ticket.md`).text();
const designPrompt = (await Bun.file(`${dir}/design-prompt.md`).text().catch(() => "")).trim();
const launch = (process.env.INPUTS_LAUNCH_LABELS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

const live = await getIssue(filed.id);
const problems: string[] = [];
const lc = (s: string) => s.toLowerCase();

if (live.title !== meta.title) problems.push(`title is "${live.title}", the draft says "${meta.title}"`);
const wantState = meta.state || (meta.update ? "" : "Backlog");
if (wantState && lc(live.state) !== lc(wantState)) problems.push(`state is ${live.state}, the draft says ${wantState}`);
for (const l of meta.labels ?? []) if (!live.labels.some((x: string) => lc(x) === lc(l))) problems.push(`label ${l} is missing`);
for (const l of meta.remove_labels ?? []) if (live.labels.some((x: string) => lc(x) === lc(l))) problems.push(`label ${l} was not removed`);
for (const l of live.labels) if (launch.includes(lc(l))) problems.push(`carries the launch label ${l}, which only the maintainer adds`);
if (meta.project && lc(live.project ?? "") !== lc(meta.project)) problems.push(`project is ${live.project ?? "none"}, the draft says ${meta.project}`);
if (!meta.update && !live.assignee) problems.push("has no assignee");
for (const b of meta.blocked_by ?? []) if (!live.blockedBy.some((x: any) => x.id === b)) problems.push(`blocked-by link to ${b} is missing`);
for (const r of meta.related ?? []) if (!live.related.some((x: any) => x.id === r)) problems.push(`related link to ${r} is missing`);

const sections = (md: string) =>
  [...md.matchAll(/^(?:##|>>>|\+\+\+)[ \t]+(.+?)[ \t]*$/gm)].map((m) => m[1].trim());
const liveSections = new Set(sections(live.description));
for (const s of sections(draft)) if (!liveSections.has(s)) problems.push(`section "${s}" is missing`);

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const ratio = words(live.description) / Math.max(1, words(draft));
if (ratio < 0.9 || ratio > 1.1) problems.push(`description has ${words(live.description)} words, the draft ${words(draft)}`);

// Each answered decision should land in Decisions. The answers' text is free-form, so
// this counts dated entries added today against the number of answers.
let answers = 0;
try { const d = JSON.parse(process.env.INPUTS_DECISIONS || "[]"); answers = Array.isArray(d) ? d.length : 0; } catch {}
if (answers) {
  const today = new Date().toLocaleDateString("en-CA");
  const dec = live.description.match(/^##\s+Decisions\s*$([\s\S]*?)(?=^##\s|^>>>|^\+\+\+|$(?![\s\S]))/m)?.[1] ?? "";
  const dated = dec.split("\n").filter((l) => l.includes(today)).length;
  if (dated < answers) problems.push(`Decisions has ${dated} entr${dated === 1 ? "y" : "ies"} dated ${today}, but ${answers} question(s) were answered`);
}

if (designPrompt) {
  const comments = await listComments(filed.id);
  const marked = comments.filter((c) => c.body.startsWith("**Claude Design prompt.**"));
  const c = marked[marked.length - 1];
  if (!c) problems.push("the design prompt comment is missing");
  else {
    if (marked.some((m) => m.reply)) problems.push("a design prompt is a reply in a thread, which can sync to the GitHub issue");
    if (marked.length > 1) problems.push(`the ticket has ${marked.length} design prompt comments; it should have one`);
    const head = designPrompt.split("\n").find((l) => l.trim())?.trim() ?? "";
    if (head && !c.body.includes(head)) problems.push("the design prompt comment does not hold this run's prompt");
  }
}

const out = { ok: problems.length === 0, problems, project: live.project ?? "", milestone: live.milestone ?? "", state: live.state };
await Bun.write(`${dir}/verify.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
