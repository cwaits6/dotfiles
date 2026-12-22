// Decide whether the design flow has work, and if so collect it. Every check here is
// cheap, so the runs a milestone's shape runs trigger one after another end in seconds
// until the last ticket settles. The route says why a run stops:
//   nothing  the ticket that ended is not in the review state, or nothing is in scope
//   waiting  another ticket of the scope still has a shape run open or a question
//   current  the posted prompt is newer than every ticket, and no answers wait to apply
//   merge    collect the tickets for the merge
// A ticket in no project is its own scope; its prompt goes on the ticket as a comment.
import { execFileSync } from "node:child_process";
import { getIssue, issuesInScope, listComments, projectDocumentParts } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/design`;
const env = (k: string) => process.env[k]?.trim() ?? "";
const team = env("INPUTS_LINEAR_TEAM");
const project = env("INPUTS_PROJECT");
const milestone = env("INPUTS_MILESTONE") || undefined;
const state = env("INPUTS_REVIEW_STATE");
const ticket = env("INPUTS_TICKET");
let decisions: unknown[] = [];
try { decisions = JSON.parse(env("INPUTS_DECISIONS") || "[]"); } catch {}
const scope = project ? (milestone ? `${project} / ${milestone}` : project) : ticket;
const title = `Design prompt: ${milestone || project || ticket}`;
const MARK = "**Claude Design prompt.**";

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
  const out = JSON.stringify({ route, why, scope, title, count: 0, tickets: [], project_key: key, ...extra });
  await Bun.write(`${dir}/gather.json`, out);
  console.log(out);
  process.exit(0);
};

if (!team || !state) await done("nothing", "The pack settings linear_team and review_state are needed.");
if (!project && !ticket) await done("nothing", "Name a project, or the ticket to design.");

const all = project ? await issuesInScope({ team, project, milestone }) : [await getIssue(ticket)];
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
    catch (e: any) {
      // A ticket shape never updated has no item: that is an empty history, not a failed read.
      let missing = false;
      try { missing = JSON.parse(String(e.stdout)).error === "not_found"; } catch {}
      if (!missing) await done("waiting", `Could not read ${i.id}'s shape runs; the next shape end starts design again.`);
    }
    const last = runs.filter((r) => r.workflow === "shape").sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? "")).pop();
    if (last && (!["completed", "failed", "cancelled"].includes(last.status) || last.outcome === "asked")) {
      await done("waiting", `${i.id} still has a shape run ${last.outcome === "asked" ? "waiting on a question" : "open"}; its end starts design again.`);
    }
  }
}

// The posted prompt: the project documents (one per part), or the ticket's marked comment.
// It is current when it is older than no ticket in scope.
const parts: { url: string; updatedAt: string; content: string }[] = project
  ? await projectDocumentParts(project, title).catch(() => [])
  : (await listComments(ticket)).filter((c) => !c.reply && c.body.startsWith(MARK))
      .map((c) => ({ url: inReview[0].url, updatedAt: c.updated, content: c.body.split("\n---\n").slice(1).join("\n---\n").trim() })).slice(-1);
const postedAt = parts.map((p) => p.updatedAt).sort()[0] ?? "";
const newest = inReview.map((i) => i.updatedAt).sort().pop() ?? "";
if (parts.length && postedAt > newest && !decisions.length) await done("current", `${title} is newer than every ticket: ${parts[0].url}`);

// A posted prompt is the base of the next one: the merge revises it in place, so the cast,
// the wording and the numbering stay what the mockup was built from.
for (const [n, p] of parts.entries()) {
  await Bun.write(`${dir}/previous/design-prompt${parts.length > 1 ? `-${n + 1}` : ""}.md`, `${p.content.trim()}\n`);
}

const tickets: any[] = [];
for (const i of inReview) {
  await Bun.write(`${dir}/tickets/${i.id}.md`, `# ${i.id}: ${i.title}\n\n${i.description}`);
  tickets.push({ id: i.id, title: i.title, url: i.url });
}
await Bun.write(`${dir}/tickets.json`, JSON.stringify(tickets, null, 2));
await done(
  "merge",
  parts.length
    ? `${tickets.length} ticket(s) in ${scope} changed since its prompt was posted; the merge revises it.`
    : `${tickets.length} ticket(s) in ${scope} need one mockup.`,
  { count: tickets.length, tickets: tickets.map((t) => t.id), revise: parts.length > 0 },
);
