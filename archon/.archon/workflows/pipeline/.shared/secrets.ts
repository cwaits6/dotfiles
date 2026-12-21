// Secrets for the pipeline pack, read from Proton Pass by a Proton Pass agent:
// a separate login that can read only the items granted to it, expires, and
// logs each read with its reason (`pass-cli agent monitor <name>`).
//
// Per Mac:
//   - Keychain item "archon-proton-agent": the agent's token (pst_…::…).
//   - ~/.archon/pass-refs.json: { "<name>": "pass://<item share id>/<item id>/<field>" }.
//     An item-only grant reaches the item through its own share, not the vault's.
// The agent logs in to its own session folder, never the user's.
import { existsSync, mkdirSync, readFileSync, rmdirSync } from "node:fs";
import { homedir } from "node:os";

const HOME = homedir();
const REFS = `${HOME}/.archon/pass-refs.json`;
const SESSION_DIR = `${HOME}/.archon/proton-session`;
const LOCK = `${SESSION_DIR}.lock`;

function run(args: string[], env: Record<string, string> = {}) {
  const r = Bun.spawnSync(["pass-cli", ...args], {
    env: { ...process.env, PROTON_PASS_SESSION_DIR: SESSION_DIR, ...env },
  });
  return { ok: r.exitCode === 0, out: r.stdout.toString().trim(), err: r.stderr.toString() };
}

function agentToken(): string {
  const r = Bun.spawnSync(["security", "find-generic-password", "-s", "archon-proton-agent", "-w"]);
  const t = r.stdout.toString().trim();
  if (r.exitCode !== 0 || !t) {
    throw new Error(
      'No Proton Pass agent token. Create one with `pass-cli agent create archon --expiration 1y`, then store it: security add-generic-password -a "$USER" -s archon-proton-agent -w',
    );
  }
  return t;
}

// Parallel runs share one session folder; only one of them logs in again.
function relogin() {
  mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
  for (let i = 0; i < 60; i++) {
    try {
      mkdirSync(LOCK);
      break;
    } catch {
      Bun.sleepSync(500);
    }
  }
  try {
    if (run(["info"]).ok) return;
    run(["logout", "--force"]);
    const r = run(["login"], { PROTON_PASS_PERSONAL_ACCESS_TOKEN: agentToken() });
    if (!r.ok) {
      throw new Error(
        "The Proton Pass agent could not log in. Its token may have expired: run `pass-cli agent renew archon --expiration 1y` and store the new token in the Keychain item archon-proton-agent.",
      );
    }
  } finally {
    try {
      rmdirSync(LOCK);
    } catch {}
  }
}

export function readSecret(name: string, reason: string): string {
  if (!existsSync(REFS)) throw new Error(`No ${REFS}: add {"${name}": "pass://<share id>/<item id>/<field>"}`);
  const ref = JSON.parse(readFileSync(REFS, "utf8"))[name];
  if (!ref) throw new Error(`${REFS} has no "${name}" reference`);
  const view = () => run(["item", "view", ref], { PROTON_PASS_AGENT_REASON: reason });
  let r = view();
  if (!r.ok) {
    relogin();
    r = view();
  }
  if (!r.ok || !r.out) {
    throw new Error(`Proton Pass did not return "${name}" (${ref.split("/").slice(-1)[0]}): ${r.err.split("\n").filter(Boolean).pop() ?? "no output"}`);
  }
  return r.out;
}
