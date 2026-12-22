---
name: idea
description: Take an idea from a sentence to a filed Linear ticket. Sizes the idea, runs the right thinking session with the user (brainstorming, office hours, grilling, domain modeling, CEO or eng plan review) when it needs one, writes a decision record, and starts the Archon `shape` workflow, which researches the repo and files a ticket an agent can build alone. Also refreshes existing tickets into the current template ("/idea refresh <ids>"). Use when the user says "/idea", "I have an idea", "new idea", "let's ticket this", "turn this into a ticket", "shape this", "refresh these tickets", or describes a feature, change or fix they want written up. NOT for building a ticket that already exists.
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
- Linear team: `settings.linear_team` in `.archon/packs/pipeline.yaml` on the repo's main
  branch, which Archon reads for every run of the pack; then leave out `--input linear_team`.
  Else the team key the repo's AGENTS.md names, passed as `--input linear_team=<KEY>` on every
  run; else ask the user once.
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
<the people this is for, in the project's own words for its roles, and where>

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
  --input idea=<record path> --json
```

Add `--input linear_team=<KEY>` only when the repo has no `.archon/packs/pipeline.yaml`.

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
  `archon workflow answer --ref <ref> --choose <option-id>`, adding `--text "<their words>"`
  for `other` or for a note on a choice. Write `--text` and its value as two literal arguments;
  never build them from a shell expansion, which zsh passes as one word. Answering the last
  question starts shape again with every decision so far.
- When the run ends: one push and one line: the ticket id and URL (`filed`), the ticket it
  rewrote and where its old description is (`updated`), the existing ticket that covers it
  (`duplicate`), or the draft path (`drafted`). For `unverified`, the ticket was written but
  Linear does not match the draft: the result lists each difference; fix it in Linear or
  start shape again on the same item, and tell the user which. A ticket in <review state> gets its design prompt from
  the design flow (step 8), not from shape. The maintainer makes mockups in Claude Design; never make one here. For `not-ready`, read
  the last review findings in the run's artifacts and tell the user what the reviewer could
  not pass, with your suggestion.
- When a line is a `terminal` design run that ended `published` (any design run in this
  project, including one that shape started by itself, not only runs you started): build or
  update its mockup at once (step 9). When the canvas is ready, send one push: "<milestone>:
  mockup ready to review".
- Keep the watcher while any shape or design run in this project is open, or while a
  shape run you started could still start design; stop it after that.

## 7. Refresh existing tickets

`/idea refresh <ticket ids or a range, e.g. ENG-12..18>` rewrites tickets written before
the current template, in place, with shape's update mode. Refresh just in time: the tickets
about to be built, not a whole backlog, since each run costs one shape run and later tickets
may change before anyone builds them.

1. Read each ticket (`bun ~/.archon/workflows/pipeline/.shared/scripts/linear.ts get <ID>`)
   and its project. Collect the decisions the user has already made that the tickets do not
   record yet (from the conversation, project notes, or by asking once for the whole batch).
2. Write one record per ticket,
   `~/.archon/ideas/<project-key with / as ->/<YYYY-MM-DD>-update-<id lowercase>.md`:

   ```markdown
   # Decision record: Bring <ID> up to the ticket template

   Project: <project key> · Linear team: <KEY> · Date: <YYYY-MM-DD> · Route: update of an existing ticket

   ## Idea
   Rewrite <ID> "<title>" in the current ticket template and writing rules, so an agent can
   build it from the ticket alone. Set update_of to <ID>. Keep its scope and every decision it
   already holds; do not add features. Fix any fact that is wrong on main. Move inline strings
   into Copy, dated decisions into Decisions, and pointers to existing code into Agent notes (what must happen, never how to build it). A question the
   ticket leaves open is a question for the user, not a choice to make silently.

   ## Decisions
   - <YYYY-MM-DD>: <each shared decision for the batch, including which blocked-by links are real>

   ## Out of scope
   - Every other ticket in the batch.
   ```
3. Start shape for each, `--item update-<id lowercase>`, as in step 5. Start at most three at
   once and start the next from the watcher in step 6 when one ends, so the batch does not
   run as one burst.
4. Collect the questions from the whole batch before showing them, number them across
   tickets, and point out where one ticket's answer changes another's. Answer per step 6.
5. When each run ends `updated`, give one line per ticket: what changed and the defaults it
   marked "Confirm in design review". Its old description is in the run's `before.md`.
6. Nothing to start after the batch: each `updated` run starts design by itself (step 8).

## 8. One design prompt per milestone

Design runs by itself. Every shape run that ends `filed` or `updated` starts it on that
ticket's milestone (or its project, when it has none). Its first step is a script with no
model: it stops in seconds when the ticket is not in the review state, when another ticket
of the milestone still has a shape run open or a question, or when the posted prompt is
newer than every ticket. Design is the only step that writes a design prompt, and its
model runs once per milestone, after the last question. So the last ticket of
a milestone to settle is the one that merges.

The merge asks the user only for a rule the tickets leave open between them: behavior,
who may do what, what counts, what is stored or shown. Layout, controls, order and
wording are defaults it lists under Choices to confirm. Answer its questions as in step 6.
The answers go into the tickets first: design starts one shape update run per ticket they
change, with a decision record for each, and the end of the last of those runs starts
design again, which then publishes. The user is reached only for questions, and for the
final link.

It posts the prompt as a document on the Linear project, "Design prompt: <milestone>",
which nothing syncs to GitHub, replaces that document's text on a later run, and removes
any old per-ticket prompt comments. A ticket in no project gets its prompt as a comment. Past the
`max_prompt_words` setting it splits the prompt into parts by screen group. When design
ends `published`, build the mockup (step 9); the user does not paste anything. `waiting`, `current` and `nothing` ends need no word to the user.

To run it by hand, for a milestone whose tickets did not come through shape:

```bash
archon workflow run --workflow design --project <project key> --item design-<milestone slug> \
  --input project="<Linear project>" --input milestone="<milestone name>" --json
```

## 9. Build the mockup

Claude Design is the Design artifact type, and only an interactive session has the artifacts
tools: an Archon node runs headless and cannot make one. So this session builds the canvas,
right after design ends `published`, with no word from the user:

1. Read the posted prompt: the run's `design/design-prompt*.md` artifacts (the Linear
   document holds the same text).
2. Hand the build to one subagent (general-purpose), so the canvas source stays out of this
   session. Its brief: the prompt files' paths; make one canvas from the Design type
   (`guide` with intent design gives its slug) titled "<milestone or ticket>: mockup";
   follow the type's instructions in full, including the design system check (use a
   Design System artifact the repo's design doc matches if one is listed, else the design
   doc's colors and type); one page per screen group, artboards tagged with ticket ids,
   the cast and copy exactly as the prompt gives them, and one note listing the Choices to
   confirm, numbered as in the prompt; check the canvas before reporting; report the
   canvas link and anything it could not draw.
   When the milestone already has a canvas (its scope is in `canvases.json`, below), design
   revised the posted prompt instead of writing a new one, and its `design/changes.md`
   lists each edit. Redraw only the lines marked "Redraw." on that canvas and keep every
   other board, including edits the user asked for there. "Nothing to redraw." means the
   answers changed only the tickets: record the run (step 3) and leave the canvas alone.
3. Record the canvas in `~/.archon/ideas/<project key with / as ->/canvases.json`, keyed by
   the run's `design/gather.json` `scope`: `{"slug", "title", "run": <the design run id>}`.
   A milestone is due for a mockup when its newest published design run is not the run
   recorded here.
4. Give the user the canvas link in chat, with the numbered choices to confirm, and send a
   push (step 6). Never put the link in Linear: not in a ticket, a comment or a project
   document.
5. The user's review is the last step before Todo. Each choice they settle, and each change
   they ask for on the canvas, is a decision: send them to design as answers (`workflow
   answer` on design's ask if one is open, else a design run with `--input-file
   decisions=`), which writes them into the tickets through shape. A canvas change
   alone, with no ticket change, is edited on the canvas by the subagent.
6. When the tickets carry every decision and the user approves the canvas, the milestone
   is groomed: the user moves its tickets to Todo.

When no session was open as design published, nothing builds the mockup until the user
asks. Then `archon workflow runs --json` lists the design runs that ended `published`; read
each one's `design/gather.json` `scope` and compare its run with `canvases.json`.

