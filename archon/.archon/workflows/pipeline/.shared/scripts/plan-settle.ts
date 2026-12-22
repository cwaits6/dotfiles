// Settle plan's low-risk questions without the maintainer. When a fresh reviewer found every
// question low risk, the recommended options go into the ticket and plan starts again from
// it. Otherwise only the questions that are not low risk are asked; the next plan meets the
// others again. Every doubt asks: a missing or unreadable verdict, no recommendation, a
// draft run, or a ticket that has already gone round MAX_ROUNDS times.
import { archonProject, day, recordDecisions, sh } from "../ticket-record.ts";

const MAX_ROUNDS = 3;
const dir = `${process.env.ARTIFACTS_DIR}/deliver`;
const asks: any[] = await Bun.file(`${dir}/asks.json`).json();
const verdicts: any[] = await Bun.file(`${dir}/risk.json`).json().then((r: any) => r.verdicts ?? [], () => []);
const chosen = (a: any) => (a.options ?? []).find((o: any) => o.id === a.recommendation?.option);
const verdict = (i: number) => {
  const mine = verdicts.filter((v) => v.question === i + 1);
  return mine.length === 1 ? mine[0] : null;
};
const low = (a: any, i: number) => verdict(i)?.low_risk === true && !!verdict(i).settled_by?.trim() && !!chosen(a);

const open = asks.filter((a, i) => !low(a, i));
const ask = (list: any[], note: string) => {
  console.log(JSON.stringify({ decided: false, run: "", asks: list, note }));
  process.exit(0);
};
if (open.length) ask(open, "");
if ((process.env.INPUTS_MODE || "file") !== "file") ask(asks, "draft run");

const t = await Bun.file(`${dir}/ticket.json`).json();
let rounds = MAX_ROUNDS;
try {
  const { runs } = JSON.parse(sh("archon", ["workflow", "runs", "--item", `deliver-${t.id.toLowerCase()}`, "--json"], archonProject().path));
  rounds = runs.filter((r: any) => r.workflow === "plan" && r.outcome === "recorded").length;
} catch {}
if (rounds >= MAX_ROUNDS) ask(asks, `planned ${rounds} times already`);

const lines = asks.map((a, i) =>
  `- ${day()}: Question: ${a.question}\n  Answer: ${chosen(a).does}\n  Decided by the pipeline, not the maintainer, because it is low risk. Settled by: ${verdict(i).settled_by.trim()}`);
const run = await recordDecisions(t, lines);
console.log(JSON.stringify({ decided: true, run, asks: [], note: asks.map((a) => `${a.question} -> ${a.recommendation.option}`).join("; ") }));
