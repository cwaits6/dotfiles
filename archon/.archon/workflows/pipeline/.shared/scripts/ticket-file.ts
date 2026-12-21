// Create the drafted ticket in Linear, or rewrite the existing one the draft
// names. The only step of the pack that writes to Linear, so a ticket changes
// once and only from a passed draft. An update saves the old description first.
import { createIssue, updateIssue, upsertMarkedComment } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/shape`;
const teamKey = process.env.INPUTS_LINEAR_TEAM?.trim();
if (!teamKey) {
  console.error("linear_team is not set: set it in .archon/packs/pipeline.yaml or pass --input linear_team=<KEY>");
  process.exit(1);
}

const description = await Bun.file(`${dir}/ticket.md`).text();
const meta: any = await Bun.file(`${dir}/ticket.json`).json();

// Todo and the launch label are the maintainer's word to build and merge. Shape files
// only into states before that, and never adds a launch label.
const REVIEW_STATE = (process.env.INPUTS_REVIEW_STATE || "").trim().toLowerCase();
const ALLOWED_STATES = ["backlog", "triage", ...(REVIEW_STATE ? [REVIEW_STATE] : [])];
const LAUNCH_LABELS = (process.env.INPUTS_LAUNCH_LABELS || "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
if (meta.state && !ALLOWED_STATES.includes(String(meta.state).toLowerCase())) {
  console.error(`Refused: shape files tickets only into ${ALLOWED_STATES.join(", ")}, not "${meta.state}".`);
  process.exit(1);
}
const launch = (meta.labels ?? []).filter((l: string) => LAUNCH_LABELS.includes(l.toLowerCase()));
if (launch.length) {
  console.error(`Refused: shape never adds the launch label ${launch.join(", ")}. The maintainer adds it.`);
  process.exit(1);
}

let out: { id: string; url: string; updated?: boolean };
if (meta.update) {
  const r = await updateIssue({
    id: meta.update,
    team: teamKey,
    title: meta.title,
    description,
    state: meta.state || undefined,
    labels: meta.labels ?? [],
    removeLabels: meta.remove_labels ?? [],
    project: meta.project || null,
    blockedBy: meta.blocked_by ?? [],
    related: meta.related ?? [],
  });
  await Bun.write(`${dir}/before.md`, r.before);
  out = { id: r.id, url: r.url, updated: true };
} else {
  out = await createIssue({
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
}

const designPrompt = await Bun.file(`${dir}/design-prompt.md`).text().catch(() => "");
if (designPrompt.trim()) {
  await upsertMarkedComment(out.id, "**Claude Design prompt.**", `**Claude Design prompt.** Paste everything below the line into Claude Design to make the mockup.\n\n---\n\n${designPrompt.trim()}`);
}

await Bun.write(`${dir}/filed.json`, JSON.stringify(out));
console.log(JSON.stringify(out));
