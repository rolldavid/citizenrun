// `phrases-draft` (PIPE-data-phrases): one direct request per power, in data/powers.yaml order,
// drafting the plain-language questions of each power. The draft is written to the pipeline's home
// and, with --out, to a file; never to data/power-phrases.yaml. Without ANTHROPIC_API_KEY it logs
// `ai.skipped` and writes nothing (D-562). Logs carry counts and power ids, never a phrase.
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import {
  AI_MODEL,
  LedgerSession,
  ProviderError,
  UsageLimitError,
  costMicroUsd,
  estimateTokens,
  monthState,
  parseJsonOutput,
  reservationMicroUsd,
  shareMicroUsd,
} from '@citizenrun/ai';
import type { AiClient, AiOutcome, AiRequest } from '@citizenrun/ai';
import { newId } from '@citizenrun/shared';
import { z } from 'zod';
import type { Command } from '../cli.ts';
import { EnvError } from '../env.ts';
import type { PipelineEnv } from '../env.ts';
import {
  PHRASES_MIN,
  PHRASES_TARGET,
  SEED_PHRASES,
  normalisePhrase,
  phraseKey,
  phraseProblem,
} from '../lib/data-files-phrases.ts';
import { loadIssues, loadPowers } from '../lib/data-files.ts';
import type { PowerPhrasesRow, PowerRow } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { requireAiBudget, skipWithoutKey } from './commands.ts';
import {
  labelsCapOf,
  ledgerMonth,
  readLedgerObjects,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
} from './ledger.ts';
import { PipelinePoolContext } from './pool-state.ts';

export const PHRASES_DRAFT_KEY = 'pipeline-state/phrases-draft.yaml';
/** As the extraction call (D-282). */
export const PHRASES_DRAFT_MAX_TOKENS = 2500;
/** PHRASES_TARGET minus the three seeds. */
export const PHRASES_DRAFT_WANTED = PHRASES_TARGET - 3;
/** PHRASES_MIN minus the three seeds: fewer fails the power. */
export const PHRASES_DRAFT_MIN_USABLE = PHRASES_MIN - 3;

/** The fixed block of the draft request (model input, not user-facing text). */
export const PHRASES_DRAFT_INSTRUCTIONS = [
  'You write search questions for a civic app. A person types a question to find which elected office holds a legal power.',
  'For the power in the user message, write exactly the number of new questions it asks for.',
  'Each question is one line of 3 to 15 words in plain American English, starting with who, how, what, where, which, can, does or is.',
  'Use lower case except for proper nouns, and end with no question mark or other punctuation.',
  'Name no person, party, candidate, company, organisation, state, county, city or other place; say my state, my county, my city, my town or my neighborhood instead.',
  'Take no side: describe the decision, never what the reader should want.',
  'Ask only about this power, in the everyday words people use for what it decides.',
  'Do not repeat the example questions or each other.',
  'Answer with JSON only, in the form {"phrases": ["...", "..."]}.',
].join('\n');

export const PHRASES_DRAFT_OUTPUT_SCHEMA: Readonly<Record<string, unknown>> = Object.freeze({
  type: 'object',
  properties: { phrases: { type: 'array', items: { type: 'string' } } },
  required: ['phrases'],
  additionalProperties: false,
});

const DraftOutputSchema = z.strictObject({ phrases: z.array(z.string()) });

export type PhraseDraftFailure = {
  powerId: string;
  reason: 'refusal' | 'max_tokens' | 'other_stop' | 'schema_error' | 'provider_error' | 'too_few';
};
export type PhrasesDraftResult =
  | { status: 'skipped'; reason: 'no_key' | 'month_stopped' }
  | {
      status: 'written';
      drafted: number;
      failed: readonly PhraseDraftFailure[];
      stoppedAt: string | null;
    };
export type PhrasesDraftDeps = {
  ai: AiClient | null;
  powers: readonly PowerRow[];
  issueNames: ReadonlyMap<string, string>;
  newId: () => string;
};

function seedsOf(powerId: string): readonly [string, string, string] {
  const seeds = SEED_PHRASES[powerId];
  if (seeds === undefined) {
    throw new Error(`no seed phrases for the power ${powerId}`);
  }
  return seeds;
}

/** The custom id and createMessage key of a power: `phrases_<power id>` (ReserveEntrySchema's pattern allows no colon). */
export function phraseDraftKey(powerId: string): string {
  return `phrases_${powerId}`;
}

export function phraseDraftRequest(
  power: PowerRow,
  issueNames: ReadonlyMap<string, string>,
): AiRequest {
  const issues = power.issues.map((id) => {
    const name = issueNames.get(id);
    if (name === undefined) {
      throw new Error(`no issue ${id} for the power ${power.id}`);
    }
    return name;
  });
  const text = [
    `Power: ${power.name}`,
    `What it does: ${power.description}`,
    `Issues: ${issues.join(', ')}`,
    'Example questions:',
    ...seedsOf(power.id).map((seed) => `- ${seed}`),
    `Write ${String(PHRASES_DRAFT_WANTED)} new questions.`,
  ].join('\n');
  return {
    system: PHRASES_DRAFT_INSTRUCTIONS,
    content: [{ type: 'text', text }],
    maxTokens: PHRASES_DRAFT_MAX_TOKENS,
    outputSchema: PHRASES_DRAFT_OUTPUT_SCHEMA,
    estimatedPromptTokens: estimateTokens(PHRASES_DRAFT_INSTRUCTIONS.length + text.length),
  };
}

/** Seeds first, then the usable drafted phrases in their order, without a key already taken; at most PHRASES_TARGET. */
export function assemblePhrases(
  seeds: readonly string[],
  drafted: readonly string[],
  taken: ReadonlySet<string>,
): { phrases: string[]; dropped: number } {
  const phrases = [...seeds];
  const used = new Set(seeds.map(phraseKey));
  for (const phrase of drafted) {
    if (phrases.length >= PHRASES_TARGET) {
      break;
    }
    const key = phraseKey(phrase);
    if (taken.has(key) || used.has(key)) {
      continue;
    }
    used.add(key);
    phrases.push(phrase);
  }
  return { phrases, dropped: drafted.length - (phrases.length - seeds.length) };
}

/** Deterministic YAML of the rows, in the shape of data/power-phrases.yaml. */
export function renderPhrasesYaml(rows: readonly PowerPhrasesRow[]): string {
  if (rows.length === 0) {
    return '[]\n';
  }
  const lines: string[] = [];
  for (const row of rows) {
    lines.push(`- power_id: ${row.power_id}`, '  phrases:');
    for (const phrase of row.phrases) {
      // The phrase rule keeps every phrase a plain YAML scalar.
      if (phraseProblem(phrase) !== null) {
        throw new RangeError(`a phrase of ${row.power_id} breaks the phrase rule`);
      }
      lines.push(`    - ${phrase}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

const STOP_FAILURES: Readonly<
  Record<Exclude<AiOutcome['kind'], 'end_turn'>, PhraseDraftFailure['reason']>
> = { refusal: 'refusal', max_tokens: 'max_tokens', other_stop: 'other_stop' };

/** One request per power, in data/powers.yaml order; writes PHRASES_DRAFT_KEY and, when out is set, the same bytes to that path. */
export async function runPhrasesDraft(
  ctx: RunContext,
  deps: PhrasesDraftDeps,
  opts: { out: string | null },
): Promise<PhrasesDraftResult> {
  if (skipWithoutKey(ctx, 'phrases-draft')) {
    return { status: 'skipped', reason: 'no_key' };
  }
  const month = ledgerMonth(ctx.now);
  const budget = requireAiBudget(ctx.env);
  const ai = deps.ai;
  if (ai === null) {
    throw new Error('no AI client although the key is set');
  }
  const capMicroUsd = shareMicroUsd(budget);
  const ledgerObjects = await readLedgerObjects(ctx.bucket, month);
  const poolCtx = await PipelinePoolContext.open({
    ctx,
    ai,
    month,
    totalCapMicroUsd: capMicroUsd,
    ledgerObjects,
    workflow: 'phrases-draft',
    runIdPrefix: ctx.runId,
  });
  const startStopped = await poolCtx.checkStoppedOnStart();
  if (startStopped !== null) {
    ctx.log.warn('ai.skipped', { command: 'phrases-draft', reason: 'month_stopped' });
    return { status: 'skipped', reason: 'month_stopped' };
  }
  const session = new LedgerSession({
    runId: ctx.runId,
    workflow: 'phrases-draft',
    now: ctx.now,
    capMicroUsd,
    state: monthState(ledgerObjects),
    labelsCapMicroUsd: null,
    labelsState: monthState(ledgerObjects, 'labels'),
    newId: deps.newId,
  });

  // Every seed of every power is taken from the start: the file holds each key once.
  const taken = new Set<string>(Object.values(SEED_PHRASES).flat().map(phraseKey));
  const rows: PowerPhrasesRow[] = [];
  const failed: PhraseDraftFailure[] = [];
  let stoppedAt: string | null = null;
  let settledMicroUsd = 0;
  let dropped = 0;
  const settle = (reservationId: string, outcome: AiOutcome): void => {
    const microUsd = costMicroUsd(AI_MODEL, 'standard', outcome.usage);
    session.settle(reservationId, { microUsd, usage: outcome.usage });
    settledMicroUsd += microUsd;
  };

  try {
    for (const power of deps.powers) {
      const key = phraseDraftKey(power.id);
      const req = phraseDraftRequest(power, deps.issueNames);
      const microUsd = reservationMicroUsd(
        AI_MODEL,
        'standard',
        req.estimatedPromptTokens,
        PHRASES_DRAFT_MAX_TOKENS,
      );
      let outcome: AiOutcome;
      if (poolCtx.isTwoKeyMode) {
        const result = await poolCtx.submitMessage({
          customId: key,
          microUsd,
          request: req,
          keyName: key,
        });
        if (!result.ok) {
          if (result.kind === 'exhausted') {
            ctx.log.warn('phrases_draft.stopped', { reason: result.reason, powerId: power.id });
            stoppedAt = power.id;
            break;
          }
          failed.push({ powerId: power.id, reason: 'provider_error' });
          continue;
        }
        outcome = result.outcome;
        const actualMicroUsd = costMicroUsd(AI_MODEL, 'standard', outcome.usage);
        await poolCtx.settleMessage({
          reservationId: result.reservationId,
          key: result.key,
          microUsd: actualMicroUsd,
          usage: outcome.usage,
        });
        settledMicroUsd += actualMicroUsd;
      } else {
        // A direct call: the standard rates, not the batch rates.
        const reserved = session.reserve(key, microUsd);
        if (!reserved.ok) {
          await writeStopped(ctx.bucket, month, 'share_exhausted', ctx.now);
          ctx.log.warn('phrases_draft.stopped', { reason: 'share_exhausted', powerId: power.id });
          stoppedAt = power.id;
          break;
        }
        try {
          outcome = await ai.createMessage(req, { key });
        } catch (error) {
          if (error instanceof UsageLimitError) {
            session.drop([reserved.reservationId]);
            // D-283: a normal state.
            await writeStopped(ctx.bucket, month, 'workspace_limit', ctx.now);
            ctx.log.warn('phrases_draft.stopped', {
              reason: 'workspace_limit',
              scope: error.scope,
              powerId: power.id,
            });
            stoppedAt = power.id;
            break;
          }
          if (error instanceof ProviderError) {
            session.drop([reserved.reservationId]);
            failed.push({ powerId: power.id, reason: 'provider_error' });
            continue;
          }
          throw error;
        }
        settle(reserved.reservationId, outcome);
      }
      if (outcome.kind !== 'end_turn') {
        failed.push({ powerId: power.id, reason: STOP_FAILURES[outcome.kind] });
        continue;
      }
      const parsed = parseJsonOutput(outcome, DraftOutputSchema);
      if (!parsed.ok) {
        failed.push({ powerId: power.id, reason: 'schema_error' });
        continue;
      }
      const usable = parsed.value.phrases
        .map(normalisePhrase)
        .filter((phrase) => phraseProblem(phrase) === null);
      const assembled = assemblePhrases(seedsOf(power.id), usable, taken);
      dropped += parsed.value.phrases.length - (assembled.phrases.length - 3);
      if (assembled.phrases.length - 3 < PHRASES_DRAFT_MIN_USABLE) {
        failed.push({ powerId: power.id, reason: 'too_few' });
        continue;
      }
      for (const phrase of assembled.phrases) {
        taken.add(phraseKey(phrase));
      }
      rows.push({ power_id: power.id, phrases: assembled.phrases });
    }

    const body = renderPhrasesYaml(rows);
    await ctx.bucket.putBytes(PHRASES_DRAFT_KEY, Buffer.from(body, 'utf8'), 'application/yaml');
    if (opts.out !== null) {
      writeFileSync(opts.out, body);
    }
  } finally {
    // Whatever happened, what was spent is recorded; the month total is the last bucket write.
    const object = session.toObject();
    if (object !== null) {
      await writeLedgerObject(ctx.bucket, month, object);
    }
    await writeMonthTotal(ctx.bucket, month, ctx.now, labelsCapOf(ctx.env), ctx.log);
  }

  ctx.log.info('phrases_draft.done', {
    drafted: rows.length,
    failed: failed.length,
    failedPowers: failed.map((failure) => ({ powerId: failure.powerId, reason: failure.reason })),
    stoppedAt,
    dropped,
    micro_usd: settledMicroUsd,
  });
  return { status: 'written', drafted: rows.length, failed, stoppedAt };
}

const USAGE = 'phrases-draft [--out <path>]';

function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

/** The `phrases-draft` command for pipeline/cli.ts's COMMANDS. */
export function phrasesDraftCommand(deps: {
  aiFor: (env: PipelineEnv) => AiClient | null;
}): Command {
  return {
    name: 'phrases-draft',
    usage: USAGE,
    needsFetcher: () => false,
    async run(ctx, args) {
      const out = args.flags.get('out');
      const outPath = out === undefined ? null : isAbsolute(out) ? out : resolve(repoRoot(), out);
      if (
        args.states !== null ||
        args.dryRun ||
        [...args.flags.keys()].some((flag) => flag !== 'out') ||
        out === '' ||
        (outPath !== null && !isDirectory(dirname(outPath)))
      ) {
        ctx.log.error('cli.usage', {
          command: 'phrases-draft',
          usage: `pnpm run pipeline ${USAGE}`,
        });
        return 2;
      }
      try {
        if (ctx.env.ANTHROPIC_API_KEY !== null || (ctx.env.ANTHROPIC_API_KEY_2 ?? null) !== null) {
          // The budget is checked before the bucket is read, as every AI command does.
          requireAiBudget(ctx.env);
        }
        const [powers, issues] = await Promise.all([loadPowers(), loadIssues()]);
        await runPhrasesDraft(
          ctx,
          {
            ai: deps.aiFor(ctx.env),
            powers,
            issueNames: new Map(issues.map((issue) => [issue.id, issue.name])),
            newId,
          },
          { out: outPath },
        );
        return 0;
      } catch (error) {
        if (error instanceof EnvError) {
          ctx.log.error('env.invalid', { variables: [...error.variables] });
          return 2;
        }
        ctx.log.error('phrases_draft.failed', {
          errorClass: error instanceof Error ? error.name : 'Error',
        });
        return 1;
      }
    },
  };
}
