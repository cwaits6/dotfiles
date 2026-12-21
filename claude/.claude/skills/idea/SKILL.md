---
name: idea
description: Take an idea from a sentence to a filed Linear ticket. Sizes the idea, runs the right thinking session with the user (brainstorming, office hours, grilling, domain modeling, CEO or eng plan review) when it needs one, writes a decision record, and starts the Archon `shape` workflow, which researches the repo and files a ticket an agent can build alone. Use when the user says "/idea", "I have an idea", "new idea", "let's ticket this", "turn this into a ticket", "shape this", or describes a feature, change or fix they want written up. NOT for building a ticket that already exists.
---

# Idea → ticket

The conversation happens here; the ticket is written by Archon's `shape` workflow (pack
`pipeline`, in `~/.archon/workflows/pipeline/`). Shape researches the repo and Linear,
drafts the ticket in the project's template and writing rules, has a fresh reviewer check
it, and files it in Linear assigned to the user. It never moves a ticket to Todo.

Rules for the whole skill:
- **Say each thing once.** Do not repeat the user's idea back, do not paste the decision
  record into the chat, and do not restate what shape will do. Give paths and one-line
  summaries.
- **Ask only what changes the ticket.** No question the code, the repo's rules or Linear can
  answer: look it up. No implementation questions: shape and the build decide those.
- Keep the user's own words for copy they give you; they go into the record word for word.

## 1. Find the project

From the current repo root:
- Archon project: the row of `archon project list` whose PATH is this repo; use its KEY.
- Linear team: `settings.linear_team` in `.archon/packs/pipeline.yaml` if the file exists;
  else the team key the repo's AGENTS.md names; else ask the user once.
- If the repo is not an Archon project, stop and say so (`archon project add --path .`).

## 2. Size the idea

Read only what you need to judge it (the area of the code, the related docs). Then pick:

| The idea is… | Route |
|---|---|
| A bug, a polish item, or one screen's change, with nothing for the user to decide | **Direct**: go to step 4 with the idea as the record's only content. |
| Vague: several directions are possible | `brainstorming` |
| Clear, but its value or smallest useful version is open | `office-hours` (builder mode) |
| A concrete plan that needs its edge cases and decisions tested | `mattpocock-skills:grilling` |
| It adds product words or concepts | `mattpocock-skills:domain-modeling` (grilling with docs), alone or after grilling |
| Large: several areas, several tickets, or a new subsystem | `plan-ceo-review` for scope, then `plan-eng-review` |

Tell the user the route in one line and why, and start it unless they redirect you.

## 3. Think it through with the user

Invoke the chosen skill with the Skill tool and follow it. Steer it toward what a ticket
needs: who it is for and where, the behavior, the exact copy, the edge cases, what is out of
scope, and anything that must not change. Stop when every product decision is made or the
user says to stop; list what is still open.

## 4. Write the decision record

Write `~/.archon/ideas/<project-key with / as ->/<YYYY-MM-DD>-<slug>.md` (mkdir -p), where
`<slug>` is 3–6 kebab-case words. Use this shape, and leave out a section with nothing in it:

```markdown
# Decision record: <the change, in plain words>

Project: <project key> · Linear team: <KEY> · Date: <YYYY-MM-DD> · Route: <direct | skill used>

## Idea
<what the user wants, in their words, one paragraph>

## Who
<member | leader | church admin | operator, or the project's equivalents, and where>

## Decisions
- <YYYY-MM-DD>: <one decision per line>

## Copy
- "<exact string>": <where it appears>

## Out of scope
- <item>

## Open questions
- <question>: <the options, and the user's lean if they gave one>

## Notes for the ticket
- <facts found in the code or docs that the ticket needs>
```

## 5. Start shape

From the repo root:

```bash
archon workflow run --workflow shape --project <project key> --item idea-<slug> \
  --input idea=<record path> --input linear_team=<KEY> --json
```

Pass the record's **path** (`--input`), never its content (`--input-file`): every step of
shape reads the file again, so a decision the user changes during the run reaches every step
that has not run yet. To change a decision mid-run, edit the record; do not start a second run.

`--json` returns once the run is admitted; it does not follow the run. Pass
`--input mode=draft` when the user wants to see the draft before anything is filed.

When an existing ticket already covers the idea, shape rewrites that ticket instead of
creating one (outcome `updated`) and saves its old description as `before.md` in the run's
artifacts. Never edit that ticket by hand while a shape run on it is open.

If a run fails in shape itself and the workflow is then fixed, do not `archon workflow
resume` it: a resumed run keeps the workflow as it was when the run started. Start a new run
on the same item with `--input prior=<the failed run's artifacts>/shape/research.md`, so the
research is reused, not repeated.

Tell the user, in one or two lines: the run id, and that shape will either file the ticket
in Backlog (or the design-review state for a new screen) or come back with questions.

## 6. Watch and relay (while this session stays open)

Start one background watcher, not one per run:

```bash
archon workflow attention --watch --json
```

- When a line is an ask on `idea-<slug>`: send the user a push notification (PushNotification,
  one line: "<idea title>: shape has N questions"), then show each question with its options
  and recommendation. Answer only with the user's choice:
  `archon workflow answer --ref <ref> --choose <option-id>` (or `--text "<their words>"` for
  `other`). Answering the last question starts shape again with every decision so far.
- When the run ends: one push and one line: the ticket id and URL (`filed`), the ticket it
  rewrote and where its old description is (`updated`), the existing ticket that covers it
  (`duplicate`), or the draft path (`drafted`). When the result says the ticket needs a Claude
  Design mockup, add that to the push: "<title>: in Design Review, Claude Design prompt is on
  the ticket". The maintainer makes mockups in Claude Design; never make one here. For `not-ready`, read
  the last review findings in the run's artifacts and tell the user what the reviewer could
  not pass, with your suggestion.
- Stop the watcher when no shape run you started is still open.
