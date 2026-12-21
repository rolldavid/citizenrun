import type { ExtractionParse, SecondPassParse } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { OFFICE_COLUMN } from './canonical.ts';
import { FindingsFileSchema } from './findings-file.ts';
import { keptFindings } from './findings.ts';
import type { PlausibilityContext } from './findings.ts';
import { fixtureEntry, fixtureFindingsFile } from './queue.fixtures.ts';
import type { QueueRef } from './queue.ts';

const TODAY = '2026-11-20';

function officeRef(slug: string, overrides: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return {
    slug,
    identity: `fixture|${slug}`,
    origin: 's04-expand',
    template_key: 'fixture-council',
    office_type_id: 'city-council',
    jurisdiction_key: 'census:000001',
    jurisdiction_kind: 'city',
    district_key: 'census:000001',
    county_geoid: null,
    party: null,
    party_selection: null,
    partisan: false,
    schedule: 'fixture_schedule',
    track_set: 'fixture_tracks',
    stagger: [],
    stagger_group: null,
    seats: 5,
    body_size: 5,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: 1000,
    ...overrides,
  };
}

const REFS: readonly QueueRef[] = [
  { ref: 'o1', kind: 'office', key: 'fixture-council', label: 'Council, Fixture City, 5 seats' },
  { ref: 'o2', kind: 'office', key: 'fixture-mayor', label: 'Mayor, Fixture City, 1 seat' },
  { ref: 'c1', kind: 'contest', key: 'contest|2027-05-03|general|nonpartisan|state', label: 'x' },
];

function context(offices: readonly OfficeRefRow[] = []): PlausibilityContext {
  return {
    today: TODAY,
    refsByRef: new Map(REFS.map((ref) => [ref.ref, ref])),
    officeRefs: new Map(offices.map((row) => [row.slug, row])),
  };
}

function passA(
  findings: readonly { field: string; value: string; quote: string }[],
  unknownFields = 0,
): ExtractionParse {
  return { kind: 'findings', findings, unknownFields };
}

describe('keptFindings', () => {
  it('a seat count against the template is dropped', () => {
    const text = 'The council has seven seats. The board has five seats.';
    const offices = [officeRef('fixture-council', { template_seats: 5 })];
    const kept = keptFindings(
      passA([
        { field: 'o1.seats', value: '7', quote: 'The council has seven seats.' },
        { field: 'o1.body_size', value: '5', quote: 'The board has five seats.' },
      ]),
      'A',
      text,
      context(offices),
    );
    expect(kept.findings.map((f) => [f.field, f.value])).toEqual([['body_size', 5]]);
    expect(kept.dropped).toEqual({ 'implausible:template_mismatch': 1 });
  });

  it('pay per meeting above $5,000 is dropped and per year above $500,000 is dropped', () => {
    const text =
      'Council members are paid $5,001 per meeting. The mayor is paid $500,001 per year. The clerk is paid $5,000 per meeting.';
    const kept = keptFindings(
      passA([
        { field: 'o1.pay_period', value: 'meeting', quote: 'paid $5,001 per meeting' },
        { field: 'o1.pay_amount', value: '5001', quote: 'paid $5,001 per meeting' },
        { field: 'o2.pay_period', value: 'year', quote: 'paid $500,001 per year' },
        { field: 'o2.pay_amount', value: '500001.00', quote: 'paid $500,001 per year' },
      ]),
      'A',
      text,
      context(),
    );
    expect(kept.findings.map((f) => `${f.ref}.${f.field}`)).toEqual([
      'o1.pay_period',
      'o2.pay_period',
    ]);
    expect(kept.dropped).toEqual({
      'implausible:pay_per_meeting': 1,
      'implausible:pay_annual': 1,
    });
    // At the limit both stand.
    const atLimit = keptFindings(
      passA([
        { field: 'o1.pay_period', value: 'meeting', quote: 'paid $5,000 per meeting' },
        { field: 'o1.pay_amount', value: '5000', quote: 'paid $5,000 per meeting' },
      ]),
      'A',
      text,
      context(),
    );
    expect(atLimit.findings).toHaveLength(2);
  });

  it('a monthly amount above a twelfth of $500,000 is dropped', () => {
    const text = 'Paid $41,666.66 per month. Also paid $41,666.67 a month.';
    const kept = keptFindings(
      passA([
        { field: 'o1.pay_period', value: 'month', quote: 'Paid $41,666.66 per month.' },
        { field: 'o1.pay_amount', value: '41666.66', quote: 'Paid $41,666.66 per month.' },
        { field: 'o2.pay_period', value: 'month', quote: 'paid $41,666.67 a month' },
        { field: 'o2.pay_amount', value: '41666.67', quote: 'paid $41,666.67 a month' },
      ]),
      'A',
      text,
      context(),
    );
    expect(kept.findings.map((f) => `${f.ref}.${f.field}`)).toEqual([
      'o1.pay_period',
      'o1.pay_amount',
      'o2.pay_period',
    ]);
  });

  it('a date six years out is dropped', () => {
    const text = 'Filing closes November 20, 2031. The next election is November 20, 2032.';
    const kept = keptFindings(
      passA([
        {
          field: 'c1.filing_closes',
          value: '2031-11-20',
          quote: 'Filing closes November 20, 2031.',
        },
        {
          field: 'c1.election_date',
          value: '2032-11-20',
          quote: 'The next election is November 20, 2032.',
        },
      ]),
      'A',
      text,
      context(),
    );
    expect(kept.findings.map((f) => f.field)).toEqual(['filing_closes']);
    expect(kept.dropped).toEqual({ 'implausible:date_in_range': 1 });
  });

  it("pay within the office's pay range is kept", () => {
    const text = 'The mayor earns $650,000 annually. The council earns $800,000 annually.';
    const offices = [
      officeRef('fixture-mayor', { pay_range: { min_cents: 60_000_000, max_cents: 70_000_000 } }),
      officeRef('fixture-council', { pay_range: { min_cents: 60_000_000, max_cents: 70_000_000 } }),
    ];
    const kept = keptFindings(
      passA([
        { field: 'o2.pay_annual', value: '650000', quote: 'The mayor earns $650,000 annually.' },
        { field: 'o1.pay_annual', value: '800000', quote: 'The council earns $800,000 annually.' },
      ]),
      'A',
      text,
      context(offices),
    );
    expect(kept.findings.map((f) => [f.ref, f.value])).toEqual([['o2', 65_000_000]]);
    expect(kept.dropped).toEqual({ 'implausible:pay_range': 1 });
  });

  it('an unknown field from the model is counted', () => {
    const kept = keptFindings(passA([], 2), 'A', 'Fixture page.', context());
    expect(kept).toEqual({ findings: [], dropped: { unknown_field: 2 } });
  });

  it('grounding and value failures are counted by reason', () => {
    const text = 'The council has five seats.';
    const kept = keptFindings(
      passA([
        { field: 'o1.seats', value: 'five', quote: 'The council has five seats.' },
        { field: 'o1.seats', value: '5', quote: 'The council has 5 seats.' },
        { field: 'o1.body_size', value: '6', quote: 'The council has five seats.' },
      ]),
      'A',
      text,
      context(),
    );
    expect(kept.findings).toEqual([]);
    expect(kept.dropped).toEqual({ value_format: 1, not_grounded: 1, value_not_in_quote: 1 });
  });

  it('pass B takes the first cited text that holds the value', () => {
    const text = 'The clerk earns $40,000 a year. Council members are paid $52,941 a year.';
    const parsed: SecondPassParse = {
      kind: 'lines',
      lines: [
        {
          ref: 'o1',
          field: 'pay_amount',
          value: '52941',
          citedTexts: [
            'The clerk earns $40,000 a year.',
            'Council members are paid $52,941 a year.',
          ],
        },
      ],
    };
    const kept = keptFindings(parsed, 'B', text, context());
    expect(kept.findings).toEqual([
      {
        ref: 'o1',
        field: 'pay_amount',
        value: 5_294_100,
        quote: 'Council members are paid $52,941 a year.',
        scanned: false,
      },
    ]);
    const none = keptFindings(
      {
        kind: 'lines',
        lines: [
          {
            ref: 'o1',
            field: 'pay_amount',
            value: '52941',
            citedTexts: ['The clerk earns $40,000 a year.'],
          },
        ],
      },
      'B',
      text,
      context(),
    );
    expect(none.dropped).toEqual({ value_not_in_quote: 1 });
  });

  it('a pass B line without a citation is dropped', () => {
    const kept = keptFindings(
      { kind: 'lines', lines: [{ ref: 'o1', field: 'seats', value: '5', citedTexts: [] }] },
      'B',
      'The council has 5 seats.',
      context(),
    );
    expect(kept).toEqual({ findings: [], dropped: { no_citation: 1 } });
  });

  it('a quote spanning two lines is stored with a space and the file validates', () => {
    const text = 'Council members are paid\r\n\t$52,941 per year.';
    const kept = keptFindings(
      passA([{ field: 'o1.pay_amount', value: '52941', quote: 'paid\r\n\t$52,941 per year' }]),
      'A',
      text,
      context(),
    );
    expect(kept.findings.map((f) => f.quote)).toEqual(['paid $52,941 per year']);
    const file = fixtureFindingsFile(fixtureEntry(), kept.findings);
    expect(FindingsFileSchema.safeParse(file).success).toBe(true);
  });

  it('a quote over 2,000 characters is dropped as quote_too_long', () => {
    const long = `${'Fixture '.repeat(250)}has 5 seats.`;
    const text = `Preamble. ${long}`;
    const kept = keptFindings(
      passA([{ field: 'o1.seats', value: '5', quote: long }]),
      'A',
      text,
      context(),
    );
    expect(long.length).toBeGreaterThan(2000);
    expect(kept).toEqual({ findings: [], dropped: { quote_too_long: 1 } });
  });

  it('a grounded vacancy on a single-seat office is a fact', () => {
    const text = 'Notice of vacancy. One seat is vacant now: the office of mayor.';
    const offices = [officeRef('fixture-mayor', { seats: 1, body_size: 1 })];
    const kept = keptFindings(
      passA([{ field: 'o2.vacant_seats', value: '1', quote: 'One seat is vacant now' }]),
      'A',
      text,
      context(offices),
    );
    expect(kept).toEqual({
      findings: [
        {
          ref: 'o2',
          field: 'vacant_seats',
          value: 1,
          quote: 'One seat is vacant now',
          scanned: false,
        },
      ],
      dropped: {},
    });
    // Stage 6 turns the kept finding into the office's column.
    expect(OFFICE_COLUMN.vacant_seats).toBe('vacant_seats_up_next');
    const file = fixtureFindingsFile(fixtureEntry({ refs: [...REFS] }), kept.findings);
    expect(FindingsFileSchema.safeParse(file).success).toBe(true);
  });

  // 7.2's vacancy rule places a two-pass vacancy on its office in the extract output; collect keeps
  // any grounded vacancy within the office's seats.
  it('on a multi-seat office it is kept for the extract output to place', () => {
    const text = 'Two seats on the council are vacant. The mayor seat is vacant (1).';
    const kept = keptFindings(
      passA([
        { field: 'o1.vacant_seats', value: '2', quote: 'Two seats on the council are vacant.' },
        // An office the state's refs do not hold has no known seat count: at least 1 is plausible.
        { field: 'o2.vacant_seats', value: '1', quote: 'The mayor seat is vacant (1).' },
      ]),
      'A',
      text,
      context([officeRef('fixture-council')]),
    );
    expect(kept.findings.map((f) => [f.ref, f.field, f.value])).toEqual([
      ['o1', 'vacant_seats', 2],
      ['o2', 'vacant_seats', 1],
    ]);
    expect(kept.dropped).toEqual({});
  });

  it("a value above the office's seats is implausible", () => {
    const text = 'There are 2 vacant seats on the fixture board.';
    const kept = keptFindings(
      passA([{ field: 'o2.vacant_seats', value: '2', quote: 'There are 2 vacant seats' }]),
      'A',
      text,
      context([officeRef('fixture-mayor', { seats: 1, body_size: 1 })]),
    );
    expect(kept.findings).toEqual([]);
    expect(kept.dropped).toEqual({ 'implausible:vacant_seats': 1 });
  });

  it('a resignation that does not say the seat is vacant states no vacancy', () => {
    const text = 'The mayor resigned on 1 June. Members: 1 mayor.';
    const offices = [officeRef('fixture-mayor', { seats: 1, body_size: 1 })];
    const kept = keptFindings(
      passA([
        { field: 'o2.vacant_seats', value: '1', quote: 'The mayor resigned on 1 June.' },
        // A quote that is not in the text never reaches the vacancy rule.
        { field: 'o2.vacant_seats', value: '1', quote: 'One seat is vacant now.' },
        // Over 50 is not a canonical value.
        { field: 'o2.vacant_seats', value: '51', quote: 'Members: 1 mayor.' },
      ]),
      'A',
      text,
      context(offices),
    );
    expect(kept.findings).toEqual([]);
    // Grounding needs a vacancy word in the quote (PIPE-grounding step 3).
    expect(kept.dropped).toEqual({
      value_not_in_quote: 1,
      not_grounded: 1,
      value_format: 1,
    });
  });

  it('a native PDF finding is kept as scanned', () => {
    const kept = keptFindings(
      passA([{ field: 'o1.seats', value: '5', quote: 'five seats' }]),
      'A',
      null,
      context(),
    );
    expect(kept.findings).toEqual([
      { ref: 'o1', field: 'seats', value: 5, quote: 'five seats', scanned: true },
    ]);
  });

  describe("a holder's seat and term end", () => {
    const ROSTER = [
      'Council members',
      'Ann Fixture, District 1, term ends December 31, 2027',
      'Bea Fixture, District 2, term ends December 2029',
    ].join('\n');
    const ANN = 'Ann Fixture, District 1, term ends December 31, 2027';
    const BEA = 'Bea Fixture, District 2, term ends December 2029';

    it('grounded values whose quote names a holder of the ref are kept', () => {
      const kept = keptFindings(
        passA([
          { field: 'o1.holder_name', value: 'Ann Fixture', quote: ANN },
          { field: 'o1.holder_name', value: 'Bea Fixture', quote: BEA },
          { field: 'o1.holder_seat', value: 'District 1', quote: ANN },
          { field: 'o1.holder_term_end', value: '2027-12-31', quote: ANN },
          { field: 'o1.holder_seat', value: 'District 2', quote: BEA },
          { field: 'o1.holder_term_end', value: '2029-12', quote: BEA },
        ]),
        'A',
        ROSTER,
        context([officeRef('fixture-council')]),
      );
      expect(kept.findings.map((f) => [f.field, f.value])).toEqual([
        ['holder_name', 'Ann Fixture'],
        ['holder_name', 'Bea Fixture'],
        ['holder_seat', 'District 1'],
        ['holder_term_end', '2027-12-31'],
        ['holder_seat', 'District 2'],
        ['holder_term_end', '2029-12'],
      ]);
      expect(kept.dropped).toEqual({});
      expect(OFFICE_COLUMN.holder_seat).toBeUndefined();
      expect(OFFICE_COLUMN.holder_term_end).toBeUndefined();
    });

    it('an ungrounded term end is dropped', () => {
      const kept = keptFindings(
        passA([
          { field: 'o1.holder_name', value: 'Ann Fixture', quote: ANN },
          {
            field: 'o1.holder_term_end',
            value: '2031-12-31',
            quote: 'Ann Fixture, District 1, term ends December 31, 2031',
          },
          // A year the quote does not state.
          { field: 'o1.holder_term_end', value: '2027-12-31', quote: 'term ends December 31' },
        ]),
        'A',
        ROSTER,
        context([officeRef('fixture-council')]),
      );
      expect(kept.findings.map((f) => f.field)).toEqual(['holder_name']);
      expect(kept.dropped).toEqual({ not_grounded: 1, value_not_in_quote: 1 });
    });

    it('a value whose quote names no holder of the ref, or two, is dropped', () => {
      const both = `${ANN}\n${BEA}`;
      const kept = keptFindings(
        passA([
          { field: 'o1.holder_name', value: 'Ann Fixture', quote: ANN },
          { field: 'o1.holder_name', value: 'Bea Fixture', quote: BEA },
          { field: 'o1.holder_seat', value: 'District 1', quote: 'District 1' },
          { field: 'o1.holder_seat', value: 'District 1', quote: both },
          // Ann is o1's holder, not o2's.
          { field: 'o2.holder_seat', value: 'District 1', quote: ANN },
        ]),
        'A',
        ROSTER,
        context([officeRef('fixture-council')]),
      );
      expect(kept.findings.map((f) => f.field)).toEqual(['holder_name', 'holder_name']);
      expect(kept.dropped).toEqual({ holder_not_named: 3 });
    });

    it("a term end past the office's next election is dropped", () => {
      const text = 'Ann Fixture, District 1, term ends December 31, 2036';
      const kept = keptFindings(
        passA([
          { field: 'o1.holder_name', value: 'Ann Fixture', quote: text },
          { field: 'o1.holder_term_end', value: '2036-12-31', quote: text },
        ]),
        'A',
        text,
        context([officeRef('fixture-council', { term_years: 4 })]),
      );
      expect(kept.findings.map((f) => f.field)).toEqual(['holder_name']);
      expect(kept.dropped).toEqual({ 'implausible:date_in_range': 1 });
      // A ten-year term reaches that far.
      const judge = keptFindings(
        passA([
          { field: 'o1.holder_name', value: 'Ann Fixture', quote: text },
          { field: 'o1.holder_term_end', value: '2036-12-31', quote: text },
        ]),
        'A',
        text,
        context([officeRef('fixture-council', { term_years: 10 })]),
      );
      expect(judge.findings.map((f) => f.field)).toEqual(['holder_name', 'holder_term_end']);
    });

    it('pass B keeps a cited seat and term end; they are tied to a holder when the facts are built', () => {
      const parsed: SecondPassParse = {
        kind: 'lines',
        lines: [
          { ref: 'o1', field: 'holder_seat', value: 'District 1', citedTexts: [ANN] },
          { ref: 'o1', field: 'holder_term_end', value: '2027-12-31', citedTexts: [ANN] },
          { ref: 'o1', field: 'holder_term_end', value: '2027-12-30', citedTexts: [ANN] },
        ],
      };
      const kept = keptFindings(parsed, 'B', ROSTER, context([officeRef('fixture-council')]));
      expect(kept.findings.map((f) => [f.field, f.value, f.quote])).toEqual([
        ['holder_seat', 'District 1', ANN],
        ['holder_term_end', '2027-12-31', ANN],
      ]);
      expect(kept.dropped).toEqual({ value_not_in_quote: 1 });
    });

    it('drops vacancy, non-person and personal-data holder_name findings while keeping valid holders', () => {
      const text = [
        'Mayor: Ann Fixture',
        'Seat 2: Vacant Seat',
        'Contact: Bea Fixture 555-010-0199',
        'Office: City Council',
      ].join('\n');
      const kept = keptFindings(
        passA([
          { field: 'o2.holder_name', value: 'Ann Fixture', quote: 'Mayor: Ann Fixture' },
          { field: 'o1.holder_name', value: 'Vacant Seat', quote: 'Seat 2: Vacant Seat' },
          {
            field: 'o1.holder_name',
            value: 'Bea Fixture 555-010-0199',
            quote: 'Contact: Bea Fixture 555-010-0199',
          },
          { field: 'o1.holder_name', value: 'City Council', quote: 'Office: City Council' },
        ]),
        'A',
        text,
        context([officeRef('fixture-council'), officeRef('fixture-mayor', { seats: 1 })]),
      );
      expect(kept.findings.map((f) => [f.ref, f.field, f.value])).toEqual([
        ['o2', 'holder_name', 'Ann Fixture'],
      ]);
      expect(kept.dropped).toEqual({
        'implausible:holder_name': 2,
        personal_data_dropped: 1,
      });
    });
  });
});
