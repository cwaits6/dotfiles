// The ticket is the whole brief, so an answer to plan's question goes into the ticket
// before anyone plans with it: see ticket-record.ts. Without answers, plan goes ahead.
import { day, recordDecisions } from "../ticket-record.ts";

const answers = JSON.parse(process.env.INPUTS_DECISIONS?.trim() || "[]")
  .filter((a: any) => a.closedAs === "answered" && a.workflowName === "plan");
if (!answers.length || (process.env.INPUTS_MODE || "file") !== "file") {
  console.log(JSON.stringify({ recording: false, run: "" }));
  process.exit(0);
}
const t = await Bun.file(`${process.env.ARTIFACTS_DIR}/deliver/ticket.json`).json();
const lines = answers.map((a: any) => {
  const text = a.answer?.text?.trim();
  return `- ${day(a.at)}: Question: ${a.question}\n  Answer: ${a.option?.does ?? a.answer?.decision ?? ""}${text ? ` The maintainer added: ${text}` : ""}`;
});
console.log(JSON.stringify({ recording: true, run: await recordDecisions(t, lines) }));
