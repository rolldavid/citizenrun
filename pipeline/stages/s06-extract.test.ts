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
import { storeText } from '../crawlers/text-store.ts';
import { FactSchema } from '../lib/facts.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { buildExtractOutputs, makeS06Extract, s06Extract } from './s06-extract.ts';
import type { ExtractInput } from './s06-extract.ts';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { office, proof } from '../bundle/testing/rows.ts';
import type { OfficeSeats } from '../extract/conflicts.ts';
import { readConflicts } from '../lib/conflicts.ts';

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
  offices: ReadonlyMap<string, OfficeSeats> = new Map(),
): ExtractInput {
  return {
    state: 'ZZ',
    units,
    pageIndex: new Map(pageIndex.map((row) => [row.url, row])),
    findingsA: new Map(a.map((file) => [file.text_sha256, file])),
    findingsB: new Map(b.map((file) => [file.text_sha256, file])),
    findingsL: new Map(l.map((file) => [file.text_sha256, file])),
    offices,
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
        model: 'claude-haiku-5-5',
      },
      {
        office_key: 'fixture-council',
        name: 'Fixture Person Two',
        unit_sha256: u.unit_sha256,
        url: URL,
        quote: 'Fixture Person Two, Member',
        evidence_kind: 'page',
        checked_at: COLLECTED,
        model: 'claude-haiku-5-5',
      },
    ]);
    expect(out.facts).toEqual([]);
  });

  it('records the strong escalation model on holder rows and preserves it across carried rows', () => {
    const u = unit('roster-strong', { page_kind: 'roster' });
    const out = buildExtractOutputs(
      input(
        [u],
        [
          passA(u, [finding('holder_name', 'Jane Sample', 'Council Member: Jane Sample')], {
            model: 'claude-opus-5-6',
          }),
        ],
      ),
    );
    expect(out.holders).toEqual([
      expect.objectContaining({
        office_key: 'fixture-council',
        name: 'Jane Sample',
        model: 'claude-opus-5-6',
      }),
    ]);

    const nextUnit = unit('roster-strong-v2', { page_kind: 'roster' });
    const carried = buildExtractOutputs({
      ...input([nextUnit], []),
      unitTexts: new Map([[nextUnit.unit_sha256, 'Council Member: Jane Sample']]),
      previousOutputs: { facts: [], notices: [], holders: out.holders, candidates: [] },
    });
    expect(carried.holders).toEqual([
      expect.objectContaining({
        office_key: 'fixture-council',
        name: 'Jane Sample',
        model: 'claude-opus-5-6',
      }),
    ]);
  });

  it('cleans titled holder names, deduplicates name variants, filters disqualified/expired entries and shields roster pages from notice contamination', () => {
    const mayorRef: QueueEntry = fixtureEntry({
      refs: [
        { ref: 'o1', kind: 'office', key: 'fixture-mayor', label: 'Mayor, Fixture City, 1 seat' },
      ],
      fields: ['holder_name', 'holder_seat', 'holder_term_end'],
    });
    const uRoster = unit('mayor-roster', { page_kind: 'roster' });
    const uNotice = unit('mayor-notice', {
      url: 'https://fixture.example.gov/zz/election-notice',
      page_kind: 'notice',
    });
    const offices = new Map<string, OfficeSeats>([
      ['fixture-mayor', { seats: 1, seats_up_next: 1 }],
    ]);
    const out = buildExtractOutputs(
      input(
        [uRoster, uNotice],
        [
          {
            ...fixtureFindingsFile({ ...mayorRef, text_sha256: uRoster.unit_sha256 }, [
              finding(
                'holder_name',
                'Mayor Avery Quill',
                'Mayor Avery Quill, term ends 2028-12-31',
              ),
              finding('holder_term_end', '2028-12-31', 'Mayor Avery Quill, term ends 2028-12-31'),
              finding('holder_name', 'Avery A. Quill', 'Avery A. Quill serves as Mayor'),
              finding('holder_name', 'Blake Marrow', 'Mayor Pro Tem: Blake Marrow'),
              finding('holder_name', 'Vacant Seat', 'Vacant Seat'),
              finding('holder_name', 'Casey Old', 'Casey Old, term ends 2024-12-31'),
              finding('holder_term_end', '2024-12-31', 'Casey Old, term ends 2024-12-31'),
            ]),
          },
          {
            ...fixtureFindingsFile({ ...mayorRef, text_sha256: uNotice.unit_sha256 }, [
              finding('holder_name', 'Morgan Challenger', 'Morgan Challenger filed for Mayor'),
            ]),
          },
        ],
        [],
        [],
        [],
        offices,
      ),
    );
    expect(out.holders).toHaveLength(1);
    expect(out.holders[0]).toMatchObject({
      office_key: 'fixture-mayor',
      name: 'Avery Quill',
      term_end: '2028-12-31',
    });
    expect(out.counts).toMatchObject({
      holder_name_invalid: 1,
      holder_quote_disqualified: 1,
      holder_term_expired: 1,
      holder_notice_over_seats: 1,
    });

    // Two conflicting roster pages are NEVER resolved by guess (both stay for roster_page_ambiguous).
    const uRoster2 = unit('mayor-roster-2', {
      url: 'https://fixture.example.gov/zz/council-roster',
      page_kind: 'roster',
    });
    const conflict = buildExtractOutputs(
      input(
        [uRoster, uRoster2],
        [
          fixtureFindingsFile({ ...mayorRef, text_sha256: uRoster.unit_sha256 }, [
            finding('holder_name', 'Avery Quill', 'Mayor: Avery Quill'),
          ]),
          fixtureFindingsFile({ ...mayorRef, text_sha256: uRoster2.unit_sha256 }, [
            finding('holder_name', 'Dana Rival', 'Mayor: Dana Rival'),
          ]),
        ],
        [],
        [],
        [],
        offices,
      ),
    );
    expect(conflict.holders.map((h) => h.name)).toEqual(['Avery Quill', 'Dana Rival']);

    // Roster page wins over extra names from general site pages; site page wins over notice extras.
    const uSite = unit('mayor-site', {
      url: 'https://fixture.example.gov/zz/about-town',
      page_kind: 'site',
    });
    const rosterOverSite = buildExtractOutputs(
      input(
        [uRoster, uSite],
        [
          fixtureFindingsFile({ ...mayorRef, text_sha256: uRoster.unit_sha256 }, [
            finding('holder_name', 'Avery Quill', 'Mayor: Avery Quill'),
          ]),
          fixtureFindingsFile({ ...mayorRef, text_sha256: uSite.unit_sha256 }, [
            finding('holder_name', 'Morgan Bellamy', 'Mayor Morgan Bellamy spoke'),
          ]),
        ],
        [],
        [],
        [],
        offices,
      ),
    );
    expect(rosterOverSite.holders.map((h) => h.name)).toEqual(['Avery Quill']);
    expect(rosterOverSite.counts['holder_site_over_seats']).toBe(1);

    const uNotice2 = unit('mayor-notice-2', {
      url: 'https://fixture.example.gov/zz/election-notice',
      page_kind: 'notice',
    });
    const siteOverNotice = buildExtractOutputs(
      input(
        [uSite, uNotice2],
        [
          fixtureFindingsFile({ ...mayorRef, text_sha256: uSite.unit_sha256 }, [
            finding('holder_name', 'Avery Quill', 'Mayor: Avery Quill'),
          ]),
          fixtureFindingsFile({ ...mayorRef, text_sha256: uNotice2.unit_sha256 }, [
            finding('holder_name', 'Morgan Bellamy', 'Mayor Morgan Bellamy'),
          ]),
        ],
        [],
        [],
        [],
        offices,
      ),
    );
    expect(siteOverNotice.holders.map((h) => h.name)).toEqual(['Avery Quill']);
    expect(siteOverNotice.counts['holder_notice_over_seats']).toBe(1);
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

describe('vacancies and candidates', () => {
  const ONE_SEAT = new Map<string, OfficeSeats>([
    ['fixture-council', { seats: 1, seats_up_next: 1 }],
  ]);
  const VACANT = finding('vacant_seats', 1, 'One seat is vacant.');

  it('a two-pass vacancy on a one-seat office', () => {
    const u = unit('vacancy', { page_kind: 'notice' });
    const out = buildExtractOutputs(
      input([u], [passA(u, [VACANT])], [passB(u, [VACANT])], [], [], ONE_SEAT),
    );
    expect(out.facts).toEqual([
      {
        table: 'offices',
        key: 'fixture-council',
        field: 'vacant_seats_up_next',
        value: 1,
        evidence: {
          kind: 'page_two_pass',
          value: 1,
          source_url: URL,
          quote: 'One seat is vacant.',
          rule_citation: null,
          checked_at: COLLECTED,
        },
        origin: 's06-extract',
      },
    ]);
    // Every seat elected next: the vacancy is capped at the seats up next.
    const allUp = new Map<string, OfficeSeats>([
      ['fixture-council', { seats: 5, seats_up_next: 5 }],
    ]);
    const three = finding('vacant_seats', 7, 'Seven seats are vacant.');
    expect(
      buildExtractOutputs(
        input([u], [passA(u, [three])], [passB(u, [three])], [], [], allUp),
      ).facts.map((fact) => [fact.field, fact.value]),
    ).toEqual([['vacant_seats_up_next', 5]]);
  });

  it('a vacancy on a staggered board is unplaced', () => {
    const u = unit('staggered', { page_kind: 'roster' });
    const staggered = new Map<string, OfficeSeats>([
      ['fixture-council', { seats: 7, seats_up_next: 4 }],
    ]);
    const out = buildExtractOutputs(
      input([u], [passA(u, [VACANT])], [passB(u, [VACANT])], [], [], staggered),
    );
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ vacancy_unplaced: 1 });
    // An office whose seats up next are not known is unplaced too.
    const unknown = new Map<string, OfficeSeats>([
      ['fixture-council', { seats: 1, seats_up_next: null }],
    ]);
    expect(
      buildExtractOutputs(input([u], [passA(u, [VACANT])], [passB(u, [VACANT])], [], [], unknown))
        .counts,
    ).toEqual({ vacancy_unplaced: 1 });
  });

  it('a vacancy from one pass writes nothing', () => {
    const u = unit('one-pass-vacancy', { page_kind: 'notice' });
    const out = buildExtractOutputs(input([u], [passA(u, [VACANT])], [], [], [], ONE_SEAT));
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ single_pass_dropped: 1 });
  });

  it('candidates need two passes', () => {
    const u = unit('candidates', { page_kind: 'notice' });
    const one = finding('candidate_name', 'Fixture Person One', 'Council: Fixture Person One');
    const two = finding('candidate_name', 'Fixture Person Two', 'Council: Fixture Person Two');
    const out = buildExtractOutputs(input([u], [passA(u, [one, two])], [passB(u, [two, one])]));
    expect(out.candidates).toEqual([
      {
        office_slug: 'fixture-council',
        name: 'Fixture Person One',
        page_url: URL,
        page_kind: 'notice',
        page_title: null,
        quote: 'Council: Fixture Person One',
        evidence: 'page_two_pass',
        checked_at: COLLECTED,
      },
      {
        office_slug: 'fixture-council',
        name: 'Fixture Person Two',
        page_url: URL,
        page_kind: 'notice',
        page_title: null,
        quote: 'Council: Fixture Person Two',
        evidence: 'page_two_pass',
        checked_at: COLLECTED,
      },
    ]);
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({});
    // A name pass A alone gives: no row.
    const three = finding(
      'candidate_name',
      'Fixture Person Three',
      'Council: Fixture Person Three',
    );
    const single = buildExtractOutputs(input([u], [passA(u, [one, three])], [passB(u, [one])]));
    expect(single.candidates.map((row) => row.name)).toEqual(['Fixture Person One']);
    expect(single.counts).toEqual({ single_pass_dropped: 1 });
    // No pass B at all: none.
    const none = buildExtractOutputs(input([u], [passA(u, [one])]));
    expect(none.candidates).toEqual([]);
    expect(none.counts).toEqual({ single_pass_dropped: 1 });
  });

  it("a candidate's quote that names an address keeps only the name", () => {
    const u = unit('address', { page_kind: 'notice' });
    const named = finding('candidate_name', 'Jane Q. Doe', 'Jane Q. Doe, 12 Fixture Lane');
    const out = buildExtractOutputs(input([u], [passA(u, [named])], [passB(u, [named])]));
    expect(out.candidates.map((row) => [row.name, row.quote])).toEqual([
      ['Jane Q. Doe', 'Jane Q. Doe'],
    ]);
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

/** Writes a stage 2 office of the fixture with the values given, as stage 2 does. */
function knownStage(values: Partial<BOffice>): StageModule {
  return {
    id: 's02-known',
    milestone: 1,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const row = office('fixture-council', {
        ...values,
        field_meta: {
          pay_amount_cents: proof({
            source_url: 'https://fixture.example.gov/zz/pay-table',
            quote: 'Council member: $40,000',
          }),
        },
      });
      const file = await opts.out.writeRows('offices', [BOfficeSchema.parse(row)]);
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
      ['candidates', 0],
    ]);
    expect(meta?.checks.find((check) => check.name === 'extraction')?.detail).toBe(
      'units_extracted=1 units_queued=0 facts=2 notices=0 holders=1 candidates=0 conflicts=0',
    );
    // No disagreement and no earlier file: no conflicts file is written.
    expect(await bucket.head(bucketKeys.conflictsReport('s06-extract', 'ZZ'))).toBeNull();
    const facts = [];
    for await (const row of readStageRows(bucket, 's06-extract', 'ZZ', 'facts', FactSchema)) {
      facts.push(row);
    }
    expect(facts.map((fact) => fact.field)).toEqual(['pay_amount_cents', 'pay_kind']);
  });

  it('writes the candidates file and lists a page value that disagrees with a dataset value', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'extract-1' });
    const u = unit('conflict', { page_kind: 'notice' });
    await runStage(unitsStage([u]), ctx, ['ZZ'], { dryRun: false });
    await runStage(knownStage({ pay_amount_cents: 4_000_000 }), ctx, ['ZZ'], { dryRun: false });
    const name = finding('candidate_name', 'Fixture Person One', 'Council: Fixture Person One');
    await writeFindings(bucket, passA(u, [PAY_A, name]));
    await writeFindings(bucket, passB(u, [PAY_A, name]));
    expect((await runStage(s06Extract, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's06-extract', 'ZZ');
    expect(meta?.files.find((file) => file.name === 'candidates')?.rows).toBe(1);
    expect(meta?.checks.find((check) => check.name === 'extraction')?.detail).toContain(
      'candidates=1 conflicts=1',
    );
    const conflicts = await readConflicts(ctx, 'ZZ');
    expect(conflicts.map((row) => [row.stage, row.row_key, row.field])).toEqual([
      ['s06-extract', 'fixture-council', 'pay_amount_cents'],
    ]);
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

  it('preserves still-grounded facts and holders with their original checked_at when a page changes and drops ungrounded quotes', async () => {
    const bucket = createMemoryBucket();
    const oldText = [
      'Council members are paid an annual salary of $52,941.',
      'Fixture Person, Mayor (District 1, term ends December 2028).',
      'Morgan Vance, Councilmember.',
    ].join('\n');
    const oldSha = await storeText(bucket, oldText);
    const oldUnit = unit('old-page', { unit_sha256: oldSha, page_text_sha256: oldSha });
    const ctx1 = fixtureContext(bucket, { runId: 'extract-1' });
    await runStage(unitsStage([oldUnit]), ctx1, ['ZZ'], { dryRun: false });
    await writeFindings(
      bucket,
      passA(
        oldUnit,
        [
          PAY_A,
          finding('holder_name', 'Fixture Person', 'Fixture Person, Mayor'),
          finding('holder_name', 'Morgan Vance', 'Morgan Vance, Councilmember'),
        ],
        { collected_at: COLLECTED },
      ),
    );
    expect((await runStage(s06Extract, ctx1, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    // Page text changes: pay line and Fixture Person remain verbatim, Morgan Vance is removed.
    const newText = [
      'Updated banner for 2027.',
      'Council members are paid an annual salary of $52,941.',
      'Fixture Person, Mayor (District 1, term ends December 2028).',
      'Newcomer Person, Councilmember.',
    ].join('\n');
    const newSha = await storeText(bucket, newText);
    const newUnit = unit('new-page', { unit_sha256: newSha, page_text_sha256: newSha });
    const ctx2 = fixtureContext(bucket, {
      runId: 'extract-2',
      now: new Date('2026-12-05T10:00:00.000Z'),
    });
    await runStage(unitsStage([newUnit]), ctx2, ['ZZ'], { dryRun: false });
    // No findings exist for newSha yet: stage carries forward still-grounded rows with zero model calls.
    expect((await runStage(s06Extract, ctx2, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const carriedFacts = [];
    for await (const row of readStageRows(bucket, 's06-extract', 'ZZ', 'facts', FactSchema)) {
      carriedFacts.push(row);
    }
    expect(carriedFacts.map((fact) => [fact.field, fact.evidence.checked_at])).toEqual([
      ['pay_amount_cents', COLLECTED],
      ['pay_kind', COLLECTED],
    ]);

    const carriedHolders = [];
    for await (const row of readStageRows(
      bucket,
      's06-extract',
      'ZZ',
      'holders',
      (await import('../extract/stage6-files.ts')).HolderRowSchema,
    )) {
      carriedHolders.push(row);
    }
    expect(carriedHolders).toEqual([
      expect.objectContaining({
        name: 'Fixture Person',
        unit_sha256: newSha,
        checked_at: COLLECTED,
      }),
    ]);

    const meta = await readStageMeta(bucket, 's06-extract', 'ZZ');
    const detail = meta?.checks.find((check) => check.name === 'extraction')?.detail ?? '';
    expect(detail).toContain('units_queued=1');
    expect(detail).toContain('carried_facts=2');
    expect(detail).toContain('carried_holders=1');
    expect(detail).toContain('carried_dropped=1');
  });

  it('drops carried holders whose term_end has passed and lets a newer page extraction win over a carried name', async () => {
    const bucket = createMemoryBucket();
    const { HolderRowSchema } = await import('../extract/stage6-files.ts');
    const pageAUrl = 'https://fixture.example.gov/mayor';
    const pageBUrl = 'https://fixture.example.gov/directory';

    // Initial run: page A has a holder whose term ends 2026-12-31, page B has an undated old mayor.
    const oldTextA = 'Casey Jordan, Mayor — term ends December 31, 2026.';
    const oldTextB = 'Morgan Ellis, Mayor of Fixture City.';
    const oldShaA = await storeText(bucket, oldTextA);
    const oldShaB = await storeText(bucket, oldTextB);
    const oldUnitA = unit('old-a', {
      url: pageAUrl,
      unit_sha256: oldShaA,
      page_text_sha256: oldShaA,
    });
    const oldUnitB = unit('old-b', {
      url: pageBUrl,
      unit_sha256: oldShaB,
      page_text_sha256: oldShaB,
    });
    const ctx1 = fixtureContext(bucket, {
      runId: 'extract-term-1',
      now: new Date('2026-12-15T10:00:00.000Z'),
    });
    await runStage(unitsStage([oldUnitA, oldUnitB]), ctx1, ['ZZ'], { dryRun: false });
    await writeFindings(
      bucket,
      passA(
        oldUnitA,
        [
          finding(
            'holder_name',
            'Casey Jordan',
            'Casey Jordan, Mayor — term ends December 31, 2026.',
          ),
          finding(
            'holder_term_end',
            '2026-12-31',
            'Casey Jordan, Mayor — term ends December 31, 2026.',
          ),
        ],
        {
          collected_at: '2026-12-15T10:00:00.000Z',
          fields: ['holder_name', 'holder_seat', 'holder_term_end'],
        },
      ),
    );
    await writeFindings(
      bucket,
      passA(
        oldUnitB,
        [finding('holder_name', 'Morgan Ellis', 'Morgan Ellis, Mayor of Fixture City.')],
        { collected_at: '2026-12-15T10:00:00.000Z' },
      ),
    );
    expect((await runStage(s06Extract, ctx1, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    // On 2027-01-05: page A is updated and freshly extracted with the new mayor; page B changes
    // (still containing the old quote) and waits in the queue.
    const newTextA = 'Updated 2027: Avery Quinn, Mayor of Fixture City.';
    const newTextB =
      '2027 header\nMorgan Ellis, Mayor of Fixture City.\nCasey Jordan, Mayor — term ends December 31, 2026.';
    const newShaA = await storeText(bucket, newTextA);
    const newShaB = await storeText(bucket, newTextB);
    const newUnitA = unit('new-a', {
      url: pageAUrl,
      unit_sha256: newShaA,
      page_text_sha256: newShaA,
    });
    const newUnitB = unit('new-b', {
      url: pageBUrl,
      unit_sha256: newShaB,
      page_text_sha256: newShaB,
    });
    const ctx2 = fixtureContext(bucket, {
      runId: 'extract-term-2',
      now: new Date('2027-01-05T10:00:00.000Z'),
    });
    await runStage(unitsStage([newUnitA, newUnitB]), ctx2, ['ZZ'], { dryRun: false });
    await writeFindings(
      bucket,
      passA(
        newUnitA,
        [finding('holder_name', 'Avery Quinn', 'Avery Quinn, Mayor of Fixture City.')],
        { collected_at: '2027-01-05T10:00:00.000Z' },
      ),
    );
    expect((await runStage(s06Extract, ctx2, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const holders = [];
    for await (const row of readStageRows(
      bucket,
      's06-extract',
      'ZZ',
      'holders',
      HolderRowSchema,
    )) {
      holders.push(row);
    }
    // Newer fresh page extraction wins cleanly; expired and superseded carried holders are dropped.
    expect(holders.map((h) => h.name)).toEqual(['Avery Quinn']);

    // Also verify carried term_end expiry directly when no fresh page exists for the office.
    const expiredOnlyText = '2027 header\nCasey Jordan, Mayor — term ends December 31, 2026.';
    const expiredSha = await storeText(bucket, expiredOnlyText);
    const expiredUnit = unit('expired-a', {
      url: pageAUrl,
      unit_sha256: expiredSha,
      page_text_sha256: expiredSha,
    });
    const ctxSeed = fixtureContext(bucket, {
      runId: 'extract-term-seed',
      now: new Date('2026-12-15T12:00:00.000Z'),
    });
    const ctx3 = fixtureContext(bucket, {
      runId: 'extract-term-3',
      now: new Date('2027-01-05T12:00:00.000Z'),
    });
    // Seed previous output with only the expired holder.
    await runStage(unitsStage([oldUnitA]), ctxSeed, ['ZZ'], { dryRun: false });
    expect((await runStage(s06Extract, ctxSeed, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    await runStage(unitsStage([expiredUnit]), ctx3, ['ZZ'], { dryRun: false });
    expect((await runStage(s06Extract, ctx3, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const afterExpired = [];
    for await (const row of readStageRows(
      bucket,
      's06-extract',
      'ZZ',
      'holders',
      HolderRowSchema,
    )) {
      afterExpired.push(row);
    }
    expect(afterExpired).toEqual([]);
    const meta3 = await readStageMeta(bucket, 's06-extract', 'ZZ');
    const detail3 = meta3?.checks.find((check) => check.name === 'extraction')?.detail ?? '';
    expect(detail3).toContain('carried_term_expired=1');
  });

  it('keeps retired-occupation board members and elected superintendents/city attorneys while logging staff disqualifications by word and office type', () => {
    const boardEntry: QueueEntry = fixtureEntry({
      refs: [
        {
          ref: 'o1',
          kind: 'office',
          key: 'zz-fixture-school-board',
          label: 'Fixture School Board, 5 seats',
        },
      ],
      fields: ['holder_name'],
    });
    const suptEntry: QueueEntry = fixtureEntry({
      refs: [
        {
          ref: 'o1',
          kind: 'office',
          key: 'zz-fixture-superintendent',
          label: 'Fixture County Superintendent of Schools, 1 seat',
        },
      ],
      fields: ['holder_name'],
    });
    const attyEntry: QueueEntry = fixtureEntry({
      refs: [
        {
          ref: 'o1',
          kind: 'office',
          key: 'zz-fixture-city-attorney',
          label: 'Fixture City Attorney, 1 seat',
        },
      ],
      fields: ['holder_name'],
    });
    const uBoard = unit('board-roster', {
      url: 'https://fixture.example.gov/zz/board',
      page_kind: 'roster',
    });
    const uSupt = unit('supt-roster', {
      url: 'https://fixture.example.gov/zz/supt',
      page_kind: 'roster',
    });
    const uAtty = unit('atty-roster', {
      url: 'https://fixture.example.gov/zz/attorney',
      page_kind: 'roster',
    });
    const offices = new Map<string, OfficeSeats>([
      [
        'zz-fixture-school-board',
        {
          seats: 5,
          seats_up_next: 2,
          office_type_id: 'school-board',
          title: 'Fixture School Board',
        },
      ],
      [
        'zz-fixture-superintendent',
        {
          seats: 1,
          seats_up_next: 1,
          office_type_id: 'school-superintendent',
          title: 'Fixture County Superintendent of Schools',
        },
      ],
      [
        'zz-fixture-city-attorney',
        {
          seats: 1,
          seats_up_next: 1,
          office_type_id: 'city-officer',
          title: 'Fixture City Attorney',
        },
      ],
    ]);
    const out = buildExtractOutputs(
      input(
        [uBoard, uSupt, uAtty],
        [
          fixtureFindingsFile({ ...boardEntry, text_sha256: uBoard.unit_sha256 }, [
            finding(
              'holder_name',
              'Avery Quill',
              'Avery Quill is a retired teacher on the School Board',
            ),
            finding('holder_name', 'Blake Marrow', 'Superintendent: Blake Marrow'),
          ]),
          fixtureFindingsFile({ ...suptEntry, text_sha256: uSupt.unit_sha256 }, [
            finding(
              'holder_name',
              'Casey Elected',
              'County Superintendent of Schools: Casey Elected',
            ),
          ]),
          fixtureFindingsFile({ ...attyEntry, text_sha256: uAtty.unit_sha256 }, [
            finding('holder_name', 'Dana Counsel', 'City Attorney: Dana Counsel'),
          ]),
        ],
        [],
        [],
        [],
        offices,
      ),
    );
    expect(out.holders.map((h) => [h.office_key, h.name])).toEqual([
      ['zz-fixture-city-attorney', 'Dana Counsel'],
      ['zz-fixture-school-board', 'Avery Quill'],
      ['zz-fixture-superintendent', 'Casey Elected'],
    ]);
    expect(out.counts).toMatchObject({
      holder_quote_disqualified: 1,
      'holder_quote_disqualified:school-board:superintendent': 1,
    });
  });
});
