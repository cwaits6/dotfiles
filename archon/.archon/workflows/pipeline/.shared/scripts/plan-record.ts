// The ticket is the whole brief, so an answer to plan's question goes into the ticket
// before anyone plans with it. With new answers, write them as a decision record and
// start shape's update_of path on the ticket; intake starts plan again when that run has
// updated it. Without answers, plan goes ahead.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

const answers = JSON.parse(process.env.INPUTS_DECISIONS?.trim() || "[]")
  .filter((a: any) => a.closedAs === "answered" && a.workflowName === "plan");
if (!answers.length || (process.env.INPUTS_MODE || "file") !== "file") {
  console.log(JSON.stringify({ recording: false, run: "" }));
  process.exit(0);
}
const sh = (cmd: string, args: string[], cwd?: string) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
const t = await Bun.file(`${process.env.ARTIFACTS_DIR}/deliver/ticket.json`).json();

const here = sh("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
const projects = JSON.parse(sh("archon", ["project", "list", "--json"]));
const project = (projects.projects ?? projects).find((p: any) => {
  try { return sh("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], p.path) === here; } catch { return false; }
});
if (!project) { console.error("no Archon project for this checkout"); process.exit(1); }

const day = (at?: string) => new Date(at ?? Date.now()).toLocaleDateString("en-CA");
const lines = answers.map((a: any) => {
  const text = a.answer?.text?.trim();
  return `- ${day(a.at)}: Question: ${a.question}\n  Answer: ${a.option?.does ?? a.answer?.decision ?? ""}${text ? ` The maintainer added: ${text}` : ""}`;
});
const ideas = `${process.env.HOME}/.archon/ideas/${project.key.replace(/\//g, "-")}`;
mkdirSync(ideas, { recursive: true });
const record = `${ideas}/${day()}-plan-${t.id.toLowerCase()}.md`;
await Bun.write(record, `# Decision record: Apply the answers to plan's questions to ${t.id}

## Idea
Update ${t.id} "${t.title}" with the decisions below. Keep everything they do not touch,
and leave the ticket in its current state. Record each under Decisions with its date, and
change the other sections to match. Skip a decision the ticket already records. Do not add
features.

## Decisions
${lines.join("\n")}
`);
const out = sh("archon", [
  "workflow", "run", "--workflow", "shape", "--project", project.key, "--item", `update-${t.id.toLowerCase()}`,
  "--input", "mode=file", "--input", `idea=${record}`, "--input", `update_of=${t.id}`, "--no-follow", "--json",
], project.path);
const run = out.match(/"runId":\s*"([^"]+)"/)?.[1] ?? "";
if (!run) { console.error(`shape did not start: ${out.slice(0, 500)}`); process.exit(1); }
console.log(JSON.stringify({ recording: true, run }));
