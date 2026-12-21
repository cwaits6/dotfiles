// Read-only Linear CLI for the pipeline pack's agents:
//   bun "$PACK_DIR/.shared/scripts/linear.ts" <command> [args]
// Commands print JSON. Writing tickets is not offered here: only the pack's
// deterministic file step creates tickets.
import { getIssue, issuesInScope, listIssues, searchIssues, team } from "../linear.ts";

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const positional = rest.filter((a, i) => !a.startsWith("--") && !rest[i - 1]?.startsWith("--"));

const usage = `usage:
  linear.ts team <KEY>                                  states, labels and open projects
  linear.ts get <ID>                                    one ticket, with blocked-by and related links
  linear.ts search <text> [--team KEY] [--limit N]      tickets matching the text
  linear.ts list --team KEY [--state S] [--label L] [--limit N]
  linear.ts scope --team KEY --project P [--milestone M] [--state S]   tickets of a project or milestone`;

try {
  let out: unknown;
  switch (cmd) {
    case "team":
      out = await team(positional[0] ?? flag("team") ?? "");
      break;
    case "get":
      out = await getIssue(positional[0]);
      break;
    case "search":
      out = await searchIssues(positional.join(" "), { team: flag("team"), limit: Number(flag("limit") ?? 15) });
      break;
    case "list":
      out = await listIssues({
        team: flag("team") ?? "",
        state: flag("state"),
        label: flag("label"),
        limit: Number(flag("limit") ?? 50),
      });
      break;
    case "scope":
      out = (await issuesInScope({ team: flag("team") ?? "", project: flag("project") ?? "", milestone: flag("milestone"), state: flag("state") }))
        .map(({ description, ...rest }) => rest);
      break;
    default:
      console.error(usage);
      process.exit(2);
  }
  console.log(JSON.stringify(out, null, 2));
} catch (e) {
  console.error(String((e as Error).message ?? e));
  process.exit(1);
}
