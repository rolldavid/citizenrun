// Executive orders by the two passes (PIPE-ai-label 5.3 and 5.4 for an executive document, R2),
// 287(g) agreements by the published rule, and bill actions through their measure's labels; the
// passes run on FakeAi with the scripted order answers.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LABEL_RULES_V1, toMessageParams, AI_MODEL } from '@citizenrun/ai';
import { BExecutiveActionSchema } from '@citizenrun/shared';
import type { BExecutiveAction } from '@citizenrun/shared';
import type { BMeasureLabel } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { storeText } from '../crawlers/text-store.ts';
import { LabelManifestSchema, labelItemSubject, labelSubjectOf } from '../extract/manifest.ts';
import type { LabelManifestItem } from '../extract/manifest.ts';
import { FIXTURE_NOW } from '../extract/queue.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadExecutiveActionIssues } from '../lib/data-files.ts';
import type { ExecutiveActionIssuesFile } from '../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import type { FakeScript } from '../testing/fakes/ai.ts';
import {
  ORDER_BOTH_AGREE,
  ORDER_FIXTURE_FAMILY,
  ORDER_FIXTURE_ISSUE,
  ORDER_FIXTURE_OTHER_FAMILY,
  ORDER_FIXTURE_QUOTE,
  ORDER_FIXTURE_TEXT,
  ORDER_FIXTURE_TITLE,
  ORDER_PASS_B_OTHER_DIRECTION,
  ORDER_PASS_B_OTHER_FAMILY,
  ORDER_TITLE_ONLY,
  orderPassA,
} from '../testing/fakes/executive-orders.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  assembleExecutiveLabels,
  capDocumentText,
  documentAnswerText,
  executiveDocumentEntries,
  executiveDocumentInput,
  executiveDocumentRequest,
  fetchExecutiveTexts,
  measureLinkedIssues,
  ruleLabels,
} from './executive-labels.ts';
import type { ExecutiveText } from './executive-labels.ts';
import { LabelFindingsFileSchema, collectLabelItem } from './label-collect.ts';
import type { ExecutiveCollected, LabelFindingsFile } from './label-collect.ts';
import { labelContext } from './label-queue.fixtures.ts';
import type { LabelQueueEntry } from './label-queue-entry.ts';
import { customIdForLabel } from './label-queue.ts';
import { LABEL_TOKEN_LIMIT } from './versions.ts';

const FIXED_BLOCK = `${LABEL_RULES_V1}\n\nFixture rubric block.`;
const VOCABULARY = {
  issues: [ORDER_FIXTURE_ISSUE],
  families: [ORDER_FIXTURE_FAMILY, ORDER_FIXTURE_OTHER_FAMILY],
  countries: [],
};
const RUBRIC_VERSIONS = {
  [ORDER_FIXTURE_FAMILY]: '2026.1',
  [ORDER_FIXTURE_OTHER_FAMILY]: '2026.1',
};
const CHECKED_AT = '2026-12-01T12:00:00.000Z';
const ORDER_KEY = 'exec:US:executive_order:14999';
const RAW_URL =
  'https://www.federalregister.gov/documents/full_text/text/2026/01/02/2026-00001.txt';

function action(overrides: Partial<BExecutiveAction> = {}): BExecutiveAction {
  return BExecutiveActionSchema.parse({
    key: ORDER_KEY,
    kind: 'executive_order',
    scope: 'US',
    office_key: 'president',
    person_key: 'fixture-person-key',
    holder_basis: 'term_dates',
    holder_conflict: false,
    measure_key: null,
    identifier: 'E.O. 14999',
    title: ORDER_FIXTURE_TITLE,
    action_date: '2026-01-02',
    action_text: 'Executive Order 14999',
    number: '14999',
    agreement_model: null,
    source_url: 'https://www.federalregister.gov/documents/2026/01/02/2026-00001/fixture',
    document_url: RAW_URL,
    checked_at: CHECKED_AT,
    ...overrides,
  });
}

const AGREEMENT = action({
  key: 'exec:WA:agreement_287g:fixture-county-sheriff@2026-03-01',
  kind: 'agreement_287g',
  scope: 'WA',
  office_key: 'fixture-county-sheriff',
  identifier: null,
  title: 'Fixture 287(g) agreement',
  action_date: '2026-03-01',
  action_text: 'Jail enforcement model',
  number: null,
  agreement_model: 'jail_enforcement',
  source_url: 'https://fixture.example.test/287g',
  document_url: null,
});

const SIGNED = action({
  key: 'exec:US:bill_signed:congress:119:hr:9001',
  kind: 'bill_signed',
  measure_key: 'congress:119:hr:9001',
  identifier: 'H.R. 9001',
  title: 'Fixture Act',
  action_text: 'Signed by President.',
  number: null,
  document_url: null,
});

function textOf(sha: string, chars = Array.from(ORDER_FIXTURE_TEXT).length): ExecutiveText {
  return { url: RAW_URL, sha256: sha, chars, basis: 'text' };
}

function manifestItem(entry: LabelQueueEntry): LabelManifestItem {
  const manifest = LabelManifestSchema.parse({
    run_id: 'run-1-labels',
    created_at: CHECKED_AT,
    purpose: 'labels',
    model: AI_MODEL,
    prompt_versions: { label: 'label-v2', screen: 'screen-v1' },
    cache: false,
    vocabulary: { ...VOCABULARY, rubric_versions: RUBRIC_VERSIONS },
    batch_id: 'msgbatch_fixture_1',
    items: [
      {
        custom_id: customIdForLabel(entry),
        kind: entry.kind,
        text_sha256: entry.text_sha256,
        version_key: entry.version_key,
        body: entry.body,
        items: null,
        attempt: entry.attempt,
        basis: 'whole',
        entry,
        reserved_micro_usd: 1,
        family_versions: RUBRIC_VERSIONS,
        subject: 'executive_document',
      },
    ],
  });
  const [item] = manifest.items;
  if (item === undefined) throw new Error('expected an item');
  return item;
}

/** Runs one pass of the order on FakeAi and collects it; returns what collect gave. */
async function pass(
  bucket: DataBucket,
  entry: LabelQueueEntry,
  script: FakeScript,
): Promise<{ executive: ExecutiveCollected | null; requeue: readonly LabelQueueEntry[] }> {
  const ai = new FakeAi({ now: () => FIXTURE_NOW });
  const input = executiveDocumentInput(action(), ORDER_FIXTURE_TEXT, 'text');
  const { request } = executiveDocumentRequest(entry, input, FIXED_BLOCK, VOCABULARY, {
    maxTokens: 2500,
    cache: false,
  });
  const customId = customIdForLabel(entry);
  ai.script(customId, script);
  const { batchId } = await ai.createBatch([{ customId, request }]);
  ai.endBatch(batchId);
  const item = manifestItem(entry);
  const manifest = LabelManifestSchema.parse({
    run_id: 'run-1-labels',
    created_at: CHECKED_AT,
    purpose: 'labels',
    model: AI_MODEL,
    prompt_versions: { label: 'label-v2', screen: 'screen-v1' },
    cache: false,
    vocabulary: { ...VOCABULARY, rubric_versions: RUBRIC_VERSIONS },
    batch_id: batchId,
    items: [item],
  });
  let out: { executive: ExecutiveCollected | null; requeue: readonly LabelQueueEntry[] } | null =
    null;
  for await (const result of ai.batchResults(batchId)) {
    const collected = await collectLabelItem(labelContext(bucket), manifest, item, result);
    out = { executive: collected.executive, requeue: collected.requeue };
  }
  if (out === null) throw new Error('expected one result');
  return out;
}

/** Both passes of the fixture order: pass A, then pass B when collect queued it. */
async function order(scripts: { passA: FakeScript; passB?: FakeScript }) {
  const bucket = createMemoryBucket();
  const sha = await storeText(bucket, ORDER_FIXTURE_TEXT);
  const [entry] = executiveDocumentEntries(
    [action()],
    new Map([[ORDER_KEY, textOf(sha)]]),
    FIXED_BLOCK.length,
    FIXTURE_NOW,
  );
  if (entry === undefined) throw new Error('expected the order entry');
  const a = await pass(bucket, entry, scripts.passA);
  const passB = a.requeue.find((queued) => queued.kind === 'label_b');
  const b =
    passB === undefined || scripts.passB === undefined
      ? null
      : await pass(bucket, passB, scripts.passB);
  const findingsA = await bucket.getJson(
    bucketKeys.labelFindings(sha, 'LA'),
    LabelFindingsFileSchema,
  );
  return { bucket, sha, a, b, passB, findingsA };
}

describe('executive orders by the two passes', () => {
  it('both passes agree: a two_pass label with family and quote and no direction', async () => {
    const { a, b, passB, findingsA } = await order(ORDER_BOTH_AGREE);
    expect(a.executive).toEqual({ actionKey: ORDER_KEY, awaitingPassB: true, labels: [] });
    expect(passB).toMatchObject({ kind: 'label_b', body: null, version_key: ORDER_KEY });
    const labels = b?.executive?.labels ?? [];
    expect(labels).toEqual([
      {
        source_key: `${ORDER_KEY}|${ORDER_FIXTURE_ISSUE}|${ORDER_FIXTURE_FAMILY}`,
        action_key: ORDER_KEY,
        issue_id: ORDER_FIXTURE_ISSUE,
        family_id: ORDER_FIXTURE_FAMILY,
        quote: ORDER_FIXTURE_QUOTE,
        quote_source: 'text',
        method: 'two_pass',
        rule_basis: null,
        rubric_version: '2026.1',
        model: AI_MODEL,
        checked_at: FIXTURE_NOW.toISOString(),
      },
    ]);
    // R2: the direction stays in the findings and never in a label.
    expect(findingsA?.labels[0]?.yes_means).toBe('advances');
    expect(JSON.stringify(labels)).not.toMatch(/yes_means|direction|advances|reverses/);
  });

  it('pass B confirms issue and family but not direction: still two_pass, with no direction', async () => {
    const { b } = await order(ORDER_PASS_B_OTHER_DIRECTION);
    expect(b?.executive?.labels.map((label) => [label.method, label.family_id])).toEqual([
      ['two_pass', ORDER_FIXTURE_FAMILY],
    ]);
  });

  it('agreement on issue but not family gives tag_only', async () => {
    const { b } = await order(ORDER_PASS_B_OTHER_FAMILY);
    expect(b?.executive?.labels).toEqual([
      expect.objectContaining({
        source_key: `${ORDER_KEY}|${ORDER_FIXTURE_ISSUE}|`,
        issue_id: ORDER_FIXTURE_ISSUE,
        family_id: null,
        quote: ORDER_FIXTURE_QUOTE,
        method: 'tag_only',
        rubric_version: null,
      }),
    ]);
  });

  it('a refused pass B leaves a grounded pass A label as tag_only', async () => {
    const { b } = await order({ passA: ORDER_BOTH_AGREE.passA, passB: { kind: 'refusal' } });
    expect(b?.executive?.labels.map((label) => label.method)).toEqual(['tag_only']);
  });

  it('a title-only quote is dropped', async () => {
    const { a, passB, findingsA } = await order(ORDER_TITLE_ONLY);
    expect(findingsA?.labels).toEqual([]);
    expect(findingsA?.dropped).toEqual({ not_grounded: 1 });
    expect(passB).toBeUndefined();
    expect(a.executive).toEqual({ actionKey: ORDER_KEY, awaitingPassB: false, labels: [] });
  });

  it('an unclear pass A label of a document still goes to pass B', async () => {
    const { passB } = await order({ passA: orderPassA(ORDER_FIXTURE_QUOTE, 'unclear') });
    expect(passB).toMatchObject({ kind: 'label_b', version_key: ORDER_KEY });
  });

  it('assembleExecutiveLabels gives nothing without ok pass A findings', () => {
    const passA = {
      text_sha256: 'a'.repeat(64),
      pass: 'LA',
      version_key: ORDER_KEY,
      body: null,
      basis: 'whole',
      batch_id: 'msgbatch_fixture_1',
      custom_id: `L${'a'.repeat(40)}A`,
      model: AI_MODEL,
      prompt_version: 'label-v2',
      rubric_versions: RUBRIC_VERSIONS,
      status: 'truncated',
      attempt: 2,
      collected_at: CHECKED_AT,
      labels: [],
      unrelated: null,
      binding: null,
      lines: [],
      items: [],
      dropped: {},
      usage: { input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0 },
    } satisfies LabelFindingsFile;
    const familyVersions = new Map(Object.entries(RUBRIC_VERSIONS));
    expect(
      assembleExecutiveLabels({ actionKey: ORDER_KEY, passA, passB: null, familyVersions }),
    ).toEqual([]);
    expect(
      assembleExecutiveLabels({ actionKey: ORDER_KEY, passA: null, passB: null, familyVersions }),
    ).toEqual([]);
  });
});

describe('the order entries and requests', () => {
  it('one label_a entry per order text, with the action key as its subject', () => {
    const sha = 'b'.repeat(64);
    const twin = action({ key: 'exec:US:executive_order:15000', number: '15000' });
    const entries = executiveDocumentEntries(
      [
        action(),
        twin,
        AGREEMENT,
        SIGNED,
        action({ key: 'exec:US:executive_order:15001', document_url: null }),
      ],
      new Map([
        [ORDER_KEY, textOf(sha)],
        ['exec:US:executive_order:15000', textOf(sha)],
      ]),
      FIXED_BLOCK.length,
      FIXTURE_NOW,
    );
    expect(entries).toEqual([
      {
        kind: 'label_a',
        text_sha256: sha,
        body: null,
        version_key: ORDER_KEY,
        items: null,
        page_url: null,
        last_vote_on: '2026-01-02',
        est_input_tokens: expect.any(Number),
        attempt: 1,
        enqueued_at: FIXTURE_NOW.toISOString(),
      },
    ]);
    expect(labelSubjectOf(entries[0] ?? { version_key: null })).toBe('executive_document');
    expect(labelItemSubject({ subject: undefined, version_key: ORDER_KEY })).toBe(
      'executive_document',
    );
  });

  it("the request reads the order's own words and nothing about its signer", () => {
    const input = executiveDocumentInput(action(), ORDER_FIXTURE_TEXT, 'text');
    expect(input).toEqual({
      kind: 'executive_order',
      identifier: 'E.O. 14999',
      date: '2026-01-02',
      basis: 'text',
      title: ORDER_FIXTURE_TITLE,
      text: ORDER_FIXTURE_TEXT,
    });
    const { request, basis } = executiveDocumentRequest(
      { kind: 'label_a' },
      input,
      FIXED_BLOCK,
      VOCABULARY,
      { maxTokens: 2500, cache: false },
    );
    expect(basis).toBe('whole');
    const serialised = JSON.stringify(toMessageParams(AI_MODEL, request));
    expect(serialised).toContain(
      '<document kind=\\"executive_order\\" identifier=\\"E.O. 14999\\"',
    );
    for (const marker of [
      'fixture-person-key',
      'president',
      'term_dates',
      'Executive Order 14999',
    ]) {
      expect(serialised).not.toContain(marker);
    }
    expect(() =>
      executiveDocumentRequest({ kind: 'issue_screen' }, input, FIXED_BLOCK, VOCABULARY, {
        maxTokens: 2500,
        cache: false,
      }),
    ).toThrow(RangeError);
  });

  it('a text over the limit is cut at a line break and capped', () => {
    const line = `${'x'.repeat(99)}\n`;
    const long = line.repeat(Math.ceil((LABEL_TOKEN_LIMIT * 2.5) / line.length) + 10);
    const capped = capDocumentText(long, FIXED_BLOCK.length);
    expect(capped.basis).toBe('capped');
    expect(long.startsWith(capped.text)).toBe(true);
    expect(capped.text.endsWith('x')).toBe(true);
    expect(Math.ceil((FIXED_BLOCK.length + capped.text.length) / 2.5)).toBeLessThanOrEqual(
      LABEL_TOKEN_LIMIT,
    );
    expect(capDocumentText(ORDER_FIXTURE_TEXT, FIXED_BLOCK.length)).toEqual({
      text: ORDER_FIXTURE_TEXT,
      basis: 'text',
    });
  });
});

/** A fetcher that answers each URL from `answers`, storing the body in the bucket like the real one. */
function stubFetcher(
  bucket: DataBucket,
  answers: ReadonlyMap<string, { body: string; contentType: string } | FetchResult>,
  asked: string[],
): Fetcher {
  const unused = () => Promise.reject(new Error('not used'));
  return {
    async fetch(req: FetchRequest): Promise<FetchResult> {
      asked.push(req.url);
      expect(req.class).toBe('api');
      const answer = answers.get(req.url);
      if (answer === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      if ('kind' in answer) return answer;
      const cacheKey = `cache/raw/${String(asked.length).padStart(64, '0')}.html`;
      await bucket.putBytes(cacheKey, new Uint8Array(Buffer.from(answer.body)), answer.contentType);
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: answer.contentType,
        etag: null,
        lastModified: null,
        sha256: '0'.repeat(64),
        bytes: answer.body.length,
        cacheKey,
      };
    },
    download: unused,
    stream: unused,
  };
}

describe('the order texts', () => {
  it('reads each raw text once through the fetcher and stores it in the text cache', async () => {
    const bucket = createMemoryBucket();
    const html = await readFile(
      join(import.meta.dirname, '__fixtures__', 'executive-labels', 'zz-order-raw-text.html'),
      'utf8',
    );
    const refusedUrl = RAW_URL.replace('00001', '00002');
    const knownUrl = RAW_URL.replace('00001', '00003');
    const asked: string[] = [];
    const ctx = {
      ...labelContext(bucket),
      fetcher: stubFetcher(
        bucket,
        new Map<string, { body: string; contentType: string } | FetchResult>([
          [RAW_URL, { body: html, contentType: 'text/html; charset=utf-8' }],
          [refusedUrl, { kind: 'challenge', status: 403 }],
        ]),
        asked,
      ),
    };
    const known: ExecutiveText = {
      url: knownUrl,
      sha256: 'c'.repeat(64),
      chars: 10,
      basis: 'text',
    };
    const { texts, counts } = await fetchExecutiveTexts(
      ctx,
      [
        action(),
        action({ key: 'exec:US:executive_order:15000', document_url: RAW_URL }),
        action({ key: 'exec:US:executive_order:15002', document_url: refusedUrl }),
        action({ key: 'exec:US:executive_order:15003', document_url: knownUrl }),
        AGREEMENT,
      ],
      { fixedBlockChars: FIXED_BLOCK.length, known: new Map([[knownUrl, known]]) },
    );
    expect(asked).toEqual([RAW_URL, refusedUrl]);
    expect(counts).toEqual({ fetched: 1, known: 1, refused: 1, unavailable: 0, empty: 0 });
    const stored = texts.get(ORDER_KEY);
    expect(texts.get('exec:US:executive_order:15000')).toEqual(stored);
    expect(texts.get('exec:US:executive_order:15003')).toEqual(known);
    expect(texts.has('exec:US:executive_order:15002')).toBe(false);
    const bytes = await bucket.getBytes(bucketKeys.textCache(stored?.sha256 ?? ''));
    expect(bytes).not.toBeNull();
    const text = documentAnswerText(new Uint8Array(Buffer.from(html)), 'text/html');
    expect(text).toContain(ORDER_FIXTURE_QUOTE);
    expect(text).not.toContain('<pre>');
    expect(stored).toMatchObject({ url: RAW_URL, basis: 'text', chars: Array.from(text).length });
  });

  it('a plain text answer is read as it is', () => {
    expect(
      documentAnswerText(
        new Uint8Array(Buffer.from(`\r\n${ORDER_FIXTURE_TEXT}\r\n`)),
        'text/plain',
      ),
    ).toBe(ORDER_FIXTURE_TEXT);
  });
});

describe('rule labels and measure links', () => {
  it('a 287(g) action gets the rule label of the committed rule file', async () => {
    const rules = await loadExecutiveActionIssues();
    const rows = ruleLabels([AGREEMENT, action(), SIGNED], rules);
    expect(rows).toEqual([
      {
        source_key: `${AGREEMENT.key}|policing-justice|`,
        action_key: AGREEMENT.key,
        issue_id: 'policing-justice',
        family_id: null,
        quote: null,
        quote_source: null,
        method: 'rule',
        rule_basis: '287g-policing',
        rubric_version: null,
        model: null,
        checked_at: CHECKED_AT,
      },
    ]);
    expect(ruleLabels([AGREEMENT], null)).toEqual([]);
    const fixtureRules: ExecutiveActionIssuesFile = [
      {
        id: 'fixture-287g',
        kind: 'agreement_287g',
        issue: 'policing-justice',
        basis: 'A fixture statute that fixes the subject of the act.',
        written_on: '2026-12-01',
      },
    ];
    expect(ruleLabels([AGREEMENT], fixtureRules).map((row) => row.rule_basis)).toEqual([
      'fixture-287g',
    ]);
  });

  it("a bill action reaches the issues of its measure's labels", () => {
    const label = (
      issue: string,
      method: BMeasureLabel['method'],
      status: BMeasureLabel['status'],
      measureKey = 'congress:119:hr:9001',
    ) => ({ measure_key: measureKey, issue_id: issue, method, status });
    const linked = measureLinkedIssues(
      [SIGNED, action(), AGREEMENT],
      [
        label('climate', 'two_pass', 'tagged'),
        label('climate', 'two_pass', 'audited'),
        label('schools', 'tag_only', 'audited'),
        label('healthcare', 'title_only', 'tagged'),
        label('transit', 'two_pass', 'withdrawn'),
        label('wages-workers', 'two_pass', 'tagged', 'congress:119:hr:9002'),
      ],
    );
    expect([...linked.entries()]).toEqual([[SIGNED.key, ['climate', 'schools']]]);
  });
});
