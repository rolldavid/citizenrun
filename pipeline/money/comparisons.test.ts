import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildComparisons } from './comparisons.ts';
import type { ComparisonSpender } from './comparisons.ts';
import { FIXTURE_NOW, committeeLink, receipt } from './windows.fixtures.ts';
import type { BFinanceFilerLink, BMoneyReceipt } from './types.ts';

type Campaign = { person: string; candidate: string; committee: string; cents: number };
const MEDIAN = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '__fixtures__', 'windows', 'zz-median-campaigns.json'),
    'utf8',
  ),
) as { conduit: string; cycle: number; campaigns: Campaign[]; median_cents: number };

const CONDUIT = MEDIAN.conduit;
const CYCLE = MEDIAN.cycle;

function campaignRows(campaigns: readonly Campaign[]): {
  rows: BMoneyReceipt[];
  links: BFinanceFilerLink[];
} {
  return {
    rows: campaigns.map((c) =>
      receipt({
        channel: 'earmarked_through',
        committeeId: CONDUIT,
        cycle: CYCLE,
        cents: c.cents,
        recipient: c.committee,
      }),
    ),
    links: campaigns.map((c) =>
      committeeLink({
        personKey: c.person,
        candidateId: c.candidate,
        committeeId: c.committee,
        cycle: CYCLE,
      }),
    ),
  };
}

const find = (rows: ReturnType<typeof buildComparisons>, group: string, channel: string) =>
  rows.find(
    (r) => r.entity_key === `fec:${CONDUIT}` && r.campaign_group === group && r.channel === channel,
  );

describe('buildComparisons', () => {
  it('the 2025-26 House median of AIPAC PAC earmarks over the fixture campaigns equals the hand-worked value', () => {
    const { rows, links } = campaignRows(MEDIAN.campaigns);
    const out = buildComparisons({
      rows,
      links,
      currentOfficeholders: [],
      spenders: [],
      now: FIXTURE_NOW,
    });
    const house = find(out, 'house', 'earmarked_through');
    expect(house?.campaigns_count).toBe(12);
    expect(house?.median_cents).toBe(MEDIAN.median_cents);
    expect(house?.median_cents).toBe(650_001);
    expect(house?.source_key).toBe(`fec:${CONDUIT}|2026|earmarked_through|house`);
  });

  it('a group of nine campaigns has a null median and campaigns_count 9', () => {
    const { rows, links } = campaignRows(MEDIAN.campaigns.slice(0, 9));
    const out = buildComparisons({
      rows,
      links,
      currentOfficeholders: [],
      spenders: [],
      now: FIXTURE_NOW,
    });
    const house = find(out, 'house', 'earmarked_through');
    expect(house?.campaigns_count).toBe(9);
    expect(house?.median_cents).toBeNull();
  });

  it('a small-group row and a $999.99 row are not counted', () => {
    const { rows, links } = campaignRows(MEDIAN.campaigns.slice(0, 10));
    const extraLinks = [
      committeeLink({
        personKey: 'bioguide:Z000021',
        candidateId: 'H6ZZ21001',
        committeeId: 'C99100021',
        cycle: CYCLE,
      }),
      committeeLink({
        personKey: 'bioguide:Z000022',
        candidateId: 'H6ZZ22001',
        committeeId: 'C99100022',
        cycle: CYCLE,
      }),
    ];
    const extraRows = [
      receipt({
        channel: 'earmarked_through',
        committeeId: CONDUIT,
        cycle: CYCLE,
        cents: 0,
        recipient: 'C99100021',
        smallGroup: true,
      }),
      receipt({
        channel: 'earmarked_through',
        committeeId: CONDUIT,
        cycle: CYCLE,
        cents: 99_999,
        recipient: 'C99100022',
      }),
    ];
    const out = buildComparisons({
      rows: [...rows, ...extraRows],
      links: [...links, ...extraLinks],
      currentOfficeholders: [],
      spenders: [],
      now: FIXTURE_NOW,
    });
    const house = find(out, 'house', 'earmarked_through');
    expect(house?.campaigns_count).toBe(10);
    // The median of the first ten campaigns alone: the mean of the middle pair, rounded half up.
    const ten = MEDIAN.campaigns
      .slice(0, 10)
      .map((c) => c.cents)
      .sort((a, b) => a - b);
    expect(house?.median_cents).toBe(Math.floor(((ten[4] ?? 0) + (ten[5] ?? 0) + 1) / 2));
  });

  it('the all row counts current House and Senate officeholders with a P or A row and carries the spender total, candidate count and through date', () => {
    const { rows, links } = campaignRows(MEDIAN.campaigns.slice(0, 3));
    const senateLink = committeeLink({
      personKey: 'bioguide:Z000031',
      candidateId: 'S6ZZ00031',
      committeeId: 'C99100031',
      cycle: CYCLE,
      group: 'senate_2026',
    });
    const leadership = committeeLink({
      personKey: 'bioguide:Z000032',
      candidateId: 'H6ZZ32001',
      committeeId: 'C99100032',
      cycle: CYCLE,
      designation: 'D',
    });
    const more = [
      receipt({
        channel: 'earmarked_through',
        committeeId: CONDUIT,
        cycle: CYCLE,
        cents: 400_000,
        recipient: 'C99100031',
      }),
      // A leadership PAC is not a campaign: it reaches no officeholder.
      receipt({
        channel: 'earmarked_through',
        committeeId: CONDUIT,
        cycle: CYCLE,
        cents: 400_000,
        recipient: 'C99100032',
      }),
      receipt({ channel: 'ie_support', committeeId: CONDUIT, cycle: CYCLE, cents: 250_000 }),
    ];
    const spender: ComparisonSpender = {
      committeeId: CONDUIT,
      cycle: CYCLE,
      candidateCount: 7,
      reportedCents: 9_000_000,
      reportedThrough: '2026-09-30',
    };
    const out = buildComparisons({
      rows: [...rows, ...more],
      links: [...links, senateLink, leadership],
      currentOfficeholders: [
        { personKey: 'bioguide:Z000001', officeType: 'us-house' },
        { personKey: 'bioguide:Z000002', officeType: 'us-house' },
        { personKey: 'bioguide:Z000031', officeType: 'us-senate' },
        { personKey: 'bioguide:Z000032', officeType: 'us-house' },
        { personKey: 'bioguide:Z000099', officeType: 'us-senate' },
      ],
      spenders: [spender],
      now: FIXTURE_NOW,
    });
    const all = find(out, 'all', 'earmarked_through');
    expect(all).toMatchObject({
      officeholders_house: 2,
      officeholders_senate: 1,
      campaigns_count: null,
      median_cents: null,
      spender_total_cents: null,
    });
    expect(find(out, 'senate_2026', 'earmarked_through')?.campaigns_count).toBe(1);
    expect(find(out, 'all', 'ie_support')).toMatchObject({
      officeholders_house: 0,
      officeholders_senate: 0,
      spender_total_cents: 9_000_000,
      spender_candidate_count: 7,
      spender_through: '2026-09-30',
    });
    expect(out.map((r) => r.source_key)).toEqual([...out.map((r) => r.source_key)].sort());
  });

  it("the all row's spender total equals the filer's ie_summary_cents, not the periodic sum", () => {
    const rows = [
      receipt({ channel: 'ie_oppose', committeeId: CONDUIT, cycle: CYCLE, cents: 100_000 }),
      receipt({
        channel: 'ie_oppose',
        committeeId: CONDUIT,
        cycle: CYCLE,
        cents: 300_000,
        candidateId: 'H6ZZ02001',
      }),
    ];
    // The reported total (webk IND_EXP, the filer's ie_summary_cents) differs from the rows' sum.
    const out = buildComparisons({
      rows,
      links: [],
      currentOfficeholders: [],
      spenders: [
        {
          committeeId: CONDUIT,
          cycle: CYCLE,
          candidateCount: 2,
          reportedCents: 1_234_500,
          reportedThrough: '2026-06-30',
        },
      ],
      now: FIXTURE_NOW,
    });
    const all = find(out, 'all', 'ie_oppose');
    expect(all?.spender_total_cents).toBe(1_234_500);
    expect(all?.spender_total_cents).not.toBe(400_000);
  });

  it('a spender with no reported total has the three spender fields null', () => {
    const rows = [receipt({ channel: 'ie_support', committeeId: CONDUIT, cycle: CYCLE, cents: 1 })];
    for (const spenders of [
      [
        {
          committeeId: CONDUIT,
          cycle: CYCLE,
          candidateCount: 3,
          reportedCents: null,
          reportedThrough: '2026-06-30',
        },
      ],
      [],
    ]) {
      const all = find(
        buildComparisons({ rows, links: [], currentOfficeholders: [], spenders, now: FIXTURE_NOW }),
        'all',
        'ie_support',
      );
      expect(all).toMatchObject({
        spender_total_cents: null,
        spender_candidate_count: null,
        spender_through: null,
      });
    }
  });

  it('a direct row gets the same groups and no row is written for other channels', () => {
    const rows = [
      receipt({
        channel: 'direct',
        committeeId: CONDUIT,
        cycle: CYCLE,
        cents: 500_000,
        recipient: 'C99100001',
      }),
    ];
    const links = [
      committeeLink({
        personKey: 'bioguide:Z000001',
        candidateId: 'H6ZZ01001',
        committeeId: 'C99100001',
        cycle: CYCLE,
      }),
    ];
    const out = buildComparisons({
      rows,
      links,
      currentOfficeholders: [],
      spenders: [],
      now: FIXTURE_NOW,
    });
    expect(out.map((r) => `${r.channel}|${r.campaign_group}`)).toEqual([
      'direct|all',
      'direct|house',
    ]);
  });
});
