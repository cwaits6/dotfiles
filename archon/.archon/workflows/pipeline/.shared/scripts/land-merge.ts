// Merge the pull request, squashed and pinned to the head land checked. Counts the
// unresolved threads again just before, because a review can land in the minutes
// between the check and the merge. Fails, and merges nothing, when anything moved.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { updateComment } from "../pr-comment.ts";

const D = `${process.env.ARTIFACTS_DIR}/deliver`;
const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const fail = (why: string) => { console.error(why); process.exit(1); };

const checked = readFileSync(`${D}/land-state`, "utf8").trim();
if (checked !== "ready") fail(`land-state is ${checked}, not ready`);
const { number } = JSON.parse(readFileSync(`${D}/pr.json`, "utf8"));
const pr = JSON.parse(sh("gh", ["pr", "view", String(number), "--json", "headRefOid,state"]));
const local = sh("git", ["rev-parse", "HEAD"]);
if (pr.state !== "OPEN") fail(`pull request #${number} is ${pr.state}`);
if (pr.headRefOid !== local) fail(`the pull request head ${pr.headRefOid} is not the checked head ${local}`);
const repo = sh("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
const [owner, name] = repo.split("/");
const open = JSON.parse(sh("gh", [
  "api", "graphql", "-F", `owner=${owner}`, "-F", `repo=${name}`, "-F", `n=${number}`, "-f",
  "query=query($owner:String!,$repo:String!,$n:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$n){reviewThreads(first:100){nodes{isResolved}}}}}",
])).data.repository.pullRequest.reviewThreads.nodes.filter((t: any) => !t.isResolved).length;
if (open) fail(`${open} review thread(s) opened since the check`);

sh("gh", ["pr", "merge", String(number), "--squash", "--match-head-commit", local]);
const after = JSON.parse(sh("gh", ["pr", "view", String(number), "--json", "state,mergeCommit,url"]));
if (after.state !== "MERGED") fail(`pull request #${number} is ${after.state} after the merge`);
const out = { number, url: after.url, merge_commit: after.mergeCommit?.oid ?? "" };
writeFileSync(`${D}/merged.json`, JSON.stringify(out, null, 2));
updateComment(D, number, { now: "merged", merge: "✅" });
console.log(JSON.stringify(out));
