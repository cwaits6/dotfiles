// Find the open pull requests that change a file the plan changes. Building beside them
// means a conflict later, so plan waits for them to merge. The release PR and dependency
// update PRs are left out: they can stay open for days, and a rebase settles a clash with
// them. Docs pages are left out for the same reason, and so is a pull request nobody is
// working on (idle-pr.ts).
import { execFileSync } from "node:child_process";
import { isDocsPage } from "../docs-page.ts";
import { isIdlePr } from "../idle-pr.ts";

const dir = `${process.env.ARTIFACTS_DIR}/deliver`;
const plan = await Bun.file(`${dir}/plan.json`).json().catch(() => ({ files: [] }));
const files = new Set<string>((plan.files ?? []).map((f: string) => f.replace(/^\.\//, "")).filter((f: string) => !isDocsPage(f)));
const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
const prs = JSON.parse(
  execFileSync("gh", ["pr", "list", "--state", "open", "--limit", "100", "--json", "number,title,headRefName,files"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }),
);
const skip = (p: any) => p.headRefName === branch || /^(release-please--|renovate\/|dependabot\/)/.test(p.headRefName);
const overlapping = prs
  .filter((p: any) => !skip(p))
  .map((p: any) => ({ number: p.number, title: p.title, files: (p.files ?? []).map((f: any) => f.path).filter((f: string) => files.has(f)) }))
  .filter((p: any) => p.files.length);
const waiting: any[] = [];
for (const p of overlapping) if (!(await isIdlePr(p.number))) waiting.push(p);
await Bun.write(`${dir}/waiting.json`, JSON.stringify(waiting, null, 2));
// The worktree may be cleaned up while the ticket waits, so intake reads the run's own copy.
await Bun.write(`${process.env.ARTIFACTS_DIR}/waiting.json`, JSON.stringify(waiting, null, 2));
console.log(JSON.stringify({ waiting }));
