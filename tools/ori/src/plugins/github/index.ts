/**
 * GitHub pull requests as live links (docs/PLUGINS.md, "GitHub example"). Opt-in: list this file in `plugins`. A pull request linked from a
 * todo or link file shows its CI, review and merge state, and a todo is completed when its pull request merges.
 */
import { definePlugin, type LinkDetails, type LinkMark, type LinkRef, type LinkState } from "../../plugin";

const PULL_REQUEST = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:\/(?:files|checks|commits))?\/?(?:[?#].*)?$/;
const FRESH_MS = 60_000;
const REFRESH_MS = 120_000;
const TOKEN_MISS_MS = 300_000;
const GITHUB = "https://api.github.com";

type Checks = "SUCCESS" | "FAILURE" | "PENDING" | null;

interface GraphqlPullRequest {
  title: string;
  state: PullRequest["state"];
  isDraft: boolean;
  updatedAt: string;
  mergeable: string;
  reviewDecision: PullRequest["review"];
  isInMergeQueue: boolean;
  commits: { nodes: Array<{ commit: { statusCheckRollup: { state: string } | null } }> };
}

interface RestPullRequest {
  title: string;
  state: string;
  merged: boolean;
  draft?: boolean;
  updated_at: string;
  mergeable_state: string;
  head: { sha: string };
}

interface PullRequest {
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  draft: boolean;
  updatedAt: string;
  conflicting: boolean;
  queued: boolean;
  review: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  checks: Checks;
}

function parse(uri: string): { owner: string; repo: string; number: string; key: string } | null {
  const found = PULL_REQUEST.exec(uri.trim());
  if (!found) return null;
  const [, owner, repo, number] = found as unknown as [string, string, string, string];
  return { owner, repo, number, key: `${owner}/${repo}#${number}`.toLowerCase() };
}

const canonical = (uri: string): string => {
  const found = PULL_REQUEST.exec(uri.trim());
  return found ? `https://github.com/${found[1]}/${found[2]}/pull/${found[3]}` : uri;
};

const GRAPHQL_FIELDS = `
  title state isDraft updatedAt mergeable reviewDecision isInMergeQueue
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;

function describe(key: string, pr: PullRequest): LinkDetails {
  const url = `https://github.com/${key.replace("#", "/pull/")}`;
  const base = { title: pr.title, subtitle: key, open: url, activityAt: Date.parse(pr.updatedAt), actions: [{ label: "Files", url: `${url}/files` }, { label: "Checks", url: `${url}/checks` }] };
  const badges: NonNullable<LinkDetails["badges"]> = [];
  if (pr.review === "APPROVED") badges.push({ label: "Approved", tone: "good" });
  if (pr.review === "CHANGES_REQUESTED") badges.push({ label: "Changes requested", tone: "warn" });
  if (pr.review === "REVIEW_REQUIRED") badges.push({ label: "Review required", tone: "neutral" });
  if (pr.checks) badges.push({ label: pr.checks === "SUCCESS" ? "CI passing" : pr.checks === "FAILURE" ? "CI failing" : "CI running", tone: pr.checks === "SUCCESS" ? "good" : pr.checks === "FAILURE" ? "bad" : "neutral" });
  if (pr.conflicting) badges.push({ label: "Merge conflicts", tone: "warn" });
  const result = (state: LinkState, stateLabel: string, mark?: LinkMark): LinkDetails => ({ ...base, state, stateLabel, badges, mark });
  if (pr.state === "MERGED") return result("done", "Merged");
  if (pr.state === "CLOSED") return result("closed", "Closed");
  if (pr.queued) return result("watching", "In merge queue", "merge");
  if (pr.draft) return result("working", "Draft");
  if (pr.review === "CHANGES_REQUESTED") return result("attention", "Changes requested");
  if (pr.conflicting) return result("attention", "Merge conflicts");
  if (pr.checks === "FAILURE") return result("failed", "CI failing");
  if (pr.checks === "PENDING") return result("working", "CI running");
  if (pr.review === "REVIEW_REQUIRED") return result("watching", "Awaiting review", "review");
  return result("idle", pr.review === "APPROVED" ? "Approved" : "Open");
}

export default definePlugin({
  id: "github",
  name: "GitHub",
  settings: {
    completeOnMerge: { kind: "toggle", label: "Complete todos when their pull request merges", description: "Completes each open todo linking the pull request and comments that it merged.", default: true },
  },
  setup(ctx) {
    const configured = typeof ctx.options.token === "string" && ctx.options.token ? ctx.options.token : process.env.GITHUB_TOKEN || null;
    let found: { token: string | null; at: number } | null = null;
    const token = async (): Promise<string | null> => {
      if (configured) return configured;
      if (found && (found.token || Date.now() - found.at < TOKEN_MISS_MS)) return found.token;
      const result = await ctx.spawn(["gh", "auth", "token"], { timeoutMs: 10_000 }).catch(() => null);
      found = { token: result?.exitCode === 0 ? result.stdout.trim() || null : null, at: Date.now() };
      return found.token;
    };

    const request = async (path: string, signal: AbortSignal, body?: unknown): Promise<unknown> => {
      const auth = await token();
      const response = await fetch(`${GITHUB}${path}`, {
        method: body ? "POST" : "GET",
        signal,
        headers: { Accept: "application/vnd.github+json", "User-Agent": "ori-github-plugin", ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path.split("?")[0]}`);
      return response.json();
    };

    const fetchGraphql = async (refs: Array<{ ref: LinkRef; owner: string; repo: string; number: string }>, signal: AbortSignal): Promise<Map<string, PullRequest | null>> => {
      const variables: Record<string, string | number> = {};
      refs.forEach(({ owner, repo, number }, index) => Object.assign(variables, { [`o${index}`]: owner, [`r${index}`]: repo, [`n${index}`]: Number(number) }));
      const declarations = refs.map((_, index) => `$o${index}: String!, $r${index}: String!, $n${index}: Int!`).join(", ");
      const aliases = refs.map((_, index) => `p${index}: repository(owner: $o${index}, name: $r${index}) { pullRequest(number: $n${index}) { ${GRAPHQL_FIELDS} } }`).join("\n");
      const answer = (await request("/graphql", signal, { query: `query(${declarations}) { ${aliases} }`, variables })) as { data?: Record<string, { pullRequest: GraphqlPullRequest | null } | null> };
      if (!answer.data) throw new Error("GitHub's GraphQL answer had no data");
      return new Map(refs.map(({ ref }, index) => {
        const pr = answer.data![`p${index}`]?.pullRequest;
        return [ref.key, pr ? {
          title: pr.title,
          state: pr.state,
          draft: pr.isDraft,
          updatedAt: pr.updatedAt,
          conflicting: pr.mergeable === "CONFLICTING",
          queued: pr.isInMergeQueue === true,
          review: pr.reviewDecision,
          checks: rollup(pr.commits.nodes[0]?.commit.statusCheckRollup?.state),
        } : null];
      }));
    };

    const fetchRest = async (refs: Array<{ ref: LinkRef; owner: string; repo: string; number: string }>, signal: AbortSignal): Promise<Map<string, PullRequest | null>> => {
      const results = await Promise.all(refs.map(async ({ ref, owner, repo, number }) => {
        const pr = (await request(`/repos/${owner}/${repo}/pulls/${number}`, signal).catch((error: Error) => (/ 404 /.test(error.message) ? null : Promise.reject(error)))) as RestPullRequest | null;
        if (!pr) return [ref.key, null] as const;
        const runs = (await request(`/repos/${owner}/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`, signal).catch(() => ({ check_runs: [] }))) as { check_runs: Array<{ status: string; conclusion: string | null }> };
        const failing = runs.check_runs.some((run) => ["failure", "timed_out", "cancelled", "action_required"].includes(run.conclusion ?? ""));
        const pending = runs.check_runs.some((run) => run.status !== "completed");
        return [ref.key, {
          title: pr.title,
          state: pr.merged ? "MERGED" : pr.state === "closed" ? "CLOSED" : "OPEN",
          draft: pr.draft === true,
          updatedAt: pr.updated_at,
          conflicting: pr.mergeable_state === "dirty",
          queued: false,
          review: null,
          checks: failing ? "FAILURE" : pending ? "PENDING" : runs.check_runs.length > 0 ? "SUCCESS" : null,
        } satisfies PullRequest] as const;
      }));
      return new Map(results);
    };

    const provider = ctx.links.provide({
      id: "github",
      freshMs: FRESH_MS,
      match: (uri) => {
        const pr = parse(uri);
        return pr ? { key: pr.key } : null;
      },
      canonicalize: canonical,
      fetch: async (refs, signal) => {
        const parsed = refs.flatMap((ref) => {
          const pr = parse(ref.uri);
          return pr ? [{ ref, ...pr }] : [];
        });
        const pulls = (await token()) ? await fetchGraphql(parsed, signal) : await fetchRest(parsed, signal);
        return new Map([...pulls].map(([key, pr]) => [key, pr ? describe(key, pr) : { title: key, subtitle: key, state: "unknown" as const, unavailable: "missing" as const }]));
      },
      search: async (query, signal, limit) => {
        if (!(await token())) return [];
        const q = encodeURIComponent(`is:pr is:open involves:@me ${query}`.trim());
        const { items } = (await request(`/search/issues?q=${q}&per_page=${limit ?? 20}&sort=updated`, signal)) as { items: Array<{ html_url: string; title: string; number: number; repository_url: string; draft?: boolean }> };
        return items.map((item) => ({
          uri: canonical(item.html_url),
          title: item.title,
          subtitle: `${item.repository_url.replace(`${GITHUB}/repos/`, "")}#${item.number}`,
          state: item.draft ? ("working" as const) : ("idle" as const),
        }));
      },
    });

    const linked = async (): Promise<Array<{ path: string; uris: string[] }>> => {
      const { items } = await ctx.ori.query.evaluate({ expression: "type:todo -status:done -status:closed" });
      return items.flatMap((item) => {
        const uris = [item.frontmatter.url, ...(Array.isArray(item.frontmatter.links) ? item.frontmatter.links : [])].flatMap((uri) => (typeof uri === "string" && parse(uri) ? [uri.trim()] : []));
        return uris.length > 0 ? [{ path: item.path, uris }] : [];
      });
    };

    const background = ctx.background.every(REFRESH_MS, async () => {
      const uris = [...new Set((await linked()).flatMap((todo) => todo.uris))];
      if (uris.length > 0) await ctx.links.details(uris, { fresh: true });
    });

    const merged = ctx.events.on("link.changed", async ({ uri, details }) => {
      const pr = parse(uri);
      if (!pr || details.state !== "done" || ctx.runtime !== "service" || (await ctx.settings()).completeOnMerge === false) return;
      for (const todo of await linked()) {
        if (!todo.uris.some((candidate) => parse(candidate)?.key === pr.key)) continue;
        await ctx.ori.todo.complete({ path: todo.path, completed: true });
        await ctx.ori.comments.add({ path: todo.path, body: `Pull request merged: ${details.title}` });
      }
    });

    const checks = ctx.commands.add({
      id: "github.open-checks",
      name: "Open PR checks",
      group: "GitHub",
      when: { selection: "item", provider: "github" },
      run: async ({ selection }) => {
        const item = selection[0]!;
        const uri = [item.linkDetails?.uri, item.link?.uri, item.frontmatter.url, ...(Array.isArray(item.frontmatter.links) ? item.frontmatter.links : [])].find((candidate) => typeof candidate === "string" && parse(candidate));
        return typeof uri === "string" ? [{ kind: "open", url: `${canonical(uri)}/checks` }] : [{ kind: "toast", message: "No pull request on this item", tone: "bad" }];
      },
    });

    return () => [provider, background, merged, checks].forEach((registration) => registration.dispose());
  },
});

function rollup(state: string | undefined): Checks {
  if (!state) return null;
  return state === "SUCCESS" ? "SUCCESS" : state === "FAILURE" || state === "ERROR" ? "FAILURE" : "PENDING";
}
