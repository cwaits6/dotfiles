// Post the design prompt. For a project or milestone: one document on the Linear project
// per part, and each ticket's old per-ticket prompt comment is removed so only one prompt
// is live. For a ticket in no project: one marked comment on the ticket. A rerun replaces
// the same documents or comment.
import { readdirSync } from "node:fs";
import { deleteMarkedComments, upsertMarkedComment, upsertProjectDocument } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/design`;
const MARK = "**Claude Design prompt.**";
const g = await Bun.file(`${dir}/gather.json`).json();
const project = process.env.INPUTS_PROJECT?.trim() ?? "";
const parts = readdirSync(dir).filter((f) => /^design-prompt(-\d+)?\.md$/.test(f)).sort();
if (!parts.length) {
  console.error("no design-prompt.md in the artifacts");
  process.exit(1);
}
const docs = [];
if (project) {
  for (const [n, f] of parts.entries()) {
    const title = parts.length > 1 ? `${g.title} (part ${n + 1} of ${parts.length})` : g.title;
    const r = await upsertProjectDocument(project, title, (await Bun.file(`${dir}/${f}`).text()).trim());
    docs.push({ title, ...r });
  }
  for (const id of g.tickets as string[]) await deleteMarkedComments(id, MARK);
} else {
  const id = (g.tickets as string[])[0];
  const text = (await Promise.all(parts.map((f) => Bun.file(`${dir}/${f}`).text()))).map((t) => t.trim()).join("\n\n---\n\n");
  await upsertMarkedComment(id, MARK, `${MARK} Paste everything below the line into Claude Design to make the mockup.\n\n---\n\n${text}`);
  docs.push({ title: g.title, url: (await Bun.file(`${dir}/tickets.json`).json())[0].url });
}
await Bun.write(`${dir}/published.json`, JSON.stringify(docs, null, 2));
console.log(JSON.stringify({ docs }));
