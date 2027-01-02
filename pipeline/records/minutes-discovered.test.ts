import { describe, expect, it } from 'vitest';
import {
  classifyMinutesVoteMode,
  deriveMeetingListUrl,
  discoveredMinutesBodySeedsByState,
  enforceMinutesVoteMode,
  loadDiscoveredCivicLaneMinutesSeeds,
  loadDiscoveredMinutesLinks,
  seedMinutesBodiesFromDiscovered,
} from './minutes-discovered.ts';
import { readMinutesBodies } from './minutes-index.ts';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';

describe('discovered council/board minutes & votes collection registry', () => {
  it('loads all 197 verified council/board minutes entries and derives parent meeting-list URLs for single files', () => {
    const all = loadDiscoveredMinutesLinks();
    expect(all).toHaveLength(197);

    const rollCall = all.filter((item) => item.voteMode === 'roll_call_names');
    const countOnly = all.filter((item) => item.voteMode === 'count_only');
    expect(rollCall).toHaveLength(17);
    expect(countOnly).toHaveLength(80);

    // CivicPlus single minutes file -> parent AgendaCenter list page
    const civicPlus = deriveMeetingListUrl(
      'https://www.dallasor.gov/AgendaCenter/ViewFile/Minutes/_11022026-212',
      'official_minutes',
    );
    expect(civicPlus.watchIndexUrl).toBe('https://www.dallasor.gov/AgendaCenter');
    expect(civicPlus.isMeetingListPage).toBe(true);

    // Legistar single View.ashx document -> Calendar.aspx list page
    const legistar = deriveMeetingListUrl(
      'https://legistar.council.nyc.gov/View.ashx?ID=1470298&M=M',
      'official_minutes',
    );
    expect(legistar.watchIndexUrl).toBe('https://legistar.council.nyc.gov/Calendar.aspx');
    expect(legistar.isMeetingListPage).toBe(true);
  });

  it('strictly distinguishes roll-call member votes vs vote-count-only minutes', () => {
    // Roll-call by name -> keeps individual member votes
    expect(
      classifyMinutesVoteMode({
        documentText: 'Roll Call Vote: Ayes: Rivera, Patel, Brooks. Nays: Chen.',
      }),
    ).toBe('roll_call_names');
    const rollCallOutcome = enforceMinutesVoteMode({
      mode: 'roll_call_names',
      memberVotes: [
        { name: 'Alex Rivera', option: 'yes' },
        { name: 'Jordan Patel', option: 'no' },
      ],
      countSummary: { yes: 1, no: 1 },
    });
    expect(rollCallOutcome.keepOutcome).toBe(true);
    expect(rollCallOutcome.keepMemberVotes).toBe(true);
    expect(rollCallOutcome.memberVotes).toHaveLength(2);

    // Count-only without names -> keeps measure outcome & tally, emits ZERO member votes!
    expect(
      classifyMinutesVoteMode({
        documentText: 'Motion carried 5-2.',
        hasPrintedAttendance: false,
      }),
    ).toBe('count_only');
    const countOnlyOutcome = enforceMinutesVoteMode({
      mode: 'count_only',
      memberVotes: [{ name: 'Alex Rivera', option: 'yes' }],
      countSummary: { yes: 5, no: 2 },
    });
    expect(countOnlyOutcome.keepOutcome).toBe(true);
    expect(countOnlyOutcome.keepMemberVotes).toBe(false);
    expect(countOnlyOutcome.memberVotes).toEqual([]);
    expect(countOnlyOutcome.countSummary).toEqual({ yes: 5, no: 2 });

    // Unanimous WITH printed attendance -> keeps attendance-derived votes
    expect(
      classifyMinutesVoteMode({
        documentText: 'Motion carried unanimously.',
        hasPrintedAttendance: true,
      }),
    ).toBe('unanimous_with_attendance');
    // Unanimous WITHOUT printed attendance -> count_only (no member votes!)
    expect(
      classifyMinutesVoteMode({
        documentText: 'Motion carried unanimously.',
        hasPrintedAttendance: false,
      }),
    ).toBe('count_only');
  });

  it('seeds minutes-bodies/<ST>.json from discovered council minutes while excluding denied platforms', async () => {
    const seedsByState = discoveredMinutesBodySeedsByState({ states: ['WI'] });
    const wiSeeds = seedsByState.get('WI') ?? [];
    expect(wiSeeds.length).toBeGreaterThan(0);

    const bucket = createMemoryBucket();
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      {
        now: '2026-12-30T15:00:00.000Z',
      },
    );
    const seeded = await seedMinutesBodiesFromDiscovered(ctx, { states: ['WI'] });
    expect(seeded.statesSeeded).toBe(1);
    expect(seeded.added).toBeGreaterThan(0);

    const stored = await readMinutesBodies(ctx.bucket, 'WI');
    expect(stored).not.toBeNull();
    expect(stored?.bodies.some((b) => b.jurisdiction_key === 'census:177137')).toBe(true);
  });

  it('expands seedMinutesBodiesFromDiscovered with canonical official HTML minutes index URLs from exa-civic-lanes.json while enforcing no-pdf and deduplication', async () => {
    const civicByState = loadDiscoveredCivicLaneMinutesSeeds({ states: 'all' });
    let totalCivicSeeds = 0;
    for (const seeds of civicByState.values()) {
      totalCivicSeeds += seeds.length;
      for (const seed of seeds) {
        expect(seed.jurisdictionKey).toMatch(/^census:\d{6}$/u);
        expect(seed.minutesUrl.toLowerCase()).not.toMatch(/\.pdf(?:\?|$)/u);
      }
    }
    expect(totalCivicSeeds).toBeGreaterThan(500);

    // Custom civic lanes verifying PDF exclusion, unofficial exclusion, blocked unit_key exclusion,
    // and deduplication with council-minutes-urls.json precedence.
    const bucket = createMemoryBucket();
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2026-12-30T15:00:00.000Z' },
    );
    const seeded = await seedMinutesBodiesFromDiscovered(ctx, {
      states: ['AL'],
      civicLanes: [
        {
          state: 'AL',
          unitKey: 'census:100025',
          name: 'CITY OF ANNISTON',
          bucket: 'city_minutes_votes',
          url: 'https://annistonal.gov/city-council-agendas-minutes/',
          host: 'annistonal.gov',
          isPdf: false,
        },
        {
          state: 'AL',
          unitKey: 'census:100025',
          name: 'CITY OF ANNISTON DUP',
          bucket: 'city_minutes_votes',
          url: 'https://annistonal.gov/city-council-agendas-minutes',
          host: 'annistonal.gov',
          isPdf: false,
        },
        {
          state: 'AL',
          unitKey: 'census:100026',
          name: 'SAMPLE PDF CITY',
          bucket: 'city_minutes_votes',
          url: 'https://samplecity.example.gov/minutes/2026-12.pdf',
          host: 'samplecity.example.gov',
          isPdf: true,
        },
        {
          state: 'AL',
          unitKey: 'census:100027',
          name: 'UNOFFICIAL CITY',
          bucket: 'city_minutes_votes',
          url: 'https://countycommons.us/us/al/sample',
          host: 'countycommons.us',
          isPdf: false,
          official: false,
        },
        {
          state: 'AL',
          unitKey: 'census:100028',
          unitKeyStatus: 'blocked',
          unitKeyReason: 'no_unique_key',
          name: 'BLOCKED CITY',
          bucket: 'city_minutes_votes',
          url: 'https://blockedcity.example.gov/minutes',
          host: 'blockedcity.example.gov',
          isPdf: false,
        },
      ],
    });
    expect(seeded.civicLaneSeededCount).toBe(1);
    const stored = await readMinutesBodies(ctx.bucket, 'AL');
    expect(stored).not.toBeNull();
    expect(stored?.bodies.some((b) => b.jurisdiction_key === 'census:100025')).toBe(true);
    expect(stored?.bodies.some((b) => b.jurisdiction_key === 'census:100026')).toBe(false);
    expect(stored?.bodies.some((b) => b.jurisdiction_key === 'census:100027')).toBe(false);
    expect(stored?.bodies.some((b) => b.jurisdiction_key === 'census:100028')).toBe(false);
  });
});
