import { describe, expect, it } from 'vitest';
import { GitHubError, createGitHub } from './github.ts';
import type { GitHubFetch } from './github.ts';

type Call = { method: string; path: string; body: unknown };

function fake(answers: Record<string, unknown>, status = 200) {
  const calls: Call[] = [];
  const fetchImpl: GitHubFetch = (url, init) => {
    const path = url.replace('https://api.github.com/repos/a/b/actions', '');
    calls.push({
      method: init.method,
      path,
      body: init.body === undefined ? undefined : (JSON.parse(init.body) as unknown),
    });
    const found = Object.entries(answers).find(([start]) => path.startsWith(start));
    return Promise.resolve({
      ok: status < 300,
      status,
      text: () => Promise.resolve(found === undefined ? '' : JSON.stringify(found[1])),
    });
  };
  return {
    calls,
    github: createGitHub({ repository: 'a/b', token: 't', branch: 'main', fetchImpl }),
  };
}

const run = (id: number, status: string, conclusion: string | null = null) => ({
  id,
  path: '.github/workflows/pipeline-base.yml@refs/heads/main',
  event: 'schedule',
  status,
  conclusion,
  created_at: '2026-12-30T06:00:00Z',
});

describe('GitHub as the valve asks it', () => {
  it('lists the state of every workflow by its file, and a live file before a deleted one', async () => {
    const { github } = fake({
      '/workflows': {
        total_count: 3,
        workflows: [
          { path: '.github/workflows/a.yml', state: 'active' },
          { path: '.github/workflows/a.yml', state: 'deleted' },
          { path: '.github/workflows/b.yml', state: 'disabled_manually' },
        ],
      },
    });
    expect([...(await github.states())]).toEqual([
      ['a.yml', 'active'],
      ['b.yml', 'disabled_manually'],
    ]);
  });

  it('starts a workflow and tells the number of its run', async () => {
    const { github, calls } = fake({ '/workflows/a.yml/dispatches': { workflow_run_id: 7 } });
    expect(await github.start('a.yml', { catch_up: '0 6 * * *' })).toBe(7);
    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/workflows/a.yml/dispatches',
        body: { ref: 'main', inputs: { catch_up: '0 6 * * *' }, return_run_details: true },
      },
    ]);
  });

  it('knows a run that only waits from one whose first job is behind it', async () => {
    const { github } = fake({
      '/runs/1/jobs': { jobs: [{ status: 'completed' }, { status: 'queued' }] },
      '/runs/2/jobs': { jobs: [{ status: 'queued' }] },
      '/runs?status=queued': {
        total_count: 2,
        workflow_runs: [run(1, 'queued'), run(2, 'queued')],
      },
      '/runs?status=': { total_count: 0, workflow_runs: [] },
      '/runs/3': run(3, 'completed', 'success'),
    });
    expect((await github.unfinished()).map(({ id, begun }) => [id, begun])).toEqual([
      [1, true],
      [2, false],
    ]);
    expect(await github.run(3)).toMatchObject({
      file: 'pipeline-base.yml',
      conclusion: 'success',
    });
  });

  it('looks for finished jobs whatever GitHub calls a run that waits', async () => {
    for (const status of ['pending', 'waiting', 'requested']) {
      const { github } = fake({
        '/runs/1/jobs': { jobs: [{ status: 'completed' }, { status: 'waiting' }] },
        '/runs/2/jobs': { jobs: [] },
        [`/runs?status=${status}`]: {
          total_count: 2,
          workflow_runs: [run(1, status), run(2, status)],
        },
        '/runs?status=': { total_count: 0, workflow_runs: [] },
      });
      expect((await github.unfinished()).map(({ id, begun }) => [id, begun])).toEqual([
        [1, true],
        [2, false],
      ]);
    }
  });

  it('says what failed and with which answer, and refuses an answer it does not understand', async () => {
    await expect(fake({}, 403).github.disable('a.yml')).rejects.toThrow(GitHubError);
    await expect(fake({}, 403).github.states()).rejects.toThrow(GitHubError);
    await expect(fake({ '/workflows': { hello: 1 } }).github.states()).rejects.toThrow(GitHubError);
  });
});
