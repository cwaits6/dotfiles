// Post the merged design prompt as a document on the Linear project, one per part.
// A rerun on the same scope replaces the text of the same documents.
import { readdirSync } from "node:fs";
import { upsertProjectDocument } from "../linear.ts";

const dir = `${process.env.ARTIFACTS_DIR}/design`;
const project = process.env.INPUTS_PROJECT!.trim();
const milestone = process.env.INPUTS_MILESTONE?.trim();
const parts = readdirSync(dir).filter((f) => /^design-prompt(-\d+)?\.md$/.test(f)).sort();
if (!parts.length) {
  console.error("no design-prompt.md in the artifacts");
  process.exit(1);
}
const base = `Design prompt: ${milestone || project}`;
const docs = [];
for (const [n, f] of parts.entries()) {
  const title = parts.length > 1 ? `${base} (part ${n + 1} of ${parts.length})` : base;
  const body = await Bun.file(`${dir}/${f}`).text();
  const r = await upsertProjectDocument(project, title, body.trim());
  docs.push({ title, ...r });
}
await Bun.write(`${dir}/published.json`, JSON.stringify(docs, null, 2));
console.log(JSON.stringify({ docs }));
