// Write decisions about a ticket as a decision record and start shape's update_of path on
// it, so the ticket stays the whole brief. Intake starts plan again once it is updated.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

export const sh = (cmd: string, args: string[], cwd?: string) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
export const day = (at?: string) => new Date(at ?? Date.now()).toLocaleDateString("en-CA");

export function archonProject(): { key: string; path: string } {
  const here = sh("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const projects = JSON.parse(sh("archon", ["project", "list", "--json"]));
  const project = (projects.projects ?? projects).find((p: any) => {
    try { return sh("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], p.path) === here; } catch { return false; }
  });
  if (!project) throw new Error("no Archon project for this checkout");
  return project;
}

export async function recordDecisions(t: { id: string; title: string }, lines: string[]): Promise<string> {
  const project = archonProject();
  const ideas = `${process.env.HOME}/.archon/ideas/${project.key.replace(/\//g, "-")}`;
  mkdirSync(ideas, { recursive: true });
  const record = `${ideas}/${day()}-plan-${t.id.toLowerCase()}.md`;
  await Bun.write(record, `# Decision record: Apply the answers to plan's questions to ${t.id}

## Idea
Update ${t.id} "${t.title}" with the decisions below. Keep everything they do not touch,
and leave the ticket in its current state. Record each under Decisions with its date, and
change the other sections to match. Skip a decision the ticket already records. Do not add
features. Keep the words "Decided by the pipeline" on a decision that carries them.

## Decisions
${lines.join("\n")}
`);
  const out = sh("archon", [
    "workflow", "run", "--workflow", "shape", "--project", project.key, "--item", `update-${t.id.toLowerCase()}`,
    "--input", "mode=file", "--input", `idea=${record}`, "--input", `update_of=${t.id}`, "--no-follow", "--json",
  ], project.path);
  const run = out.match(/"runId":\s*"([^"]+)"/)?.[1] ?? "";
  if (!run) throw new Error(`shape did not start: ${out.slice(0, 500)}`);
  return run;
}
