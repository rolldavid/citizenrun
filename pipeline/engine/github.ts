// The few requests the valve makes to GitHub Actions, with the job's own token. An answer that is
// not understood throws, so that the valve never acts on half of the truth.
import { z } from 'zod';
import type { Run } from './plan.ts';

const PAGE = 100;
/** The most pages of runs that are read; more unfinished runs than that is not a normal day. */
const MAX_PAGES = 5;
const TIMEOUT_MS = 20_000;
/** The run states GitHub has for a run that is not finished. */
const UNFINISHED = ['queued', 'pending', 'waiting', 'requested', 'in_progress'] as const;

export class GitHubError extends Error {
  override readonly name = 'GitHubError';
  readonly status: number | null;

  constructor(what: string, status: number | null) {
    super(`GitHub did not ${what}${status === null ? '' : ` (${String(status)})`}`);
    this.status = status;
  }
}

const WorkflowsSchema = z.looseObject({
  total_count: z.int(),
  workflows: z.array(z.looseObject({ path: z.string(), state: z.string() })),
});
const RunSchema = z.looseObject({
  id: z.int(),
  path: z.string(),
  event: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  created_at: z.string(),
});
const RunsSchema = z.looseObject({ total_count: z.int(), workflow_runs: z.array(RunSchema) });
const JobsSchema = z.looseObject({ jobs: z.array(z.looseObject({ status: z.string() })) });
const DispatchSchema = z.looseObject({ workflow_run_id: z.int().optional() });

export type GitHub = {
  /** GitHub's state of every workflow, by file name. */
  states(): Promise<ReadonlyMap<string, string>>;
  unfinished(): Promise<readonly Run[]>;
  /** The scheduled and dispatched runs of a workflow made since a moment. */
  recent(file: string, since: Date): Promise<readonly Run[]>;
  /** One run; null when it is gone. */
  run(id: number): Promise<Run | null>;
  enable(file: string): Promise<void>;
  disable(file: string): Promise<void>;
  cancel(id: number): Promise<void>;
  /** Starts a workflow on the default branch; the id of its run when GitHub tells it. */
  start(file: string, inputs: Readonly<Record<string, string>>): Promise<number | null>;
};

export type GitHubFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

const fileOf = (path: string): string => (path.split('@')[0] ?? '').split('/').at(-1) ?? '';

export function createGitHub(input: {
  readonly repository: string;
  readonly token: string;
  /** The branch the engine runs from. */
  readonly branch: string;
  readonly fetchImpl?: GitHubFetch;
}): GitHub {
  const send: GitHubFetch = input.fetchImpl ?? globalThis.fetch;
  const base = `https://api.github.com/repos/${input.repository}/actions`;

  async function call(what: string, method: string, path: string, body?: unknown): Promise<string> {
    let response: Awaited<ReturnType<GitHubFetch>>;
    try {
      response = await send(`${base}${path}`, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${input.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new GitHubError(what, null);
    }
    if (!response.ok) {
      throw new GitHubError(what, response.status);
    }
    return response.text();
  }

  async function get<T>(what: string, path: string, schema: z.ZodType<T>): Promise<T> {
    const text = await call(what, 'GET', path);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new GitHubError(what, null);
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new GitHubError(what, null);
    }
    return parsed.data;
  }

  async function runs(what: string, path: string): Promise<z.infer<typeof RunSchema>[]> {
    const all: z.infer<typeof RunSchema>[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const found = await get(
        what,
        `${path}&per_page=${String(PAGE)}&page=${String(page)}`,
        RunsSchema,
      );
      all.push(...found.workflow_runs);
      if (found.workflow_runs.length < PAGE) {
        return all;
      }
    }
    throw new GitHubError(`${what}: too many of them`, null);
  }

  // A run that waits for its group has no job yet. One that is `queued` may have finished jobs
  // behind it and wait for a machine for the next.
  async function begun(run: z.infer<typeof RunSchema>): Promise<boolean> {
    if (run.status === 'in_progress') {
      return true;
    }
    if (run.status !== 'queued') {
      return false;
    }
    const { jobs } = await get(
      'show the jobs of a run',
      `/runs/${String(run.id)}/jobs?per_page=${String(PAGE)}`,
      JobsSchema,
    );
    return jobs.some((job) => job.status === 'in_progress' || job.status === 'completed');
  }

  const toRun = (run: z.infer<typeof RunSchema>, hasBegun: boolean): Run => ({
    id: run.id,
    file: fileOf(run.path),
    event: run.event,
    createdAt: new Date(run.created_at),
    begun: hasBegun,
    conclusion: run.status === 'completed' ? (run.conclusion ?? 'neutral') : null,
  });

  const workflow = (file: string): string => `/workflows/${encodeURIComponent(file)}`;

  return {
    async states() {
      const states = new Map<string, string>();
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const found = await get(
          'list the workflows',
          `/workflows?per_page=${String(PAGE)}&page=${String(page)}`,
          WorkflowsSchema,
        );
        for (const { path, state } of found.workflows) {
          // A file that was deleted and came back has two entries; the live one counts.
          if (state !== 'deleted' || !states.has(fileOf(path))) {
            states.set(fileOf(path), state);
          }
        }
        if (found.workflows.length < PAGE) {
          return states;
        }
      }
      throw new GitHubError('list the workflows: too many of them', null);
    },
    async unfinished() {
      const found = new Map<number, Run>();
      for (const status of UNFINISHED) {
        for (const run of await runs('list the runs', `/runs?status=${status}`)) {
          if (run.status !== 'completed') {
            found.set(run.id, toRun(run, await begun(run)));
          }
        }
      }
      return [...found.values()];
    },
    async recent(file, since) {
      const created = encodeURIComponent(`>=${since.toISOString().slice(0, 19)}Z`);
      const found = await runs(
        'list the runs of a workflow',
        `${workflow(file)}/runs?created=${created}`,
      );
      return found.map((run) => toRun(run, run.status === 'in_progress'));
    },
    async run(id) {
      try {
        const run = await get('show a run', `/runs/${String(id)}`, RunSchema);
        return toRun(run, run.status === 'in_progress');
      } catch (error) {
        if (error instanceof GitHubError && error.status === 404) {
          return null;
        }
        throw error;
      }
    },
    async enable(file) {
      await call(`turn on ${file}`, 'PUT', `${workflow(file)}/enable`);
    },
    async disable(file) {
      await call(`turn off ${file}`, 'PUT', `${workflow(file)}/disable`);
    },
    async cancel(id) {
      try {
        await call('cancel a run', 'POST', `/runs/${String(id)}/cancel`);
      } catch (error) {
        // It finished in the meantime.
        if (!(error instanceof GitHubError && error.status === 409)) {
          throw error;
        }
      }
    },
    async start(file, inputs) {
      const text = await call(`start ${file}`, 'POST', `${workflow(file)}/dispatches`, {
        ref: input.branch,
        inputs,
        return_run_details: true,
      });
      try {
        return DispatchSchema.parse(JSON.parse(text)).workflow_run_id ?? null;
      } catch {
        return null; // GitHub started it and did not say which run it is.
      }
    },
  };
}
