// The one delivery comment on a pull request, edited in place as the stages move. It lists
// what the local reviewers found, by who found it, and leaves out reviews that post on the
// pull request themselves. A problem here never costs the run.
//
// deliver/review.json: { head, rounds, acceptance: [{ item, met, proof }], unchecked: [] }
// deliver/findings.json: [{ by: "agent" | "cli", lens?, round?, blocks?, finding, status: "open" | "fixed" | "declined", commit?, note? }]
// deliver/notes.md: one line for each thing a person should know that no table shows.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const MARK = "<!-- delivery-comment -->";
type Stages = { now?: string; build?: string; checks?: string; review?: string; device?: string; merge?: string };

const read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8") : "");
const parse = (f: string, empty: any) => { try { return JSON.parse(read(f)) ?? empty; } catch { return empty; } };
// One table cell: no line breaks or column breaks, and no @name that would notify someone.
const cell = (s: unknown, max = 220) => {
  const t = String(s ?? "").replace(/\/Users\/\S+\//g, "").replace(/</g, "&lt;").replace(/\s+/g, " ").replace(/\|/g, "\\|").replace(/@(?=\w)/g, "@\u200b").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const LENS: Record<string, string> = { bugs: "Bugs", tests: "Tests", ticket: "Ticket and rules" };
const head = () => { try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };

export function render(D: string, s: Stages): string {
  const cols: [string, string][] = [["Build", s.build ?? "–"], ["Checks", s.checks ?? "–"], ["Review", s.review ?? "–"]];
  if (process.env.INPUTS_DEVICE_CHECK?.trim()) cols.push(["Device check", s.device ?? "–"]);
  cols.push(["Merge", s.merge ?? "–"]);
  const row = (c: string[]) => `| ${c.join(" | ")} |`;
  const out = [MARK, `### Delivery: ${s.now ?? "in progress"}`, "", row(cols.map((c) => c[0])), row(cols.map(() => ":-:")), row(cols.map((c) => cell(c[1], 80)))];

  const all = parse(`${D}/findings.json`, []);
  const findings = (Array.isArray(all) ? all : []).filter((f: any) => f?.finding);
  const result = (f: any) => {
    const why = [f.commit ? String(f.commit).slice(0, 8) : "", cell(f.note)].filter(Boolean).join(": ");
    if (f.status === "fixed") return `✅ ${why || "Fixed"}`;
    if (f.status === "declined") return `➖ Not changed${f.note ? `: ${cell(f.note)}` : ""}`;
    return "🔄 Open";
  };
  // Without the file, what a reviewer found was not recorded: say nothing, not "No findings".
  const recorded = Array.isArray(parse(`${D}/findings.json`, null));
  const section = (title: string, by: string, ran: boolean) => {
    const mine = findings.filter((f: any) => f.by === by);
    if (!mine.length && !(ran && recorded)) return;
    out.push("", `**${title}**`, "");
    if (!mine.length) { out.push("No findings."); return; }
    const lenses = mine.some((f: any) => f.lens);
    out.push(row([...(lenses ? ["Reviewer"] : ["#"]), "What was wrong", "Level", "Result"]), "|:-:|---|:-:|---|");
    mine.forEach((f: any, i: number) => out.push(row([lenses ? LENS[f.lens] ?? "–" : String(i + 1), cell(f.finding), f.blocks === undefined ? "–" : f.blocks ? "Blocker" : "Minor", result(f)])));
  };
  section("Local reviewer agents", "agent", existsSync(`${D}/verdict`));
  const review = parse(`${D}/review.json`, null);
  if (review?.head) {
    const moved = head() && head() !== review.head;
    out.push("", `Reviewed at ${String(review.head).slice(0, 8)}, round ${review.rounds}.${moved ? " The code has changed since, in review fixes or a rebase." : ""}`);
    const items = Array.isArray(review.acceptance) ? review.acceptance : [];
    if (items.length) {
      out.push("", `<details><summary>Acceptance: ${items.filter((a: any) => a.met === true).length} of ${items.length} met</summary>`, "", "| | Item | Proof |", "|:-:|---|---|");
      for (const a of items) out.push(row([a.met === true ? "✅" : "❌", cell(a.item), cell(a.proof)]));
      out.push("", "</details>");
    }
  }
  section("Local CodeRabbit CLI", "cli", existsSync(`${D}/cli-reviewed`));

  const unchecked = (Array.isArray(review?.unchecked) ? review.unchecked : []).filter(Boolean);
  if (unchecked.length) out.push("", "**Not checked**", "", ...unchecked.slice(0, 6).map((n: string) => `- ${cell(n, 300)}`));

  const notes = read(`${D}/notes.md`).split("\n").map((l) => l.replace(/^[-*]\s*/, "").trim()).filter(Boolean);
  if (notes.length) out.push("", "**Worth knowing**", "", ...notes.slice(0, 6).map((n) => `- ${cell(n, 300)}`));
  return `${out.join("\n")}\n`;
}

export function updateComment(D: string, number: number, change: Stages): void {
  try {
    const gh = (args: string[], input?: string) =>
      execFileSync("gh", args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"], timeout: 30000 }).trim();
    const saved = parse(`${D}/comment.json`, {});
    const stages: Stages = { ...saved.stages, ...change };
    const body = render(D, stages);
    let id = saved.number === number ? saved.id : undefined;
    if (id && saved.body === body) return;
    const repo = gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
    if (!id) {
      const me = gh(["api", "user", "--jq", ".login"]);
      const found = gh(["api", "--paginate", `repos/${repo}/issues/${number}/comments`, "--jq", `.[] | select(.user.login == "${me}" and (.body | startswith("${MARK}"))) | .id`]);
      id = Number(found.split("\n")[0]) || undefined;
    }
    const send = (method: string, path: string) =>
      Number(gh(["api", "-X", method, path, "--input", "-", "--jq", ".id"], JSON.stringify({ body })));
    id = id ? send("PATCH", `repos/${repo}/issues/comments/${id}`) : send("POST", `repos/${repo}/issues/${number}/comments`);
    writeFileSync(`${D}/comment.json`, JSON.stringify({ number, id, stages, body }));
  } catch (e: any) {
    console.error(`delivery comment not updated: ${String(e.stderr || e.message || e).slice(0, 300)}`);
  }
}
