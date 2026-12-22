// Whether an open pull request is set aside: it conflicts with the base branch and has had no
// commit for two days. It must be rebased before it can merge, so a ticket gains nothing by
// waiting for it. One that conflicts but is being worked on still counts, as does one whose
// state cannot be read.
import { execFileSync } from "node:child_process";

const IDLE_MS = 2 * 24 * 60 * 60 * 1000;

export async function isIdlePr(number: number, cwd?: string, now = Date.now()): Promise<boolean> {
  // GitHub works out mergeable on request and says UNKNOWN until it has.
  for (let i = 0; i < 4; i++) {
    let pr: any;
    try {
      pr = JSON.parse(execFileSync("gh", ["pr", "view", String(number), "--json", "mergeable,commits"], {
        cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
      }));
    } catch { return false; }
    if (pr.mergeable === "UNKNOWN") { await Bun.sleep(3000); continue; }
    const last = Date.parse(pr.commits?.at(-1)?.committedDate ?? "");
    return pr.mergeable === "CONFLICTING" && Number.isFinite(last) && now - last >= IDLE_MS;
  }
  return false;
}
