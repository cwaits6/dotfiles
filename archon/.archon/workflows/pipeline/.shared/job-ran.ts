// Whether a red check on an advisory job is a result to look at. GitHub gives up on a job
// that waited too long for a machine and shows it as failed; no runner ever took that one,
// so it says nothing about the change. When the job cannot be read, it counts as a result.
import { execFileSync } from "node:child_process";

export function jobRan(repo: string, link: string): boolean {
  const id = link.match(/\/job\/(\d+)/)?.[1];
  if (!id) return true;
  try {
    const job = JSON.parse(execFileSync("gh", ["api", `repos/${repo}/actions/jobs/${id}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 }));
    return !(job.status === "completed" && !job.runner_name && !(job.steps ?? []).length);
  } catch {
    return true;
  }
}
