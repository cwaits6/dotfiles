// Combine the three build reviewers into one result. Each reviewer returns its whole list,
// earlier findings included; this keeps the lists, decides ready, and writes what the
// builder (review.md), the pull request comment (findings.json, review.json) and the loop
// (verdict) read. Ready is decided here, so no reviewer can pass over another's finding.
//
// A finding that blocks holds the build until it is fixed. A minor one gets one fix round,
// the first, and is then left as it is, so small things cannot use up the rounds.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const D = `${process.env.ARTIFACTS_DIR}/deliver`;
const LENSES = ["bugs", "tests", "ticket"] as const;
const read = (f: string) => (existsSync(`${D}/${f}`) ? readFileSync(`${D}/${f}`, "utf8") : "");
const parse = (s: string, empty: any) => { try { return JSON.parse(s) ?? empty; } catch { return empty; } };
const list = (x: any) => (Array.isArray(x) ? x : []);

const round = (Number(read("review-round")) || 0) + 1;
const open: string[] = [];
const findings: any[] = [];
const unchecked: string[] = [];
const notes = read("notes.md").split("\n").filter(Boolean);
let acceptance: any[] = [];
let blocked = false;

for (const lens of LENSES) {
  const now = parse(process.env[`INPUTS_${lens.toUpperCase()}`] ?? "", null);
  if (!now || !Array.isArray(now.findings)) {
    blocked = true;
    open.push(`[${lens}] This reviewer returned no readable result, so its part is not reviewed.`);
    continue;
  }
  const before = new Map(list(parse(read(`review-${lens}.json`), {}).findings).map((f: any) => [f.id, f]));
  const mine = now.findings.filter((f: any) => f?.id && f.finding).map((f: any) => ({ ...f, round: (before.get(f.id) as any)?.round ?? round }));
  // One the reviewer left out is still open: only a reviewer who saw the fix closes it.
  for (const [id, f] of before) if (!mine.some((m: any) => m.id === id)) mine.push(f);
  for (const f of mine) {
    if (f.status === "fixed" || f.status === "declined") continue;
    if (f.blocks === false && round > 1) { f.status = "declined"; f.note = "minor, left as it is"; continue; }
    f.status = "open";
    blocked = true;
    open.push(`[${lens} ${f.id}, ${f.blocks === false ? "minor" : "blocks"}] ${f.finding}\n${f.detail ?? ""}`.trim());
  }
  writeFileSync(`${D}/review-${lens}.json`, JSON.stringify({ ...now, findings: mine }, null, 2));
  for (const f of mine) findings.push({ by: "agent", lens, round: f.round, finding: f.finding, blocks: f.blocks !== false, status: f.status, commit: f.commit || undefined, note: f.note || undefined });
  unchecked.push(...list(now.unchecked));
  for (const n of list(now.notes)) if (n && !notes.includes(`- ${n}`)) notes.push(`- ${n}`);
  if (lens === "ticket") acceptance = list(now.acceptance);
}

if (!acceptance.length) { blocked = true; open.push("[ticket] No Acceptance item was checked."); }
for (const a of acceptance) if (a.met !== true) { blocked = true; open.push(`[ticket] Acceptance item not met: ${a.item}\n${a.proof ?? ""}`.trim()); }
if (read("blocked.md").trim()) { blocked = true; open.push(`A question for the maintainer stops the build:\n${read("blocked.md").trim()}`); }

const cli = list(parse(read("findings.json"), [])).filter((f: any) => f.by !== "agent");
const text = open.length ? open.join("\n\n") : "none";
writeFileSync(`${D}/review-round`, String(round));
writeFileSync(`${D}/findings.json`, JSON.stringify([...findings, ...cli], null, 2));
writeFileSync(`${D}/review.json`, JSON.stringify({ head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), rounds: round, acceptance, unchecked: [...new Set(unchecked.filter(Boolean))] }, null, 2));
if (notes.length) writeFileSync(`${D}/notes.md`, `${notes.join("\n")}\n`);
writeFileSync(`${D}/review.md`, `${text}\n`);
writeFileSync(`${D}/verdict`, blocked ? "not-ready\n" : "ready\n");
console.log(JSON.stringify({ ready: !blocked, findings: text }));
