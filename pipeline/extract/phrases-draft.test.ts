import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AI_MODEL, costMicroUsd, reservationMicroUsd } from '@citizenrun/ai';
import type { AiClient, AiOutcome, AiRequest } from '@citizenrun/ai';
import type { Logger } from '@citizenrun/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { SEED_PHRASES } from '../lib/data-files-phrases.ts';
import {
  PowerPhrasesFileSchema,
  checkPowerPhrases,
  loadIssues,
  loadPowers,
} from '../lib/data-files.ts';
import type { PowerPhrasesRow, PowerRow } from '../lib/data-files.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import type { FakeScript } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { readLedgerObjects, readStopped, writeStopped } from './ledger.ts';
import {
  PHRASES_DRAFT_INSTRUCTIONS,
  PHRASES_DRAFT_KEY,
  PHRASES_DRAFT_MAX_TOKENS,
  PHRASES_DRAFT_OUTPUT_SCHEMA,
  assemblePhrases,
  phraseDraftKey,
  phraseDraftRequest,
  renderPhrasesYaml,
  runPhrasesDraft,
} from './phrases-draft.ts';
import type { PhrasesDraftDeps } from './phrases-draft.ts';

const NOW = new Date('2027-01-15T06:00:00.000Z');
const MONTH = '2027-01';

let powers: readonly PowerRow[];
let issueNames: ReadonlyMap<string, string>;
let dir: string;

beforeAll(async () => {
  const [powerRows, issues] = await Promise.all([loadPowers(), loadIssues()]);
  powers = powerRows;
  issueNames = new Map(issues.map((issue) => [issue.id, issue.name]));
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pipeline-phrases-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function powerAt(index: number): PowerRow {
  const power = powers[index];
  if (power === undefined) {
    throw new Error(`no power ${String(index)}`);
  }
  return power;
}

function seedsOf(powerId: string): readonly string[] {
  return SEED_PHRASES[powerId] ?? [];
}

/** A run context with the fixture environment; `env` adds or removes variables. */
function context(
  bucket: DataBucket,
  opts: { env?: Readonly<Record<string, string | undefined>>; log?: Logger } = {},
): RunContext {
  const log = opts.log ?? captureLogger().log;
  const env = loadEnv(
    {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
      ANTHROPIC_API_KEY: 'fixture-ai-key',
      AI_BUDGET_USD: '42',
      PIPELINE_RUN_ID: 'run-1',
      ...opts.env,
    },
    log,
  );
  return createRunContext({ env, now: NOW, bucket, fetcher: NO_FETCHER, log });
}

/** Ids in the uuid form the ledger needs, counted from 1. */
function counterIds(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  };
}

/** `count` fresh phrases for a power: valid, distinct and unlike any other power's. */
function fresh(powerId: string, count: number, from = 0): string[] {
  return Array.from(
    { length: count },
    (_, i) => `who decides fixture question ${String(from + i)} about ${powerId}`,
  );
}

/** Scripts every power with 27 fresh phrases, then applies `overrides` by power id. */
function scriptAll(fake: FakeAi, overrides: Readonly<Record<string, FakeScript>> = {}): void {
  for (const power of powers) {
    fake.script(
      phraseDraftKey(power.id),
      overrides[power.id] ?? { kind: 'json', value: { phrases: fresh(power.id, 27) } },
    );
  }
}

function deps(ai: AiClient | null, newId = counterIds()): PhrasesDraftDeps {
  return { ai, powers, issueNames, newId };
}

async function draftRows(bucket: DataBucket): Promise<PowerPhrasesRow[]> {
  const bytes = await bucket.getBytes(PHRASES_DRAFT_KEY);
  if (bytes === null) {
    throw new Error('no draft');
  }
  return parseYamlWith(Buffer.from(bytes).toString('utf8'), 'draft', PowerPhrasesFileSchema);
}

/** An AiClient that calls `before(n)` before its n-th message (from 1), then asks the fake. */
function hooked(fake: FakeAi, before: (call: number) => void): AiClient {
  let calls = 0;
  return {
    createMessage(request: AiRequest, opts: { readonly key: string }): Promise<AiOutcome> {
      calls += 1;
      before(calls);
      return fake.createMessage(request, opts);
    },
    createBatch: (items) => fake.createBatch(items),
    retrieveBatch: (id) => fake.retrieveBatch(id),
    batchResults: (id) => fake.batchResults(id),
    listBatches: (opts) => fake.listBatches(opts),
    countTokens: (request, opts) => fake.countTokens(request, opts),
  };
}

/** Records the method and key of every write, in order. */
function recordingBucket(inner: MemoryBucket): { bucket: DataBucket; writes: string[] } {
  const writes: string[] = [];
  const recorded = new Set(['putBytes', 'putJson', 'putStream', 'delete', 'copyFrom']);
  const bucket = new Proxy(inner, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof prop === 'string' && recorded.has(prop) && typeof value === 'function') {
        return (...args: unknown[]) => {
          writes.push(`${prop} ${String(args[0])}`);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return value;
    },
  });
  return { bucket, writes };
}

describe('the draft request', () => {
  it('names each power by phrases_<id>', () => {
    expect(phraseDraftKey('utility-rates')).toBe('phrases_utility-rates');
    expect(phraseDraftKey('utility-rates')).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });

  it('holds the power, its description, its issues, its seeds and the count', () => {
    const power = powers.find((row) => row.id === 'utility-rates');
    if (power === undefined) {
      throw new Error('no utility-rates');
    }
    const req = phraseDraftRequest(power, issueNames);
    expect(req.system).toBe(PHRASES_DRAFT_INSTRUCTIONS);
    expect(req.content).toEqual([
      {
        type: 'text',
        text: [
          'Power: Set electric, gas and water rates for regulated utilities',
          'What it does: Approves or rejects the rates that regulated utilities may charge their customers.',
          'Issues: Power and utility bills, Data centers and AI, Climate',
          'Example questions:',
          '- who sets my electric rates',
          '- who decides my power bill',
          '- who approves utility rate increases',
          'Write 27 new questions.',
        ].join('\n'),
      },
    ]);
    expect(req.maxTokens).toBe(2500);
    expect(req.outputSchema).toEqual({
      type: 'object',
      properties: { phrases: { type: 'array', items: { type: 'string' } } },
      required: ['phrases'],
      additionalProperties: false,
    });
    const text = req.content[0]?.type === 'text' ? req.content[0].text : '';
    expect(req.estimatedPromptTokens).toBe(
      Math.ceil((PHRASES_DRAFT_INSTRUCTIONS.length + text.length) / 2.5),
    );
  });

  it('the instructions are the fixed block, nine lines with no trailing newline', () => {
    const lines = PHRASES_DRAFT_INSTRUCTIONS.split('\n');
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe(
      'You write search questions for a civic app. A person types a question to find which elected office holds a legal power.',
    );
    expect(lines[8]).toBe('Answer with JSON only, in the form {"phrases": ["...", "..."]}.');
    expect(PHRASES_DRAFT_INSTRUCTIONS.endsWith('\n')).toBe(false);
    expect(Object.isFrozen(PHRASES_DRAFT_OUTPUT_SCHEMA)).toBe(true);
  });
});

describe('assemblePhrases and renderPhrasesYaml', () => {
  it('puts the seeds first, skips taken keys and stops at 30', () => {
    const seeds = ['who sets bail', 'who decides sentences', 'who sets bond'];
    const drafted = [
      'Who sets bail',
      'who decides fixture thing',
      'who decides fixture thing',
      'who takes fixture key',
      ...fresh('zz', 40),
    ];
    const taken = new Set(['who takes fixture key']);
    const { phrases, dropped } = assemblePhrases(seeds, drafted, taken);
    expect(phrases.slice(0, 4)).toEqual([...seeds, 'who decides fixture thing']);
    expect(phrases).toHaveLength(30);
    expect(dropped).toBe(drafted.length - 27);
  });

  it('renders the file format and an empty draft as an empty list', () => {
    expect(renderPhrasesYaml([])).toBe('[]\n');
    expect(renderPhrasesYaml([{ power_id: 'zz-power', phrases: ["who runs zz's office"] }])).toBe(
      "- power_id: zz-power\n  phrases:\n    - who runs zz's office\n",
    );
    expect(() => renderPhrasesYaml([{ power_id: 'zz', phrases: ['who: me now'] }])).toThrow(
      RangeError,
    );
  });
});

describe('runPhrasesDraft', () => {
  it('logs ai.skipped and writes nothing without a key', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    scriptAll(fake);
    const { log, lines } = captureLogger();
    const out = join(dir, 'draft.yaml');
    const result = await runPhrasesDraft(
      context(bucket, { env: { ANTHROPIC_API_KEY: undefined }, log }),
      deps(fake),
      { out },
    );
    expect(result).toEqual({ status: 'skipped', reason: 'no_key' });
    expect(bucket.keys()).toEqual([]);
    expect(existsSync(out)).toBe(false);
    expect(lines.filter((line) => line.parsed.event === 'ai.skipped')).toEqual([
      expect.objectContaining({
        parsed: expect.objectContaining({ command: 'phrases-draft', reason: 'no_key' }),
      }),
    ]);
    expect(fake.requests).toEqual([]);
  });

  it('does nothing when the month is stopped', async () => {
    const bucket = createMemoryBucket();
    await writeStopped(bucket, MONTH, 'workspace_limit', NOW);
    const fake = new FakeAi();
    scriptAll(fake);
    const { log, lines } = captureLogger();
    const result = await runPhrasesDraft(context(bucket, { log }), deps(fake), { out: null });
    expect(result).toEqual({ status: 'skipped', reason: 'month_stopped' });
    expect(fake.requests).toEqual([]);
    expect(bucket.keys()).toEqual([bucketKeys.aiLedgerStopped(MONTH)]);
    expect(lines.map((line) => line.parsed)).toContainEqual(
      expect.objectContaining({ event: 'ai.skipped', level: 'warn', reason: 'month_stopped' }),
    );
  });

  it('sends one request per power in powers order', async () => {
    const fake = new FakeAi();
    scriptAll(fake);
    await runPhrasesDraft(context(createMemoryBucket()), deps(fake), { out: null });
    expect(fake.requests).toHaveLength(41);
    expect(fake.requests.map((record) => record.key)).toEqual(
      powers.map((power) => `phrases_${power.id}`),
    );
    fake.requests.forEach((record, index) => {
      const power = powerAt(index);
      expect(record.via).toBe('message');
      expect(record.request.system).toBe(PHRASES_DRAFT_INSTRUCTIONS);
      expect(record.request.maxTokens).toBe(2500);
      const text = record.request.content[0]?.type === 'text' ? record.request.content[0].text : '';
      for (const seed of seedsOf(power.id)) {
        expect(text).toContain(`- ${seed}`);
      }
      expect(text.endsWith('Write 27 new questions.')).toBe(true);
    });
  });

  it('each drafted list starts with the seeds and holds 20 to 40 phrases', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    scriptAll(fake);
    const result = await runPhrasesDraft(context(bucket), deps(fake), { out: null });
    expect(result).toEqual({ status: 'written', drafted: 41, failed: [], stoppedAt: null });
    const rows = await draftRows(bucket);
    expect(rows).toHaveLength(41);
    expect(
      checkPowerPhrases(
        rows,
        powers.map((power) => power.id),
      ),
    ).toEqual([]);
    for (const row of rows) {
      expect(row.phrases).toHaveLength(30);
    }
    expect((await bucket.head(PHRASES_DRAFT_KEY))?.contentType).toBe('application/yaml');
  });

  it("drops a drafted phrase equal to a seed or to an earlier power's phrase", async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    const first = powerAt(0).id;
    const second = powerAt(1).id;
    const firstDrafted = fresh(first, 27);
    const repeatedSeed = `  ${(seedsOf(first)[0] ?? '').toUpperCase()}?`;
    scriptAll(fake, {
      [first]: { kind: 'json', value: { phrases: [repeatedSeed, ...firstDrafted] } },
      [second]: {
        kind: 'json',
        value: { phrases: [firstDrafted[4] ?? '', ...fresh(second, 26)] },
      },
    });
    const { log, lines } = captureLogger();
    await runPhrasesDraft(context(bucket, { log }), deps(fake), { out: null });
    const rows = await draftRows(bucket);
    expect(rows[0]?.phrases).toEqual([...seedsOf(first), ...firstDrafted]);
    expect(rows[1]?.phrases).toEqual([...seedsOf(second), ...fresh(second, 26)]);
    const done = lines.find((line) => line.parsed.event === 'phrases_draft.done');
    expect(done?.parsed.dropped).toBe(2);
  });

  it('drops drafted phrases that break the phrase rules', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    const power = powerAt(2).id;
    const long =
      'who decides one two three four five six seven eight nine ten eleven twelve thirteen';
    expect(long.split(' ')).toHaveLength(15);
    scriptAll(fake, {
      [power]: {
        kind: 'json',
        value: {
          phrases: [
            'who decides',
            `${long} fourteen`,
            'who decides fixture things now!',
            'who decides fixture things later?',
            ...fresh(power, 26),
          ],
        },
      },
    });
    await runPhrasesDraft(context(bucket), deps(fake), { out: null });
    const rows = await draftRows(bucket);
    expect(rows[2]?.phrases).toEqual([
      ...seedsOf(power),
      'who decides fixture things later',
      ...fresh(power, 26),
    ]);
  });

  it('a refusal leaves the power out and reports it', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    const power = powerAt(5).id;
    scriptAll(fake, { [power]: { kind: 'refusal' } });
    const result = await runPhrasesDraft(context(bucket), deps(fake), { out: null });
    expect(result).toEqual({
      status: 'written',
      drafted: 40,
      failed: [{ powerId: power, reason: 'refusal' }],
      stoppedAt: null,
    });
    const rows = await draftRows(bucket);
    expect(rows).toHaveLength(40);
    expect(rows.some((row) => row.power_id === power)).toBe(false);
  });

  it('a max_tokens stop, an other stop, a schema error and a provider error are reported with their reasons', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    fake.failNextCreate('server_error');
    scriptAll(fake, {
      [powerAt(3).id]: { kind: 'max_tokens' },
      [powerAt(4).id]: { kind: 'other_stop', stopReason: 'pause_turn' },
      [powerAt(6).id]: { kind: 'schema_error' },
    });
    const result = await runPhrasesDraft(context(bucket), deps(fake), { out: null });
    expect(result.status).toBe('written');
    if (result.status !== 'written') {
      return;
    }
    expect(result.failed).toEqual([
      { powerId: powerAt(0).id, reason: 'provider_error' },
      { powerId: powerAt(3).id, reason: 'max_tokens' },
      { powerId: powerAt(4).id, reason: 'other_stop' },
      { powerId: powerAt(6).id, reason: 'schema_error' },
    ]);
    expect(result.drafted).toBe(37);
    const rows = await draftRows(bucket);
    // The power after the provider error is still drafted.
    expect(rows[0]?.power_id).toBe(powerAt(1).id);
    // The provider error's reservation is dropped; the three stops are settled from their usage.
    const [object] = await readLedgerObjects(bucket, MONTH);
    const reserves = object?.entries.filter((entry) => entry.kind === 'reserve') ?? [];
    const settles = object?.entries.filter((entry) => entry.kind === 'settle') ?? [];
    expect(reserves).toHaveLength(40);
    expect(settles).toHaveLength(40);
    expect(reserves.some((entry) => entry.custom_id === `phrases_${powerAt(0).id}`)).toBe(false);
  });

  it('fewer than 17 usable phrases fails the power as too_few', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    const short = powerAt(7).id;
    const enough = powerAt(8).id;
    scriptAll(fake, {
      [short]: { kind: 'json', value: { phrases: [...fresh(short, 16), 'who decides'] } },
      [enough]: { kind: 'json', value: { phrases: fresh(enough, 17) } },
    });
    const result = await runPhrasesDraft(context(bucket), deps(fake), { out: null });
    expect(result.status === 'written' ? result.failed : null).toEqual([
      { powerId: short, reason: 'too_few' },
    ]);
    const rows = await draftRows(bucket);
    expect(rows.find((row) => row.power_id === enough)?.phrases).toHaveLength(20);
  });

  it('the workspace limit error writes pipeline-stopped.json and stops', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    scriptAll(fake);
    const ai = hooked(fake, (call) => {
      if (call === 3) {
        fake.failNextCreate('workspace_limit');
      }
    });
    const result = await runPhrasesDraft(context(bucket), deps(ai), { out: null });
    expect(result).toEqual({
      status: 'written',
      drafted: 2,
      failed: [],
      stoppedAt: powerAt(2).id,
    });
    expect((await readStopped(bucket, MONTH))?.reason).toBe('workspace_limit');
    expect(fake.requests).toHaveLength(2);
    expect((await draftRows(bucket)).map((row) => row.power_id)).toEqual([
      powerAt(0).id,
      powerAt(1).id,
    ]);
    const [object] = await readLedgerObjects(bucket, MONTH);
    const reserves = object?.entries.filter((entry) => entry.kind === 'reserve') ?? [];
    expect(reserves.map((entry) => entry.custom_id)).toEqual([
      `phrases_${powerAt(0).id}`,
      `phrases_${powerAt(1).id}`,
    ]);
    expect(object?.entries.filter((entry) => entry.kind === 'settle')).toHaveLength(2);
  });

  it('a refused reservation stops the run with share_exhausted', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    const usage = { outputTokens: 9000 };
    for (const power of powers) {
      fake.script(phraseDraftKey(power.id), {
        kind: 'json',
        value: { phrases: fresh(power.id, 27) },
        usage,
      });
    }
    // Two answered requests leave less than the third reservation of a 0.01 dollar budget.
    const tokens = [0, 1, 2].map(
      (i) => phraseDraftRequest(powerAt(i), issueNames).estimatedPromptTokens,
    );
    const reserve = (t: number) =>
      reservationMicroUsd(AI_MODEL, 'standard', t, PHRASES_DRAFT_MAX_TOKENS);
    const settle = (t: number) =>
      costMicroUsd(AI_MODEL, 'standard', {
        inputTokens: t,
        outputTokens: 9000,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
        cacheReadTokens: 0,
      });
    const [t0 = 0, t1 = 0, t2 = 0] = tokens;
    expect(settle(t0) + reserve(t1)).toBeLessThanOrEqual(10_000);
    expect(settle(t0) + settle(t1) + reserve(t2)).toBeGreaterThan(10_000);
    const result = await runPhrasesDraft(
      context(bucket, { env: { AI_BUDGET_USD: '0.01' } }),
      deps(fake),
      { out: null },
    );
    expect(fake.requests).toHaveLength(2);
    expect((await readStopped(bucket, MONTH))?.reason).toBe('share_exhausted');
    expect(result).toEqual({
      status: 'written',
      drafted: 2,
      failed: [],
      stoppedAt: powerAt(2).id,
    });
  });

  it("every reservation is settled in the run's ledger object at standard prices", async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    scriptAll(fake);
    await runPhrasesDraft(context(bucket), deps(fake), { out: null });
    const objects = await readLedgerObjects(bucket, MONTH);
    expect(objects).toHaveLength(1);
    const [object] = objects;
    expect(object?.workflow).toBe('phrases-draft');
    expect(object?.run_id).toBe('run-1');
    const reserves = object?.entries.filter((entry) => entry.kind === 'reserve') ?? [];
    const settles = object?.entries.filter((entry) => entry.kind === 'settle') ?? [];
    expect(reserves).toHaveLength(41);
    expect(settles).toHaveLength(41);
    reserves.forEach((entry, index) => {
      const record = fake.requests[index];
      if (record === undefined) {
        throw new Error('no request');
      }
      expect(entry.batch_id).toBeNull();
      expect(entry.custom_id).toBe(record.key);
      expect(entry.micro_usd).toBe(
        reservationMicroUsd(AI_MODEL, 'standard', record.request.estimatedPromptTokens, 2500),
      );
      const settled = settles[index];
      expect(settled?.reservation_id).toBe(entry.reservation_id);
      expect(settled?.micro_usd).toBe(
        costMicroUsd(AI_MODEL, 'standard', {
          inputTokens: record.request.estimatedPromptTokens,
          outputTokens: 400,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 0,
          cacheReadTokens: 0,
        }),
      );
    });
  });

  it("the month total is the run's last bucket write, after the draft and the ledger object", async () => {
    const inner = createMemoryBucket();
    const { bucket, writes } = recordingBucket(inner);
    const fake = new FakeAi();
    scriptAll(fake);
    await runPhrasesDraft(context(bucket), deps(fake), { out: null });
    expect(writes).toEqual([
      `putBytes ${PHRASES_DRAFT_KEY}`,
      `putJson ${bucketKeys.aiLedgerRun(MONTH, 'run-1')}`,
      `putJson ${bucketKeys.aiLedgerTotal(MONTH)}`,
    ]);
  });

  it('the draft is the same bytes on two runs with the same responses', async () => {
    const drafts: string[] = [];
    for (let run = 0; run < 2; run += 1) {
      const bucket = createMemoryBucket();
      const fake = new FakeAi();
      scriptAll(fake, { [powerAt(9).id]: { kind: 'refusal' } });
      await runPhrasesDraft(context(bucket), deps(fake), { out: null });
      const bytes = await bucket.getBytes(PHRASES_DRAFT_KEY);
      drafts.push(Buffer.from(bytes ?? new Uint8Array()).toString('utf8'));
    }
    expect(drafts[0]).not.toBe('');
    expect(drafts[1]).toBe(drafts[0]);
  });

  it('out receives the same bytes as the bucket object', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    scriptAll(fake);
    const out = join(dir, 'phrases-draft.yaml');
    await runPhrasesDraft(context(bucket), deps(fake), { out });
    const stored = await bucket.getBytes(PHRASES_DRAFT_KEY);
    expect(await readFile(out)).toEqual(Buffer.from(stored ?? new Uint8Array()));
  });

  it('no log line carries a phrase', async () => {
    const bucket = createMemoryBucket();
    const fake = new FakeAi();
    scriptAll(fake, { [powerAt(1).id]: { kind: 'refusal' } });
    const { log, lines } = captureLogger();
    await runPhrasesDraft(context(bucket, { log }), deps(fake), { out: null });
    const raw = lines.map((line) => line.raw).join('\n');
    expect(raw).toContain('phrases_draft.done');
    for (const power of powers) {
      for (const phrase of [...fresh(power.id, 27), ...seedsOf(power.id)]) {
        expect(raw).not.toContain(phrase);
      }
    }
    const done = lines.find((line) => line.parsed.event === 'phrases_draft.done')?.parsed;
    expect(done).toEqual(
      expect.objectContaining({
        drafted: 40,
        failed: 1,
        failedPowers: [{ powerId: powerAt(1).id, reason: 'refusal' }],
        stoppedAt: null,
      }),
    );
    expect(typeof done?.micro_usd).toBe('number');
  });
});
