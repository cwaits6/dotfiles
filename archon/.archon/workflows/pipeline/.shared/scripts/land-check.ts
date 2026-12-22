// Read whether the pull request may merge now, against the maintainer's merge rule, and
// say what land does next. Exits 0 on every path. The state also goes to
// deliver/land-state, which the loop's until_bash reads.
//
//   ready    every rule holds: merge
//   rebase   main changed a file this branch changes, or gained a migration, since the
//            branch's base; or this branch's migration no longer sorts last
//   device   a phone change whose device check has not passed on this head
//   waiting  a check that blocks is still running
//   back     a check that blocks failed, a thread is open, or the closing lines are
//            missing: host's work, so land hands the pull request back
//   advisory-red  an advisory check ran and failed: the maintainer looks at it
//   blocked  a step wrote deliver/blocked.md
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAdvisory } from "../advisory.ts";
import { jobRan } from "../job-ran.ts";
import { updateComment } from "../pr-comment.ts";

const D = `${process.env.ARTIFACTS_DIR}/deliver`;
mkdirSync(D, { recursive: true });
const env = (k: string) => process.env[k]?.trim() ?? "";
const migrations = (env("INPUTS_MIGRATIONS_DIR") || "supabase/migrations").replace(/\/$/, "");
const devicePaths = env("INPUTS_DEVICE_PATHS").split(",").map((p) => p.trim()).filter(Boolean);
const sh = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();
const json = (cmd: string, args: string[]) => JSON.parse(sh(cmd, args));
const NOW: Record<string, string> = {
  rebase: "rebasing onto main", device: "running the device check", waiting: "waiting for checks", back: "back to review",
  ready: "merging", "advisory-red": "stopped, waiting for the maintainer", blocked: "stopped, waiting for the maintainer",
};
const declare = (state: string, detail: any = {}) => {
  writeFileSync(`${D}/land-state`, `${state}\n`);
  if (detail.pr) updateComment(D, detail.pr, {
    now: NOW[state],
    checks: detail.red?.length ? "❌" : detail.pending || state === "rebase" ? "🔄" : "✅",
    ...(detail.open_threads ? { review: `🔄 ${detail.open_threads} open` } : {}),
    device: state === "device" ? "🔄" : detail.phone === undefined ? "–" : detail.phone ? "✅" : "Not needed",
    merge: state === "ready" ? "🔄" : "–",
  });
  console.log(JSON.stringify({ state, ...detail }));
  process.exit(0);
};
const lines = (s: string) => s.split("\n").filter(Boolean);

if (existsSync(`${D}/blocked.md`)) declare("blocked", { detail: readFileSync(`${D}/blocked.md`, "utf8").slice(0, 2000) });

let repo = "", pr: any, ticket: any, checks: any[], threads: any[];
try {
  ticket = JSON.parse(readFileSync(`${D}/ticket.json`, "utf8"));
  const { number } = JSON.parse(readFileSync(`${D}/pr.json`, "utf8"));
  pr = json("gh", ["pr", "view", String(number), "--json", "number,url,state,isDraft,headRefOid,headRefName,baseRefName,body,mergeable"]);
  repo = sh("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  const [owner, name] = repo.split("/");
  threads = json("gh", [
    "api", "graphql", "-F", `owner=${owner}`, "-F", `repo=${name}`, "-F", `n=${pr.number}`, "-f",
    "query=query($owner:String!,$repo:String!,$n:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$n){reviewThreads(first:100){nodes{isResolved}}}}}",
  ]).data.repository.pullRequest.reviewThreads.nodes;
  const c = spawnSync("gh", ["pr", "checks", String(pr.number), "--json", "name,bucket,link"], { encoding: "utf8" });
  checks = c.stdout.trim() ? JSON.parse(c.stdout) : [];
  sh("git", ["fetch", "-q", "origin", pr.baseRefName]);
} catch (e: any) {
  declare("waiting", { detail: `state read failed, trying again next round: ${String(e.message ?? e).slice(0, 300)}` });
}
if (pr.state !== "OPEN") declare("blocked", { detail: `pull request #${pr.number} is ${pr.state}` });
const head = pr.headRefOid;
const detail: any = { pr: pr.number, url: pr.url, head };

// Rebase when main moved under this branch in a way that matters.
const base = `origin/${pr.baseRefName}`;
const fork = sh("git", ["merge-base", base, head]);
const mine = new Set(lines(sh("git", ["diff", "--name-only", `${fork}...${head}`])));
const theirs = lines(sh("git", ["diff", "--name-only", fork, base]));
const shared = theirs.filter((f) => mine.has(f));
const myMigrations = [...mine].filter((f) => f.startsWith(`${migrations}/`)).sort();
const newMigrations = theirs.filter((f) => f.startsWith(`${migrations}/`));
const newest = lines(sh("git", ["ls-tree", "--name-only", `${base}:${migrations}`])).sort().pop() ?? "";
// By timestamp, not file name: two migrations with one timestamp are one version to the database.
const version = (f: string) => f.split("/").pop()!.split("_")[0];
const outOfOrder = myMigrations.length > 0 && version(myMigrations[0]) <= version(newest);
if (pr.mergeable === "CONFLICTING" || shared.length || (myMigrations.length && newMigrations.length) || outOfOrder) {
  declare("rebase", { ...detail, shared, new_migrations: newMigrations, out_of_order: outOfOrder });
}

const blocking = checks.filter((c) => !isAdvisory(c.name));
const red = blocking.filter((c) => !["pass", "skipping", "pending"].includes(c.bucket)).map((c) => c.name);
const pending = blocking.filter((c) => c.bucket === "pending").map((c) => c.name);
const advisoryRed = checks.filter((c) => isAdvisory(c.name) && ["fail", "cancel"].includes(c.bucket) && jobRan(repo, c.link ?? "")).map((c) => c.name);
const open = threads.filter((t) => !t.isResolved).length;
const top = lines(pr.body ?? "").slice(0, ticket.closing.length).map((l: string) => l.trim());
const missing = ticket.closing.filter((l: string) => !top.includes(l));
if (red.length || open || missing.length || pr.isDraft) {
  declare("back", { ...detail, red, open_threads: open, missing_closing: missing, draft: pr.isDraft });
}
if (pending.length || !blocking.length) declare("waiting", { ...detail, pending });

// A phone change passes the local device check on this exact head before it merges.
const phone = devicePaths.length > 0 && [...mine].some((f) => devicePaths.some((p) => f.startsWith(p)));
if (phone && !existsSync(`${D}/device-passed-${head}`)) declare("device", { ...detail });

// An advisory check never blocks while it waits; one that ran and failed is looked at.
if (advisoryRed.length) declare("advisory-red", { ...detail, phone, advisory_red: advisoryRed });
declare("ready", { ...detail, phone });
