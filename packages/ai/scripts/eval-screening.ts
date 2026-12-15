/**
 * Sends the 60 labelled examples through the screening client and prints expected against actual
 * verdicts (D-288). It calls the provider and spends money, so it runs only by hand with the
 * screening key in the operator's shell; without the key it sends nothing and exits 2.
 *
 *   ANTHROPIC_API_KEY=<key> pnpm --filter @citizenrun/ai run eval:screening [--record <dir>]
 *
 * A relative `--record` folder is read from the folder pnpm was run in (INIT_CWD), not from the
 * package folder pnpm runs the script in, and it must exist before the first paid call.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { writeFile as fsWriteFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  createScreeningClient,
  SCREEN_CATEGORIES,
  SCREEN_KINDS,
  type ScreeningClient,
  type ScreenKind,
} from '../src/screening.ts';
import { invokedFrom, recorderApiKey } from './env.ts';

const EVAL_SET = new URL('../src/prompts/moderation-eval.json', import.meta.url);
const NO_KEY_LINE =
  'eval:screening sends nothing without ANTHROPIC_API_KEY (owner input OI-anthropic-workspaces)';
const USAGE_LINE = 'usage: eval:screening [--record <dir>]';
const NO_FOLDER_LINE = 'eval:screening --record needs a folder that exists; nothing was sent';
/** The recorder keeps only these response headers. */
const KEPT_HEADERS: ReadonlySet<string> = new Set(['content-type', 'retry-after', 'request-id']);

const EvalExampleSchema = z
  .object({
    id: z.string().regex(/^(allow|hold)-\d{2}$/),
    kind: z.enum(SCREEN_KINDS),
    text: z.string().min(1).max(500),
    parentCaption: z.string().min(1).max(500).nullable(),
    expect: z
      .object({ decision: z.enum(['allow', 'hold']), category: z.enum(SCREEN_CATEGORIES) })
      .strict()
      .refine((e) => (e.decision === 'allow') === (e.category === 'none'), {
        message: 'category is none exactly when the decision is allow',
      }),
  })
  .strict();

const EvalSetSchema = z
  .object({ version: z.literal(1), examples: z.array(EvalExampleSchema).max(200) })
  .strict();

export type EvalExample = {
  readonly id: string;
  readonly kind: ScreenKind;
  readonly text: string;
  readonly parentCaption: string | null;
  readonly expect: {
    readonly decision: 'allow' | 'hold';
    readonly category: (typeof SCREEN_CATEGORIES)[number];
  };
};

/** The examples of the evaluation set; throws when the file does not match its shape. */
export function parseEvalSet(json: unknown): EvalExample[] {
  return EvalSetSchema.parse(json).examples;
}

/** One call per example, in order; a workspace-limit answer stops the run. */
export async function runEvaluation(options: {
  client: ScreeningClient;
  examples: readonly EvalExample[];
  write(line: string): void;
  signal: AbortSignal;
}): Promise<{ passed: number; total: number; stopped: boolean }> {
  const { client, examples, signal } = options;
  let passed = 0;
  let stopped = false;
  for (const example of examples) {
    const result = await client.screenText(
      { kind: example.kind, text: example.text, parentCaption: example.parentCaption },
      { signal },
    );
    const expected = `${example.expect.decision}/${example.expect.category}`;
    const actual =
      result.status === 'ok'
        ? `${result.verdict.decision}/${result.verdict.category}`
        : `no verdict/${result.status}`;
    const ok = actual === expected;
    if (ok) passed += 1;
    options.write(
      `${example.id} | ${example.kind} | ${expected} | ${actual} | ${ok ? 'ok' : 'FAIL'}`,
    );
    if (result.status === 'budget') {
      stopped = true;
      options.write('stopped: workspace limit');
      break;
    }
  }
  options.write(`passed ${String(passed)} of ${String(examples.length)}`);
  return { passed, total: examples.length, stopped };
}

type Exchange = {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly text: string;
};

/** A fetch that copies each response body; the request, and so the key, is never kept. */
function recordingFetch(
  base: typeof globalThis.fetch,
  exchanges: Exchange[],
): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await base(input, init);
    const request = input instanceof Request ? input : null;
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const headers: Record<string, string> = {};
    response.headers.forEach((value, name) => {
      if (KEPT_HEADERS.has(name.toLowerCase())) headers[name.toLowerCase()] = value;
    });
    exchanges.push({
      method: (init?.method ?? request?.method ?? 'GET').toUpperCase(),
      path: url.pathname,
      status: response.status,
      headers,
      text: await response.clone().text(),
    });
    return response;
  };
}

/** Wraps a client so each example's last exchange can be found by its id. */
function trackingClient(
  client: ScreeningClient,
  exchanges: readonly Exchange[],
  byText: Map<string, Exchange>,
): ScreeningClient {
  return {
    model: client.model,
    reserveMicroUsd: (input) => client.reserveMicroUsd(input),
    screenPhoto: (input, opts) => client.screenPhoto(input, opts),
    async screenText(input, opts) {
      const before = exchanges.length;
      const result = await client.screenText(input, opts);
      const last = exchanges.length > before ? exchanges.at(-1) : undefined;
      if (last !== undefined && !byText.has(input.text)) byText.set(input.text, last);
      return result;
    },
  };
}

function wrapperOf(exchange: Exchange, recordedOn: string): string {
  const wrapper = {
    origin: 'recorded',
    recorded_on: recordedOn,
    request: { method: exchange.method, path: exchange.path },
    status: exchange.status,
    headers: exchange.headers,
    body: JSON.parse(exchange.text) as unknown,
  };
  return `${JSON.stringify(wrapper, null, 2)}\n`;
}

function parseArgs(argv: readonly string[]): { recordDir: string | null } | null {
  if (argv.length === 0) return { recordDir: null };
  const [flag, dir] = argv;
  if (argv.length === 2 && flag === '--record' && dir !== undefined && dir !== '') {
    return { recordDir: dir };
  }
  return null;
}

/** The command: 0 when every verdict matches, 1 otherwise, 2 without the key or on bad arguments. */
export async function main(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  deps?: {
    fetch?: typeof globalThis.fetch;
    write?: (line: string) => void;
    writeError?: (line: string) => void;
    writeFile?: (path: string, body: string) => Promise<void>;
    isDirectory?: (path: string) => boolean;
  },
): Promise<number> {
  const write = deps?.write ?? ((line: string) => void process.stdout.write(`${line}\n`));
  const writeError = deps?.writeError ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const writeFile = deps?.writeFile ?? ((path: string, body: string) => fsWriteFile(path, body));
  const isDirectory = deps?.isDirectory ?? isFolder;

  const args = parseArgs(argv);
  if (args === null) {
    writeError(USAGE_LINE);
    return 2;
  }
  const apiKey = env.ANTHROPIC_API_KEY;
  if (apiKey === undefined || apiKey === '') {
    writeError(NO_KEY_LINE);
    return 2;
  }
  const initCwd = env.INIT_CWD;
  const recordDir =
    args.recordDir === null || initCwd === undefined || initCwd === ''
      ? args.recordDir
      : resolve(initCwd, args.recordDir);
  if (recordDir !== null && !isDirectory(recordDir)) {
    writeError(NO_FOLDER_LINE);
    return 2;
  }

  const examples = parseEvalSet(JSON.parse(readFileSync(EVAL_SET, 'utf8')) as unknown);
  const exchanges: Exchange[] = [];
  const baseFetch = deps?.fetch ?? globalThis.fetch;
  const fetch = recordDir === null ? baseFetch : recordingFetch(baseFetch, exchanges);
  const byText = new Map<string, Exchange>();
  const screening = createScreeningClient({ apiKey, userAgent: 'eval-screening', fetch });
  const client = recordDir === null ? screening : trackingClient(screening, exchanges, byText);

  const { passed, total, stopped } = await runEvaluation({
    client,
    examples,
    write,
    signal: new AbortController().signal,
  });

  if (recordDir !== null) {
    const recordedOn = new Date().toISOString().slice(0, 10);
    const targets: readonly (readonly [string, EvalExample | undefined])[] = [
      ['screen-allow.json', examples.find((e) => e.expect.decision === 'allow')],
      ['screen-hold-threat.json', examples.find((e) => e.expect.category === 'threat')],
    ];
    for (const [name, example] of targets) {
      const exchange = example === undefined ? undefined : byText.get(example.text);
      if (exchange !== undefined) {
        await writeFile(join(recordDir, name), wrapperOf(exchange, recordedOn));
      }
    }
  }
  return !stopped && passed === total ? 0 : 1;
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isEntry(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(resolve(entry)) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) {
  process.exitCode = await main(process.argv.slice(2), {
    ANTHROPIC_API_KEY: recorderApiKey() ?? undefined,
    INIT_CWD: invokedFrom(),
  });
}
