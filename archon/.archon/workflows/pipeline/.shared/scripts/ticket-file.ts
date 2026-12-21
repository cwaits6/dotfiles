// Create the drafted ticket in Linear. The only step of the pack that writes to
// Linear, so a ticket is created once and only from a passed draft.
import { createIssue } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/shape`;
const teamKey = process.env.INPUTS_LINEAR_TEAM?.trim();
if (!teamKey) {
  console.error("linear_team is not set: set it in .archon/packs/pipeline.yaml or pass --input linear_team=<KEY>");
  process.exit(1);
}

const description = await Bun.file(`${dir}/ticket.md`).text();
const meta: any = await Bun.file(`${dir}/ticket.json`).json();

const created = await createIssue({
  team: teamKey,
  title: meta.title,
  description,
  state: meta.state || "Backlog",
  labels: meta.labels ?? [],
  project: meta.project || null,
  priority: typeof meta.priority === "number" ? meta.priority : undefined,
  assignToMe: true,
  blockedBy: meta.blocked_by ?? [],
  related: meta.related ?? [],
});

await Bun.write(`${dir}/filed.json`, JSON.stringify(created));
console.log(JSON.stringify(created));
