// Read the ticket from Linear into the run's artifacts: the brief every deliver stage
// works from. The ticket is the whole work order; nothing else is added to it here except
// the GitHub issues it syncs to, which the pull request must close too.
import { getIssue } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/deliver`;
const id = (process.env.INPUTS_TICKET ?? "").trim().toUpperCase();
if (!/^[A-Z][A-Z0-9]*-\d+$/.test(id)) {
  console.error(`ticket must be a Linear id such as T42-1, not "${id}"`);
  process.exit(1);
}
const i = await getIssue(id);
const issues = i.links
  .map((l: any) => l.url.match(/github\.com\/[^/]+\/[^/]+\/issues\/(\d+)/)?.[1])
  .filter(Boolean)
  .map(Number);
const meta = {
  id: i.id,
  title: i.title,
  url: i.url,
  state: i.state,
  labels: i.labels,
  project: i.project,
  milestone: i.milestone,
  blockedBy: i.blockedBy,
  issues,
  closing: [`Closes ${i.id}`, ...issues.map((n: number) => `Closes #${n}`)],
};
await Bun.write(`${dir}/ticket.md`, `# ${i.id}: ${i.title}\n\n${i.url}\n\n${i.description}\n`);
await Bun.write(`${dir}/ticket.json`, JSON.stringify(meta, null, 2));
console.log(JSON.stringify(meta));
