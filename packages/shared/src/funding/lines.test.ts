import { describe, expect, it } from 'vitest';
import { line } from '../record/templates.ts';
import type { MoneyChannel, MoneyCoverage, RecipientKind } from '../schemas/funding.ts';
import {
  COLLINS_AIPAC_EARMARKED,
  GALLREIN_UDP_SUPPORT,
  GOTTHEIMER_AIPAC_DIRECT,
  GOTTHEIMER_AIPAC_EARMARKED,
  GOTTHEIMER_NORPAC_EARMARKED,
  MASSIE_UDP_OPPOSE,
  ROSEN_AIPAC_EARMARKED_2024,
  SANDERS_JSTREETPAC_EARMARKED,
  VOIDED_MEMBER_AIPAC_DIRECT,
  WAHAB_JSTREETPAC_EARMARKED,
} from './__fixtures__/worked-examples.ts';
import { PLATFORM_GIFTS_MIN_CENTS } from './constants.ts';
import {
  LIMITS_FOOTER,
  NO_REGISTRATION_THRESHOLD_CENTS,
  TYPE_BREAKDOWN_MIN_BP,
  coverageLine,
  groupHeading,
  hasRowLine,
  periodLines,
  rowLineMissing,
  rowLines,
} from './lines.ts';
import type { NoReport } from './lines.ts';
import { isListed } from './row-order.ts';
import { isSmallGroup } from './small-group.ts';
import {
  BUNDLED_ROW,
  FIXTURE_FORM3L_FACTS,
  FIXTURE_STATE_WINDOW,
  M16_ROW_CONTEXT,
  PLATFORM_TOTALS_FIXTURE,
  STATE_BUILDERS_ROW,
  STATE_IE_ROW,
  STATE_UNDER_FLOOR_ROW,
} from './__fixtures__/m16-rows.ts';
import type { MoneyRowInput, PeriodInput, RowContext } from './types.ts';

// Every expected line is built through line(), which refuses a missing or extra value key.

const GIVER = 'Fixture Giver PAC';
const RECIPIENT = 'Fixture Campaign Committee';
const NAME = 'Fixture Person';

function row(
  channel: MoneyChannel,
  recipientKind: RecipientKind | null,
  amountNetCents: number | null,
  over: Partial<MoneyRowInput> = {},
): MoneyRowInput {
  const spending = recipientKind === null;
  return {
    key: 'fixture-row',
    entityKey: 'fec:C99000101',
    financeLinkKey: 'fixture-link',
    channel,
    recipientKind,
    cycle: 2026,
    election: spending ? 'general' : null,
    electionYear: spending ? 2026 : null,
    committee: {
      key: 'fec:C99000101',
      fecId: 'C99000101',
      name: GIVER,
      nameAsFiled: 'FIXTURE GIVER PAC',
      fecKind: 'Q',
      designation: null,
      hasPage: false,
    },
    recipientCommittee: spending ? null : { fecId: 'C99000201', name: RECIPIENT },
    viaCommitteeName: null,
    candidateFecId: spending ? 'H9ZZ00101' : null,
    amountNetCents,
    count: null,
    countKind: 'none',
    smallGroup: false,
    voidsUnloadedCents: null,
    refundsCents: null,
    refundSource: null,
    builtFrom: 'raw_filing',
    sourceFiles: amountNetCents === null ? null : [9_900_101],
    through: '2026-09-30',
    filerStatus: 'reconciled',
    electionsInCycle: 2,
    ...over,
  };
}

const CTX: RowContext = {
  personName: NAME,
  isMulticandidate: null,
  campaignGroup: 'house',
  comparison: null,
  spender: null,
  bulkFiler: null,
  held: false,
};

const ctx = (over: Partial<RowContext> = {}): RowContext => ({ ...CTX, ...over });

const BASE = { committee: GIVER, recipientCommittee: RECIPIENT, cycle: 2026 };

describe('rowLines, one case per row of the table', () => {
  it('1: a held row reads under review, with nothing beside it', () => {
    const r = row('direct', 'campaign', 2_000_000, {
      refundsCents: 5_000,
      refundSource: 'giver_line16',
    });
    const bulkFiler = {
      status: 'complete',
      summaryCents: 1,
      itemisedCents: 1,
      summaryThrough: '2026-09-30',
    } as const;
    expect(rowLines(r, ctx({ held: true, isMulticandidate: true, bulkFiler }))).toEqual({
      line: line('money.under_review', {}),
      sideLine: null,
      notes: [],
      filerAsOf: null,
    });
  });

  it('2: a small earmarked group prints no amount and no count, for any recipient kind', () => {
    for (const kind of ['campaign', 'leadership_pac', 'jfc'] as const) {
      const r = row('earmarked_through', kind, null, { smallGroup: true });
      expect(rowLines(r, ctx({ comparison: { campaigns: 50, medianCents: 1 } }))).toEqual({
        line: line('money.earmarked_small', BASE),
        sideLine: null,
        notes: [],
        filerAsOf: null,
      });
    }
  });

  it('3: an earmarked row under the floor to a campaign or leadership PAC', () => {
    for (const kind of ['campaign', 'leadership_pac'] as const) {
      const r = row('earmarked_through', kind, 99_999, { count: 7, countKind: 'contributions' });
      expect(rowLines(r, ctx({ comparison: { campaigns: 50, medianCents: 1 } })).line).toEqual(
        line('money.under_earmarked', { floorCents: 100_000, ...BASE }),
      );
      expect(
        rowLines(r, ctx({ comparison: { campaigns: 50, medianCents: 1 } })).sideLine,
      ).toBeNull();
    }
  });

  it('4: an earmarked row with its count and the median beside it', () => {
    const r = row('earmarked_through', 'campaign', 1_000_000, {
      count: 12,
      countKind: 'contributions',
    });
    expect(rowLines(r, ctx({ comparison: { campaigns: 10, medianCents: 400_000 } }))).toEqual({
      line: line('money.earmarked', { ...BASE, amountCents: 1_000_000, count: 12 }),
      sideLine: line('money.earmark_median_house', {
        cycle: 2026,
        floorCents: 100_000,
        committee: GIVER,
        medianCents: 400_000,
      }),
      notes: [],
      filerAsOf: null,
    });
  });

  it('4: an earmarked row with no readable count, and no median under 10 campaigns', () => {
    const r = row('earmarked_through', 'campaign', 5_000_000);
    expect(rowLines(r, ctx({ comparison: { campaigns: 9, medianCents: 400_000 } }))).toEqual({
      line: line('money.earmarked_no_count', { ...BASE, amountCents: 5_000_000 }),
      sideLine: null,
      notes: [],
      filerAsOf: null,
    });
  });

  it('4: the median follows the campaign group', () => {
    const r = row('earmarked_through', 'campaign', 1_000_000, {
      count: 12,
      countKind: 'contributions',
    });
    const comparison = { campaigns: 20, medianCents: 300_000 };
    expect(rowLines(r, ctx({ campaignGroup: 'senate_later', comparison })).sideLine).toEqual(
      line('money.earmark_median_senate_later', {
        cycle: 2026,
        floorCents: 100_000,
        committee: GIVER,
        medianCents: 300_000,
      }),
    );
    expect(rowLines(r, ctx({ campaignGroup: null, comparison })).sideLine).toBeNull();
  });

  it('4: an earmarked row to a leadership PAC carries no median', () => {
    const r = row('earmarked_through', 'leadership_pac', 1_000_000, {
      count: 12,
      countKind: 'contributions',
    });
    expect(rowLines(r, ctx({ comparison: { campaigns: 50, medianCents: 1 } }))).toEqual({
      line: line('money.earmarked', { ...BASE, amountCents: 1_000_000, count: 12 }),
      sideLine: null,
      notes: [],
      filerAsOf: null,
    });
  });

  it('5: an earmarked row to a joint fundraising committee', () => {
    const r = row('earmarked_through', 'jfc', 100_000, { count: 30, countKind: 'contributions' });
    expect(rowLines(r, CTX)).toEqual({
      line: line('money.jfc_line', {
        jfc: RECIPIENT,
        amountCents: 100_000,
        committee: GIVER,
        cycle: 2026,
      }),
      sideLine: null,
      notes: [],
      filerAsOf: null,
    });
  });

  it('6: a direct row under the floor, with its refund note', () => {
    const r = row('direct', 'campaign', 50_000, {
      refundsCents: 25_000,
      refundSource: 'recipient_22z',
    });
    expect(rowLines(r, ctx({ isMulticandidate: true }))).toEqual({
      line: line('money.under_direct', {
        committee: GIVER,
        floorCents: 100_000,
        recipientCommittee: RECIPIENT,
        cycle: 2026,
      }),
      sideLine: null,
      notes: [line('money.refunded_by_recipient', { ...BASE, amountCents: 25_000 })],
      filerAsOf: null,
    });
  });

  it('7: a direct row with nothing net and an unloaded void', () => {
    for (const net of [0, -20_000]) {
      const r = row('direct', 'campaign', net, {
        voidsUnloadedCents: 500_000,
        refundsCents: 20_000,
        refundSource: 'giver_line16',
      });
      expect(rowLines(r, ctx({ isMulticandidate: true }))).toEqual({
        line: line('money.voided', {
          committee: GIVER,
          amountCents: 500_000,
          recipientCommittee: RECIPIENT,
        }),
        sideLine: null,
        notes: [],
        filerAsOf: null,
      });
    }
  });

  it('8: a direct row with the limit line', () => {
    const r = row('direct', 'campaign', 1_000_000);
    expect(rowLines(r, ctx({ isMulticandidate: true }))).toEqual({
      line: line('money.direct', { ...BASE, amountCents: 1_000_000 }),
      sideLine: line('money.limit_multicandidate', { committee: GIVER, limitCents: 500_000 }),
      notes: [],
      filerAsOf: null,
    });
    expect(rowLines(r, ctx({ isMulticandidate: false })).sideLine).toEqual(
      line('money.limit_other', { committee: GIVER, limitCents: 350_000 }),
    );
    expect(rowLines(r, ctx({ isMulticandidate: null })).sideLine).toBeNull();
  });

  it('9: a direct row to a leadership PAC names the person and carries no limit', () => {
    const r = row('direct', 'leadership_pac', 250_000, {
      refundsCents: 1_000,
      refundSource: 'giver_line16',
    });
    expect(rowLines(r, ctx({ isMulticandidate: true }))).toEqual({
      line: line('money.leadership', {
        committee: GIVER,
        amountCents: 250_000,
        leadershipPac: RECIPIENT,
        name: NAME,
        cycle: 2026,
      }),
      sideLine: null,
      notes: [line('money.refunded_by_giver', { ...BASE, amountCents: 1_000 })],
      filerAsOf: null,
    });
  });

  it('10: independent spending with the spender context', () => {
    const r = row('ie_support', null, 2_000_000, {
      committee: { ...row('direct', 'campaign', 1).committee, fecKind: null },
    });
    const spender = {
      status: 'reconciled',
      totalCents: 90_000_000,
      candidateCount: 3,
      through: '2026-09-30',
      noticeCents: null,
      noticesSince: null,
    } as const;
    expect(rowLines(r, ctx({ spender }))).toEqual({
      line: line('money.ie_support', {
        committee: GIVER,
        fecKind: 'other',
        amountCents: 2_000_000,
        name: NAME,
        election: 'general',
        year: 2026,
      }),
      sideLine: line('money.ie_context', {
        committee: GIVER,
        totalCents: 90_000_000,
        cycle: 2026,
        through: '2026-09-30',
        count: 3,
      }),
      notes: [],
      filerAsOf: null,
    });
    expect(rowLines(row('ie_oppose', null, 2_000_000), ctx({ spender })).line).toEqual(
      line('money.ie_oppose', {
        committee: GIVER,
        fecKind: 'Q',
        amountCents: 2_000_000,
        name: NAME,
        election: 'general',
        year: 2026,
      }),
    );
  });

  it('a partial spender gets the partial context and note', () => {
    const spender = {
      status: 'partial',
      totalCents: 90_000_000,
      candidateCount: 3,
      through: '2026-09-30',
      noticeCents: 1_500_000,
      noticesSince: '2026-10-01',
    } as const;
    const lines = rowLines(row('ie_oppose', null, 2_000_000), ctx({ spender }));
    expect(lines.sideLine).toEqual(
      line('money.ie_context_partial', {
        committee: GIVER,
        totalCents: 90_000_000,
        cycle: 2026,
        through: '2026-09-30',
        count: 3,
        noticesCents: 1_500_000,
        noticesSince: '2026-10-01',
      }),
    );
    expect(lines.notes).toEqual([line('money.ie_partial', { committee: GIVER })]);
    const noNotices = rowLines(
      row('ie_oppose', null, 2_000_000),
      ctx({ spender: { ...spender, noticeCents: null } }),
    );
    expect(noNotices.sideLine?.template).toBe('money.ie_context');
    expect(noNotices.notes).toEqual([line('money.ie_partial', { committee: GIVER })]);
  });

  it('a spender with no total gets no context', () => {
    const spender = {
      status: 'partial',
      totalCents: null,
      candidateCount: null,
      through: null,
      noticeCents: 1_500_000,
      noticesSince: '2026-10-01',
    } as const;
    expect(rowLines(row('ie_oppose', null, 2_000_000), ctx({ spender })).sideLine).toBeNull();
    expect(
      rowLines(
        row('ie_oppose', null, 2_000_000),
        ctx({ spender: { ...spender, status: 'complete' } }),
      ).sideLine,
    ).toBeNull();
    expect(rowLines(row('ie_oppose', null, 2_000_000), CTX)).toMatchObject({
      sideLine: null,
      notes: [],
    });
  });

  it('11: communication costs', () => {
    for (const channel of ['comm_cost_support', 'comm_cost_oppose'] as const) {
      expect(rowLines(row(channel, null, 300_000), CTX)).toEqual({
        line: line(`money.${channel}`, {
          organization: GIVER,
          amountCents: 300_000,
          name: NAME,
          election: 'general',
          year: 2026,
        }),
        sideLine: null,
        notes: [],
        filerAsOf: null,
      });
    }
  });

  it('12: electioneering communications', () => {
    expect(rowLines(row('ec', null, 300_000), CTX)).toEqual({
      line: line('money.ec', { organization: GIVER, amountCents: 300_000, name: NAME, year: 2026 }),
      sideLine: null,
      notes: [],
      filerAsOf: null,
    });
  });

  it('13: a joint fundraising share', () => {
    const r = row('via_jfc', 'campaign', 300_000, { viaCommitteeName: 'Fixture Victory Fund' });
    expect(rowLines(r, CTX)).toEqual({
      line: line('money.via_jfc', {
        committee: GIVER,
        jfc: 'Fixture Victory Fund',
        recipientCommittee: RECIPIENT,
        amountCents: 300_000,
        cycle: 2026,
      }),
      sideLine: null,
      notes: [],
      filerAsOf: null,
    });
  });

  it('14: a joint fundraising transfer', () => {
    expect(rowLines(row('jfc_transfer', 'campaign', 300_000), CTX)).toEqual({
      line: line('money.jfc_transfer', {
        jfc: GIVER,
        name: NAME,
        amountCents: 300_000,
        recipientCommittee: RECIPIENT,
        cycle: 2026,
      }),
      sideLine: null,
      notes: [],
      filerAsOf: null,
    });
  });

  it('a row with no line throws', () => {
    expect(() => rowLines(row('direct', 'campaign', 0), CTX)).toThrow(RangeError);
    expect(() => rowLines(row('ie_support', null, 99_999), CTX)).toThrow(RangeError);
  });
});

describe('rowLines at the floors', () => {
  const amounts = [99_999, 100_000, 999_900, 1_000_000] as const;

  it.each(amounts)('rows 3 and 4 at %i cents', (cents) => {
    const r = row('earmarked_through', 'campaign', cents, { count: 9, countKind: 'contributions' });
    expect(rowLines(r, CTX).line).toEqual(
      cents < 100_000
        ? line('money.under_earmarked', { floorCents: 100_000, ...BASE })
        : line('money.earmarked', { ...BASE, amountCents: cents, count: 9 }),
    );
  });

  it.each(amounts)('rows 6 and 8 at %i cents', (cents) => {
    const r = row('direct', 'campaign', cents);
    expect(rowLines(r, CTX).line).toEqual(
      cents < 100_000
        ? line('money.under_direct', {
            committee: GIVER,
            floorCents: 100_000,
            recipientCommittee: RECIPIENT,
            cycle: 2026,
          })
        : line('money.direct', { ...BASE, amountCents: cents }),
    );
  });

  it.each(amounts)('row 10 at %i cents', (cents) => {
    const r = row('ie_oppose', null, cents);
    expect(hasRowLine(r)).toBe(cents >= 100_000);
    if (cents >= 100_000) {
      expect(rowLines(r, CTX).line).toEqual(
        line('money.ie_oppose', {
          committee: GIVER,
          fecKind: 'Q',
          amountCents: cents,
          name: NAME,
          election: 'general',
          year: 2026,
        }),
      );
    }
  });
});

describe('hasRowLine', () => {
  it('a joint committee row under the floor has no line', () => {
    expect(hasRowLine(row('earmarked_through', 'jfc', 99_999))).toBe(false);
    expect(hasRowLine(row('earmarked_through', 'jfc', 100_000))).toBe(true);
    expect(hasRowLine(row('via_jfc', 'campaign', 99_999))).toBe(false);
    expect(hasRowLine(row('jfc_transfer', 'campaign', 99_999))).toBe(false);
  });

  it('a leadership direct row under the floor has no line', () => {
    expect(hasRowLine(row('direct', 'leadership_pac', 99_999))).toBe(false);
    expect(hasRowLine(row('direct', 'leadership_pac', 100_000))).toBe(true);
    expect(hasRowLine(row('earmarked_through', 'leadership_pac', 1))).toBe(true);
  });

  it('a spending row under the floor has no line', () => {
    for (const channel of [
      'ie_support',
      'ie_oppose',
      'comm_cost_support',
      'comm_cost_oppose',
      'ec',
    ] as const) {
      expect(hasRowLine(row(channel, null, 99_999))).toBe(false);
      expect(hasRowLine(row(channel, null, 100_000))).toBe(true);
    }
  });

  it('a row at zero or below has no line unless a direct void stands', () => {
    expect(hasRowLine(row('earmarked_through', 'campaign', 0))).toBe(false);
    expect(hasRowLine(row('direct', 'campaign', 0))).toBe(false);
    expect(hasRowLine(row('direct', 'campaign', 0, { voidsUnloadedCents: 1 }))).toBe(true);
    expect(hasRowLine(row('direct', 'jfc', 5_000_000))).toBe(false);
  });

  it('a small group always has its line', () => {
    expect(hasRowLine(row('earmarked_through', 'jfc', null, { smallGroup: true }))).toBe(true);
  });
});

describe('filerAsOf', () => {
  const filer = (status: 'complete' | 'lagging' | 'over_itemised') => ({
    status,
    summaryCents: 7_500_000,
    itemisedCents: 6_250_000,
    summaryThrough: '2026-10-14',
  });

  it('a bulk-built direct row carries its filer note and a raw-read row does not', () => {
    const r = row('direct', 'campaign', 1_000_000, {
      builtFrom: 'bulk_pas2',
      filerStatus: 'complete',
    });
    expect(rowLines(r, ctx({ bulkFiler: filer('complete') })).filerAsOf).toEqual(
      line('money.filer_asof_complete', {
        sCents: 7_500_000,
        committee: GIVER,
        cycle: 2026,
        through: '2026-10-14',
      }),
    );
    expect(rowLines(r, ctx({ bulkFiler: filer('lagging') })).filerAsOf).toEqual(
      line('money.filer_asof_lagging', {
        oCents: 6_250_000,
        sCents: 7_500_000,
        committee: GIVER,
        cycle: 2026,
        through: '2026-10-14',
      }),
    );
    expect(rowLines(r, ctx({ bulkFiler: filer('over_itemised') })).filerAsOf).toEqual(
      line('money.filer_asof_over_itemised', {
        committee: GIVER,
        cycle: 2026,
        oCents: 6_250_000,
        sCents: 7_500_000,
      }),
    );
    expect(rowLines(row('direct', 'campaign', 1_000_000), CTX).filerAsOf).toBeNull();
  });

  it('only a direct row carries a filer note', () => {
    const r = row('earmarked_through', 'campaign', 1_000_000, {
      count: 9,
      countKind: 'contributions',
    });
    expect(rowLines(r, ctx({ bulkFiler: filer('complete') })).filerAsOf).toBeNull();
  });
});

describe('refund notes', () => {
  it('a refund reported by the recipient and one reported by the giver', () => {
    const recipient = row('direct', 'campaign', 1_000_000, {
      refundsCents: 100_000,
      refundSource: 'recipient_22z',
    });
    const giver = row('direct', 'campaign', 1_000_000, {
      refundsCents: 100_000,
      refundSource: 'giver_line16',
    });
    expect(rowLines(recipient, CTX).notes).toEqual([
      line('money.refunded_by_recipient', {
        recipientCommittee: RECIPIENT,
        amountCents: 100_000,
        committee: GIVER,
        cycle: 2026,
      }),
    ]);
    expect(rowLines(giver, CTX).notes).toEqual([
      line('money.refunded_by_giver', {
        committee: GIVER,
        amountCents: 100_000,
        recipientCommittee: RECIPIENT,
        cycle: 2026,
      }),
    ]);
  });

  it('no refund, no note', () => {
    expect(rowLines(row('direct', 'campaign', 1_000_000, { refundsCents: 0 }), CTX).notes).toEqual(
      [],
    );
  });
});

describe('groupHeading', () => {
  it('names the person under the three sub-headings and nowhere else', () => {
    expect(groupHeading('others', NAME)).toEqual(line('money.others_heading', { name: NAME }));
    expect(groupHeading('leadership', NAME)).toEqual(
      line('money.leadership_heading', { name: NAME }),
    );
    expect(groupHeading('jfc', NAME)).toEqual(line('money.jfc_heading', { name: NAME }));
    expect(groupHeading('campaign', NAME)).toBeNull();
    expect(groupHeading('earmarked', NAME)).toBeNull();
  });
});

const PERIOD: PeriodInput = {
  cycle: 2026,
  soFar: false,
  coverage: 'covered',
  totalReceiptsCents: 400_000_000,
  committeeMoneyCents: 40_000_000,
  campaignCandidateIds: 1,
  typeBreakdown: [
    { fecKind: 'pac_corporation', cents: 25_000_000 },
    { fecKind: 'party', cents: 15_000_000 },
  ],
  lobbyistPacCents: 2_000_000,
  individualItemisedCents: 300_000_000,
  individualUnitemisedCents: 60_000_000,
  spendingThrough: '2026-10-14',
  listedSpendingRows: 0,
  heldSpendingRows: 0,
  ieLineHeld: false,
  committeeMoneyLineHeld: false,
};

const period = (over: Partial<PeriodInput>) => periodLines({ ...PERIOD, ...over }, NAME);

describe('periodLines', () => {
  it('a covered period with every value', () => {
    expect(periodLines(PERIOD, NAME)).toEqual({
      heading: null,
      raised: line('money.raised', { name: NAME, totalCents: 400_000_000, cycle: 2026 }),
      noCommitteeMoney: null,
      typeBreakdown: line('money.type_breakdown', { committeeCents: 40_000_000, cycle: 2026 }),
      typeBreakdownRows: [
        line('money.type_breakdown_row', { kind: 'pac_corporation', amountCents: 25_000_000 }),
        line('money.type_breakdown_row', { kind: 'party', amountCents: 15_000_000 }),
      ],
      registrantTotal: line('money.registrant_total', { amountCents: 2_000_000, cycle: 2026 }),
      individualsTotal: line('money.individuals_total', {
        itemizedCents: 300_000_000,
        unitemizedCents: 60_000_000,
        cycle: 2026,
      }),
      ieNone: line('money.ie_none', { name: NAME, through: '2026-10-14' }),
      platformTotals: [],
    });
  });

  it('heading: so far, and only then', () => {
    expect(period({ soFar: true }).heading).toEqual(line('money.so_far', { cycle: 2026 }));
    expect(period({ soFar: false }).heading).toBeNull();
  });

  it('raised: needs a covered period and a known total', () => {
    expect(period({ totalReceiptsCents: null }).raised).toBeNull();
    expect(period({ coverage: 'window_gap' }).raised).toBeNull();
  });

  it('two campaign ids raise as campaigns', () => {
    expect(period({ campaignCandidateIds: 2 }).raised).toEqual(
      line('money.raised_campaigns', { name: NAME, totalCents: 400_000_000, cycle: 2026 }),
    );
  });

  it('no committee money: at zero and below, covered and unheld', () => {
    expect(period({ committeeMoneyCents: 0 }).noCommitteeMoney).toEqual(
      line('money.no_committee_money', { cycle: 2026 }),
    );
    expect(period({ committeeMoneyCents: -5 }).noCommitteeMoney).toEqual(
      line('money.no_committee_money', { cycle: 2026 }),
    );
    expect(period({ committeeMoneyCents: 1 }).noCommitteeMoney).toBeNull();
    expect(period({ committeeMoneyCents: null }).noCommitteeMoney).toBeNull();
    expect(period({ committeeMoneyCents: 0, coverage: 'not_covered' }).noCommitteeMoney).toBeNull();
  });

  it('a held none line reads under review', () => {
    expect(
      period({ committeeMoneyCents: 0, committeeMoneyLineHeld: true }).noCommitteeMoney,
    ).toEqual(line('money.under_review', {}));
    expect(period({ ieLineHeld: true }).ieNone).toEqual(line('money.under_review', {}));
    expect(
      period({ committeeMoneyLineHeld: true, coverage: 'window_gap' }).noCommitteeMoney,
    ).toBeNull();
    expect(period({ ieLineHeld: true, coverage: 'window_gap' }).ieNone).toBeNull();
  });

  it('the type breakdown starts at exactly 5%', () => {
    expect(TYPE_BREAKDOWN_MIN_BP).toBe(500);
    // 499 basis points of 1,000,000: none.
    expect(period({ totalReceiptsCents: 1_000_000, committeeMoneyCents: 49_900 })).toMatchObject({
      typeBreakdown: null,
      typeBreakdownRows: [],
    });
    // 500 basis points: the lead line and one row per stored kind, in stored order.
    const at = period({ totalReceiptsCents: 1_000_000, committeeMoneyCents: 50_000 });
    expect(at.typeBreakdown).toEqual(
      line('money.type_breakdown', { committeeCents: 50_000, cycle: 2026 }),
    );
    expect(at.typeBreakdownRows.map((l) => l.values.kind)).toEqual(['pac_corporation', 'party']);
  });

  it('the type breakdown needs a covered period, positive totals and a stored breakdown for rows', () => {
    expect(period({ coverage: 'race_pending' }).typeBreakdown).toBeNull();
    expect(period({ committeeMoneyCents: 0 }).typeBreakdown).toBeNull();
    expect(period({ totalReceiptsCents: 0 }).typeBreakdown).toBeNull();
    expect(period({ totalReceiptsCents: null }).typeBreakdown).toBeNull();
    const noStored = period({ typeBreakdown: null });
    expect(noStored.typeBreakdown).not.toBeNull();
    expect(noStored.typeBreakdownRows).toEqual([]);
  });

  it('registrant total: only above zero', () => {
    expect(period({ lobbyistPacCents: 0 }).registrantTotal).toBeNull();
    expect(period({ lobbyistPacCents: null }).registrantTotal).toBeNull();
  });

  it('individuals total: a missing unitemised total leaves the itemised one alone', () => {
    expect(period({ individualUnitemisedCents: null }).individualsTotal).toEqual(
      line('money.individuals_itemized', { itemizedCents: 300_000_000, cycle: 2026 }),
    );
    expect(
      period({ individualItemisedCents: null, individualUnitemisedCents: null }).individualsTotal,
    ).toBeNull();
    expect(period({ coverage: 'no_committee_link' }).individualsTotal).toBeNull();
  });

  it('individuals total: an unitemised amount fewer than five people may have given is not said', () => {
    const said = (cents: number) =>
      period({ individualUnitemisedCents: cents }).individualsTotal?.values['unitemizedCents'];
    expect([1, 80_000, 80_001, 0].map(said)).toEqual([undefined, undefined, 80_001, 0]);
    expect(period({ individualUnitemisedCents: 80_000 }).individualsTotal?.template).toBe(
      'money.individuals_itemized',
    );
    expect(
      period({ individualItemisedCents: null, individualUnitemisedCents: 80_000 }).individualsTotal,
    ).toBeNull();
  });

  it('a covered period with spending not loaded is unchecked', () => {
    expect(period({ spendingThrough: null }).ieNone).toEqual(line('money.ie_unchecked', {}));
    expect(period({ heldSpendingRows: 1 }).ieNone).toEqual(line('money.ie_unchecked', {}));
  });

  it('no spending line beside listed spending rows or outside a covered period', () => {
    expect(period({ listedSpendingRows: 2 }).ieNone).toBeNull();
    expect(period({ coverage: 'window_gap' }).ieNone).toBeNull();
  });

  it('a window gap prints no none', () => {
    const gap = period({ coverage: 'window_gap', committeeMoneyCents: 0 });
    expect(gap.noCommitteeMoney).toBeNull();
    expect(gap.ieNone).toBeNull();
  });
});

describe('coverageLine', () => {
  it.each<[MoneyCoverage, ReturnType<typeof coverageLine>]>([
    ['covered', null],
    ['no_committee_link', line('money.no_link', { name: NAME, cycle: 2026 })],
    ['no_registration', line('money.no_registration', { thresholdCents: 500_000 })],
    ['race_pending', line('money.race_pending', {})],
    ['window_gap', line('money.window_gap', { cycle: 2026 })],
    ['not_covered', line('money.not_covered', {})],
    ['no_data_source', line('money.not_covered', {})],
    ['no_report', line('money.no_report_exempt', {})],
  ])('%s', (coverage, expected) => {
    const known = { reason: 'office_exempt', thresholdCents: null } as const;
    // A reason is read for no_report alone, whatever is stored beside another coverage.
    expect(coverageLine(coverage, NAME, 2026, known)).toEqual(expected);
  });

  it('each known reason for no report has its own sentence', () => {
    const of = (reason: NoReport['reason'], thresholdCents: number | null) =>
      coverageLine('no_report', NAME, 2026, { reason, thresholdCents });
    expect(of('office_exempt', null)).toEqual(line('money.no_report_exempt', {}));
    expect(of('declared_under', 200_000)).toEqual(
      line('money.no_report_declared', { thresholdCents: 200_000 }),
    );
    expect(of('none_listed', null)).toEqual(line('money.no_report_none_listed', {}));
    expect(of('none_on_file', 100_000)).toEqual(
      line('money.no_report_none_on_file', { thresholdCents: 100_000 }),
    );
  });

  it('a reason that is missing, or lacks the amount it names, claims nothing', () => {
    const notCovered = line('money.not_covered', {});
    expect(coverageLine('no_report', NAME, 2026, null)).toEqual(notCovered);
    for (const reason of ['declared_under', 'none_on_file'] as const) {
      expect(coverageLine('no_report', NAME, 2026, { reason, thresholdCents: null })).toEqual(
        notCovered,
      );
    }
  });

  it('the threshold and the footer', () => {
    expect(NO_REGISTRATION_THRESHOLD_CENTS).toBe(500_000);
    expect(LIMITS_FOOTER).toEqual(line('money.limits', {}));
  });
});

describe('the worked examples', () => {
  it("Gottheimer's direct row with the multicandidate limit line", () => {
    const { row: r, ctx: c } = GOTTHEIMER_AIPAC_DIRECT;
    expect(rowLines(r, c)).toEqual({
      line: line('money.direct', {
        committee: 'AIPAC PAC',
        amountCents: 1_000_000,
        recipientCommittee: 'Josh for Jersey',
        cycle: 2026,
      }),
      sideLine: line('money.limit_multicandidate', { committee: 'AIPAC PAC', limitCents: 500_000 }),
      notes: [],
      filerAsOf: null,
    });
  });

  it('his earmarked row with 602 contributions and the House median', () => {
    const { row: r, ctx: c } = GOTTHEIMER_AIPAC_EARMARKED;
    expect(rowLines(r, c)).toEqual({
      line: line('money.earmarked', {
        amountCents: 80_711_400,
        recipientCommittee: 'Josh for Jersey',
        count: 602,
        committee: 'AIPAC PAC',
        cycle: 2026,
      }),
      sideLine: line('money.earmark_median_house', {
        cycle: 2026,
        floorCents: 100_000,
        committee: 'AIPAC PAC',
        medianCents: 3_357_700,
      }),
      notes: [],
      filerAsOf: null,
    });
  });

  it("NORPAC's row prints its amount and no count", () => {
    const { row: r, ctx: c } = GOTTHEIMER_NORPAC_EARMARKED;
    // 2,824,000 > 4 x 350,000 x 2 = 2,800,000: not a small group.
    expect(isSmallGroup(r)).toBe(false);
    expect(rowLines(r, c)).toEqual({
      line: line('money.earmarked_no_count', {
        amountCents: 2_824_000,
        recipientCommittee: 'Josh for Jersey',
        committee: 'NORPAC',
        cycle: 2026,
      }),
      sideLine: null,
      notes: [],
      filerAsOf: null,
    });
  });

  it("Collins's row with 2,123 contributions and the 2026 Senate median", () => {
    const { row: r, ctx: c } = COLLINS_AIPAC_EARMARKED;
    expect(rowLines(r, c)).toEqual({
      line: line('money.earmarked', {
        amountCents: 338_257_500,
        recipientCommittee: 'Collins for Senator',
        count: 2_123,
        committee: 'AIPAC PAC',
        cycle: 2026,
      }),
      sideLine: line('money.earmark_median_senate_year', {
        cycle: 2026,
        floorCents: 100_000,
        committee: 'AIPAC PAC',
        medianCents: 23_844_800,
        year: 2026,
      }),
      notes: [],
      filerAsOf: null,
    });
  });

  it("Rosen's 2023-24 row", () => {
    const { row: r, ctx: c } = ROSEN_AIPAC_EARMARKED_2024;
    expect(rowLines(r, c).line).toEqual(
      line('money.earmarked', {
        amountCents: 181_256_500,
        recipientCommittee: 'Rosen for Nevada',
        count: 1_449,
        committee: 'AIPAC PAC',
        cycle: 2024,
      }),
    );
  });

  it('Massie and Gallrein in the same template', () => {
    const massie = rowLines(MASSIE_UDP_OPPOSE.row, MASSIE_UDP_OPPOSE.ctx);
    const gallrein = rowLines(GALLREIN_UDP_SUPPORT.row, GALLREIN_UDP_SUPPORT.ctx);
    expect(massie.line).toEqual(
      line('money.ie_oppose', {
        committee: 'United Democracy Project',
        fecKind: 'O',
        amountCents: 357_696_600,
        name: 'Thomas Massie',
        election: 'primary',
        year: 2026,
      }),
    );
    expect(gallrein.line).toEqual(
      line('money.ie_support', {
        committee: 'United Democracy Project',
        fecKind: 'O',
        amountCents: 57_931_600,
        name: 'Ed Gallrein',
        election: 'primary',
        year: 2026,
      }),
    );
    const context = line('money.ie_context_partial', {
      committee: 'United Democracy Project',
      totalCents: 5_360_392_700,
      cycle: 2026,
      through: '2026-10-14',
      count: 12,
      noticesCents: 63_868_500,
      noticesSince: '2026-10-14',
    });
    expect(massie.sideLine).toEqual(context);
    expect(gallrein.sideLine).toEqual(context);
    expect(massie.notes).toEqual([
      line('money.ie_partial', { committee: 'United Democracy Project' }),
    ]);
    expect(gallrein.notes).toEqual(massie.notes);
  });

  it("Wahab's row with 80 contributions and the JStreetPAC median", () => {
    const { row: r, ctx: c } = WAHAB_JSTREETPAC_EARMARKED;
    expect(rowLines(r, c)).toEqual({
      line: line('money.earmarked', {
        amountCents: 3_237_900,
        recipientCommittee: 'Dr. Aisha Wahab for Congress',
        count: 80,
        committee: 'JStreetPAC',
        cycle: 2026,
      }),
      sideLine: line('money.earmark_median_house', {
        cycle: 2026,
        floorCents: 100_000,
        committee: 'JStreetPAC',
        medianCents: 1_646_300,
      }),
      notes: [],
      filerAsOf: null,
    });
  });

  it("Sanders's row reads under $1,000", () => {
    const { row: r, ctx: c } = SANDERS_JSTREETPAC_EARMARKED;
    expect(isSmallGroup(r)).toBe(false);
    expect(rowLines(r, c)).toEqual({
      line: line('money.under_earmarked', {
        floorCents: 100_000,
        recipientCommittee: 'Friends of Bernie Sanders',
        committee: 'JStreetPAC',
        cycle: 2026,
      }),
      sideLine: null,
      notes: [],
      filerAsOf: null,
    });
  });

  it('the voided member is listed nowhere', () => {
    const { row: r, ctx: c } = VOIDED_MEMBER_AIPAC_DIRECT;
    expect(isListed(r)).toBe(false);
    expect(hasRowLine(r)).toBe(false);
    expect(() => rowLines(r, c)).toThrow(RangeError);
  });
});

describe('rowLines for Form 3L and state rows', () => {
  const none = { sideLine: null, notes: [], filerAsOf: null };

  it('a Form 3L row reads money.bundled with its period and threshold', () => {
    expect(hasRowLine(BUNDLED_ROW)).toBe(true);
    expect(rowLines(BUNDLED_ROW, M16_ROW_CONTEXT)).toEqual({
      line: line('money.bundled', {
        recipientCommittee: 'Fixture Recipient Campaign',
        committee: 'FIXTURE BUNDLER PAC',
        amountCents: 3_000_000,
        periodFrom: '2025-01-01',
        periodTo: '2026-06-30',
        thresholdCents: 2_330_000,
      }),
      ...none,
    });
  });

  it('a state row reads money.state_row with its count', () => {
    expect(rowLines(STATE_BUILDERS_ROW, M16_ROW_CONTEXT)).toEqual({
      line: line('money.state_row', {
        entity: 'Fixture Builders Association',
        amountCents: 250_000,
        count: 3,
      }),
      ...none,
    });
  });

  it('a state spending row reads supporting or opposing with the window dates', () => {
    const values = {
      entity: 'Fixture Voters Council',
      amountCents: 500_000,
      name: NAME,
      from: FIXTURE_STATE_WINDOW.from,
      to: FIXTURE_STATE_WINDOW.to,
    };
    expect(rowLines(STATE_IE_ROW, M16_ROW_CONTEXT)).toEqual({
      line: line('money.state_ie_oppose', values),
      ...none,
    });
    expect(rowLines({ ...STATE_IE_ROW, position: 'support' }, M16_ROW_CONTEXT)).toEqual({
      line: line('money.state_ie_support', values),
      ...none,
    });
  });

  it('a held state row reads under review', () => {
    const held = { ...M16_ROW_CONTEXT, held: true };
    for (const r of [STATE_BUILDERS_ROW, STATE_IE_ROW, BUNDLED_ROW]) {
      expect(rowLines(r, held)).toEqual({ line: line('money.under_review', {}), ...none });
    }
  });

  it('a state row of $999.99 has no line and one of $1,000.00 has one', () => {
    expect(STATE_UNDER_FLOOR_ROW.amountNetCents).toBe(99_999);
    expect(hasRowLine(STATE_UNDER_FLOOR_ROW)).toBe(false);
    expect(() => rowLines(STATE_UNDER_FLOOR_ROW, M16_ROW_CONTEXT)).toThrow(RangeError);
    const atFloor = { ...STATE_UNDER_FLOOR_ROW, amountNetCents: 100_000 };
    expect(hasRowLine(atFloor)).toBe(true);
    expect(rowLines(atFloor, M16_ROW_CONTEXT).line).toEqual(
      line('money.state_row', {
        entity: 'Fixture Small Donor Group',
        amountCents: 100_000,
        count: 2,
      }),
    );
  });

  it('a state spending row under the floor has no line', () => {
    const under = { ...STATE_IE_ROW, amountNetCents: 99_999 };
    expect(hasRowLine(under)).toBe(false);
    expect(() => rowLines(under, M16_ROW_CONTEXT)).toThrow(RangeError);
    expect(hasRowLine({ ...STATE_IE_ROW, amountNetCents: 100_000 })).toBe(true);
  });

  it('a state spending row names the election year where the scope is kept by it', () => {
    const lineOf = (position: 'support' | 'oppose') =>
      rowLines({ ...STATE_IE_ROW, position }, { ...M16_ROW_CONTEXT, stateWindow: { year: 2025 } })
        .line;
    expect(lineOf('support').template).toBe('money.state_ie_support_year');
    expect(lineOf('oppose')).toEqual(
      line('money.state_ie_oppose_year', {
        entity: STATE_IE_ROW.committee.name,
        amountCents: STATE_IE_ROW.amountNetCents,
        name: M16_ROW_CONTEXT.personName,
        year: 2025,
      }),
    );
  });

  it('a Form 3L row of one cent has a line', () => {
    const oneCent = { ...BUNDLED_ROW, amountNetCents: 1 };
    expect(hasRowLine(oneCent)).toBe(true);
    expect(rowLines(oneCent, M16_ROW_CONTEXT).line.values.amountCents).toBe(1);
    expect(hasRowLine({ ...BUNDLED_ROW, amountNetCents: 0 })).toBe(false);
    expect(hasRowLine({ ...BUNDLED_ROW, amountNetCents: null })).toBe(false);
  });

  it('neither a Form 3L row nor a state row is a small group', () => {
    // A flag set by mistake changes nothing: the floor and the channel decide.
    expect(hasRowLine({ ...STATE_UNDER_FLOOR_ROW, smallGroup: true })).toBe(false);
    expect(hasRowLine({ ...BUNDLED_ROW, amountNetCents: 0, smallGroup: true })).toBe(false);
  });

  it('rowLineMissing names each missing fact and rowLines throws for each', () => {
    const cases = [
      { r: BUNDLED_ROW, c: { ...M16_ROW_CONTEXT, form3l: null }, fact: 'form3l_facts' },
      { r: { ...STATE_BUILDERS_ROW, count: null }, c: M16_ROW_CONTEXT, fact: 'state_count' },
      { r: { ...STATE_IE_ROW, position: null }, c: M16_ROW_CONTEXT, fact: 'state_position' },
      { r: STATE_IE_ROW, c: { ...M16_ROW_CONTEXT, stateWindow: null }, fact: 'state_window' },
    ] as const;
    for (const { r, c, fact } of cases) {
      expect(rowLineMissing(r, c)).toBe(fact);
      expect(() => rowLines(r, c)).toThrow(RangeError);
    }
    // An absent fact reads as null.
    const bare: RowContext = { ...CTX };
    expect(rowLineMissing(BUNDLED_ROW, bare)).toBe('form3l_facts');
    expect(rowLineMissing(STATE_IE_ROW, bare)).toBe('state_window');
    const noPosition: MoneyRowInput = { ...STATE_IE_ROW };
    delete noPosition.position;
    expect(rowLineMissing(noPosition, M16_ROW_CONTEXT)).toBe('state_position');
    // A row that lacks nothing, and a federal row.
    for (const r of [BUNDLED_ROW, STATE_BUILDERS_ROW, STATE_IE_ROW]) {
      expect(rowLineMissing(r, M16_ROW_CONTEXT)).toBeNull();
    }
    expect(rowLineMissing(row('direct', 'campaign', 2_000_000), CTX)).toBeNull();
    expect(FIXTURE_FORM3L_FACTS.thresholdCents).toBe(2_330_000);
  });

  it('the bundled and state groups have no heading', () => {
    expect(groupHeading('bundled', NAME)).toBeNull();
    expect(groupHeading('state', NAME)).toBeNull();
  });

  it('a federal row is unchanged', () => {
    // A federal row given the state facts reads exactly as without them.
    const r = row('direct', 'campaign', 2_000_000);
    expect(rowLines(r, M16_ROW_CONTEXT)).toEqual(
      rowLines(r, { ...M16_ROW_CONTEXT, form3l: null, stateWindow: null }),
    );
    expect(rowLines(r, CTX).line).toEqual(
      line('money.direct', { ...BASE, amountCents: 2_000_000 }),
    );
  });
});

describe('periodLines platform totals', () => {
  const covered: PeriodInput = { ...PERIOD, platformTotals: PLATFORM_TOTALS_FIXTURE };
  const second = PLATFORM_TOTALS_FIXTURE[1];
  const one = (over: { amountCents?: number; contributionCount?: number }) =>
    second === undefined
      ? []
      : periodLines({ ...PERIOD, platformTotals: [{ ...second, ...over }] }, NAME).platformTotals;

  it('platform totals give one line per entry in stored order', () => {
    const result = periodLines(covered, NAME);
    expect(result.platformTotals).toEqual([
      line('money.platform_total', {
        platform: 'Fixture Platform One',
        amountCents: 1_250_000,
        cycle: 2026,
      }),
      line('money.platform_total', {
        platform: 'FIXTURE PLATFORM TWO',
        amountCents: 300_000,
        cycle: 2026,
      }),
    ]);
    // Never summed: nothing carries the two entries' total.
    expect(JSON.stringify(result)).not.toContain('1550000');
    // The stored order is kept, never re-sorted.
    const reversed = [...PLATFORM_TOTALS_FIXTURE].reverse();
    expect(
      periodLines({ ...PERIOD, platformTotals: reversed }, NAME).platformTotals.map(
        (l) => l.values.platform,
      ),
    ).toEqual(['FIXTURE PLATFORM TWO', 'Fixture Platform One']);
  });

  it('a platform with an approved display name reads it', () => {
    expect(periodLines(covered, NAME).platformTotals[0]?.values.platform).toBe(
      'Fixture Platform One',
    );
  });

  it('a platform without a display name reads its name as filed', () => {
    expect(periodLines(covered, NAME).platformTotals[1]?.values.platform).toBe(
      'FIXTURE PLATFORM TWO',
    );
  });

  it('a platform total resting on four contributions gives no line and one on five gives one', () => {
    expect(one({ contributionCount: 4 })).toEqual([]);
    expect(one({ contributionCount: 5 })).toHaveLength(1);
  });

  it('the gifts and their average are named only from the amount that proves five givers', () => {
    const plain = (amountCents: number) =>
      line('money.platform_total', { platform: 'FIXTURE PLATFORM TWO', amountCents, cycle: 2026 });
    expect(PLATFORM_GIFTS_MIN_CENTS).toBe(10_000_000);
    expect(one({ amountCents: 9_999_999, contributionCount: 900 })).toEqual([plain(9_999_999)]);
    expect(one({ amountCents: 10_000_000, contributionCount: 900 })).toEqual([
      line('money.platform_total_gifts', {
        platform: 'FIXTURE PLATFORM TWO',
        amountCents: 10_000_000,
        giftCount: 900,
        averageCents: 11_111,
        cycle: 2026,
      }),
    ]);
    // The amount alone does not make four gifts sayable.
    expect(one({ amountCents: 10_000_000, contributionCount: 4 })).toEqual([]);
    expect(one({ amountCents: 10_000_000, contributionCount: 5 })[0]?.values['giftCount']).toBe(5);
  });

  it('a platform total of zero gives no line', () => {
    expect(one({ amountCents: 0 })).toEqual([]);
    expect(one({ amountCents: -100 })).toEqual([]);
  });

  it('a state period has no platform totals', () => {
    expect(periodLines({ ...covered, scope: 'ZZ' }, NAME).platformTotals).toEqual([]);
    expect(periodLines({ ...covered, scope: 'federal' }, NAME).platformTotals).toHaveLength(2);
  });

  it('a period not covered has no platform totals', () => {
    expect(periodLines({ ...covered, coverage: 'race_pending' }, NAME).platformTotals).toEqual([]);
  });

  it('no entries give none', () => {
    expect(periodLines(PERIOD, NAME).platformTotals).toEqual([]);
    expect(periodLines({ ...covered, platformTotals: null }, NAME).platformTotals).toEqual([]);
    expect(periodLines({ ...covered, platformTotals: [] }, NAME).platformTotals).toEqual([]);
  });

  it('the other period lines are unchanged by platform totals', () => {
    const overs: Array<Partial<PeriodInput>> = [
      {},
      { coverage: 'window_gap' },
      { soFar: true },
      { committeeMoneyCents: 0 },
    ];
    for (const over of overs) {
      const without = periodLines({ ...PERIOD, ...over }, NAME);
      const withTotals = periodLines(
        { ...PERIOD, ...over, platformTotals: PLATFORM_TOTALS_FIXTURE },
        NAME,
      );
      expect({ ...withTotals, platformTotals: [] }).toEqual(without);
      expect(without.platformTotals).toEqual([]);
    }
  });
});
