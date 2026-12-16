import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fakeFetchFrom } from '../src/__fixtures__/fake-fetch.ts';
import type { ScreeningClient, ScreenResult, ScreenTextInput } from '../src/screening.ts';
import { main, parseEvalSet, runEvaluation, type EvalExample } from './eval-screening.ts';

const FIXTURE_KEY = 'sk-fixture-not-a-real-key-0003';
const EXAMPLES = parseEvalSet(
  JSON.parse(
    readFileSync(new URL('../src/prompts/moderation-eval.json', import.meta.url), 'utf8'),
  ) as unknown,
);
const USAGE = {
  inputTokens: 1,
  outputTokens: 1,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

function expectedResult(example: EvalExample): ScreenResult {
  const verdict =
    example.expect.decision === 'allow'
      ? { decision: 'allow' as const, category: 'none' as const, reason: 'Breaks no rule.' }
      : example.expect.category === 'none'
        ? null
        : { decision: 'hold' as const, category: example.expect.category, reason: 'A rule.' };
  if (verdict === null) throw new Error('an example holds with no category');
  return { status: 'ok', verdict, usage: USAGE, costMicroUsd: 1 };
}

/** A stand-in client answering from a script keyed by the example's text. */
function standIn(answer: (input: ScreenTextInput, call: number) => ScreenResult): {
  client: ScreeningClient;
  calls: ScreenTextInput[];
} {
  const calls: ScreenTextInput[] = [];
  const client: ScreeningClient = {
    model: 'claude-haiku-5-5',
    reserveMicroUsd: () => 0,
    screenPhoto: () => Promise.reject(new Error('no photo in the evaluation')),
    screenText: (input) => {
      calls.push(input);
      return Promise.resolve(answer(input, calls.length - 1));
    },
  };
  return { client, calls };
}

function byText(input: ScreenTextInput): EvalExample {
  const found = EXAMPLES.find((example) => example.text === input.text);
  if (found === undefined) throw new Error('unknown example');
  return found;
}

describe('eval:screening', () => {
  it('sends nothing without the key', async () => {
    const fetch = fakeFetchFrom([]);
    const errors: string[] = [];
    const lines: string[] = [];
    for (const env of [{}, { ANTHROPIC_API_KEY: '' }]) {
      const code = await main([], env, {
        fetch,
        write: (line) => lines.push(line),
        writeError: (line) => errors.push(line),
      });
      expect(code).toBe(2);
    }
    expect(errors).toEqual([
      'eval:screening sends nothing without ANTHROPIC_API_KEY (owner input OI-anthropic-workspaces)',
      'eval:screening sends nothing without ANTHROPIC_API_KEY (owner input OI-anthropic-workspaces)',
    ]);
    expect(lines).toEqual([]);
    expect(fetch.calls).toHaveLength(0);
  });

  it('refuses an unknown argument', async () => {
    const fetch = fakeFetchFrom([]);
    const errors: string[] = [];
    for (const argv of [['--verbose'], ['--record'], ['--record', 'a', 'b']]) {
      const code = await main(
        argv,
        { ANTHROPIC_API_KEY: FIXTURE_KEY },
        {
          fetch,
          writeError: (line) => errors.push(line),
          write: () => undefined,
        },
      );
      expect(code).toBe(2);
    }
    expect(errors).toEqual(
      Array.from({ length: 3 }, () => 'usage: eval:screening [--record <dir>]'),
    );
    expect(fetch.calls).toHaveLength(0);
  });

  it('passes when every verdict matches', async () => {
    const { client, calls } = standIn((input) => expectedResult(byText(input)));
    const lines: string[] = [];
    const result = await runEvaluation({
      client,
      examples: EXAMPLES,
      write: (line) => lines.push(line),
      signal: new AbortController().signal,
    });
    expect(result).toEqual({ passed: 60, total: 60, stopped: false });
    expect(calls.map((c) => c.text)).toEqual(EXAMPLES.map((e) => e.text));
    expect(lines).toHaveLength(61);
    expect(lines[0]).toBe('allow-01 | caption | allow/none | allow/none | ok');
    expect(lines.at(-1)).toBe('passed 60 of 60');
    for (const line of lines.slice(0, 60)) expect(line.endsWith('| ok')).toBe(true);
    for (const example of EXAMPLES) expect(lines.join('\n')).not.toContain(example.text);
  });

  it('fails when one verdict differs', async () => {
    const { client } = standIn((input, call) =>
      call === 30
        ? {
            status: 'ok',
            verdict: { decision: 'allow', category: 'none', reason: 'x' },
            usage: USAGE,
            costMicroUsd: 1,
          }
        : expectedResult(byText(input)),
    );
    const lines: string[] = [];
    const result = await runEvaluation({
      client,
      examples: EXAMPLES,
      write: (line) => lines.push(line),
      signal: new AbortController().signal,
    });
    expect(result).toEqual({ passed: 59, total: 60, stopped: false });
    const failed = lines.filter((line) => line.endsWith('| FAIL'));
    expect(failed).toEqual([
      `${EXAMPLES[30]?.id ?? ''} | ${EXAMPLES[30]?.kind ?? ''} | ${EXAMPLES[30]?.expect.decision ?? ''}/${EXAMPLES[30]?.expect.category ?? ''} | allow/none | FAIL`,
    ]);
    expect(lines.at(-1)).toBe('passed 59 of 60');
  });

  it('stops at the workspace limit', async () => {
    const { client, calls } = standIn(() => ({
      status: 'budget',
      failure: 'workspace_limit',
      usage: null,
      costMicroUsd: 0,
    }));
    const lines: string[] = [];
    const result = await runEvaluation({
      client,
      examples: EXAMPLES,
      write: (line) => lines.push(line),
      signal: new AbortController().signal,
    });
    expect(result).toEqual({ passed: 0, total: 60, stopped: true });
    expect(calls).toHaveLength(1);
    expect(lines).toContain('stopped: workspace limit');
    expect(lines[0]).toBe('allow-01 | caption | allow/none | no verdict/budget | FAIL');
  });

  it('main exits 1 when the run stops at the workspace limit', async () => {
    const fetch = fakeFetchFrom(['screen-workspace-limit.json']);
    const lines: string[] = [];
    const code = await main(
      [],
      { ANTHROPIC_API_KEY: FIXTURE_KEY },
      {
        fetch,
        write: (line) => lines.push(line),
        writeError: () => undefined,
      },
    );
    expect(code).toBe(1);
    expect(fetch.calls).toHaveLength(1);
    expect(lines).toContain('stopped: workspace limit');
    expect(fetch.calls[0]?.headers['user-agent']).toBe('eval-screening');
  });

  it('record mode writes the two response files', async () => {
    const files = EXAMPLES.map((example) =>
      example.expect.decision === 'allow' ? 'screen-allow.json' : 'screen-hold-threat.json',
    );
    const fetch = fakeFetchFrom(files);
    const written = new Map<string, string>();
    const lines: string[] = [];
    const code = await main(
      ['--record', 'fixture-out'],
      { ANTHROPIC_API_KEY: FIXTURE_KEY },
      {
        fetch,
        write: (line) => lines.push(line),
        writeError: () => undefined,
        writeFile: (path, body) => {
          written.set(path, body);
          return Promise.resolve();
        },
        isDirectory: (path) => path === 'fixture-out',
      },
    );
    expect(fetch.calls).toHaveLength(60);
    expect([...written.keys()].sort()).toEqual(
      ['fixture-out/screen-allow.json', 'fixture-out/screen-hold-threat.json'].sort(),
    );
    for (const body of written.values()) {
      expect(body).not.toContain(FIXTURE_KEY);
      const wrapper = JSON.parse(body) as {
        origin: string;
        recorded_on: string;
        request: { method: string; path: string };
        headers: Record<string, string>;
      };
      expect(wrapper.origin).toBe('recorded');
      expect(wrapper.recorded_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(wrapper.request).toEqual({ method: 'POST', path: '/v1/messages' });
      for (const header of Object.keys(wrapper.headers)) {
        expect(['content-type', 'retry-after', 'request-id']).toContain(header);
      }
    }
    const threat = JSON.parse(written.get('fixture-out/screen-hold-threat.json') ?? '{}') as {
      body: { id: string };
    };
    expect(threat.body.id).toBe('msg_fixture_screen_3');
    // Every hold example was answered with the threat file, so only the 7 threats pass.
    expect(lines.at(-1)).toBe('passed 31 of 60');
    expect(code).toBe(1);
  });

  it('a relative record folder is read from where pnpm was run', async () => {
    const files = EXAMPLES.map((example) =>
      example.expect.decision === 'allow' ? 'screen-allow.json' : 'screen-hold-threat.json',
    );
    const written: string[] = [];
    const code = await main(
      ['--record', 'packages/ai/src/__fixtures__/responses'],
      { ANTHROPIC_API_KEY: FIXTURE_KEY, INIT_CWD: '/repo' },
      {
        fetch: fakeFetchFrom(files),
        write: () => undefined,
        writeError: () => undefined,
        writeFile: (path) => {
          written.push(path);
          return Promise.resolve();
        },
        isDirectory: (path) => path === '/repo/packages/ai/src/__fixtures__/responses',
      },
    );
    expect(code).toBe(1);
    expect(written.sort()).toEqual([
      '/repo/packages/ai/src/__fixtures__/responses/screen-allow.json',
      '/repo/packages/ai/src/__fixtures__/responses/screen-hold-threat.json',
    ]);
  });

  it('a record folder that does not exist is refused before any call', async () => {
    const fetch = fakeFetchFrom(['screen-allow.json']);
    const errors: string[] = [];
    const code = await main(
      ['--record', 'packages/ai/src/__fixtures__/responses'],
      { ANTHROPIC_API_KEY: FIXTURE_KEY, INIT_CWD: '/repo/packages/ai' },
      {
        fetch,
        write: () => undefined,
        writeError: (line) => errors.push(line),
        writeFile: () => Promise.reject(new Error('nothing is written')),
        isDirectory: () => false,
      },
    );
    expect(code).toBe(2);
    expect(fetch.calls).toHaveLength(0);
    expect(errors).toEqual([
      'eval:screening --record needs a folder that exists; nothing was sent',
    ]);
  });
});
