// Pick the tickets that are ready to build, and in mode "start" start one ship run for
// each. No model: a pass with nothing to start ends in seconds, so the binding can run it
// every few minutes. A ticket is ready when it is in Todo with a launch label, every
// ticket that blocks it is done, and no deliver run was ever started on it (a failed run
// waits for the maintainer in `workflow runs --open`, never a retry). The exception is a
// plan that stopped for something that has now happened: shape wrote its answers into the
// ticket, or the pull requests it waited for closed or were set aside (idle-pr.ts). It starts again in its worktree. A
// ticket labelled migration also waits while the migration slots are full.
import { execFileSync } from "node:child_process";
import { isDocsPage } from "../docs-page.ts";
import { isIdlePr } from "../idle-pr.ts";
import { getIssue, listIssues } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/intake`;
const env = (k: string) => process.env[k]?.trim() ?? "";
const team = env("INPUTS_LINEAR_TEAM");
const todo = env("INPUTS_TODO_STATE") || "Todo";
const labels = env("INPUTS_LAUNCH_LABELS").split(",").map((l) => l.trim()).filter(Boolean);
const migrations = env("INPUTS_MIGRATIONS_DIR") || "supabase/migrations";
const mode = env("INPUTS_MODE") || "list";
const build = env("INPUTS_BUILD_WORKFLOW") || "plan";
const maxOpen = Number(env("INPUTS_MAX_OPEN") || "6");
const migrationSlots = Number(env("INPUTS_MIGRATION_SLOTS") || "1");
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
  if (![build, "build", "host", "land"].includes(r.workflow ?? r.workflow_name)) continue;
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

// Open pull requests and open builds that carry a migration fill the migration slots;
// a migration ticket waits while they are full. Land merges them one at a time.
const prs = JSON.parse(sh("gh", ["pr", "list", "--state", "open", "--limit", "100", "--json", "number,headRefName,body,files"], home));
const migrationPrs = prs.filter((p: any) => (p.files ?? []).some((f: any) => f.path.startsWith(`${migrations}/`)));
// Counted by ticket, from the pull request's closing line: a restarted plan can be on a
// branch Archon named, so the branch does not say which ticket it builds.
const inFlight = new Set<string>(
  migrationPrs.map((p: any) => String(p.body ?? "").match(new RegExp(`^Closes (${team}-\\d+)\\b`, "im"))?.[1].toUpperCase() ?? p.headRefName),
);
for (const key of openDeliver) {
  const id = key.slice(8).toUpperCase();
  if (inFlight.has(id)) continue;
  try { if ((await getIssue(id)).labels.includes("migration")) inFlight.add(id); } catch { inFlight.add(id); }
}
let migrationsOpen = inFlight.size;

// Why the last run on a ticket should start again, or why not yet.
const latest = (runs: any[]) => [...runs].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))).at(-1);
const worktree = (branch: string) =>
  sh("git", ["worktree", "list", "--porcelain"], home).split("\n\n")
    .find((w) => w.split("\n").includes(`branch refs/heads/${branch}`))?.match(/^worktree (.+)$/m)?.[1] ?? "";
const again = async (id: string, last: any): Promise<{ go: boolean; why: string }> => {
  if (last.workflow !== build || last.status !== "completed") return { go: false, why: `already started (${last.status} run ${last.id})` };
  if (last.outcome === "recorded") {
    const shape = latest((history(`update-${id.toLowerCase()}`) ?? []).filter((r: any) => r.workflow === "shape" && r.startedAt >= last.startedAt));
    if (shape?.status === "completed" && shape.outcome === "updated") return { go: true, why: "" };
    return { go: false, why: `its answers are not in the ticket yet (shape ${shape ? `${shape.outcome ?? shape.status}, run ${shape.id}` : "not started"})` };
  }
  if (last.outcome === "waiting") {
    let file = `${process.env.ARTIFACTS_DIR}/../${last.id}/waiting.json`;
    if (!(await Bun.file(file).exists())) {
      const wt = worktree(`feature/${id.toLowerCase()}`);
      if (!wt) return { go: true, why: "" };
      file = `${sh("git", ["rev-parse", "--absolute-git-dir"], wt)}/deliver/waiting.json`;
    }
    const open: any[] = [];
    for (const w of (await Bun.file(file).json()) as any[]) {
      if (!prs.some((p: any) => p.number === w.number) || !(w.files ?? []).some((f: string) => !isDocsPage(f))) continue;
      if (!(await isIdlePr(w.number, home))) open.push(w);
    }
    return open.length ? { go: false, why: `waiting for ${open.map((w) => `#${w.number}`).join(", ")}` } : { go: true, why: "" };
  }
  return { go: false, why: `already started (${last.outcome ?? last.status}, run ${last.id})` };
};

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
  const last = latest(prior);
  if (last) {
    let a;
    try { a = await again(i.id, last); } catch (e: any) { a = { go: false, why: `could not read why it stopped: ${String(e.message).slice(0, 200)}` }; }
    if (!a.go) { skipped.push({ ticket: i.id, why: a.why }); continue; }
  }
  const isMigration = i.labels.includes("migration");
  if (isMigration && migrationsOpen >= migrationSlots) {
    skipped.push({ ticket: i.id, why: `adds a migration while ${migrationsOpen} migration branch(es) are open (${migrationSlots} at a time)` });
    continue;
  }
  if (!slots) { skipped.push({ ticket: i.id, why: `ready; waiting for a slot (${maxOpen} builds at a time)` }); continue; }
  ready.push(i.id);
  slots -= 1;
  if (isMigration) migrationsOpen += 1;
  if (mode !== "start") continue;

  // Nothing is committed before build, so a second plan can take main's new commits. Archon
  // removes the worktree of an ended run with nothing unpushed; then plan starts fresh.
  const branch = `feature/${i.id.toLowerCase()}`;
  const wt = last ? worktree(branch) : "";
  if (wt) {
    sh("git", ["fetch", "-q", "origin", "main"], wt);
    sh("git", ["merge", "-q", "--ff-only", "origin/main"], wt);
  }
  // plan reads the ticket itself; the ticket is the whole brief.
  const out = sh("archon", [
    "workflow", "run", "--workflow", build, "--project", project.key, "--item", item,
    ...(wt ? ["--adopt", last.id] : ["--branch", branch, "--from", "main"]), "--input", `ticket=${i.id}`, "--no-follow", "--json",
  ], home);
  started.push({ ticket: i.id, run: out.match(/"runId":\s*"([^"]+)"/)?.[1] ?? "" });
}

await done({ started, ready, skipped, open: openDeliver, why: "" });
