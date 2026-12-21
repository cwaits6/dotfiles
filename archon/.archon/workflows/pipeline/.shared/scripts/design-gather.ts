// Decide whether the design flow has work, and if so collect it. Every check here is
// cheap, so the runs a milestone's shape runs trigger one after another end in seconds
// until the last ticket settles. The route says why a run stops:
//   nothing  the ticket that ended is not in the review state, or nothing is in scope
//   waiting  another ticket of the scope still has a shape run open or a question
//   single   fewer than two tickets in scope need a mockup; each keeps its own prompt
//   current  the posted prompt is newer than every ticket, and no answers wait to apply
//   merge    collect the tickets and their prompts for the merge
import { execFileSync } from "node:child_process";
import { issuesInScope, listComments, projectDocument } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/design`;
const env = (k: string) => process.env[k]?.trim() ?? "";
const team = env("INPUTS_LINEAR_TEAM");
const project = env("INPUTS_PROJECT");
const milestone = env("INPUTS_MILESTONE") || undefined;
const state = env("INPUTS_REVIEW_STATE");
const ticket = env("INPUTS_TICKET");
let decisions: unknown[] = [];
try { decisions = JSON.parse(env("INPUTS_DECISIONS") || "[]"); } catch {}
const scope = milestone ? `${project} / ${milestone}` : project;
const title = `Design prompt: ${milestone || project}`;

// Archon's project for this checkout: design-apply starts shape runs in it, and the
// waiting check reads the shape runs of the scope's tickets.
const git = (args: string[], cwd?: string) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const archon = (args: string[], cwd?: string) =>
  JSON.parse(execFileSync("archon", [...args, "--json"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
let key = "";
let home = "";
try {
  const here = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const d = archon(["project", "list"]);
  const p = (d.projects ?? d).find((p: any) => {
    try { return git(["rev-parse", "--path-format=absolute", "--git-common-dir"], p.path) === here; } catch { return false; }
  });
  key = p?.key ?? "";
  home = p?.path ?? "";
} catch {}

const done = async (route: string, why: string, extra: object = {}) => {
  const out = JSON.stringify({ route, why, scope, title, count: 0, without_prompt: [], project_key: key, ...extra });
  await Bun.write(`${dir}/gather.json`, out);
  console.log(out);
  process.exit(0);
};

if (!team || !state) await done("nothing", "The pack settings linear_team and review_state are needed.");
if (!project) await done("nothing", "The ticket that ended belongs to no project.");

const all = await issuesInScope({ team, project, milestone });
const inReview = all.filter((i) => i.state.toLowerCase() === state.toLowerCase());
if (ticket && !inReview.some((i) => i.id === ticket)) await done("nothing", `${ticket} is not in ${state}.`);
if (!inReview.length) await done("nothing", `No ticket in ${scope} is in ${state}.`);

// `workflow runs` takes its project from the directory it runs in, so run it in the
// project's own checkout. A failed lookup counts as open: merging early costs a model run.
if (home) {
  for (const i of all) {
    if (i.id === ticket) continue;
    let runs: any[] = [];
    try { runs = archon(["workflow", "runs", "--item", `update-${i.id.toLowerCase()}`], home).runs ?? []; }
    catch { await done("waiting", `Could not read ${i.id}'s shape runs; the next shape end starts design again.`); }
    const last = runs.filter((r) => r.workflow === "shape").sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? "")).pop();
    if (last && (!["completed", "failed", "cancelled"].includes(last.status) || last.outcome === "asked")) {
      await done("waiting", `${i.id} still has a shape run ${last.outcome === "asked" ? "waiting on a question" : "open"}; its end starts design again.`);
    }
  }
}

if (inReview.length < 2) await done("single", `Only ${inReview[0].id} in ${scope} needs a mockup; its own prompt is on the ticket.`);

const doc = await projectDocument(project, title).catch(() => null);
const newest = inReview.map((i) => i.updatedAt).sort().pop() ?? "";
if (doc && doc.updatedAt > newest && !decisions.length) await done("current", `${title} is newer than every ticket: ${doc.url}`);

const MARK = "**Claude Design prompt.**";
const tickets: any[] = [];
for (const i of inReview) {
  const c = (await listComments(i.id)).filter((c) => !c.reply && c.body.startsWith(MARK)).pop();
  const prompt = c ? c.body.replace(/^[\s\S]*?\n---\n/, "").trim() : "";
  await Bun.write(`${dir}/tickets/${i.id}.md`, `# ${i.id}: ${i.title}\n\n${i.description}`);
  if (prompt) await Bun.write(`${dir}/prompts/${i.id}.md`, prompt);
  tickets.push({ id: i.id, title: i.title, url: i.url, prompt: !!prompt });
}
await Bun.write(`${dir}/tickets.json`, JSON.stringify(tickets, null, 2));
await done("merge", `${tickets.length} tickets in ${scope} need one mockup.`, {
  count: tickets.length,
  without_prompt: tickets.filter((t) => !t.prompt).map((t) => t.id),
});
