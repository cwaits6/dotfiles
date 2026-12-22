// Pick the tickets that are ready to build, and in mode "start" start one ship run for
// each. No model: a pass with nothing to start ends in seconds, so the binding can run it
// every few minutes. A ticket is ready when it is in Todo with a launch label, every
// ticket that blocks it is done, and no deliver run was ever started on it (a failed run
// waits for the maintainer in `workflow runs --open`, never a retry). A ticket labelled
// migration also waits while any open pull request or open deliver run carries one.
import { execFileSync } from "node:child_process";
import { getIssue, listIssues } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/intake`;
const env = (k: string) => process.env[k]?.trim() ?? "";
const team = env("INPUTS_LINEAR_TEAM");
const todo = env("INPUTS_TODO_STATE") || "Todo";
const labels = env("INPUTS_LAUNCH_LABELS").split(",").map((l) => l.trim()).filter(Boolean);
const migrations = env("INPUTS_MIGRATIONS_DIR") || "supabase/migrations";
const mode = env("INPUTS_MODE") || "list";
const build = env("INPUTS_BUILD_WORKFLOW") || "ship-coderabbit";
const maxOpen = Number(env("INPUTS_MAX_OPEN") || "2");
const only = env("INPUTS_ONLY").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);

const sh = (cmd: string, args: string[], cwd?: string) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }).trim();
const done = async (o: object) => {
  const out = JSON.stringify({ mode, ...o });
  await Bun.write(`${dir}/intake.json`, out);
  console.log(out);
  process.exit(0);
};
if (!team || !labels.length) await done({ started: [], ready: [], skipped: [], why: "The pack settings linear_team and launch_labels are needed." });

// The Archon project of this checkout, as design-gather finds it.
const here = sh("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
const projects = JSON.parse(sh("archon", ["project", "list", "--json"]));
const project = (projects.projects ?? projects).find((p: any) => {
  try { return sh("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], p.path) === here; } catch { return false; }
});
if (!project) await done({ started: [], ready: [], skipped: [], why: "No Archon project for this checkout." });
const home: string = project.path;

// Open builds come from `workflow status`; a ticket's own history from its item, so the
// read stays small however many runs the project has.
const archon = (args: string[]) => JSON.parse(sh("archon", [...args, "--json"], home));
const keyOf = (r: any) => (r.item?.key ?? r.itemKey ?? r.item_key ?? "") as string;
const openDeliver: string[] = [];
for (const r of archon(["workflow", "status"]).runs ?? []) {
  if ((r.workflow ?? r.workflow_name) !== build) continue;
  let key = keyOf(r);
  if (!key) try { key = keyOf(archon(["workflow", "get", r.id])); } catch {}
  if (key.startsWith("deliver-")) openDeliver.push(key);
}
// An item that was never run answers not_found, with exit 1: that is an empty history.
const history = (item: string) => {
  try { return archon(["workflow", "runs", "--item", item]).runs ?? []; }
  catch (e: any) {
    try { if (JSON.parse(String(e.stdout)).error === "not_found") return []; } catch {}
    return null;
  }
};

// An open pull request that adds a migration holds every migration ticket back.
const prs = JSON.parse(sh("gh", ["pr", "list", "--state", "open", "--limit", "100", "--json", "number,headRefName,files"], home));
const migrationPrs = prs.filter((p: any) => (p.files ?? []).some((f: any) => f.path.startsWith(`${migrations}/`)));
let migrationBusy = migrationPrs.length > 0;
for (const key of openDeliver) {
  try { if ((await getIssue(key.slice(8).toUpperCase())).labels.includes("migration")) migrationBusy = true; } catch { migrationBusy = true; }
}

const seen = new Map<string, any>();
for (const l of labels) for (const i of await listIssues({ team, state: todo, label: l, limit: 100 })) seen.set(i.id, i);
const ready: string[] = [];
const skipped: { ticket: string; why: string }[] = [];
let slots = Math.max(0, maxOpen - openDeliver.length);
const started: { ticket: string; run: string }[] = [];

for (const i of [...seen.values()].sort((a, b) => Number(a.id.split("-")[1]) - Number(b.id.split("-")[1]))) {
  if (only.length && !only.includes(i.id)) continue;
  const item = `deliver-${i.id.toLowerCase()}`;
  const blockers = i.blockedBy.filter((b: any) => !["completed", "canceled"].includes(b.stateType));
  if (blockers.length) { skipped.push({ ticket: i.id, why: `blocked by ${blockers.map((b: any) => b.id).join(", ")}` }); continue; }
  const prior = history(item);
  if (prior === null) { skipped.push({ ticket: i.id, why: "could not read its runs; the next pass tries again" }); continue; }
  if (prior.length) { skipped.push({ ticket: i.id, why: `already started (${prior[0].status} run ${prior[0].id})` }); continue; }
  const isMigration = i.labels.includes("migration");
  if (isMigration && migrationBusy) {
    skipped.push({ ticket: i.id, why: `adds a migration while another is in flight${migrationPrs.length ? ` (#${migrationPrs.map((p: any) => p.number).join(", #")})` : ""}` });
    continue;
  }
  if (!slots) { skipped.push({ ticket: i.id, why: `ready; waiting for a slot (${maxOpen} builds at a time)` }); continue; }
  ready.push(i.id);
  slots -= 1;
  if (isMigration) migrationBusy = true;
  if (mode !== "start") continue;

  // The brief is the whole ticket, then the closing lines the PR body opens with.
  const issues = i.links.map((l: any) => l.url).filter((u: string) => /github\.com\/[^/]+\/[^/]+\/issues\/\d+/.test(u));
  const brief = [
    `# ${i.id}: ${i.title}`,
    "",
    `Build this Linear ticket. ${i.url}`,
    "Follow the repo's AGENTS.md for the PR title, template, checks and docs. The ticket's",
    "Decisions are final; do not add features it does not name.",
    "",
    i.description,
    "",
    "## Closing lines",
    "",
    `Closes ${i.id}`,
    ...issues.map((u: string) => `Closes #${u.split("/").pop()}`),
  ].join("\n");
  const path = `${dir}/briefs/${i.id}.md`;
  await Bun.write(path, brief);
  const out = sh("archon", [
    "workflow", "run", "--workflow", build, "--project", project.key, "--item", item,
    "--branch", `feature/${i.id.toLowerCase()}`, "--input-file", `target=${path}`, "--json",
  ], home);
  started.push({ ticket: i.id, run: out.match(/"runId":\s*"([^"]+)"/)?.[1] ?? "" });
}

await done({ started, ready, skipped, open: openDeliver, why: "" });
