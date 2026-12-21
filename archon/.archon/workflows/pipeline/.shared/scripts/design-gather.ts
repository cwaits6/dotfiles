// Collect the tickets of one milestone (or one project) that wait in the review state,
// with each ticket's latest design prompt comment, for the design flow to merge.
import { issuesInScope, listComments } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/design`;
const team = process.env.INPUTS_LINEAR_TEAM?.trim() ?? "";
const project = process.env.INPUTS_PROJECT?.trim() ?? "";
const milestone = process.env.INPUTS_MILESTONE?.trim() || undefined;
const state = process.env.INPUTS_REVIEW_STATE?.trim() ?? "";
if (!team || !project || !state) {
  console.error("design needs linear_team and review_state (pack settings) and the project input");
  process.exit(1);
}

const MARK = "**Claude Design prompt.**";
const issues = await issuesInScope({ team, project, milestone, state });
const tickets: any[] = [];
for (const i of issues) {
  const comments = await listComments(i.id);
  const c = comments.filter((c) => !c.reply && c.body.startsWith(MARK)).pop();
  const prompt = c ? c.body.replace(/^[\s\S]*?\n---\n/, "").trim() : "";
  await Bun.write(`${dir}/tickets/${i.id}.md`, `# ${i.id}: ${i.title}\n\n${i.description}`);
  if (prompt) await Bun.write(`${dir}/prompts/${i.id}.md`, prompt);
  tickets.push({ id: i.id, title: i.title, url: i.url, prompt: !!prompt });
}
const out = {
  count: tickets.length,
  with_prompt: tickets.filter((t) => t.prompt).map((t) => t.id),
  without_prompt: tickets.filter((t) => !t.prompt).map((t) => t.id),
  scope: milestone ? `${project} / ${milestone}` : project,
};
await Bun.write(`${dir}/tickets.json`, JSON.stringify(tickets, null, 2));
console.log(JSON.stringify(out));
