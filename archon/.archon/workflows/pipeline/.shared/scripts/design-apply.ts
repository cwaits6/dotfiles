// Start one shape update run for each ticket the answered design questions change. The
// merge step wrote each ticket's decision record to apply/<ID>.md. When those runs end,
// their binding starts design again, and the last one merges the updated tickets. Each
// run only adds decisions to its ticket, so it takes shape's update_of path: no research.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

const dir = `${process.env.ARTIFACTS_DIR}/design`;
const key: string = (await Bun.file(`${dir}/gather.json`).json()).project_key ?? "";
if (!key) {
  console.error("no Archon project for this checkout");
  process.exit(1);
}
const ideas = `${process.env.HOME}/.archon/ideas/${key.replace(/\//g, "-")}`;
const started: { ticket: string; run: string }[] = [];
for (const f of readdirSync(`${dir}/apply`).filter((f) => f.endsWith(".md")).sort()) {
  const id = f.slice(0, -3);
  const record = `${ideas}/${new Date().toLocaleDateString("en-CA")}-design-${id.toLowerCase()}.md`;
  await Bun.write(record, await Bun.file(`${dir}/apply/${f}`).text());
  const out = execFileSync("archon", [
    "workflow", "run", "--workflow", "shape", "--project", key, "--item", `update-${id.toLowerCase()}`,
    "--input", "mode=file", "--input", `idea=${record}`, "--input", `update_of=${id}`, "--json",
  ], { encoding: "utf8" });
  started.push({ ticket: id, run: out.match(/"runId":\s*"([^"]+)"/)?.[1] ?? "" });
}
await Bun.write(`${dir}/applied.json`, JSON.stringify(started, null, 2));
console.log(JSON.stringify({ started }));
