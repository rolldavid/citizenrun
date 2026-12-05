// Stage 6's facts, notices and holders (TEST-pipeline-extraction `two passes agree on canonical values`).
import { describe, expect, it } from 'vitest';
import type { Finding, FindingsFile } from '../extract/findings-file.ts';
import { writeFindings } from '../extract/findings-file.ts';
import { writeLocalFindings } from '../extract/local-findings-file.ts';
import type { LocalFindingsFile } from '../extract/local-findings-file.ts';
import {
  fixtureContext,
  fixtureEntry,
  fixtureFindingsFile,
  fixtureSha,
} from '../extract/queue.fixtures.ts';
import type { QueueEntry } from '../extract/queue.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from '../extract/stage6-files.ts';
import type { PageIndexRow, UnitRow } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { resolve } from '../lib/confidence.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { FactSchema } from '../lib/facts.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { buildExtractOutputs, makeS06Extract, s06Extract } from './s06-extract.ts';
import type { ExtractInput } from './s06-extract.ts';

const URL = 'https://fixture.example.gov/zz/council';
const COLLECTED = '2026-11-20T16:00:00.000Z';
const CONTEST_KEY = 'contest|2027-05-03|general|nonpartisan|jur:census:000001';

const ENTRY: QueueEntry = fixtureEntry({
  refs: [
    { ref: 'o1', kind: 'office', key: 'fixture-council', label: 'Council, Fixture City, 5 seats' },
    {
      ref: 'c1',
      kind: 'contest',
      key: CONTEST_KEY,
      label: '2027-05-03 general, nonpartisan filers',
    },
  ],
  fields: ['pay_amount', 'pay_period', 'seats', 'election_date', 'filing_closes', 'holder_name'],
});

function unit(seed: string, overrides: Partial<UnitRow> = {}): UnitRow {
  return {
    unit_sha256: fixtureSha(seed),
    page_text_sha256: fixtureSha(`${seed}-page`),
    url: URL,
    jurisdiction_key: 'census:000001',
    page_kind: 'site',
    content: 'text',
    part: 1,
    parts: 1,
    ...overrides,
  };
}

function finding(
  field: Finding['field'],
  value: Finding['value'],
  quote: string,
  ref = 'o1',
): Finding {
  return { ref, field, value, quote, scanned: false };
}

function passA(
  u: UnitRow,
  findings: Finding[],
  overrides: Partial<FindingsFile> = {},
): FindingsFile {
  return {
    ...fixtureFindingsFile({ ...ENTRY, text_sha256: u.unit_sha256 }, findings),
    ...overrides,
  };
}

function passB(
  u: UnitRow,
  findings: Finding[],
  overrides: Partial<FindingsFile> = {},
): FindingsFile {
  return {
    ...fixtureFindingsFile({ ...ENTRY, text_sha256: u.unit_sha256, pass: 'B' }, findings),
    ...overrides,
  };
}

/** The local model's file for a unit, as `pnpm pipeline:second-pass` writes it. */
function passL(u: UnitRow, findings: Finding[]): LocalFindingsFile {
  const b = fixtureFindingsFile({ ...ENTRY, text_sha256: u.unit_sha256, pass: 'B' }, findings);
  return {
    text_sha256: b.text_sha256,
    pass: 'L',
    url: b.url,
    state: b.state,
    jurisdiction_keys: b.jurisdiction_keys,
    refs: b.refs,
    fields: b.fields,
    content: b.content,
    model: 'gemma4:12b',
    quantisation: 'Q4_K_M',
    prompt_version: 'extract-v1',
    status: 'ok',
    collected_at: b.collected_at,
    findings: b.findings,
    dropped: {},
  };
}

function input(
  units: UnitRow[],
  a: FindingsFile[],
  b: FindingsFile[] = [],
  pageIndex: PageIndexRow[] = [],
  l: LocalFindingsFile[] = [],
): ExtractInput {
  return {
    state: 'ZZ',
    units,
    pageIndex: new Map(pageIndex.map((row) => [row.url, row])),
    findingsA: new Map(a.map((file) => [file.text_sha256, file])),
    findingsB: new Map(b.map((file) => [file.text_sha256, file])),
    findingsL: new Map(l.map((file) => [file.text_sha256, file])),
  };
}

const PAY_A = finding(
  'pay_amount',
  5_294_100,
  'Council members are paid an annual salary of $52,941.',
);

describe('buildExtractOutputs', () => {
  it('agreeing passes give page_two_pass, which is medium', () => {
    const u = unit('agree');
    const out = buildExtractOutputs(
      input(
        [u],
        [passA(u, [PAY_A])],
        [passB(u, [finding('pay_amount', 5_294_100, 'paid an annual salary of $52,941')])],
      ),
    );
    expect(out.facts).toHaveLength(2);
    const pay = out.facts.find((fact) => fact.field === 'pay_amount_cents');
    expect(pay).toEqual({
      table: 'offices',
      key: 'fixture-council',
      field: 'pay_amount_cents',
      value: 5_294_100,
      evidence: {
        kind: 'page_two_pass',
        value: 5_294_100,
        source_url: URL,
        quote: PAY_A.quote,
        rule_citation: null,
        checked_at: COLLECTED,
      },
      origin: 's06-extract',
    });
    expect(FactSchema.safeParse(pay).success).toBe(true);
    if (pay === undefined) throw new Error('a pay fact');
    // D-073: two passes on one page are one source.
    const result = resolve('pay_amount_cents', [pay.evidence], new Date(COLLECTED));
    expect(result.meta?.confidence).toBe('medium');
  });

  it('disagreeing passes drop both', () => {
    const u = unit('disagree');
    const out = buildExtractOutputs(
      input(
        [u],
        [passA(u, [PAY_A])],
        [passB(u, [finding('pay_amount', 5_294_000, 'paid an annual salary of $52,940')])],
      ),
    );
    expect(out.facts.filter((fact) => fact.field === 'pay_amount_cents')).toEqual([]);
    expect(out.counts).toEqual({ pass_disagree: 1 });
  });

  it('a local model that agrees gives page_two_pass', () => {
    const u = unit('local-agree');
    const out = buildExtractOutputs(
      input(
        [u],
        [passA(u, [PAY_A])],
        [],
        [],
        [passL(u, [finding('pay_amount', 5_294_100, 'an annual salary of $52,941')])],
      ),
    );
    const pay = out.facts.find((fact) => fact.field === 'pay_amount_cents');
    expect(pay?.evidence.kind).toBe('page_two_pass');
    expect(pay?.evidence.quote).toBe(PAY_A.quote);
    if (pay === undefined) throw new Error('a pay fact');
    const result = resolve('pay_amount_cents', [pay.evidence], new Date(COLLECTED));
    expect(result.meta?.confidence).toBe('medium');
  });

  it('a local model that disagrees drops the value', () => {
    const u = unit('local-disagree');
    const out = buildExtractOutputs(
      input(
        [u],
        [passA(u, [PAY_A])],
        [],
        [],
        [passL(u, [finding('pay_amount', 5_294_000, 'an annual salary of $52,940')])],
      ),
    );
    expect(out.facts.filter((fact) => fact.field.startsWith('pay_'))).toEqual([]);
    expect(out.counts).toEqual({ pass_disagree: 1 });
  });

  it('any disagreeing second pass drops the value', () => {
    const u = unit('b-agrees-l-not');
    const out = buildExtractOutputs(
      input(
        [u],
        [passA(u, [PAY_A])],
        [passB(u, [finding('pay_amount', 5_294_100, 'paid an annual salary of $52,941')])],
        [],
        [passL(u, [finding('pay_amount', 5_294_000, 'an annual salary of $52,940')])],
      ),
    );
    expect(out.facts.filter((fact) => fact.field === 'pay_amount_cents')).toEqual([]);
    expect(out.counts).toEqual({ pass_disagree: 1 });
    // The other way round drops it too.
    const v = unit('l-agrees-b-not');
    const again = buildExtractOutputs(
      input(
        [v],
        [passA(v, [PAY_A])],
        [passB(v, [finding('pay_amount', 5_294_000, 'paid an annual salary of $52,940')])],
        [],
        [passL(v, [finding('pay_amount', 5_294_100, 'an annual salary of $52,941')])],
      ),
    );
    expect(again.facts.filter((fact) => fact.field === 'pay_amount_cents')).toEqual([]);
  });

  it('never above Medium', () => {
    const u = unit('three-agree');
    const out = buildExtractOutputs(
      input(
        [u],
        [passA(u, [PAY_A])],
        [passB(u, [finding('pay_amount', 5_294_100, 'paid an annual salary of $52,941')])],
        [],
        [passL(u, [finding('pay_amount', 5_294_100, 'an annual salary of $52,941')])],
      ),
    );
    const pay = out.facts.find((fact) => fact.field === 'pay_amount_cents');
    // D-073: two passes or two models on one page are one source.
    expect(pay?.evidence.kind).toBe('page_two_pass');
    if (pay === undefined) throw new Error('a pay fact');
    const result = resolve('pay_amount_cents', [pay.evidence], new Date(COLLECTED));
    expect(result.meta?.confidence).toBe('medium');
  });

  it('a local model with no value for the field leaves page', () => {
    const u = unit('local-silent');
    const out = buildExtractOutputs(input([u], [passA(u, [PAY_A])], [], [], [passL(u, [])]));
    expect(out.facts.find((fact) => fact.field === 'pay_amount_cents')?.evidence.kind).toBe('page');
  });

  it('pass A alone gives page', () => {
    const u = unit('alone');
    for (const b of [[], [passB(u, [], { status: 'no_value' })], [passB(u, [])]]) {
      const out = buildExtractOutputs(input([u], [passA(u, [PAY_A])], b));
      expect(out.facts.find((fact) => fact.field === 'pay_amount_cents')?.evidence.kind).toBe(
        'page',
      );
    }
  });

  it('a scanned finding gives scanned', () => {
    const u = unit('scanned', { content: 'pdf' });
    const out = buildExtractOutputs(
      input([u], [passA(u, [{ ...finding('seats', 5, 'five seats'), scanned: true }])]),
    );
    expect(out.facts.map((fact) => [fact.field, fact.evidence.kind])).toEqual([
      ['seats', 'scanned'],
    ]);
  });

  it('two values for one field on one page are dropped', () => {
    const u = unit('two');
    const out = buildExtractOutputs(
      input(
        [u],
        [
          passA(u, [
            finding('seats', 5, '5 seats'),
            finding('seats', 7, '7 seats'),
            finding('seats', 5, 'five seats'),
          ]),
        ],
      ),
    );
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ ambiguous_on_page: 1 });
  });

  it('pay kind is derived from the quote', () => {
    const cases: [Finding[], string | null][] = [
      [[finding('pay_amount', 100_000, 'An annual salary of $1,000.')], 'salary'],
      [[finding('pay_amount', 100_000, 'A STIPEND of $1,000.')], 'stipend'],
      [
        [
          finding('pay_amount', 5_000, 'Paid $50 per meeting.'),
          finding('pay_period', 'meeting', 'Paid $50 per meeting.'),
        ],
        'per_meeting',
      ],
      [[finding('pay_amount', 0, 'Members serve for $0.')], 'none'],
      [[finding('pay_amount', 100_000, 'Members receive $1,000.')], null],
    ];
    for (const [findings, kind] of cases) {
      const u = unit(`pay-${String(kind)}`);
      const out = buildExtractOutputs(input([u], [passA(u, findings)]));
      const fact = out.facts.find((f) => f.field === 'pay_kind');
      expect(fact?.value ?? null).toBe(kind);
      if (fact !== undefined) {
        const from = findings.find(
          (f) => f.field === (kind === 'per_meeting' ? 'pay_period' : 'pay_amount'),
        );
        expect(fact.evidence).toMatchObject({ kind: 'page', value: kind, quote: from?.quote });
      }
    }
  });

  it('contest dates become notices and office dates carry their election date', () => {
    const u = unit('dates', { page_kind: 'notice' });
    const out = buildExtractOutputs(
      input(
        [u],
        [
          passA(u, [
            finding('filing_closes', '2027-02-05', 'Filing closes February 5, 2027.', 'c1'),
            finding('election_date', '2027-05-03', 'The election is May 3, 2027.', 'o1'),
            finding('filing_closes', '2027-02-12', 'Council filing closes February 12.', 'o1'),
          ]),
        ],
      ),
    );
    expect(out.facts).toEqual([]);
    expect(out.notices).toEqual([
      {
        ref_kind: 'contest',
        ref_key: CONTEST_KEY,
        unit_sha256: u.unit_sha256,
        url: URL,
        field: 'filing_closes',
        value: '2027-02-05',
        election_date: null,
        evidence_kind: 'notice',
        quote: 'Filing closes February 5, 2027.',
        checked_at: COLLECTED,
      },
      {
        ref_kind: 'office',
        ref_key: 'fixture-council',
        unit_sha256: u.unit_sha256,
        url: URL,
        field: 'election_date',
        value: '2027-05-03',
        election_date: '2027-05-03',
        evidence_kind: 'notice',
        quote: 'The election is May 3, 2027.',
        checked_at: COLLECTED,
      },
      {
        ref_kind: 'office',
        ref_key: 'fixture-council',
        unit_sha256: u.unit_sha256,
        url: URL,
        field: 'filing_closes',
        value: '2027-02-12',
        election_date: '2027-05-03',
        evidence_kind: 'notice',
        quote: 'Council filing closes February 12.',
        checked_at: COLLECTED,
      },
    ]);
  });

  it('holder names become holder rows', () => {
    const u = unit('roster', { page_kind: 'roster' });
    const out = buildExtractOutputs(
      input(
        [u],
        [
          passA(u, [
            finding('holder_name', 'Fixture Person Two', 'Fixture Person Two, Member'),
            finding('holder_name', 'Fixture Person One', 'Fixture Person One, Chair'),
          ]),
        ],
      ),
    );
    expect(out.holders).toEqual([
      {
        office_key: 'fixture-council',
        name: 'Fixture Person One',
        unit_sha256: u.unit_sha256,
        url: URL,
        quote: 'Fixture Person One, Chair',
        evidence_kind: 'page',
        checked_at: COLLECTED,
      },
      {
        office_key: 'fixture-council',
        name: 'Fixture Person Two',
        unit_sha256: u.unit_sha256,
        url: URL,
        quote: 'Fixture Person Two, Member',
        evidence_kind: 'page',
        checked_at: COLLECTED,
      },
    ]);
    expect(out.facts).toEqual([]);
  });

  it('a crawl re-check refreshes checked_at', () => {
    const u = unit('recheck');
    const row: PageIndexRow = {
      url: URL,
      host: 'fixture.example.gov',
      jurisdiction_key: 'census:000001',
      kind: 'html',
      status: 304,
      etag: null,
      last_modified: null,
      raw_sha256: null,
      text_sha256: u.page_text_sha256,
      fetched_at: '2026-11-01T00:00:00.000Z',
      checked_at: '2027-01-10T06:11:00.000Z',
      selected: true,
      reason: 'keyword',
    };
    const checked = (rows: PageIndexRow[]) =>
      buildExtractOutputs(input([u], [passA(u, [PAY_A])], [], rows)).facts[0]?.evidence.checked_at;
    expect(checked([row])).toBe('2027-01-10T06:11:00.000Z');
    // A page whose text changed since is no re-check of this unit.
    expect(checked([{ ...row, text_sha256: fixtureSha('changed') }])).toBe(COLLECTED);
    // An older check leaves the collect time.
    expect(checked([{ ...row, checked_at: '2026-11-02T00:00:00.000Z' }])).toBe(COLLECTED);
    expect(checked([])).toBe(COLLECTED);
  });

  it('units extracted and queued count jurisdictions', () => {
    const shared = unit('shared');
    const units = [
      shared,
      { ...shared, url: 'https://fixture.example.gov/zz/other', jurisdiction_key: 'census:000002' },
      unit('waiting', { jurisdiction_key: 'census:000003' }),
      unit('truncated', { jurisdiction_key: 'census:000004' }),
    ];
    const out = buildExtractOutputs(
      input(units, [passA(shared, [PAY_A]), passA(unit('truncated'), [], { status: 'truncated' })]),
    );
    expect(out.unitsExtracted).toBe(3);
    expect(out.unitsQueued).toBe(1);
    // The shared unit is one unit: one fact from it.
    expect(out.facts.filter((fact) => fact.field === 'pay_amount_cents')).toHaveLength(1);
  });
});

/** Writes the state's crawl output with the runner, as the crawl does. */
function unitsStage(units: readonly UnitRow[]): StageModule {
  return {
    id: 's06-crawl',
    milestone: 3,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const file = await opts.out.writeRows(
        S06_CRAWL_FILES.units,
        units.map((u) => UnitRowSchema.parse(u)),
      );
      return { files: [file], checks: [], datasets: {} };
    },
  };
}

describe('s06-extract', () => {
  it('runs a state from its units, page index and findings files', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'extract-1' });
    const u = unit('run');
    await runStage(unitsStage([u]), ctx, ['ZZ'], { dryRun: false });
    await writeFindings(
      bucket,
      passA(u, [PAY_A, finding('holder_name', 'Fixture Person', 'Fixture Person, Mayor')]),
    );
    const result = await runStage(s06Extract, ctx, 'all', { dryRun: false });
    expect(result.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's06-extract', 'ZZ');
    expect(meta?.files.map((file) => [file.name, file.rows])).toEqual([
      ['facts', 2],
      ['notices', 0],
      ['holders', 1],
    ]);
    expect(meta?.checks.find((check) => check.name === 'extraction')?.detail).toBe(
      'units_extracted=1 units_queued=0 facts=2 notices=0 holders=1',
    );
    const facts = [];
    for await (const row of readStageRows(bucket, 's06-extract', 'ZZ', 'facts', FactSchema)) {
      facts.push(row);
    }
    expect(facts.map((fact) => fact.field)).toEqual(['pay_amount_cents', 'pay_kind']);
  });

  it('reads the local model file beside pass B', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'extract-1' });
    const u = unit('run-local');
    await runStage(unitsStage([u]), ctx, ['ZZ'], { dryRun: false });
    await writeFindings(bucket, passA(u, [PAY_A]));
    await writeLocalFindings(
      bucket,
      passL(u, [finding('pay_amount', 5_294_100, 'an annual salary of $52,941')]),
    );
    expect((await runStage(s06Extract, ctx, 'all', { dryRun: false })).exitCode).toBe(0);
    const facts = [];
    for await (const row of readStageRows(bucket, 's06-extract', 'ZZ', 'facts', FactSchema)) {
      facts.push(row);
    }
    expect(facts.find((fact) => fact.field === 'pay_amount_cents')?.evidence.kind).toBe(
      'page_two_pass',
    );
  });

  it('a units file being written fails units_busy and keeps the last output', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'extract-1' });
    const u = unit('busy');
    await runStage(unitsStage([u]), ctx, ['ZZ'], { dryRun: false });
    await writeFindings(bucket, passA(u, [PAY_A]));
    expect((await runStage(makeS06Extract(), ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const before = await readStageMeta(bucket, 's06-extract', 'ZZ');
    // The crawl is replacing the units file: its bytes no longer match its _meta.json.
    await bucket.putBytes(
      bucketKeys.stageOut('s06-crawl', 'ZZ', 'units.ndjson.gz'),
      encodeNdjsonGz([u, unit('second')]),
      'application/gzip',
    );
    const again = await runStage(
      makeS06Extract(),
      fixtureContext(bucket, { runId: 'extract-2' }),
      ['ZZ'],
      { dryRun: false },
    );
    expect(again.exitCode).toBe(1);
    expect(again.summaries[0]?.failedChecks).toEqual(['units_busy']);
    expect(await readStageMeta(bucket, 's06-extract', 'ZZ')).toEqual(before);
    expect(
      await bucket.head(bucketKeys.stageFailed('s06-extract', 'ZZ', 'extract-2')),
    ).not.toBeNull();
  });
});
