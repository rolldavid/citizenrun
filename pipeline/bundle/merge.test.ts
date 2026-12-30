import { createHash } from 'node:crypto';
import { BOfficeSchema, BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BGeometry, BOffice, BResult, BundleManifest, MeetingTime } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { NoticeRow } from '../extract/stage6-files.ts';
import type { Evidence } from '../lib/confidence.ts';
import { UnknownFactFieldError } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { loadPrecinctRollout } from '../lib/data-files.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { WA_ADJUSTMENT } from '../pay/washington-service.ts';
import { MO_BOARD_SERVICE, MI_BOARD_SERVICE } from '../pay/board-service.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { FULL_FILES, emptyRows } from './assemble.ts';
import type { Assembled, AssembledRows, OriginIndex } from './assemble.ts';
import {
  PRECINCT_RAMP_PER_BUNDLE,
  PreviousBundleUnreadable,
  applyDeadlineNotices,
  applyFreshness,
  applyPlausibility,
  applyPrecinctRamp,
  countOneKnownSeatMultiHolderOffices,
  deriveFitsDayJob,
  freshenRows,
  mergeFacts,
  previousPrecincts,
  reconcileBundleDirectoryFunnel,
} from './merge.ts';
import {
  FIXTURE_URL,
  district,
  election,
  geometry,
  jurisdiction,
  office,
  payYear,
  officeRef,
  proof,
  track,
} from './testing/rows.ts';

const NOW = new Date('2026-11-26T12:00:00.000Z');
const DAY = 86_400_000;
const TODAY = '2026-11-26';
const SLUG = 'zz-fixture-county-board-of-commissioners';

function ago(days: number): string {
  return new Date(NOW.getTime() - days * DAY).toISOString();
}

function rowsWith(extra: Partial<AssembledRows>): AssembledRows {
  return { ...emptyRows(), ...extra };
}

function fact(field: string, value: number, evidence: Partial<Evidence> = {}): Fact {
  return {
    table: 'offices',
    key: SLUG,
    field,
    value,
    origin: 's05-deadlines',
    evidence: {
      kind: 'computed',
      value,
      source_url: 'https://example.test/zz/code',
      quote: 'The filing fee is one percent of the annual salary.',
      rule_citation: 'Fixture Code 1-2',
      checked_at: ago(10),
      ...evidence,
    },
  };
}

const ORIGINS: OriginIndex = new Map([
  [`offices|${SLUG}`, { origin: 's04-expand', finishedAt: ago(1) }],
]);

describe('mergeFacts', () => {
  it('keeps an independently reported salary separate from a register daily stipend', () => {
    const rate = proof({ quote: 'Fixture daily rate' });
    const current = office(SLUG, {
      pay_kind: 'stipend',
      pay_period: 'day',
      pay_amount_cents: 12000,
      pay_annual_cents: null,
      field_meta: { pay_kind: rate, pay_period: rate, pay_amount_cents: rate },
    });
    const rows = rowsWith({ offices: [current] });
    expect(mergeFacts(rows, [], ORIGINS, NOW).rows.offices).toEqual([current]);
    const mixed = mergeFacts(rows, [fact('pay_annual_cents', 600000)], ORIGINS, NOW);
    expect(mixed.rows.offices[0]).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: 600000,
    });
    expect(mixed.dropped['daily_pay_mixed_proofs']).toBe(1);
    expect(mixed.rows.offices[0]?.field_meta['pay_period']).toBeUndefined();
  });

  it('expires the five-year Washington ceiling independently of actual pay', () => {
    const annual = proof();
    const limit = proof({ source_url: WA_ADJUSTMENT });
    const cached = office(SLUG, {
      pay_period: 'year',
      pay_kind: 'salary',
      pay_amount_cents: 90000,
      pay_annual_cents: 90000,
      pay_max_cents: 16100,
      pay_max_period: 'day',
      pay_max_annual_cents: 1545600,
      field_meta: {
        pay_period: annual,
        pay_kind: annual,
        pay_amount_cents: annual,
        pay_annual_cents: annual,
        pay_max_cents: limit,
        pay_max_period: limit,
        pay_max_annual_cents: limit,
      },
    });
    const on = (day: string) =>
      mergeFacts(rowsWith({ offices: [cached] }), [], ORIGINS, new Date(day)).rows.offices[0];
    for (const date of ['2024-01-01', '2028-12-31']) expect(on(date)).toEqual(cached);
    for (const date of ['2023-12-31', '2029-01-01']) {
      const result = on(date);
      expect(result).toMatchObject({
        pay_amount_cents: 90000,
        pay_annual_cents: 90000,
        pay_max_cents: null,
        pay_max_period: null,
        pay_max_annual_cents: null,
      });
      expect(result?.field_meta).toEqual({
        pay_period: annual,
        pay_kind: annual,
        pay_amount_cents: annual,
        pay_annual_cents: annual,
      });
    }
  });

  it('does not backfill a governing body from another official’s quoted salary', () => {
    const rows = rowsWith({ offices: [office(SLUG)] });
    const wrong = {
      ...fact('pay_annual_cents', 7000000, {
        kind: 'page',
        quote: 'The Law Director has an annual salary of $70,000.',
      }),
      origin: 's09-local' as const,
    };
    expect(mergeFacts(rows, [wrong], ORIGINS, NOW).rows.offices[0]?.pay_annual_cents).toBeNull();
    // S06 may independently identify the actual Law Director’s office.
    const direct = { ...wrong, origin: 's06-extract' as const };
    expect(mergeFacts(rows, [direct], ORIGINS, NOW).rows.offices[0]?.pay_annual_cents).toBe(
      7000000,
    );
  });

  it.each(['s09-local', 's06-extract'] as const)(
    'rejects cached %s pay ceilings before resolving an independent local rate',
    (origin) => {
      const quote = 'Members receive up to $500 per month.';
      const amount = { ...fact('pay_amount_cents', 50000, { kind: 'page', quote }), origin };
      const period = {
        ...amount,
        field: 'pay_period',
        value: 'month',
        evidence: { ...amount.evidence, value: 'month' },
      };
      const kind = {
        ...amount,
        field: 'pay_kind',
        value: 'stipend',
        evidence: { ...amount.evidence, value: 'stipend' },
      };
      const limit = [amount, period, kind];
      const rows = rowsWith({ offices: [office(SLUG)] });
      const removed = mergeFacts(rows, limit, ORIGINS, NOW);
      expect(removed.dropped).toEqual({ local_rate_unsupported: 3 });
      expect(removed.rows.offices[0]).toMatchObject({
        pay_amount_cents: null,
        pay_period: null,
        pay_kind: null,
        pay_annual_cents: null,
      });
      const independent = {
        ...fact('pay_annual_cents', 450000, {
          kind: 'page',
          quote: 'Members earn $4,500 per year.',
        }),
        origin,
      };
      const current = mergeFacts(rows, [...limit, independent], ORIGINS, NOW);
      expect(current.rows.offices[0]).toMatchObject({
        pay_amount_cents: null,
        pay_period: null,
        pay_kind: null,
        pay_annual_cents: 450000,
      });
      const priorRows = rowsWith({
        offices: [
          office(SLUG, {
            pay_amount_cents: 9000,
            field_meta: { pay_amount_cents: proof({ checked_at: ago(400), confidence: 'high' }) },
          }),
        ],
      });
      const prior = mergeFacts(priorRows, limit, ORIGINS, NOW);
      const fresh = freshenRows(prior.rows, limit, NOW);
      expect(fresh.offices[0]?.field_meta['pay_amount_cents']?.confidence).toBe('medium');
    },
  );

  it('removes the legacy WV school rate, retaining its separate ceiling and lower local proof', () => {
    const limit = proof({ source_url: 'https://code.wvlegislature.gov/18-5-4/' });
    const rows = rowsWith({
      offices: [
        office(SLUG, {
          office_type_id: 'school-board',
          pay_kind: 'per_meeting',
          pay_period: 'meeting',
          pay_amount_cents: 26_000,
          pay_annual_cents: null,
          pay_max_cents: 26_000,
          pay_max_period: 'meeting',
          pay_max_annual_cents: null,
          field_meta: {
            pay_kind: limit,
            pay_period: limit,
            pay_amount_cents: limit,
            pay_max_cents: limit,
            pay_max_period: limit,
          },
        }),
      ],
    });
    const cleared = mergeFacts(rows, [], ORIGINS, NOW).rows.offices[0];
    expect(cleared).toMatchObject({
      pay_amount_cents: null,
      pay_kind: null,
      pay_period: null,
      pay_max_cents: 26_000,
      pay_max_period: 'meeting',
    });
    expect(cleared?.field_meta).toEqual({ pay_max_cents: limit, pay_max_period: limit });
    const local = fact('pay_amount_cents', 20_000, { kind: 'page', quote: '$200 per meeting' });
    const merged = mergeFacts(rows, [local], ORIGINS, NOW).rows.offices[0];
    expect(merged?.pay_amount_cents).toBe(20_000);
    expect(merged?.field_meta['pay_amount_cents']?.source_url).toBe(local.evidence.source_url);
    expect(merged?.pay_max_cents).toBe(26_000);
  });

  it.each([
    [MO_BOARD_SERVICE, 'school-board'],
    [MI_BOARD_SERVICE, 'community-college-board'],
  ])(
    'does not mix base membership from %s with evidence of a separate local payment',
    (url, type) => {
      const rate = proof({ source_url: url });
      const rows = rowsWith({
        offices: [
          office(SLUG, {
            office_type_id: type,
            pay_kind: 'none',
            pay_period: 'year',
            pay_amount_cents: 0,
            pay_annual_cents: 0,
            field_meta: {
              pay_kind: rate,
              pay_period: rate,
              pay_amount_cents: rate,
              pay_annual_cents: rate,
            },
          }),
        ],
      });
      const local = fact('pay_amount_cents', 5000, { kind: 'page', quote: '$50 per meeting' });
      const period = {
        ...fact('pay_period', 0),
        value: 'meeting',
        evidence: { ...local.evidence, value: 'meeting' },
      };
      const positive = mergeFacts(rows, [local, period], ORIGINS, NOW).rows.offices[0];
      expect(positive).toMatchObject({
        pay_amount_cents: 5000,
        pay_period: 'meeting',
        pay_kind: null,
        pay_annual_cents: null,
      });
      expect(positive?.field_meta['pay_annual_cents']).toBeUndefined();
      expect(positive?.field_meta['pay_amount_cents']?.source_url).toBe(local.evidence.source_url);
      expect(
        mergeFacts(rows, [fact('filing_fee_cents', 5000)], ORIGINS, NOW).rows.offices[0]?.pay_kind,
      ).toBe('none');
      expect(
        mergeFacts(rows, [fact('pay_annual_cents', 120000)], ORIGINS, NOW).rows.offices[0],
      ).toMatchObject({
        pay_amount_cents: null,
        pay_kind: null,
        pay_period: null,
        pay_annual_cents: 120000,
      });
    },
  );

  it.each([
    'https://www.flsenate.gov/Session/Bill/2026E/5001E/BillText/er/HTML',
    'https://www.scstatehouse.gov/sess126_2025-2026/appropriations2026/tap1a',
  ])('expires a cached fiscal salary and only its proof for %s', (url) => {
    const rate = proof({ source_url: url });
    const term = proof();
    const cached = office(SLUG, {
      pay_kind: 'salary',
      pay_period: 'year',
      pay_annual_cents: 1_040_000,
      pay_amount_cents: 1_040_000,
      field_meta: {
        pay_kind: rate,
        pay_period: rate,
        pay_amount_cents: rate,
        pay_annual_cents: rate,
        term_years: term,
      },
    });
    const rows = rowsWith({ offices: [cached] });
    const on = (date: string) => mergeFacts(rows, [], ORIGINS, new Date(date)).rows.offices[0];
    const expired = on('2026-06-30');
    expect(expired).toMatchObject({
      pay_kind: null,
      pay_period: null,
      pay_amount_cents: null,
      pay_annual_cents: null,
    });
    expect(expired?.field_meta).toEqual({ term_years: term });
    for (const date of ['2026-07-01', '2027-01-01', '2027-06-30', '2027-07-01']) {
      expect(on(date)).toEqual(cached);
    }
  });

  it.each([
    ['pdf', 7_000_000, '2027-01-05', '2027-01-06'],
    ['html', 12_500_000, '2027-01-06', '2027-01-05'],
  ] as const)(
    'keeps the Maine governor salary from %s only within its period',
    (ext, amount, valid, invalid) => {
      const rate = proof({
        source_url: 'https://legislature.maine.gov/statutes/2/title2sec1.' + ext,
      });
      const cached = office(SLUG, {
        pay_annual_cents: amount,
        field_meta: { pay_annual_cents: rate },
      });
      const rows = rowsWith({ offices: [cached] });
      const on = (date: string) => mergeFacts(rows, [], ORIGINS, new Date(date)).rows.offices[0];
      expect(on(valid)?.pay_annual_cents).toBe(amount);
      expect(on(invalid)?.pay_annual_cents).toBeNull();
      expect(on(invalid)?.field_meta['pay_annual_cents']).toBeUndefined();
    },
  );

  it('invalidates undated and previous-year Ohio county rates without touching independent facts', () => {
    const on = (date: string, citation: string, source: string) => {
      const rate = proof({ source_url: source, rule_citation: citation });
      const rows = rowsWith({
        offices: [
          office(SLUG, {
            pay_kind: 'salary',
            pay_period: 'year',
            pay_annual_cents: 7_841_200,
            pay_amount_cents: 7_841_200,
            field_meta: {
              pay_kind: rate,
              pay_annual_cents: rate,
              pay_amount_cents: rate,
              pay_period: rate,
              term_years: proof(),
            },
          }),
        ],
      });
      return mergeFacts(rows, [], ORIGINS, new Date(date)).rows.offices[0];
    };
    const current = 'https://codes.ohio.gov/ohio-revised-code/section-325.18';
    const old = current + '/12-27-2018';
    const annual = 'Ohio county base 2026, regular terms only';
    expect(on('2026-12-31', annual, old)?.pay_annual_cents).toBe(7_841_200);
    expect(on('2026-12-31', 'R.C. 325.18(B)(2)', current)?.pay_annual_cents).toBeNull();
    expect(on('2027-01-01', annual, old)).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
    });
    expect(on('2027-01-01', annual, old)?.field_meta).toEqual({ term_years: proof() });
    expect(on('2027-01-01', annual, FIXTURE_URL)?.pay_annual_cents).toBe(7_841_200);
  });

  it('drops a cached legislative salary on the day the term changes', () => {
    const old = proof({ source_url: 'https://www.cga.ct.gov/2025/rpt/pdf/2025-R-0151.pdf' });
    const rows = rowsWith({
      offices: [
        office(SLUG, {
          pay_annual_cents: 4_360_000,
          field_meta: { pay_annual_cents: old },
        }),
      ],
    });
    expect(
      mergeFacts(rows, [], ORIGINS, new Date('2027-01-05')).rows.offices[0]?.pay_annual_cents,
    ).toBe(4_360_000);
    const next = mergeFacts(rows, [], ORIGINS, new Date('2027-01-06')).rows.offices[0];
    expect(next?.pay_annual_cents).toBeNull();
    expect(next?.field_meta['pay_annual_cents']).toBeUndefined();
  });

  it("a stage 5 fact fills the office's fee with computed proof", () => {
    const rows = rowsWith({ offices: [office(SLUG)] });
    const out = mergeFacts(rows, [fact('filing_fee_cents', 45_000)], ORIGINS, NOW);
    const merged = out.rows.offices[0];
    expect(merged?.filing_fee_cents).toBe(45_000);
    expect(merged?.field_meta['filing_fee_cents']).toEqual({
      source_url: 'https://example.test/zz/code',
      quote: 'The filing fee is one percent of the annual salary.',
      confidence: 'medium',
      checked_at: ago(10),
      rule_citation: 'Fixture Code 1-2',
    });
    expect(out.conflicts).toBe(0);
  });

  it('a fact disagreeing with a grounded owning value is a conflict capped at medium', () => {
    const owning = office(SLUG, {
      filing_fee_cents: 10_000,
      field_meta: { filing_fee_cents: proof({ source_url: FIXTURE_URL, checked_at: ago(5) }) },
    });
    const agreeing = fact('filing_fee_cents', 10_000, { rule_citation: 'Fixture Code 1-1' });
    const disagreeing = fact('filing_fee_cents', 45_000, { rule_citation: 'Fixture Code 9-9' });
    // Without the disagreeing fact, the statute value and the computed value are two sources: high.
    const agreed = mergeFacts(rowsWith({ offices: [owning] }), [agreeing], ORIGINS, NOW);
    expect(agreed.rows.offices[0]?.field_meta['filing_fee_cents']?.confidence).toBe('high');
    const out = mergeFacts(rowsWith({ offices: [owning] }), [agreeing, disagreeing], ORIGINS, NOW);
    expect(out.rows.offices[0]?.filing_fee_cents).toBe(10_000);
    expect(out.rows.offices[0]?.field_meta['filing_fee_cents']?.confidence).toBe('medium');
    expect(out.conflicts).toBe(1);
  });

  it('leaves rows without facts unchanged', () => {
    const rows = rowsWith({ offices: [office('zz-other', { title: 'Other' })] });
    expect(mergeFacts(rows, [fact('filing_fee_cents', 1)], ORIGINS, NOW).rows.offices).toEqual(
      rows.offices,
    );
  });

  it('ignores candidate-list seats facts on unsized offices so vote_for never breaks seats_known', () => {
    const unsized = office(SLUG, {
      placeholder: false,
      seats: 1,
      seats_known: false,
      seat_count_known: false,
    });
    const voteForTwo: Fact = {
      table: 'offices',
      key: SLUG,
      field: 'seats',
      value: 2,
      origin: 's08-filings',
      evidence: {
        kind: 'dataset',
        value: 2,
        source_url: 'https://example.test/nc/candidate-list',
        quote: 'FIRST CRAVEN SANITARY DISTRICT; vote_for=2',
        rule_citation: null,
        checked_at: ago(1),
      },
    };
    const voteForThree: Fact = {
      ...voteForTwo,
      value: 3,
      evidence: {
        ...voteForTwo.evidence,
        value: 3,
        quote: 'HARKERS ISLAND SANITARY DISTRICT; vote_for=3',
      },
    };
    for (const badFact of [voteForTwo, voteForThree]) {
      const merged = mergeFacts(rowsWith({ offices: [unsized] }), [badFact], ORIGINS, NOW);
      const row = merged.rows.offices[0];
      expect(row?.seats).toBe(1);
      expect(row?.seats_known).toBe(false);
      expect(row?.seat_count_known).toBe(false);
      expect(merged.dropped['filings_seats_ignored']).toBe(1);
      expect(BOfficeSchema.safeParse(row).success).toBe(true);
    }
  });

  it('clears seats_known and seat_count_known when a valid page or statute seats fact resolves', () => {
    const unsized = office(SLUG, {
      placeholder: false,
      seats: 1,
      seats_known: false,
      seat_count_known: false,
    });
    const pageSeats: Fact = {
      table: 'offices',
      key: SLUG,
      field: 'seats',
      value: 5,
      origin: 's06-extract',
      evidence: {
        kind: 'page',
        value: 5,
        source_url: 'https://example.test/zz/board',
        quote: 'The board consists of five elected members.',
        rule_citation: null,
        checked_at: ago(2),
      },
    };
    const fromPage = mergeFacts(rowsWith({ offices: [unsized] }), [pageSeats], ORIGINS, NOW);
    const pageRow = fromPage.rows.offices[0];
    expect(pageRow?.seats).toBe(5);
    expect(pageRow?.seats_known).toBeUndefined();
    expect(pageRow?.seat_count_known).toBeUndefined();
    expect(BOfficeSchema.safeParse(pageRow).success).toBe(true);

    const statuteSeats: Fact = {
      table: 'offices',
      key: SLUG,
      field: 'seats',
      value: 3,
      origin: 's04-expand',
      evidence: {
        kind: 'statute',
        value: 3,
        source_url: 'https://example.test/zz/statute',
        quote: 'Each district board shall have three members.',
        rule_citation: 'Fixture Stat. 10-1',
        checked_at: ago(2),
      },
    };
    const fromLaw = mergeFacts(rowsWith({ offices: [unsized] }), [statuteSeats], ORIGINS, NOW);
    const lawRow = fromLaw.rows.offices[0];
    expect(lawRow?.seats).toBe(3);
    expect(lawRow?.seats_known).toBeUndefined();
    expect(lawRow?.seat_count_known).toBeUndefined();
    expect(BOfficeSchema.safeParse(lawRow).success).toBe(true);
  });

  it('leaves seats and seats_known untouched when multiple page seats facts disagree', () => {
    const unsized = office(SLUG, {
      placeholder: false,
      seats: 1,
      seats_known: false,
      seat_count_known: false,
    });
    const pageA: Fact = {
      table: 'offices',
      key: SLUG,
      field: 'seats',
      value: 3,
      origin: 's06-extract',
      evidence: {
        kind: 'page',
        value: 3,
        source_url: 'https://example.test/zz/board-a',
        quote: 'The board has three members.',
        rule_citation: null,
        checked_at: ago(2),
      },
    };
    const pageB: Fact = {
      table: 'offices',
      key: SLUG,
      field: 'seats',
      value: 5,
      origin: 's06-extract',
      evidence: {
        kind: 'page',
        value: 5,
        source_url: 'https://example.test/zz/board-b',
        quote: 'The board has five members.',
        rule_citation: null,
        checked_at: ago(1),
      },
    };
    const merged = mergeFacts(rowsWith({ offices: [unsized] }), [pageA, pageB], ORIGINS, NOW);
    const row = merged.rows.offices[0];
    expect(row?.seats).toBe(1);
    expect(row?.seats_known).toBe(false);
    expect(row?.seat_count_known).toBe(false);
    expect(merged.dropped['seats_page_conflict']).toBe(1);
    expect(BOfficeSchema.safeParse(row).success).toBe(true);
  });

  it('protects verified whole-board seat counts from smaller page-derived facts while keeping admin-stated updates', () => {
    const brainerd = office('mn-brainerd-city-council', {
      placeholder: false,
      seats: 7,
      body_size: 7,
      field_meta: {
        seats: {
          source_url: 'https://example.test/mn/brainerd-charter',
          quote: null,
          confidence: 'low',
          checked_at: ago(5),
        },
        body_size: {
          source_url: 'https://example.test/mn/brainerd-charter',
          quote: null,
          confidence: 'low',
          checked_at: ago(5),
        },
      },
    });
    const origins = new Map([
      ['offices|mn-brainerd-city-council', { origin: 's04-expand' as const, finishedAt: ago(5) }],
    ]);
    const smallerPageFact: Fact = {
      table: 'offices',
      key: 'mn-brainerd-city-council',
      field: 'seats',
      value: 1,
      origin: 's06-extract',
      evidence: {
        kind: 'page',
        value: 1,
        source_url: 'https://example.test/mn/brainerd-page',
        quote: 'One council seat represents each ward.',
        rule_citation: null,
        checked_at: ago(1),
      },
    };
    const mergedPage = mergeFacts(
      rowsWith({ offices: [brainerd] }),
      [smallerPageFact],
      origins,
      NOW,
    );
    expect(mergedPage.rows.offices[0]?.seats).toBe(7);
    expect(mergedPage.rows.offices[0]?.body_size).toBe(7);
    expect(mergedPage.dropped['seats_page_smaller_than_body']).toBe(1);

    // An admin/field-report resolution explicitly stating a seat count still wins and remains known.
    const adminFact: Fact = {
      table: 'offices',
      key: 'mn-brainerd-city-council',
      field: 'seats',
      value: 5,
      origin: 's06-extract',
      evidence: {
        kind: 'field_report',
        value: 5,
        source_url: 'https://example.test/mn/brainerd-charter-amendment',
        quote: 'The amended charter sets the council at five seats.',
        rule_citation: null,
        checked_at: ago(1),
      },
    };
    const mergedAdmin = mergeFacts(rowsWith({ offices: [brainerd] }), [adminFact], origins, NOW);
    expect(mergedAdmin.rows.offices[0]?.seats).toBe(5);
    expect(mergedAdmin.rows.offices[0]?.seats_known).toBeUndefined();
    expect(mergedAdmin.rows.offices[0]?.seat_count_known).toBeUndefined();
  });

  it('counts offices with one known seat and multiple sitting holders', () => {
    const knownOne = office('zz-mayor', { placeholder: false, seats: 1 });
    const unknownOne = office('zz-county-party', {
      placeholder: false,
      seats: 1,
      seats_known: false,
      seat_count_known: false,
    });
    const placeholderOne = office('zz-placeholder', { placeholder: true, seats: 1 });
    const multiSeat = office('zz-council', { placeholder: false, seats: 5, body_size: 5 });
    const mkHolder = (officeKey: string, n: number, until: string | null = null) => ({
      source_key: `${officeKey}|person-${String(n)}`,
      office_key: officeKey,
      person_key: `person-${String(n)}`,
      seat_label: null,
      since: null,
      until,
      term_end: null,
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      not_running_announced: null,
      appointed: null,
      party: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {},
    });
    const summary = countOneKnownSeatMultiHolderOffices(
      [knownOne, unknownOne, placeholderOne, multiSeat],
      [
        mkHolder('zz-mayor', 1),
        mkHolder('zz-mayor', 2),
        mkHolder('zz-mayor', 3, '2026-01-01'),
        mkHolder('zz-county-party', 1),
        mkHolder('zz-county-party', 2),
        mkHolder('zz-placeholder', 1),
        mkHolder('zz-placeholder', 2),
        mkHolder('zz-council', 1),
        mkHolder('zz-council', 2),
      ],
    );
    expect(summary).toEqual({
      nonPlaceholder: 1,
      placeholder: 1,
      total: 2,
      nonPlaceholderSlugs: ['zz-mayor'],
    });
  });
});

describe('stage 6 facts', () => {
  const PAY_PAGE = 'https://example.test/zz/county/pay';
  const PAY_PAGE_2 = 'https://example.test/zz/county/budget';
  const PAY_QUOTE = 'Each commissioner receives an annual salary of $12,000.';

  function pageFact(kind: 'page' | 'page_two_pass', url: string, value = 1_200_000): Fact {
    return {
      table: 'offices',
      key: SLUG,
      field: 'pay_annual_cents',
      value,
      origin: 's06-extract',
      evidence: {
        kind,
        value,
        source_url: url,
        quote: PAY_QUOTE,
        rule_citation: null,
        checked_at: ago(3),
      },
    };
  }

  it('stage 6 page facts merge by PIPE-confidence', () => {
    // A page value alone: one grounded source, Medium, with the page's proof.
    const alone = mergeFacts(
      rowsWith({ offices: [office(SLUG)] }),
      [pageFact('page', PAY_PAGE)],
      ORIGINS,
      NOW,
    );
    expect(alone.rows.offices[0]?.pay_annual_cents).toBe(1_200_000);
    expect(alone.rows.offices[0]?.field_meta['pay_annual_cents']).toEqual({
      source_url: PAY_PAGE,
      quote: PAY_QUOTE,
      confidence: 'medium',
      checked_at: ago(3),
    });
    expect(alone.conflicts).toBe(0);

    // The same value from two pages: two sources, High.
    const two = mergeFacts(
      rowsWith({ offices: [office(SLUG)] }),
      [pageFact('page', PAY_PAGE), pageFact('page', PAY_PAGE_2)],
      ORIGINS,
      NOW,
    );
    expect(two.rows.offices[0]?.field_meta['pay_annual_cents']?.confidence).toBe('high');

    // Against a grounded statute value: the statute wins at Medium and the conflict is counted.
    const statute = office(SLUG, {
      pay_annual_cents: 1_000_000,
      field_meta: { pay_annual_cents: proof({ source_url: FIXTURE_URL, checked_at: ago(5) }) },
    });
    const against = mergeFacts(
      rowsWith({ offices: [statute] }),
      [pageFact('page', PAY_PAGE)],
      ORIGINS,
      NOW,
    );
    expect(against.rows.offices[0]?.pay_annual_cents).toBe(1_000_000);
    expect(against.rows.offices[0]?.field_meta['pay_annual_cents']).toMatchObject({
      source_url: FIXTURE_URL,
      confidence: 'medium',
    });
    expect(against.conflicts).toBe(1);

    // Two agreeing passes on one page are one source: Medium, never High (D-073).
    const twoPass = mergeFacts(
      rowsWith({ offices: [office(SLUG)] }),
      [pageFact('page_two_pass', PAY_PAGE)],
      ORIGINS,
      NOW,
    );
    expect(twoPass.rows.offices[0]?.field_meta['pay_annual_cents']?.confidence).toBe('medium');
  });

  it('applyDeadlineNotices runs before mergeFacts and appends created rows', () => {
    const CITY = 'zz-fixture-city-council';
    const general = `${SLUG}|2026-11-03|general|`;
    const notice = (extra: Partial<NoticeRow>): NoticeRow => ({
      ref_kind: 'office',
      ref_key: SLUG,
      unit_sha256: 'a'.repeat(64),
      url: 'https://example.test/zz/clerk/notice',
      field: 'filing_closes',
      value: '2026-08-14',
      election_date: '2026-11-03',
      evidence_kind: 'notice',
      quote: 'Filing closes August 14, 2026.',
      checked_at: ago(2),
      ...extra,
    });
    const rows = rowsWith({
      jurisdictions: [
        jurisdiction('census:990001', { kind: 'county' }),
        jurisdiction('census:990002', { kind: 'city', name: 'Fixture City' }),
      ],
      offices: [
        office(SLUG, { jurisdiction_key: 'census:990001', partisan: false }),
        office(CITY, { jurisdiction_key: 'census:990002', partisan: false }),
      ],
      elections: [election(SLUG, '2026-11-03')],
      filing_tracks: [
        track(general, { opens_on: null, closes_on: '2026-08-14', checked_at: ago(30) }),
      ],
    });
    const noticed = applyDeadlineNotices(
      rows,
      [notice({}), notice({ ref_key: CITY, value: '2027-01-29', election_date: '2027-04-06' })],
      TODAY,
      NOW,
      new Map([['ZZ', ago(1)]]),
    );
    expect(noticed.rows.elections.map((e) => e.source_key)).toEqual([
      general,
      `${CITY}|2027-04-06|general|`,
    ]);
    expect(noticed.rows.filing_tracks.map((t) => [t.source_key, t.basis, t.confidence])).toEqual([
      [`${general}|nonpartisan`, 'both', 'high'],
      [`${CITY}|2027-04-06|general||nonpartisan`, 'scraped', 'medium'],
    ]);
    expect(noticed.counts).toEqual({ notice_matched: 1, notice_filled: 1, notice_created: 1 });
    // The merge then runs on the settled rows and keeps them.
    const merged = mergeFacts(noticed.rows, [fact('filing_fee_cents', 45_000)], ORIGINS, NOW);
    expect(merged.rows.filing_tracks).toEqual(noticed.rows.filing_tracks);
    expect(merged.rows.elections).toEqual(noticed.rows.elections);
    expect(merged.rows.offices[0]?.filing_fee_cents).toBe(45_000);
    // With no notices nothing changes.
    expect(applyDeadlineNotices(rows, [], TODAY, NOW, new Map()).rows).toBe(rows);
  });

  it('an election date resolved from a notice is freshened once, not twice', () => {
    const general = `${SLUG}|2026-11-03|general|`;
    const old = proof({ source_url: 'https://example.test/zz/schedule', checked_at: ago(400) });
    const rows = rowsWith({
      jurisdictions: [jurisdiction('census:990001', { kind: 'county' })],
      offices: [office(SLUG, { jurisdiction_key: 'census:990001', partisan: false })],
      elections: [election(SLUG, '2026-11-03', { field_meta: { election_date: old } })],
    });
    const noticed = applyDeadlineNotices(
      rows,
      [
        {
          ref_kind: 'office',
          ref_key: SLUG,
          unit_sha256: 'a'.repeat(64),
          url: 'https://example.test/zz/clerk/notice',
          field: 'election_date',
          value: '2026-11-03',
          election_date: '2026-11-03',
          evidence_kind: 'notice',
          quote: 'The general election is November 3, 2026.',
          checked_at: ago(200),
        },
      ],
      TODAY,
      NOW,
      new Map([['ZZ', ago(1)]]),
    );
    // Two sources give High; 200 days since the newest check drops it to Medium once.
    expect(noticed.rows.elections[0]?.field_meta['election_date']?.confidence).toBe('medium');
    expect(noticed.settled).toEqual([`elections|${general}|election_date`]);
    const fresh = freshenRows(noticed.rows, [], NOW, noticed.settled);
    expect(fresh.elections[0]?.field_meta['election_date']?.confidence).toBe('medium');
    expect(
      freshenRows(noticed.rows, [], NOW).elections[0]?.field_meta['election_date']?.confidence,
    ).toBe('low');
  });
});

describe('placeholder offices', () => {
  const PLACEHOLDER = 'zz-fixture-city';
  const PLACEHOLDER_ORIGINS: OriginIndex = new Map([
    [`offices|${PLACEHOLDER}`, { origin: 's04-expand', finishedAt: ago(1) }],
  ]);

  function extractFact(field: string, value: string | number): Fact {
    return {
      table: 'offices',
      key: PLACEHOLDER,
      field,
      value,
      origin: 's06-extract',
      evidence: {
        kind: 'page',
        value,
        source_url: 'https://example.test/zz/city/elections',
        quote: 'Candidates file with the county board of elections.',
        rule_citation: null,
        checked_at: ago(3),
      },
    };
  }

  function placeholder(extra: Parameters<typeof office>[1] = {}) {
    return office(PLACEHOLDER, { title: 'Fixture city', placeholder: true, ...extra });
  }

  it('a stage 6 where-to-file fact never reaches a placeholder office', () => {
    const out = mergeFacts(
      rowsWith({ offices: [placeholder()] }),
      [extractFact('where_to_file', 'the county board of elections')],
      PLACEHOLDER_ORIGINS,
      NOW,
    );
    const merged = out.rows.offices[0];
    expect(merged?.where_to_file).toBeNull();
    expect(merged?.field_meta['where_to_file']).toBeUndefined();
  });

  it('counts each drop by field and source, and leaves other fields and offices alone', () => {
    const template = placeholder({
      filing_fee_cents: 5_000,
      term_years: 4,
      field_meta: { filing_fee_cents: proof(), term_years: proof() },
    });
    const real = office(SLUG);
    const out = mergeFacts(
      rowsWith({ offices: [template, real] }),
      [
        extractFact('where_to_file', 'the county board of elections'),
        extractFact('pay_annual_cents', 1_200_000),
        fact('signatures_required', 25),
      ],
      new Map([...PLACEHOLDER_ORIGINS, ...ORIGINS]),
      NOW,
    );
    const [merged, kept] = out.rows.offices;
    expect(merged).toMatchObject({
      pay_annual_cents: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      term_years: 4,
    });
    expect(Object.keys(merged?.field_meta ?? {})).toEqual(['term_years']);
    // The stage 5 fact is keyed to the real office, which keeps it.
    expect(kept?.signatures_required).toBe(25);
    expect(out.dropped).toEqual({
      'placeholder_dropped:filing_fee_cents:s04-expand': 1,
      'placeholder_dropped:pay_annual_cents:s06-extract': 1,
      'placeholder_dropped:where_to_file:s06-extract': 1,
    });
  });

  it('drops every pay column of a placeholder office, per-meeting pay included', () => {
    const template = placeholder({
      pay_kind: 'per_meeting',
      pay_amount_cents: 7_500,
      pay_period: 'meeting',
      pay_change_note: 'Raised by ordinance.',
      field_meta: { pay_amount_cents: proof() },
    });
    const out = mergeFacts(rowsWith({ offices: [template] }), [], PLACEHOLDER_ORIGINS, NOW);
    expect(out.rows.offices[0]).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_change_note: null,
    });
    expect(out.rows.offices[0]?.field_meta['pay_amount_cents']).toBeUndefined();
    expect(out.dropped).toEqual({
      'placeholder_dropped:pay_kind:s04-expand': 1,
      'placeholder_dropped:pay_amount_cents:s04-expand': 1,
      'placeholder_dropped:pay_period:s04-expand': 1,
      'placeholder_dropped:pay_change_note:s04-expand': 1,
    });
  });

  it('drops nothing when no placeholder office has such a value', () => {
    const out = mergeFacts(
      rowsWith({ offices: [placeholder(), office(SLUG)] }),
      [fact('filing_fee_cents', 45_000)],
      new Map([...PLACEHOLDER_ORIGINS, ...ORIGINS]),
      NOW,
    );
    expect(out.dropped).toEqual({});
    expect(out.rows.offices[1]?.filing_fee_cents).toBe(45_000);
  });
});

describe('body page and contact page facts (revision 21)', () => {
  // Fixture values only: the host, the page and the link texts are made up.
  const PAGE = 'https://fixture-county.example.test/board-of-commissioners';
  const CONTACT = 'https://fixture-county.example.test/board-of-commissioners/contact';
  const READ_ON = 'https://fixture-county.example.test/government';

  function linkFact(field: 'body_page_url' | 'contact_url', value: string, quote: string): Fact {
    return {
      table: 'offices',
      key: SLUG,
      field,
      value,
      origin: 's09-local',
      evidence: {
        kind: 'page',
        value,
        source_url: READ_ON,
        quote,
        rule_citation: null,
        checked_at: ago(2),
      },
    };
  }

  /** An office as a stage output parses it: a stage that writes neither link leaves both keys out. */
  function stageOffice(slug: string): BOffice {
    const written: Record<string, unknown> = { ...office(slug) };
    delete written['body_page_url'];
    delete written['contact_url'];
    return BOfficeSchema.parse(written);
  }

  it('a link fact sets the link and its proof on an office whose stage wrote neither link', () => {
    const owning = stageOffice(SLUG);
    const other = stageOffice('zz-fixture-county-sheriff');
    expect(Object.hasOwn(owning, 'body_page_url') || Object.hasOwn(owning, 'contact_url')).toBe(
      false,
    );
    const out = mergeFacts(
      rowsWith({ offices: [owning, other] }),
      [
        linkFact('body_page_url', PAGE, 'Board of Commissioners'),
        linkFact('contact_url', CONTACT, 'Contact the Board'),
      ],
      ORIGINS,
      NOW,
    );
    const [merged, untouched] = out.rows.offices;
    expect(merged?.body_page_url).toBe(PAGE);
    expect(merged?.contact_url).toBe(CONTACT);
    expect(merged?.field_meta['body_page_url']).toEqual({
      source_url: READ_ON,
      quote: 'Board of Commissioners',
      confidence: 'medium',
      checked_at: ago(2),
    });
    expect(merged?.field_meta['contact_url']?.quote).toBe('Contact the Board');
    expect(BOfficeSchema.safeParse(merged).success).toBe(true);
    // An office with no link fact is left as its stage wrote it.
    expect(untouched).toBe(other);
    expect(out.conflicts).toBe(0);
  });

  it('a fact naming a column no office has still throws', () => {
    const unknown: Fact = { ...linkFact('body_page_url', PAGE, 'Board'), field: 'body_page_link' };
    expect(() =>
      mergeFacts(rowsWith({ offices: [stageOffice(SLUG)] }), [unknown], ORIGINS, NOW),
    ).toThrow(UnknownFactFieldError);
  });
});

describe('freshness', () => {
  it('a medium value checked 181 days ago becomes low; 180 days stays medium', () => {
    expect(applyFreshness(proof({ checked_at: ago(181) }), NOW).confidence).toBe('low');
    expect(applyFreshness(proof({ checked_at: ago(180) }), NOW).confidence).toBe('medium');
  });

  it('a high value becomes medium once, not twice', () => {
    const high = proof({ confidence: 'high', checked_at: ago(400) });
    expect(applyFreshness(high, NOW).confidence).toBe('medium');
    const rows = rowsWith({
      offices: [office(SLUG, { term_years: 4, field_meta: { term_years: high } })],
    });
    const fresh = freshenRows(rows, [], NOW);
    expect(fresh.offices[0]?.field_meta['term_years']?.confidence).toBe('medium');
  });

  it("skips the fields the merge produced and drops stale tracks' and powers' own levels", () => {
    const stale = proof({ checked_at: ago(200) });
    const rows = rowsWith({
      offices: [
        office(SLUG, {
          filing_fee_cents: 1,
          term_years: 4,
          field_meta: { filing_fee_cents: stale, term_years: stale },
        }),
      ],
      filing_tracks: [track(`${SLUG}|2027-11-02|general|`, { checked_at: ago(200) })],
    });
    const fresh = freshenRows(rows, [fact('filing_fee_cents', 1)], NOW);
    expect(fresh.offices[0]?.field_meta['filing_fee_cents']?.confidence).toBe('medium');
    expect(fresh.offices[0]?.field_meta['term_years']?.confidence).toBe('low');
    expect(fresh.filing_tracks[0]?.confidence).toBe('low');
  });
});

describe('deriveFitsDayJob', () => {
  type Row = [boolean | null, number | null, MeetingTime[] | null, 'yes' | 'likely' | 'no' | null];
  it.each<Row>([
    [true, 10, ['evenings'], 'no'],
    [null, 35, null, 'no'],
    [false, 15, ['daytime', 'evenings'], 'no'],
    [null, 8, ['daytime'], 'likely'],
    [null, null, ['daytime'], 'no'],
    [null, null, null, null],
    [false, 12, ['evenings', 'weekends'], 'yes'],
    [null, 25, ['evenings'], 'likely'],
    [false, null, null, 'likely'],
    [null, null, [], 'likely'],
  ])(
    "fits_day_job follows 05's table: %s, %s, %j gives %s",
    (fullTime, hours, meetings, expected) => {
      const derived = deriveFitsDayJob(
        office(SLUG, {
          full_time: fullTime,
          hours_per_week: hours,
          meeting_times: meetings,
          fits_day_job: 'yes',
        }),
      );
      expect(derived.fits_day_job).toBe(expected);
    },
  );
});

describe('applyPlausibility', () => {
  it('an annual pay above the plausible limit is dropped with its proof', () => {
    const rows = rowsWith({
      offices: [
        office(SLUG, {
          pay_annual_cents: 60_000_000,
          term_years: 4,
          field_meta: { pay_annual_cents: proof(), term_years: proof() },
        }),
      ],
    });
    const out = applyPlausibility(rows, new Map(), TODAY);
    expect(out.rows.offices[0]?.pay_annual_cents).toBeNull();
    expect(out.rows.offices[0]?.field_meta).toEqual({ term_years: proof() });
    expect(out.dropped).toEqual({ 'plausibility_dropped:pay_annual': 1 });
  });

  it('withholds an implausible daily stipend as a group, preserving independent proofs', () => {
    const rate = proof();
    const rows = rowsWith({
      offices: [
        office(SLUG, {
          pay_kind: 'stipend',
          pay_period: 'day',
          pay_amount_cents: 500001,
          field_meta: {
            pay_kind: rate,
            pay_period: rate,
            pay_amount_cents: rate,
            term_years: rate,
          },
        }),
      ],
    });
    const out = applyPlausibility(rows, new Map(), TODAY);
    expect(out.rows.offices[0]).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      field_meta: { term_years: rate },
    });
    expect(out.dropped).toEqual({ 'plausibility_dropped:pay_per_day': 1 });
  });

  it("pay within the template's pay_range is kept", () => {
    const rows = rowsWith({
      offices: [
        office(SLUG, { pay_annual_cents: 60_000_000, field_meta: { pay_annual_cents: proof() } }),
      ],
    });
    const refs = new Map([
      [SLUG, officeRef(SLUG, { pay_range: { min_cents: 0, max_cents: 70_000_000 } })],
    ]);
    const out = applyPlausibility(rows, refs, TODAY);
    expect(out.rows.offices[0]?.pay_annual_cents).toBe(60_000_000);
    expect(out.dropped).toEqual({});
  });

  it('signatures of 0 pass', () => {
    const key = `${SLUG}|2027-11-02|general|`;
    const rows = rowsWith({
      offices: [
        office(SLUG, { signatures_required: 0, field_meta: { signatures_required: proof() } }),
      ],
      elections: [election(SLUG, '2027-11-02')],
      filing_tracks: [track(key, { signatures: 0 })],
    });
    const out = applyPlausibility(rows, new Map(), TODAY);
    expect(out.rows.offices[0]?.signatures_required).toBe(0);
    expect(out.rows.filing_tracks[0]?.signatures).toBe(0);
    expect(out.dropped).toEqual({});
  });

  it('a seat count of 0 drops the office with its elections and tracks', () => {
    const key = `${SLUG}|2027-11-02|general|`;
    const rows = rowsWith({
      offices: [office(SLUG, { seats: 0 }), office('zz-kept')],
      office_pay_years: [payYear(SLUG), payYear('zz-kept')],
      elections: [election(SLUG, '2027-11-02'), election('zz-kept', '2027-11-02')],
      filing_tracks: [track(key), track('zz-kept|2027-11-02|general|')],
    });
    const out = applyPlausibility(rows, new Map(), TODAY);
    expect(out.rows.offices.map((o) => o.source_key)).toEqual(['zz-kept']);
    expect(out.rows.office_pay_years).toEqual([payYear('zz-kept')]);
    expect(out.rows.elections.map((e) => e.office_key)).toEqual(['zz-kept']);
    expect(out.rows.filing_tracks.map((t) => t.election_key)).toEqual([
      'zz-kept|2027-11-02|general|',
    ]);
    expect(out.dropped).toEqual({ office_implausible: 1 });
  });

  it('an election more than five years away is dropped with its tracks', () => {
    const key = `${SLUG}|2032-11-02|general|`;
    const rows = rowsWith({
      offices: [office(SLUG)],
      elections: [election(SLUG, '2032-11-02')],
      filing_tracks: [track(key)],
    });
    const out = applyPlausibility(rows, new Map(), TODAY);
    expect(out.rows.elections).toEqual([]);
    expect(out.rows.filing_tracks).toEqual([]);
    expect(out.dropped).toEqual({ 'plausibility_dropped:date_in_range': 1 });
  });

  it("an election within its office's term plus one year is kept; its tracks keep the 5-year rule", () => {
    const senate = 'zz-fixture-us-senate-class-2';
    const judge = 'zz-fixture-supreme-court-seat-1';
    const house = 'zz-fixture-state-house-district-1';
    const senateKey = `${senate}|2032-11-02|general|`;
    const rows = rowsWith({
      offices: [
        office(senate, { office_type_id: 'us-senate', term_years: 6 }),
        office(judge, { term_years: 12 }),
        office(house, { term_years: 4 }),
      ],
      elections: [
        election(senate, '2032-11-02'),
        election(judge, '2038-11-06'),
        election(house, '2033-11-08'),
      ],
      filing_tracks: [track(senateKey, { closes_on: '2032-03-01' })],
    });
    const out = applyPlausibility(rows, new Map(), TODAY);
    expect(out.rows.elections.map((e) => e.office_key)).toEqual([senate, judge]);
    expect(out.rows.filing_tracks).toEqual([]);
    expect(out.dropped).toEqual({ 'plausibility_dropped:date_in_range': 2 });
  });

  it('a track closing after its election loses that date and its hour', () => {
    const key = `${SLUG}|2027-11-02|general|`;
    const rows = rowsWith({
      offices: [office(SLUG)],
      elections: [election(SLUG, '2027-11-02')],
      filing_tracks: [
        track(key, {
          closes_on: '2027-11-05',
          closes_time: '17:00',
          field_meta: { closes_on: proof(), closes_time: proof() },
        }),
      ],
    });
    const out = applyPlausibility(rows, new Map(), TODAY);
    expect(out.rows.filing_tracks[0]).toMatchObject({
      closes_on: null,
      closes_time: null,
      field_meta: {},
    });
    expect(out.dropped).toEqual({ 'plausibility_dropped:closes_before_election': 1 });
  });
});

describe('applyPlausibility: past elections from the results history', () => {
  const today = '2026-12-14';
  const house = 'zz-fixture-state-house-district-1';
  const date = '2018-11-06';
  const key = `${house}|${date}|general|`;
  const checkedAt = '2026-12-01T00:00:00.000Z';

  function result(extra: Partial<BResult> = {}): BResult {
    return {
      source_key: key,
      office_key: house,
      election_key: null,
      election_date: date,
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      total_votes: 1000,
      winner_votes: 600,
      margin_votes: 200,
      contested: true,
      yes_votes: null,
      no_votes: null,
      retained: null,
      takes_office_on: null,
      takes_office_basis: null,
      candidates: null,
      certified: true,
      source_url: FIXTURE_URL,
      checked_at: checkedAt,
      ...extra,
    };
  }

  it('a 2018 certified general gives an election row that survives the merge', () => {
    const rows = rowsWith({ offices: [office(house, { term_years: 2 })], results: [result()] });
    const out = applyPlausibility(rows, new Map(), today);
    expect(out.rows.elections).toEqual([
      election(house, date, {
        field_meta: {
          election_date: {
            source_url: FIXTURE_URL,
            quote: null,
            confidence: 'low',
            checked_at: checkedAt,
          },
        },
      }),
    ]);
    expect(out.dropped).toEqual({});
  });

  it('an election row the rows hold already is kept as it is, and survives', () => {
    const known = election(house, date, { turnout_class: 'presidential_general' });
    const rows = rowsWith({
      offices: [office(house)],
      elections: [known],
      results: [result()],
    });
    const out = applyPlausibility(rows, new Map(), today);
    expect(out.rows.elections).toEqual([known]);
  });

  it('an uncertified 2018 date is still dropped', () => {
    const rows = rowsWith({
      offices: [office(house)],
      elections: [election(house, date)],
      results: [result({ certified: false })],
    });
    const out = applyPlausibility(rows, new Map(), today);
    expect(out.rows.elections).toEqual([]);
    expect(out.dropped).toEqual({ 'plausibility_dropped:date_in_range': 1 });
  });

  it('a certified result of an office the bundle lacks gives no election', () => {
    const rows = rowsWith({ offices: [office('zz-other')], results: [result()] });
    expect(applyPlausibility(rows, new Map(), today).rows.elections).toEqual([]);
  });

  it('a past election keeps its tracks only within the 5-year rule', () => {
    const rows = rowsWith({
      offices: [office(house)],
      results: [result()],
      filing_tracks: [track(key, { closes_on: '2018-06-01' })],
    });
    const out = applyPlausibility(rows, new Map(), today);
    expect(out.rows.elections.map((e) => e.source_key)).toEqual([key]);
    expect(out.rows.filing_tracks).toEqual([]);
    expect(out.dropped).toEqual({ 'plausibility_dropped:date_in_range': 1 });
  });
});

describe('the precinct ramp', () => {
  type Built = {
    rows: AssembledRows;
    refs: (readonly [string, OfficeRefRow])[];
    geometry: BGeometry[];
  };
  /** The two large cases build 70,000 and 100,000 offices. */
  const LARGE = 30_000;

  /**
   * A rollout state with `precincts` precinct offices on one invented voting district of its county
   * 001 (one with an election and a track), and that county's stand-in office marked `county` with
   * its election and track, its county committee office unmarked.
   */
  function rolloutState(state: string, fips: string, precincts: number): Built {
    const party = `party:${state}:${fips}001:democratic`;
    const vtd = `tiger:vtd:${fips}001000001`;
    const approx = `county_approx:${party}`;
    const base = office('x', {
      jurisdiction_key: party,
      district_key: vtd,
      office_type_id: 'party-precinct-committee',
      party_selection: 'primary_ballot',
    });
    const rows = emptyRows();
    const refs: (readonly [string, OfficeRefRow])[] = [];
    // Only the marker of a ref is read: the precinct offices share one.
    const precinctRef = officeRef(`${state.toLowerCase()}-precinct`, { ramp: 'precinct' });
    for (let i = 0; i < precincts; i++) {
      const slug = `${state.toLowerCase()}-precinct-${String(i)}`;
      rows.offices.push({ ...base, source_key: slug, slug });
      refs.push([slug, precinctRef]);
    }
    const first = `${state.toLowerCase()}-precinct-0`;
    const standIn = `${state.toLowerCase()}-county-precinct`;
    const committee = `${state.toLowerCase()}-county-committee`;
    rows.offices.push(
      office(standIn, {
        jurisdiction_key: party,
        district_key: approx,
        office_type_id: 'party-precinct-committee',
        party_selection: 'primary_ballot',
      }),
      office(committee, {
        jurisdiction_key: party,
        district_key: approx,
        office_type_id: 'party-committee',
        party_selection: 'primary_ballot',
      }),
    );
    refs.push([standIn, officeRef(standIn, { ramp: 'county' })], [committee, officeRef(committee)]);
    for (const slug of [first, standIn]) {
      const e = election(slug, '2028-05-02', { kind: 'primary', party: 'democratic' });
      rows.elections.push(e);
      rows.filing_tracks.push(track(e.source_key));
    }
    rows.jurisdictions.push(jurisdiction(party, { kind: 'party' }));
    rows.districts.push(
      district(vtd, { jurisdiction_key: `state:${state}`, level: 'special' }),
      district(approx, { jurisdiction_key: party, geometry_quality: 'county_approx' }),
    );
    return { rows, refs, geometry: [geometry(vtd), geometry(approx, { lookup_wkb: null })] };
  }

  function assembled(states: Record<string, Built>): Assembled {
    const entries = Object.entries(states);
    return {
      states: entries.map(([state, built]) => ({
        state,
        rows: built.rows,
        facts: built.rows.offices.slice(0, 1).map((row): Fact => ({
          table: 'offices',
          key: row.source_key,
          field: 'filing_fee_cents',
          value: 100,
          origin: 's05-deadlines',
          evidence: {
            kind: 'computed',
            value: 100,
            source_url: FIXTURE_URL,
            quote: 'Fixture fee.',
            rule_citation: 'Fixture Code 1-2',
            checked_at: '2026-11-01T00:00:00.000Z',
          },
        })),
        origins: new Map(),
        counts: {},
      })),
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      geometry: new Map(entries.map(([state, built]) => [state, built.geometry])),
      zipCentroids: [],
      officeRefs: new Map(entries.flatMap(([, built]) => built.refs)),
      assets: [],
      electorContests: [],
      nationPeople: new Map(),
    };
  }

  function stateRows(out: Assembled, state: string): AssembledRows {
    const found = out.states.find((s) => s.state === state);
    if (found === undefined) throw new Error(`no state ${state}`);
    return found.rows;
  }

  /** Each party jurisdiction's stand-in and precinct offices never sit in one bundle together. */
  function oneFormPerCounty(out: Assembled): void {
    for (const state of out.states) {
      const forms = new Map<string, Set<string>>();
      for (const row of state.rows.offices) {
        const form = out.officeRefs.get(row.slug)?.ramp;
        if (form === undefined) continue;
        const seen = forms.get(row.jurisdiction_key) ?? new Set();
        seen.add(form);
        forms.set(row.jurisdiction_key, seen);
      }
      for (const seen of forms.values()) expect(seen.size).toBe(1);
    }
  }

  it('admits Idaho from the checked-in rollout while Texas keeps its county form', async () => {
    const order = (await loadPrecinctRollout()).map((row) => row.state);
    expect(order[order.indexOf('MT') + 1]).toBe('ID');
    const input = assembled({
      ID: rolloutState('ID', '16', 2),
      TX: rolloutState('TX', '48', 2),
    });
    const prior = { offices: 0, states: new Set<string>() };
    for (const budget of [1, PRECINCT_RAMP_PER_BUNDLE]) {
      const { assembled: out, ramp } = applyPrecinctRamp(input, order, prior, budget);
      const admitted = budget >= 2;
      expect(ramp.admitted).toEqual(admitted ? ['ID'] : []);
      oneFormPerCounty(out);
      for (const state of ['ID', 'TX']) {
        const rows = stateRows(out, state);
        const prefix = state.toLowerCase();
        const usePrecincts = state === 'ID' && admitted;
        const slugs = usePrecincts
          ? [prefix + '-precinct-0', prefix + '-precinct-1']
          : [prefix + '-county-precinct'];
        expect(rows.offices.map((o) => o.slug)).toEqual([...slugs, prefix + '-county-committee']);
        expect(rows.elections.map((e) => e.office_key)).toEqual([slugs[0]]);
        expect(rows.filing_tracks.map((t) => t.election_key)).toEqual(
          rows.elections.map((e) => e.source_key),
        );
        expect(rows.districts.some((d) => d.source_key.startsWith('county_approx:'))).toBe(true);
        expect(out.geometry.get(state)?.some((d) => d.source_key.startsWith('tiger:vtd:'))).toBe(
          usePrecincts,
        );
      }
    }
  });

  it(
    'the ramp admits states in order',
    () => {
      expect(PRECINCT_RAMP_PER_BUNDLE).toBe(60_000);
      const input = assembled({
        SD: rolloutState('SD', '46', 40_000),
        MT: rolloutState('MT', '30', 30_000),
        ID: rolloutState('ID', '16', 10),
      });
      const { assembled: out, ramp } = applyPrecinctRamp(input, ['SD', 'MT', 'ID'], {
        offices: 0,
        states: new Set(),
      });
      expect(ramp).toEqual({ previous: 0, bundle: 40_000, admitted: ['SD'], held: ['MT', 'ID'] });

      // SD: its precinct form, without the county stand-in, its election or its track.
      const sd = stateRows(out, 'SD');
      expect(sd.offices).toHaveLength(40_001);
      expect(sd.offices.some((o) => o.slug === 'sd-county-precinct')).toBe(false);
      expect(sd.offices.some((o) => o.slug === 'sd-county-committee')).toBe(true);
      expect(sd.elections.map((e) => e.office_key)).toEqual(['sd-precinct-0']);
      expect(sd.filing_tracks).toHaveLength(1);
      expect(sd.districts.map((d) => d.source_key)).toContain('tiger:vtd:46001000001');
      expect(out.geometry.get('SD')?.map((g) => g.source_key)).toContain('tiger:vtd:46001000001');

      // MT, held: its county form is kept and its precinct form, districts and geometry left out.
      const mt = stateRows(out, 'MT');
      expect(mt.offices.map((o) => o.slug)).toEqual(['mt-county-precinct', 'mt-county-committee']);
      expect(mt.elections.map((e) => e.office_key)).toEqual(['mt-county-precinct']);
      expect(mt.filing_tracks.map((t) => t.election_key)).toEqual([
        'mt-county-precinct|2028-05-02|general|',
      ]);
      expect(mt.districts.map((d) => d.source_key)).toEqual([
        'county_approx:party:MT:30001:democratic',
      ]);
      expect(out.geometry.get('MT')?.map((g) => g.source_key)).toEqual([
        'county_approx:party:MT:30001:democratic',
      ]);
      // A fact of a left-out office goes with it.
      expect(out.states.find((s) => s.state === 'MT')?.facts).toEqual([]);

      // ID would fit, but a state after the first one held waits for it.
      expect(stateRows(out, 'ID').offices.map((o) => o.slug)).toEqual([
        'id-county-precinct',
        'id-county-committee',
      ]);
      oneFormPerCounty(out);

      // The next bundle, with SD carried, admits MT within P + 60,000.
      const next = applyPrecinctRamp(input, ['SD', 'MT', 'ID'], {
        offices: 40_000,
        states: new Set(['SD']),
      });
      expect(next.ramp).toEqual({
        previous: 40_000,
        bundle: 70_010,
        admitted: ['SD', 'MT', 'ID'],
        held: [],
      });
      oneFormPerCounty(next.assembled);
    },
    LARGE,
  );

  it(
    'a state once carried stays',
    () => {
      const input = assembled({
        SD: rolloutState('SD', '46', 40_000),
        MT: rolloutState('MT', '30', 60_001),
      });
      const { assembled: out, ramp } = applyPrecinctRamp(input, ['MT', 'SD'], {
        offices: 40_000,
        states: new Set(['SD']),
      });
      // MT comes first in the rollout but would pass P + 60,000; SD, carried, stays.
      expect(ramp).toEqual({ previous: 40_000, bundle: 40_000, admitted: ['SD'], held: ['MT'] });
      expect(stateRows(out, 'SD').offices).toHaveLength(40_001);
      expect(stateRows(out, 'MT').offices).toHaveLength(2);

      // A carried state stays even when its own offices pass the cap.
      const grown = assembled({ SD: rolloutState('SD', '46', 50) });
      const kept = applyPrecinctRamp(grown, ['SD'], { offices: 40, states: new Set(['SD']) }, 0);
      expect(kept.ramp).toEqual({ previous: 40, bundle: 50, admitted: ['SD'], held: [] });
      expect(stateRows(kept.assembled, 'SD').offices).toHaveLength(51);
      oneFormPerCounty(out);
      oneFormPerCounty(kept.assembled);
    },
    LARGE,
  );

  it('no ramp marker in a row', () => {
    const input = assembled({
      SD: rolloutState('SD', '46', 3),
      MT: rolloutState('MT', '30', 2),
    });
    const { assembled: out } = applyPrecinctRamp(
      input,
      ['SD', 'MT'],
      { offices: 0, states: new Set() },
      3,
    );
    for (const state of out.states) {
      for (const file of FULL_FILES) {
        for (const row of state.rows[file]) {
          expect(JSON.stringify(row)).not.toContain('"ramp"');
        }
      }
      for (const row of state.rows.offices) {
        expect(BOfficeSchema.parse(row)).toEqual(row);
      }
    }
    // The marker stays in the stage-internal refs, which are never a bundle file.
    expect(out.officeRefs.get('sd-precinct-0')?.ramp).toBe('precinct');
  });

  it('previousPrecincts reads P and its states from the published offices file', async () => {
    const bucket = createMemoryBucket();
    expect(await previousPrecincts({ bucket })).toEqual({ offices: 0, states: new Set() });

    const version = '20261201T020000Z-full';
    const rows: BOffice[] = [
      office('sd-a', {
        jurisdiction_key: 'party:SD:46001:democratic',
        district_key: 'tiger:vtd:46001000001',
        office_type_id: 'party-precinct-committee',
      }),
      office('sd-b', {
        jurisdiction_key: 'party:SD:46001:republican',
        district_key: 'tiger:vtd:46001000001',
        office_type_id: 'party-precinct-committee',
      }),
      office('mt-stand-in', {
        jurisdiction_key: 'party:MT:30001:democratic',
        district_key: 'county_approx:party:MT:30001:democratic',
        office_type_id: 'party-precinct-committee',
      }),
      office('zz-commission'),
    ];
    const bytes = encodeNdjsonGz(rows);
    await bucket.putBytes(`bundles/${version}/offices.ndjson.gz`, bytes, 'application/gzip');
    const manifest: BundleManifest = {
      format: 'citizenrun-bundle',
      kind: 'full',
      version,
      schema_version: 1,
      schema_revision: 24,
      created_at: '2026-12-01T02:00:00.000Z',
      git_sha: 'f'.repeat(40),
      geometry_version: null,
      tiger_vintage: null,
      states: ['MT', 'SD'],
      files: [
        {
          name: 'offices',
          state: null,
          path: 'offices.ndjson.gz',
          sha256: createHash('sha256').update(bytes).digest('hex'),
          bytes: bytes.byteLength,
          rows: rows.length,
        },
      ],
      assets: [],
      datasets: {},
      checks: [],
      filing_sources: [],
      two_source_fields: 0,
      coverage_path: null,
      attribution_path: null,
    };
    await bucket.putJson(`bundles/${version}/manifest.json`, manifest, BundleManifestSchema);
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version,
        manifest: `bundles/${version}/manifest.json`,
        published_at: '2026-12-01T02:10:00.000Z',
      },
      BundlePointerSchema,
    );
    expect(await previousPrecincts({ bucket })).toEqual({ offices: 2, states: new Set(['SD']) });

    // A changed offices file is refused, never read as no precinct offices.
    await bucket.putBytes(
      `bundles/${version}/offices.ndjson.gz`,
      encodeNdjsonGz(rows.slice(2)),
      'application/gzip',
    );
    await expect(previousPrecincts({ bucket })).rejects.toBeInstanceOf(PreviousBundleUnreadable);
  });

  it('reports county stand-in offices dropped by applyPrecinctRamp for post-bundle directory landing counts', () => {
    const input = assembled({
      SD: rolloutState('SD', '46', 2),
      MT: rolloutState('MT', '30', 2),
    });
    const { assembled: out, droppedOffices } = applyPrecinctRamp(
      input,
      ['SD', 'MT'],
      { offices: 0, states: new Set() },
      2,
    );
    // SD is admitted -> its county stand-in is dropped; MT is held -> its precinct offices are dropped.
    expect(droppedOffices.has('sd-county-precinct')).toBe(true);
    expect(droppedOffices.has('sd-county-committee')).toBe(false);
    expect(droppedOffices.has('mt-precinct-0')).toBe(true);

    const sdRows = stateRows(out, 'SD');
    const reconciled = reconcileBundleDirectoryFunnel({
      rows: [
        {
          directory: 'sd-county-party-roster',
          state: 'SD',
          status: 'ok',
          rows_read: 5,
          rows_matched: 5,
          people_seated: 5,
          sole_source: 5,
          confirmed_source: 0,
          loss_reasons: {},
          seated_by_office: { 'sd-county-precinct': 5 },
        },
      ],
      finalOffices: sdRows.offices,
      finalOfficeholders: sdRows.officeholders,
      rampDroppedOffices: droppedOffices,
    });
    expect(reconciled[0]).toMatchObject({
      directory: 'sd-county-party-roster',
      people_seated: 5,
      people_landed: 0,
      dropped_in_bundle: { precinct_ramp_dropped: 5 },
    });
  });
});
