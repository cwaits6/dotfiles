// Push the branch and open its pull request as a draft, or update the body of the one
// that is already open. The body must open with the ticket's closing lines, exactly; this
// refuses to open a pull request without them, so the merge closes the ticket in Linear
// and on GitHub. Draft keeps the review bots quiet until host marks it ready on green CI.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { updateComment } from "../pr-comment.ts";

const dir = `${process.env.ARTIFACTS_DIR}/deliver`;
const sh = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 }).trim();
const fail = (why: string) => {
  console.error(why);
  process.exit(1);
};

const ticket = await Bun.file(`${dir}/ticket.json`).json();
const plan = await Bun.file(`${dir}/plan.json`).json();
const body = (await Bun.file(`${dir}/pr-body.md`).text().catch(() => "")).trim();
const head = body.split("\n").slice(0, ticket.closing.length).map((l: string) => l.trim());
const missing = ticket.closing.filter((l: string) => !head.includes(l));
if (missing.length) fail(`pr-body.md must open with ${missing.join(", ")}`);
if (!plan.pr_title) fail("plan.json has no pr_title");

sh("git", ["fetch", "-q", "origin"]);
const base = sh("gh", ["repo", "view", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]);
const branch = sh("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
if (sh("git", ["rev-list", "--count", `origin/${base}..HEAD`]) === "0") fail(`no commits on ${branch} ahead of ${base}`);

// A plain push can hang in the macOS keychain; gh's credential helper does not.
sh("git", ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", "push", "-q", "origin", `HEAD:refs/heads/${branch}`]);
const local = sh("git", ["rev-parse", "HEAD"]);
const remote = sh("git", ["ls-remote", "origin", `refs/heads/${branch}`]).split(/\s/)[0];
if (local !== remote) fail(`the remote ${branch} is at ${remote}, not ${local}`);

const open = JSON.parse(sh("gh", ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url"]));
let pr: { number: number; url: string };
if (open.length) {
  pr = open[0];
  sh("gh", ["pr", "edit", String(pr.number), "--title", plan.pr_title, "--body-file", `${dir}/pr-body.md`]);
} else {
  const url = sh("gh", ["pr", "create", "--draft", "--base", base, "--head", branch, "--title", plan.pr_title, "--body-file", `${dir}/pr-body.md`]);
  pr = { number: Number(url.split("/").pop()), url };
}
const out = { ...pr, head: local, branch };
await Bun.write(`${dir}/pr.json`, JSON.stringify(out, null, 2));
const passed = (() => { try { return readFileSync(`${dir}/verdict`, "utf8").trim() === "ready"; } catch { return false; } })();
updateComment(dir, pr.number, passed
  ? { now: "waiting for checks", build: "✅", checks: "🔄" }
  : { now: "stopped, waiting for the maintainer", build: "❌ Not ready" });
console.log(JSON.stringify(out));
