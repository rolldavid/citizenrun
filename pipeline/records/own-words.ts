// PIPE-own-words: `own-words [--state <ST>]`, stage `s13-own-words`. Reads each covered person's
// pages (PIPE-own-words steps 1 and 2), queues an `own_words` call for each page text that has no
// `W` findings (step 3; the call is queued here, never sent), grounds the returned quotes strictly
// (step 4), keeps only dated quotes (step 5) and rebuilds the history (step 6; D-585). The queued
// entry carries the page and nothing about the person (INV-72). Logs carry counts only.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { ownWordsFixedBlock } from '@citizenrun/ai';
import type { IssueLine } from '@citizenrun/ai';
import { personQuoteKey } from '@citizenrun/shared/record';
import { bucketKeys } from '../lib/bucket.ts';
import { loadIssues } from '../lib/data-files.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { OwnWordsSourcesEntry, RecordsBodyEntry } from '../lib/data-files-records.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import { StageFailedSchema, StageMetaSchema } from '../lib/runner.ts';
import type { RunContext, StageId, StageMeta, StageResult } from '../lib/runner.ts';
import { checkoutGitSha } from '../bundle/publish.ts';
import { readOwnWordsFindings } from './label-collect.ts';
import {
  labelFindingsKey,
  mergeLabelsQueue,
  orderLabelsQueue,
  ownWordsEntries,
  readLabelQueue,
  writeLabelQueue,
} from './label-queue.ts';
import { emptyGroundDrops, groundOwnWordsCounted } from './own-words-ground.ts';
import type { GroundDrops } from './own-words-ground.ts';
import { rebuildQuoteHistory } from './own-words-history.ts';
import type { LiveQuote } from './own-words-history.ts';
import {
  checkPersonPages,
  emptyPageCounts,
  isPersonPage,
  readPageRecords,
  writePageRecords,
} from './own-words-pages.ts';
import type { PageCounts, PageRecord, PageText } from './own-words-pages.ts';
import { readPeopleFacts } from './own-words-people.ts';
import { ownWordsReport, serializeOwnWordsReport } from './own-words-report.ts';
import {
  ownWordsOutOfScope,
  ownWordsPeople,
  readLegislatorSites,
  readOpenstatesLinks,
} from './own-words-sources.ts';
import type { OwnWordsPerson } from './own-words-sources.ts';
import { appendAll } from '../lib/arrays.ts';

export const OWN_WORDS_STAGE: StageId = 's13-own-words';
export const PERSON_QUOTES_FILE = 'person_quotes';
export const OWN_WORDS_REPORT_FILE = 'report-own-words.json';

/** A scope that no body of `bodies.yaml` has (`records.unknown_scope`). */
export class OwnWordsScopeError extends Error {
  override readonly name = 'OwnWordsScopeError';
  readonly code = 'records.unknown_scope';

  constructor() {
    super('records.unknown_scope');
  }
}

/** The data files a run reads; a test passes its own. */
export type OwnWordsInputs = {
  readonly bodies: readonly RecordsBodyEntry[];
  readonly reviewed: readonly OwnWordsSourcesEntry[];
  readonly issues: readonly IssueLine[];
};

const GZIP_TYPE = 'application/gzip';
const JSON_TYPE = 'application/json';
const QUOTES_OBJECT = `${PERSON_QUOTES_FILE}.ndjson.gz`;
const FILING = /^filing:([A-Z]{2})\|/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

async function repositoryInputs(): Promise<OwnWordsInputs> {
  const files = loadRecordsFiles(repoRoot());
  const issues = await loadIssues(dataDir());
  return {
    bodies: files.bodies ?? [],
    reviewed: files.ownWordsSources ?? [],
    issues: issues.map((issue) => ({ id: issue.id, name: issue.name })),
  };
}

/** The state whose business hours a person's crawl requests keep (D-331); null when none is known. */
function personState(
  scope: string,
  personKey: string,
  legislatorStates: ReadonlyMap<string, string>,
): string | null {
  if (scope !== 'US') return scope;
  return legislatorStates.get(personKey) ?? FILING.exec(personKey)?.[1] ?? null;
}

/**
 * Queues one `own_words` entry for each page text read this run that has no `W` findings, as one
 * read-modify-write of the labels queue. The entry names the page and its text hash only.
 */
async function enqueueOwnWords(
  ctx: RunContext,
  texts: readonly PageText[],
  inputs: OwnWordsInputs,
): Promise<number> {
  const firstBySha = new Map<string, PageText>();
  for (const text of texts) {
    if (!firstBySha.has(text.textSha256)) firstBySha.set(text.textSha256, text);
  }
  const withFindings = new Set<string>();
  const pending: PageText[] = [];
  for (const [sha, text] of firstBySha) {
    if ((await ctx.bucket.head(labelFindingsKey(sha, 'W'))) === null) pending.push(text);
    else withFindings.add(sha);
  }
  if (pending.length === 0) return 0;
  const existing = await readLabelQueue(ctx.bucket);
  const added = ownWordsEntries(
    pending.map((text) => ({
      pageUrl: text.pageUrl,
      textSha256: text.textSha256,
      textChars: text.textChars,
    })),
    ownWordsFixedBlock(inputs.issues).length,
    ctx.now,
  );
  const merged = mergeLabelsQueue(
    existing,
    added,
    (sha, pass) => pass === 'W' && withFindings.has(sha),
    new Set(),
  );
  const bodySort = new Map(inputs.bodies.map((body) => [body.key, body.sort]));
  await writeLabelQueue(ctx.bucket, orderLabelsQueue(merged, bodySort));
  return merged.length - existing.length;
}

/** A page text from `cache/text/`; null when it is not there. */
async function cachedText(ctx: RunContext, textSha256: string): Promise<string | null> {
  const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(textSha256));
  return bytes === null ? null : gunzipSync(bytes).toString('utf8');
}

type QuoteCounts = { grounded: number; undated: number; drops: GroundDrops };

/**
 * The person's live quotes: each page's `W` findings grounded against the page's stored text and
 * added to its record with today as their first-seen date (a quote already on the record keeps
 * its own); then every quote of a dated page. A quote whose page gives no date is not written.
 */
async function liveQuotesOf(
  ctx: RunContext,
  pages: readonly PageRecord[],
  issueIds: ReadonlySet<string>,
  counts: QuoteCounts,
): Promise<LiveQuote[]> {
  const live: LiveQuote[] = [];
  for (const record of pages) {
    if (record.textSha256 !== null) {
      const findings = await readOwnWordsFindings(ctx.bucket, record.textSha256);
      const text = findings?.stop === 'end_turn' ? await cachedText(ctx, record.textSha256) : null;
      if (findings !== null && text !== null) {
        const grounded = groundOwnWordsCounted(text, findings.quotes, issueIds);
        counts.grounded += grounded.quotes.length;
        for (const [reason, n] of Object.entries(grounded.drops)) {
          counts.drops[reason as keyof GroundDrops] += n;
        }
        for (const quote of grounded.quotes) {
          const quoteKey = personQuoteKey({
            personKey: record.personKey,
            issueId: quote.issueId,
            quote: quote.quote,
          });
          if (!record.quotes.some((stored) => stored.quoteKey === quoteKey)) {
            record.quotes.push({
              quoteKey,
              issueId: quote.issueId,
              quote: quote.quote,
              firstSeenOn: ctx.today,
            });
          }
        }
      }
    }
    if (record.pageDate === null) {
      counts.undated += record.quotes.length;
      continue;
    }
    for (const quote of record.quotes) {
      live.push({
        personKey: record.personKey,
        issueId: quote.issueId,
        quote: quote.quote,
        quoteKey: quote.quoteKey,
        sourceKind: record.sourceKind,
        sourceUrl: record.url,
        pageDate: record.pageDate,
        checkedAt: record.checkedAt,
        firstSeenOn: quote.firstSeenOn,
      });
    }
  }
  return live;
}

/** The records of one person's pages in URL order; records no longer the person's are dropped. */
function personPages(person: OwnWordsPerson, records: Map<string, PageRecord>): PageRecord[] {
  const pages: PageRecord[] = [];
  for (const [key, record] of records) {
    if (record.personKey !== person.personKey) continue;
    if (isPersonPage(person, record)) pages.push(record);
    else records.delete(key);
  }
  return pages.sort((a, b) => byteOrder(a.url, b.url));
}

function detail(values: Readonly<Record<string, number>>): string {
  return Object.entries(values)
    .map(([name, n]) => `${name}=${String(n)}`)
    .join('; ');
}

/**
 * Writes the scope's two files through parts, then `_meta.json` last (PIPE-runner semantics);
 * `person_quotes` is listed in `files`. The runner's file-name rule admits no hyphen, so the
 * report is listed by its SHA-256 in the check `own_words_report`.
 */
async function writeOutput(
  ctx: RunContext,
  scope: string,
  startedAt: string,
  quotes: { bytes: Uint8Array; rows: number },
  report: Uint8Array,
  checks: StageResult['checks'],
): Promise<StageResult> {
  const objects = [
    { object: QUOTES_OBJECT, bytes: quotes.bytes, type: GZIP_TYPE },
    { object: OWN_WORDS_REPORT_FILE, bytes: report, type: JSON_TYPE },
  ];
  const partKey = (object: string) =>
    bucketKeys.stagePart(OWN_WORDS_STAGE, scope, object, ctx.runId);
  try {
    for (const file of objects)
      await ctx.bucket.putBytes(partKey(file.object), file.bytes, file.type);
    for (const file of objects) {
      await ctx.bucket.putBytes(
        bucketKeys.stageOut(OWN_WORDS_STAGE, scope, file.object),
        file.bytes,
        file.type,
      );
    }
  } finally {
    await ctx.bucket.delete(objects.map((file) => partKey(file.object)));
  }
  const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  const files = [{ name: PERSON_QUOTES_FILE, rows: quotes.rows, sha256: sha(quotes.bytes) }];
  const allChecks = [
    ...checks,
    { name: 'own_words_report', passed: true, detail: `sha256=${sha(report)}` },
  ];
  const meta: StageMeta = {
    stage: OWN_WORDS_STAGE,
    state: scope,
    run_id: ctx.runId,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    git_sha: checkoutGitSha(),
    files,
    checks: allChecks,
    datasets: {},
  };
  await ctx.bucket.putJson(bucketKeys.stageMeta(OWN_WORDS_STAGE, scope), meta, StageMetaSchema);
  return { files, checks: allChecks, datasets: {} };
}

/**
 * One scope's own-words run: `stage-out/s13-own-words/<scope>/person_quotes.ndjson.gz` and
 * `report-own-words.json`, `_meta.json` last, then the page records. Throws OwnWordsScopeError for
 * a scope no body has and FullBundleMissingError with no published full bundle, before anything
 * is fetched or written. Any other failure writes `_failed-<run id>.json` and keeps the last good
 * output.
 */
export async function runOwnWords(
  ctx: RunContext,
  scope: string, // 'US' or a state code
  given: Partial<OwnWordsInputs> = {},
): Promise<StageResult> {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const inputs: OwnWordsInputs =
    given.bodies !== undefined && given.reviewed !== undefined && given.issues !== undefined
      ? { bodies: given.bodies, reviewed: given.reviewed, issues: given.issues }
      : { ...(await repositoryInputs()), ...given };
  if (!inputs.bodies.some((body) => body.scope === scope)) throw new OwnWordsScopeError();
  const facts = await readPeopleFacts(ctx);
  const base = { stage: OWN_WORDS_STAGE, state: scope, runId: ctx.runId };
  try {
    const legislators =
      scope === 'US'
        ? await readLegislatorSites(ctx)
        : { urls: new Map<string, string>(), states: new Map<string, string>() };
    const openstatesLinks =
      scope === 'US' ? new Map<string, readonly string[]>() : await readOpenstatesLinks(ctx, scope);
    const people = ownWordsPeople(scope, {
      people: facts,
      bodies: inputs.bodies,
      congressUrls: legislators.urls,
      openstatesLinks,
      reviewed: inputs.reviewed,
    });
    const outOfScope = ownWordsOutOfScope(inputs.reviewed, facts, inputs.bodies);
    const records = await readPageRecords(ctx);

    const pages: PageCounts = emptyPageCounts();
    const texts: PageText[] = [];
    for (const person of people) {
      const checked = await checkPersonPages(
        ctx,
        person,
        records,
        personState(scope, person.personKey, legislators.states),
      );
      for (const [name, n] of Object.entries(checked.counts)) {
        pages[name as keyof PageCounts] += n;
      }
      appendAll(texts, checked.texts);
    }
    const queued = await enqueueOwnWords(ctx, texts, inputs);

    const issueIds = new Set(inputs.issues.map((issue) => issue.id));
    const quoteCounts: QuoteCounts = { grounded: 0, undated: 0, drops: emptyGroundDrops() };
    const live: LiveQuote[] = [];
    let statementPages = 0;
    for (const person of people) {
      const ownPages = personPages(person, records);
      statementPages += ownPages.filter((page) => page.sourceKind === 'official_statement').length;
      appendAll(live, await liveQuotesOf(ctx, ownPages, issueIds, quoteCounts));
    }
    const rows = rebuildQuoteHistory(live);
    const current = rows.filter((row) => row.replaced_by_key === null).length;
    const quotes = {
      grounded: quoteCounts.grounded,
      current,
      ...quoteCounts.drops,
      undated: quoteCounts.undated,
    };
    const report = ownWordsReport({
      scope,
      people,
      facts,
      bodies: inputs.bodies,
      quotes: rows,
      counts: { pages, quotes },
      statementPages,
      outOfScope,
    });
    const result = await writeOutput(
      ctx,
      scope,
      startedAt,
      { bytes: encodeNdjsonGz(rows), rows: rows.length },
      serializeOwnWordsReport(report),
      [
        { name: 'own_words_pages', passed: true, detail: detail(pages) },
        {
          name: 'own_words_quotes',
          passed: true,
          detail: detail({
            grounded: quotes.grounded,
            ...quoteCounts.drops,
            undated: quotes.undated,
          }),
        },
      ],
    );
    await writePageRecords(ctx, records);
    ctx.log.info('stage.done', {
      ...base,
      durationMs: Date.now() - started,
      people: people.length,
      ...pages,
      queued,
      grounded: quotes.grounded,
      current,
      undated: quotes.undated,
      fileRows: { [PERSON_QUOTES_FILE]: rows.length },
    });
    return result;
  } catch (error) {
    const errorClass = error instanceof Error ? error.name.slice(0, 100) : 'UnknownError';
    await ctx.bucket.putJson(
      bucketKeys.stageFailed(OWN_WORDS_STAGE, scope, ctx.runId),
      {
        stage: OWN_WORDS_STAGE,
        state: scope,
        run_id: ctx.runId,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        error: errorClass,
        checks: [],
      },
      StageFailedSchema,
    );
    ctx.log.error('stage.failed', { ...base, durationMs: Date.now() - started, errorClass });
    throw error;
  }
}
