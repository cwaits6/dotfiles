// Read the pull request's state once and say what host does next. Exits 0 on every path,
// so a failed read costs one wait, not the run. The state is also written to
// deliver/host-state, which the loop's until_bash reads.
//
// The review rule: one review that ran is enough. The project's reviewer does it; the
// reviewer_if_rate_limited setting is used, in order, only when it is rate limited. "coderabbit" reviews the pull request by itself when it is marked
// ready, and is passed over when it answers with its rate limit; "coderabbit-cli" reviews
// the branch on this machine while it has reviews left; "kody" is called with a comment.
// With no reviewer set, green CI and resolved threads are enough. A lower tier is never
// called when a higher one reviewed, and no review is asked for again after a fix push. Every thread anyone posted must be
// resolved, and the findings in a CodeRabbit review's body (nitpicks) answered.
//
// States:
//   waiting  CI is running or a review has not landed; the loop waits 5 minutes
//   ci-red   a required check failed, or the branch conflicts with main
//   cli      it is the CodeRabbit CLI's turn and it has reviews left: review locally
//   threads  unresolved threads or unanswered review-body findings
//   done     reviewed, nothing unresolved, every required check green
//   blocked  a fix step wrote deliver/blocked.md: a decision for the maintainer
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAdvisory } from "../advisory.ts";
import { updateComment } from "../pr-comment.ts";

const D = `${process.env.ARTIFACTS_DIR}/deliver`;
mkdirSync(D, { recursive: true });
const sh = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();
const json = (cmd: string, args: string[]) => JSON.parse(sh(cmd, args));
const NAMES: Record<string, string> = { coderabbit: "CodeRabbit", cli: "CodeRabbit CLI", kody: "Kody" };
const comment = (state: string, d: any) => {
  if (!d.pr) return;
  const open = (d.unresolved?.length ?? 0) + (d.unanswered?.length ?? 0);
  const now = state === "ci-red" ? (d.conflict ? "fixing a conflict with main" : "fixing a failed check")
    : state === "cli" ? "local CodeRabbit CLI is reviewing"
    : state === "threads" ? `fixing ${open} review comment${open === 1 ? "" : "s"}`
    : state === "done" ? "reviewed, next is the merge"
    : d.reviewed === false && !d.pending?.length ? "waiting for review" : "waiting for checks";
  updateComment(D, d.pr, {
    now,
    build: "✅",
    checks: state === "ci-red" ? "❌" : d.pending?.length || d.reviewed === undefined ? "🔄" : "✅",
    ...(d.reviewed === undefined ? {} : { review: open ? `🔄 ${open} open` : d.reviewed ? `✅ ${NAMES[d.by] ?? ""}`.trim() : "🔄" }),
    device: "–",
    merge: "–",
  });
};
const declare = (state: string, detail: object = {}) => {
  writeFileSync(`${D}/host-state`, `${state}\n`);
  comment(state, detail);
  console.log(JSON.stringify({ state, ...detail }));
  process.exit(0);
};

const CODERABBIT = "coderabbitai";
const RATE_LIMIT = /review limit reached|rate limit(ed)? exceeded|fair usage|rate limited by coderabbit\.ai/i;
const COVERED = /"coveredCommitId":"([0-9a-f]{40})","kind":"reviewed"|between [0-9a-f]{40} and ([0-9a-f]{40})/gi;
const BODY_FINDINGS = /(nitpick|outside diff range|duplicate) comments?\s*\(\d+\)/i;
const REVIEWERS = (process.env.INPUTS_REVIEWER?.trim() ? `${process.env.INPUTS_REVIEWER},${process.env.INPUTS_REVIEWER_IF_RATE_LIMITED ?? ""}` : "").split(",").map((r) => r.trim().toLowerCase()).filter(Boolean);
const unknown = REVIEWERS.filter((r) => !["coderabbit", "coderabbit-cli", "kody"].includes(r));
if (unknown.length) throw new Error(`unknown reviewer in the project settings: ${unknown.join(", ")}`);

if (existsSync(`${D}/blocked.md`)) declare("blocked", { detail: readFileSync(`${D}/blocked.md`, "utf8").slice(0, 2000) });

let pr: any, repo: string, comments: any[], reviews: any[], threads: any[], checks: any[];
try {
  const { number } = json("cat", [`${D}/pr.json`]);
  pr = json("gh", ["pr", "view", String(number), "--json", "number,url,headRefOid,isDraft,mergeable"]);
  repo = sh("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  const [owner, name] = repo.split("/");
  comments = json("gh", ["api", "--paginate", `repos/${repo}/issues/${pr.number}/comments`]);
  reviews = json("gh", ["api", "--paginate", `repos/${repo}/pulls/${pr.number}/reviews`]);
  threads = json("gh", [
    "api", "graphql", "-F", `owner=${owner}`, "-F", `repo=${name}`, "-F", `n=${pr.number}`, "-f",
    "query=query($owner:String!,$repo:String!,$n:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$n){reviewThreads(first:100){nodes{id isResolved path line comments(first:1){nodes{author{login} url}}}}}}}",
  ]).data.repository.pullRequest.reviewThreads.nodes;
  const c = spawnSync("gh", ["pr", "checks", String(pr.number), "--json", "name,bucket"], { encoding: "utf8" });
  checks = c.stdout.trim() ? JSON.parse(c.stdout) : [];
} catch (e: any) {
  declare("waiting", { detail: `state read failed, trying again next round: ${String(e.message ?? e).slice(0, 300)}` });
}

const head = pr.headRefOid.toLowerCase();
if (pr.mergeable === "CONFLICTING") declare("ci-red", { pr: pr.number, head, conflict: true, red: [] });

const blocking = checks.filter((c) => !isAdvisory(c.name));
const red = blocking.filter((c) => !["pass", "skipping", "pending"].includes(c.bucket)).map((c) => `${c.name} (${c.bucket})`);
const pending = blocking.filter((c) => c.bucket === "pending").map((c) => c.name);
if (red.length) declare("ci-red", { pr: pr.number, head, red });

// The pull request stays a draft until CI is green, so CodeRabbit reviews a working head.
if (pr.isDraft) {
  if (pending.length || !blocking.length) declare("waiting", { pr: pr.number, head, detail: "draft; CI running", pending });
  sh("gh", ["pr", "ready", String(pr.number)]);
  declare("waiting", { pr: pr.number, head, detail: "CI green; marked ready for review" });
}

const bot = (login?: string) => (login ?? "").replace(/\[bot\]$/, "");
const crComments = comments.filter((c) => bot(c.user?.login) === CODERABBIT);
const crReviews = reviews.filter((r) => bot(r.user?.login) === CODERABBIT);
const summary = crComments[0]?.body ?? "";
const covered = RATE_LIMIT.test(summary) ? [] : [...summary.matchAll(COVERED)].map((m) => (m[1] ?? m[2]).toLowerCase());
const prReviewed = covered.length > 0 || crReviews.length > 0;
const rateLimited = !prReviewed && crComments.some((c) => RATE_LIMIT.test(c.body ?? ""));
const cliReviewed = existsSync(`${D}/cli-reviewed`);
const kodyCalled = existsSync(`${D}/kody-called`);
const kodyCheck = checks.find((c) => /kody/i.test(c.name));
const kodyReviewed = kodyCalled && kodyCheck && kodyCheck.bucket !== "pending";
const reviewed = !REVIEWERS.length || prReviewed || cliReviewed || !!kodyReviewed;

const unresolved = threads
  .filter((t) => !t.isResolved)
  .map((t) => ({ thread_id: t.id, path: t.path, line: t.line, author: t.comments.nodes[0]?.author?.login ?? "", url: t.comments.nodes[0]?.url ?? "" }));
const addressed = existsSync(`${D}/addressed-reviews.txt`) ? new Set(readFileSync(`${D}/addressed-reviews.txt`, "utf8").split(/\s+/)) : new Set();
const unanswered = crReviews
  .filter((r) => !addressed.has(String(r.id)) && BODY_FINDINGS.test(r.body ?? ""))
  .map((r) => ({ review_id: r.id, url: r.html_url }));
const detail = { pr: pr.number, url: pr.url, head, reviewed, by: prReviewed ? "coderabbit" : cliReviewed ? "cli" : kodyReviewed ? "kody" : "", unresolved, unanswered, pending };

if (unresolved.length || unanswered.length) declare("threads", detail);
if (!reviewed && !kodyCalled) {
  for (const r of REVIEWERS) {
    if (r === "coderabbit") {
      if (!rateLimited) break;
    } else if (r === "coderabbit-cli") {
      // The CLI's allowance is separate from the pull request reviews'. Never spend credits.
      const usage = spawnSync("coderabbit", ["usage", "--agent"], { encoding: "utf8" }).stdout ?? "";
      const left = Number(usage.match(/"(?:remaining|reviewsRemaining|included_remaining)"\s*:\s*(\d+)/)?.[1] ?? "0");
      if (left > 0) declare("cli", { ...detail, cli_left: left });
    } else {
      sh("gh", ["pr", "comment", String(pr.number), "--body", "@kody start-review"]);
      writeFileSync(`${D}/kody-called`, `${head}\n`);
      declare("waiting", { ...detail, detail: "every reviewer before Kody is out of reviews; called Kody" });
    }
  }
}
if (reviewed && !pending.length && blocking.length) declare("done", detail);
declare("waiting", { ...detail, detail: reviewed ? "CI running" : `waiting for ${REVIEWERS[0]}'s review` });
