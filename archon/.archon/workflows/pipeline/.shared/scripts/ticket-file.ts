// Create the drafted ticket in Linear, or rewrite the existing one the draft
// names. The only step of the pack that writes to Linear, so a ticket changes
// once and only from a passed draft. An update saves the old description first.
import { addComment, createIssue, updateIssue } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/shape`;
const teamKey = process.env.INPUTS_LINEAR_TEAM?.trim();
if (!teamKey) {
  console.error("linear_team is not set: set it in .archon/packs/pipeline.yaml or pass --input linear_team=<KEY>");
  process.exit(1);
}

const description = await Bun.file(`${dir}/ticket.md`).text();
const meta: any = await Bun.file(`${dir}/ticket.json`).json();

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
  await addComment(out.id, `**Claude Design prompt.** Paste everything below the line into Claude Design to make the mockup.\n\n---\n\n${designPrompt.trim()}`);
}

await Bun.write(`${dir}/filed.json`, JSON.stringify(out));
console.log(JSON.stringify(out));
