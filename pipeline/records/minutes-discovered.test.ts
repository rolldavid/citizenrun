import { describe, expect, it } from 'vitest';
import {
  CIVICPLUS_MEETINGS_SLICE_LIMIT,
  GRANICUS_PEAK_SLICE_LIMIT,
  classifyMinutesVoteMode,
  deriveMeetingListUrl,
  discoveredMinutesBodySeedsByState,
  enforceMinutesVoteMode,
  loadCivicPlusDirectoryEntriesSync,
  loadDiscoveredCivicLaneMinutesSeeds,
  loadDiscoveredGranicusPeakTargetsSync,
  loadDiscoveredMinutesLinks,
  readRotatingCivicPlusMeetingsSlice,
  readRotatingGranicusPeakSlice,
  seedMinutesBodiesFromDiscovered,
  selectRotatingDailySlice,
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

  it('selects deterministic UTC-day rotating slices and loads verified CivicPlus + Granicus Peak targets', () => {
    const items = ['a', 'b', 'c', 'd', 'e'];
    const day1 = selectRotatingDailySlice(items, '2027-01-01', 2);
    const day2 = selectRotatingDailySlice(items, '2027-01-02', 2);
    const day1Again = selectRotatingDailySlice(items, '2027-01-01', 2);
    expect(day1).toEqual(day1Again);
    expect(day1).toHaveLength(2);
    expect(day2).toHaveLength(2);
    expect(day1).not.toEqual(day2);
    expect(CIVICPLUS_MEETINGS_SLICE_LIMIT).toBeGreaterThan(0);
    expect(GRANICUS_PEAK_SLICE_LIMIT).toBeGreaterThan(0);

    const cpEntries = loadCivicPlusDirectoryEntriesSync();
    expect(cpEntries.length).toBeGreaterThan(1000);

    const granicus = loadDiscoveredGranicusPeakTargetsSync();
    expect(granicus.targets.length).toBeGreaterThan(100);
    for (const target of granicus.targets) {
      expect(target.host.endsWith('.granicus.com')).toBe(true);
      expect(target.viewUrl).toContain('ViewPublisher.php?view_id=');
    }
  });

  it('reads rotating CivicPlus RSS calendars, drops advisory/cancelled events, and seeds governing bodies', async () => {
    const rssXml = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:calendarEvent="http://www.civicplus.com/calendar">
  <channel>
    <item>
      <title>City Council Regular Meeting</title>
      <link>https://sample-civicplus.example.gov/Calendar.aspx?EID=101</link>
      <calendarEvent:EventDates>January 14, 2027</calendarEvent:EventDates>
      <calendarEvent:EventTimes>6:00 PM</calendarEvent:EventTimes>
      <calendarEvent:Location>City Hall Council Chambers</calendarEvent:Location>
    </item>
    <item>
      <title>Planning Commission Meeting</title>
      <link>https://sample-civicplus.example.gov/Calendar.aspx?EID=102</link>
      <calendarEvent:EventDates>January 15, 2027</calendarEvent:EventDates>
      <calendarEvent:EventTimes>5:30 PM</calendarEvent:EventTimes>
    </item>
    <item>
      <title>City Council Special Meeting - Cancelled</title>
      <link>https://sample-civicplus.example.gov/Calendar.aspx?EID=103</link>
      <calendarEvent:EventDates>January 16, 2027</calendarEvent:EventDates>
    </item>
  </channel>
</rss>`;

    const requested: string[] = [];
    const bucket = createMemoryBucket();
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, (req) => {
        requested.push(req.url);
        if (
          req.url ===
          'https://sample-civicplus.example.gov/RSSFeed.aspx?ModID=58&CID=All-calendar.xml'
        ) {
          return { body: rssXml, contentType: 'application/rss+xml; charset=utf-8' };
        }
        return undefined;
      }),
      { now: '2027-01-10T12:00:00.000Z' },
    );

    const out = await readRotatingCivicPlusMeetingsSlice(ctx, {
      states: ['OH'],
      maxHosts: 2,
      entries: [
        {
          host: 'sample-civicplus.example.gov',
          state: 'OH',
          censusPid6: '123456',
          unit: 'CITY OF SAMPLEVILLE',
          governingBodyMembers: 7,
          untitledMembers: 0,
        },
        {
          host: 'forbidden.municodemeetings.com',
          state: 'OH',
          censusPid6: '654321',
          unit: 'CITY OF FORBIDDEN',
        },
      ],
    });

    expect(requested).toEqual([
      'https://sample-civicplus.example.gov/RSSFeed.aspx?ModID=58&CID=All-calendar.xml',
    ]);
    expect(out.hostsTried).toBe(1);
    expect(out.hostsOk).toBe(1);
    expect(out.governingEvents).toBe(1);
    expect(out.seededAdded).toBe(1);
    expect(out.signals[0]).toMatchObject({
      state: 'OH',
      jurisdictionKey: 'census:123456',
      governingEvents: 1,
      latestMeetingDate: '2027-01-14',
    });

    const stored = await readMinutesBodies(ctx.bucket, 'OH');
    expect(
      stored?.bodies.some(
        (b) => b.minutes_url === 'https://sample-civicplus.example.gov/AgendaCenter',
      ),
    ).toBe(true);
  });

  it('reads rotating Granicus Peak views, strictly refuses Municode Meetings hosts, and excludes advisory boards', async () => {
    const minutesRss = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:gran="http://www.granicus.com/rss">
  <channel>
    <item>
      <title>City Council Regular Meeting - Jan 12, 2027</title>
      <link>https://samplecity.granicus.com/MinutesViewer.php?view_id=2&amp;clip_id=901</link>
      <gran:pubDateParts yr="2027" mo="1" day="12" />
    </item>
    <item>
      <title>Planning and Zoning Board - Jan 11, 2027</title>
      <link>https://samplecity.granicus.com/MinutesViewer.php?view_id=2&amp;clip_id=902</link>
      <gran:pubDateParts yr="2027" mo="1" day="11" />
    </item>
  </channel>
</rss>`;

    const requested: string[] = [];
    const bucket = createMemoryBucket();
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, (req) => {
        requested.push(req.url);
        if (
          req.url === 'https://samplecity.granicus.com/ViewPublisherRSS.php?view_id=2&mode=minutes'
        ) {
          return { body: minutesRss, contentType: 'application/rss+xml; charset=utf-8' };
        }
        return undefined;
      }),
      { now: '2027-01-15T12:00:00.000Z' },
    );

    const out = await readRotatingGranicusPeakSlice(ctx, {
      states: ['OR'],
      maxViews: 5,
      targets: [
        {
          state: 'OR',
          view: { client: 'samplecity', viewId: '2' },
          viewUrl: 'https://samplecity.granicus.com/ViewPublisher.php?view_id=2',
          host: 'samplecity.granicus.com',
          jurisdictionKey: 'census:222333',
          unitName: 'CITY OF SAMPLETON',
          officeTypeIds: ['city-council'],
        },
        {
          state: 'OR',
          view: { client: 'blocked', viewId: '1' },
          viewUrl: 'https://sample.municodemeetings.com/ViewPublisher.php?view_id=1',
          host: 'sample.municodemeetings.com',
          jurisdictionKey: 'census:444555',
          unitName: 'CITY OF BLOCKED',
          officeTypeIds: ['city-council'],
        },
      ],
    });

    // Municode Meetings host MUST NEVER be requested!
    expect(requested).toEqual([
      'https://samplecity.granicus.com/ViewPublisherRSS.php?view_id=2&mode=minutes',
    ]);
    expect(out.refusedMunicode).toBe(1);
    expect(out.viewsTried).toBe(1);
    expect(out.viewsOk).toBe(1);
    expect(out.minutesFound).toBe(1);
    expect(out.seededAdded).toBe(1);
    expect(out.signals[0]).toMatchObject({
      state: 'OR',
      jurisdictionKey: 'census:222333',
      minutesFound: 1,
      latestMinutesDate: '2027-01-12',
    });

    const stored = await readMinutesBodies(ctx.bucket, 'OR');
    expect(
      stored?.bodies.some(
        (b) => b.minutes_url === 'https://samplecity.granicus.com/ViewPublisher.php?view_id=2',
      ),
    ).toBe(true);
  });
});
