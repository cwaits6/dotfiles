// Linear GraphQL client shared by the pipeline pack's scripts and its agents' CLI.
// The key comes from LINEAR_API_KEY, else Proton Pass through a scoped,
// read-only Proton Pass agent (see readSecret), so no key sits in a plain file.
import { readSecret } from "./secrets.ts";

const ENDPOINT = "https://api.linear.app/graphql";

function readKey(): string {
  const fromEnv = process.env.LINEAR_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  return readSecret("linear", "Archon pipeline calls the Linear API");
}

let cachedKey: string | undefined;

export async function gql<T = any>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  cachedKey ??= readKey();
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: cachedKey },
      body: JSON.stringify({ query, variables }),
    });
    const body: any = await res.json().catch(() => ({}));
    const limited =
      res.status === 429 || body?.errors?.some((e: any) => e?.extensions?.code === "RATELIMITED");
    if (limited && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await Bun.sleep(Math.min(Math.max(wait, 1), 120) * 1000);
      continue;
    }
    if (!res.ok || body.errors) {
      const msg = body?.errors?.map((e: any) => e.message).join("; ") || `HTTP ${res.status}`;
      throw new Error(`Linear: ${msg}`);
    }
    return body.data as T;
  }
}

export type TeamInfo = {
  id: string;
  key: string;
  name: string;
  states: { id: string; name: string; type: string }[];
  labels: { id: string; name: string; group: string | null }[];
  projects: { id: string; name: string; state: string }[];
};

export async function team(key: string): Promise<TeamInfo> {
  const d = await gql(
    `query($key: String!) {
      teams(filter: { key: { eq: $key } }, first: 1) { nodes {
        id key name
        states(first: 50) { nodes { id name type } }
        labels(first: 250) { nodes { id name parent { name } } }
        projects(first: 100, filter: { state: { nin: ["completed", "canceled"] } }) { nodes { id name state } }
      } }
      issueLabels(first: 250, filter: { team: { null: true } }) { nodes { id name parent { name } } }
    }`,
    { key },
  );
  const t = d.teams.nodes[0];
  if (!t) throw new Error(`Linear: no team with key ${key}`);
  const label = (l: any) => ({ id: l.id, name: l.name, group: l.parent?.name ?? null });
  return {
    id: t.id,
    key: t.key,
    name: t.name,
    states: t.states.nodes,
    labels: [...t.labels.nodes.map(label), ...d.issueLabels.nodes.map(label)],
    projects: t.projects.nodes,
  };
}

const ISSUE_FIELDS = `
  id identifier title url priority description
  state { name type }
  labels(first: 50) { nodes { name } }
  project { name }
  projectMilestone { name }
  updatedAt
  assignee { name }
  attachments(first: 20) { nodes { title url } }
  relations(first: 50) { nodes { type relatedIssue { identifier title state { name type } } } }
  inverseRelations(first: 50) { nodes { type issue { identifier title state { name type } } } }
`;

function shapeIssue(i: any) {
  const blockedBy = [
    ...i.inverseRelations.nodes.filter((r: any) => r.type === "blocks").map((r: any) => r.issue),
  ];
  const blocks = i.relations.nodes.filter((r: any) => r.type === "blocks").map((r: any) => r.relatedIssue);
  const related = [
    ...i.relations.nodes.filter((r: any) => r.type === "related").map((r: any) => r.relatedIssue),
    ...i.inverseRelations.nodes.filter((r: any) => r.type === "related").map((r: any) => r.issue),
  ];
  const brief = (x: any) => ({ id: x.identifier, title: x.title, state: x.state.name, stateType: x.state.type });
  return {
    id: i.identifier,
    title: i.title,
    url: i.url,
    state: i.state.name,
    stateType: i.state.type,
    priority: i.priority,
    labels: i.labels.nodes.map((l: any) => l.name),
    project: i.project?.name ?? null,
    milestone: i.projectMilestone?.name ?? null,
    updatedAt: i.updatedAt as string,
    assignee: i.assignee?.name ?? null,
    links: i.attachments.nodes,
    blockedBy: blockedBy.map(brief),
    blocks: blocks.map(brief),
    related: related.map(brief),
    description: i.description ?? "",
  };
}

export async function getIssue(identifier: string) {
  const d = await gql(`query($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`, { id: identifier });
  return shapeIssue(d.issue);
}

export async function listIssues(opts: { team: string; state?: string; label?: string; limit?: number }) {
  const filter: any = { team: { key: { eq: opts.team } } };
  if (opts.state) filter.state = { name: { eq: opts.state } };
  if (opts.label) filter.labels = { name: { eq: opts.label } };
  const d = await gql(
    `query($filter: IssueFilter, $first: Int) { issues(filter: $filter, first: $first, orderBy: updatedAt) { nodes { ${ISSUE_FIELDS} } } }`,
    { filter, first: opts.limit ?? 50 },
  );
  return d.issues.nodes.map(shapeIssue);
}

export async function searchIssues(term: string, opts: { team?: string; limit?: number }) {
  const filter = opts.team ? { team: { key: { eq: opts.team } } } : undefined;
  const d = await gql(
    `query($term: String!, $filter: IssueFilter, $first: Int) {
      searchIssues(term: $term, filter: $filter, first: $first, includeArchived: false) {
        nodes { identifier title url state { name type } labels(first: 10) { nodes { name } } }
      }
    }`,
    { term, filter, first: opts.limit ?? 15 },
  );
  return d.searchIssues.nodes.map((i: any) => ({
    id: i.identifier,
    title: i.title,
    url: i.url,
    state: i.state.name,
    stateType: i.state.type,
    labels: i.labels.nodes.map((l: any) => l.name),
  }));
}

export type IssueUpdate = {
  id: string;
  team: string;
  title: string;
  description: string;
  state?: string;
  labels?: string[];
  removeLabels?: string[];
  project?: string | null;
  blockedBy?: string[];
  related?: string[];
};

// Rewrite an existing ticket. Returns its description from before the change.
export async function updateIssue(u: IssueUpdate) {
  const t = await team(u.team);
  const cur = await gql(
    `query($id: String!) { issue(id: $id) { id identifier url description labels(first: 50) { nodes { id name } } } }`,
    { id: u.id },
  );
  const issue = cur.issue;
  const byName = (name: string) => {
    const l = t.labels.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!l) throw new Error(`Linear: unknown label ${name}`);
    return l.id;
  };
  const drop = new Set((u.removeLabels ?? []).map((n) => n.toLowerCase()));
  const keep = issue.labels.nodes.filter((l: any) => !drop.has(l.name.toLowerCase())).map((l: any) => l.id);
  const input: any = {
    title: u.title,
    description: u.description,
    labelIds: [...new Set([...keep, ...(u.labels ?? []).map(byName)])],
  };
  if (u.state) {
    const s = t.states.find((x) => x.name.toLowerCase() === u.state!.toLowerCase());
    if (!s) throw new Error(`Linear: team ${t.key} has no state "${u.state}"`);
    input.stateId = s.id;
  }
  if (u.project) {
    const p = t.projects.find((x) => x.name.toLowerCase() === u.project!.toLowerCase());
    if (!p) throw new Error(`Linear: team ${t.key} has no open project "${u.project}"`);
    input.projectId = p.id;
  }
  await gql(`mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`, {
    id: issue.id,
    input,
  });
  await relateAll(issue.id, u.blockedBy ?? [], u.related ?? []);
  return { id: issue.identifier, url: issue.url, before: issue.description ?? "" };
}

async function relateAll(issueId: string, blockedBy: string[], related: string[]) {
  const relate = async (other: string, type: "blocks" | "related", otherBlocksThis: boolean) => {
    const o = await gql(`query($id: String!) { issue(id: $id) { id } }`, { id: other });
    const rel = otherBlocksThis
      ? { issueId: o.issue.id, relatedIssueId: issueId, type }
      : { issueId, relatedIssueId: o.issue.id, type };
    try {
      await gql(`mutation($input: IssueRelationCreateInput!) { issueRelationCreate(input: $input) { success } }`, {
        input: rel,
      });
    } catch (e) {
      if (!/already exists|duplicate/i.test(String(e))) throw e;
    }
  };
  for (const b of blockedBy) await relate(b, "blocks", true);
  for (const r of related) await relate(r, "related", false);
}

// A new top-level comment stays in Linear. A reply in the thread titled "This comment
// thread is synced to a corresponding GitHub issue" is copied to the GitHub issue, which
// may be public, so this never sets parentId. Tested 2026-12-21.
export async function addComment(identifier: string, body: string) {
  const o = await gql(`query($id: String!) { issue(id: $id) { id } }`, { id: identifier });
  await gql(`mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }`, {
    input: { issueId: o.issue.id, body },
  });
}

export async function listComments(identifier: string) {
  const d = await gql(
    `query($id: String!) { issue(id: $id) { comments(first: 100) { nodes { id body createdAt updatedAt parent { id } } } } }`,
    { id: identifier },
  );
  return d.issue.comments.nodes
    .map((c: any) => ({ id: c.id as string, body: c.body as string, reply: !!c.parent, at: c.createdAt as string, updated: c.updatedAt as string }))
    .sort((x: any, y: any) => x.at.localeCompare(y.at));
}

// Replace the text of the top-level comment that starts with `mark`, or add one. Later
// copies with the same mark are deleted, so a ticket keeps one. Never a reply: see addComment.
export async function upsertMarkedComment(identifier: string, mark: string, body: string) {
  const mine = (await listComments(identifier)).filter((c) => !c.reply && c.body.startsWith(mark));
  if (!mine.length) return addComment(identifier, body);
  await gql(`mutation($id: String!, $input: CommentUpdateInput!) { commentUpdate(id: $id, input: $input) { success } }`, {
    id: mine[0].id,
    input: { body },
  });
  for (const extra of mine.slice(1)) {
    await gql(`mutation($id: String!) { commentDelete(id: $id) { success } }`, { id: extra.id });
  }
}

export async function deleteMarkedComments(identifier: string, mark: string) {
  for (const c of (await listComments(identifier)).filter((c) => !c.reply && c.body.startsWith(mark))) {
    await gql(`mutation($id: String!) { commentDelete(id: $id) { success } }`, { id: c.id });
  }
}

export type NewIssue = {
  team: string;
  title: string;
  description: string;
  state?: string;
  labels?: string[];
  project?: string | null;
  priority?: number;
  assignToMe?: boolean;
  blockedBy?: string[];
  related?: string[];
};

export async function createIssue(n: NewIssue) {
  const t = await team(n.team);
  const input: any = { teamId: t.id, title: n.title, description: n.description };
  if (n.state) {
    const s = t.states.find((x) => x.name.toLowerCase() === n.state!.toLowerCase());
    if (!s) throw new Error(`Linear: team ${t.key} has no state "${n.state}"`);
    input.stateId = s.id;
  }
  if (n.labels?.length) {
    const missing: string[] = [];
    input.labelIds = n.labels.map((name) => {
      const l = t.labels.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!l) missing.push(name);
      return l?.id;
    });
    if (missing.length) throw new Error(`Linear: unknown labels ${missing.join(", ")}`);
  }
  if (n.project) {
    const p = t.projects.find((x) => x.name.toLowerCase() === n.project!.toLowerCase());
    if (!p) throw new Error(`Linear: team ${t.key} has no open project "${n.project}"`);
    input.projectId = p.id;
  }
  if (typeof n.priority === "number") input.priority = n.priority;
  if (n.assignToMe !== false) {
    const me = await gql(`{ viewer { id } }`);
    input.assigneeId = me.viewer.id;
  }
  const d = await gql(
    `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }`,
    { input },
  );
  const issue = d.issueCreate.issue;
  await relateAll(issue.id, n.blockedBy ?? [], n.related ?? []);
  return { id: issue.identifier, url: issue.url };
}

// Tickets in one project, optionally one of its milestones and one state.
export async function issuesInScope(o: { team: string; project: string; milestone?: string; state?: string }) {
  const filter: any = { team: { key: { eq: o.team } }, project: { name: { eq: o.project } } };
  if (o.milestone) filter.projectMilestone = { name: { eq: o.milestone } };
  if (o.state) filter.state = { name: { eqIgnoreCase: o.state } };
  const d = await gql(
    `query($filter: IssueFilter) { issues(filter: $filter, first: 100) { nodes { identifier title url description updatedAt state { name } projectMilestone { name } } } }`,
    { filter },
  );
  return d.issues.nodes.map((i: any) => ({
    id: i.identifier as string,
    title: i.title as string,
    url: i.url as string,
    state: i.state.name as string,
    milestone: (i.projectMilestone?.name ?? null) as string | null,
    updatedAt: i.updatedAt as string,
    description: (i.description ?? "") as string,
  }));
}

// Create a document on a project, or replace the text of the one with this title.
// Project documents stay in Linear; nothing syncs them to a GitHub issue.
export async function projectDocument(project: string, title: string) {
  const p = await gql(
    `query($name: String!) { projects(filter: { name: { eq: $name } }) { nodes { documents { nodes { title url updatedAt } } } } }`,
    { name: project },
  );
  const doc = p.projects.nodes[0]?.documents.nodes.find((d: any) => d.title === title);
  return doc ? { url: doc.url as string, updatedAt: doc.updatedAt as string } : null;
}

// The documents titled `title`, or `title (part N of M)` when a prompt was split, in part
// order, with their text.
export async function projectDocumentParts(project: string, title: string) {
  const p = await gql(
    `query($name: String!) { projects(filter: { name: { eq: $name } }) { nodes { documents { nodes { title url updatedAt content } } } } }`,
    { name: project },
  );
  const docs = (p.projects.nodes[0]?.documents.nodes ?? []) as { title: string; url: string; updatedAt: string; content: string }[];
  const part = (t: string) => (t.startsWith(title) ? Number(t.slice(title.length).match(/^ \(part (\d+) of \d+\)$/)?.[1] ?? 0) : 0);
  return docs.filter((d) => d.title === title || part(d.title) > 0).sort((a, b) => part(a.title) - part(b.title));
}

export async function upsertProjectDocument(project: string, title: string, content: string) {
  const p = await gql(
    `query($name: String!) { projects(filter: { name: { eq: $name } }) { nodes { id documents { nodes { id title url } } } } }`,
    { name: project },
  );
  const proj = p.projects.nodes[0];
  if (!proj) throw new Error(`Linear: no project named "${project}"`);
  const doc = proj.documents.nodes.find((d: any) => d.title === title);
  if (doc) {
    const u = await gql(
      `mutation($id: String!, $input: DocumentUpdateInput!) { documentUpdate(id: $id, input: $input) { document { url } } }`,
      { id: doc.id, input: { content } },
    );
    return { url: u.documentUpdate.document.url as string, updated: true };
  }
  const c = await gql(
    `mutation($input: DocumentCreateInput!) { documentCreate(input: $input) { document { url } } }`,
    { input: { title, content, projectId: proj.id } },
  );
  return { url: c.documentCreate.document.url as string, updated: false };
}
