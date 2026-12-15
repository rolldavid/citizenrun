import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice, BResult, MeetingTime } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { NoticeRow } from '../extract/stage6-files.ts';
import type { Evidence } from '../lib/confidence.ts';
import { UnknownFactFieldError } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { emptyRows } from './assemble.ts';
import type { AssembledRows, OriginIndex } from './assemble.ts';
import {
  applyDeadlineNotices,
  applyFreshness,
  applyPlausibility,
  deriveFitsDayJob,
  freshenRows,
  mergeFacts,
} from './merge.ts';
import {
  FIXTURE_URL,
  election,
  jurisdiction,
  office,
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
      elections: [election(SLUG, '2027-11-02'), election('zz-kept', '2027-11-02')],
      filing_tracks: [track(key), track('zz-kept|2027-11-02|general|')],
    });
    const out = applyPlausibility(rows, new Map(), TODAY);
    expect(out.rows.offices.map((o) => o.source_key)).toEqual(['zz-kept']);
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
