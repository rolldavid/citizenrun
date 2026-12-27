import { describe, expect, it } from 'vitest';
import { scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../../__fixtures__/s09/zz-s09.ts';
import type { PipelineEnv } from '../../env.ts';
import type { RecordsBodyEntry } from '../../lib/data-files.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import { FIXTURE_ENV, quietLog } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { bundleRollCall } from '../build-rows.ts';
import type { DailyRecordsFile } from '../daily-file.ts';
import { stubRecordsMethod } from '../openstates.fixtures.ts';
import {
  mergeDailyAdditions,
  ownSiteBase,
  pruneDaily,
  readDailyAdditions,
  runOpenstatesDaily,
  sameRollCall,
} from '../openstates.ts';
import type { DailyRows, OwnSiteContextFile } from '../openstates.ts';
import type { RecordsRollCallRow } from '../rows.ts';
import { NameIndex, assembleRows } from './parsers/common.ts';
import type { ParsedRollCall } from './parsers/common.ts';
import { rollCallsUrl } from './parsers/wa-lws.ts';
import { loadPresidingOfficers, presidingAliasesForState } from './presiding.ts';
import type { PresidingOfficerEntry } from './presiding.ts';

const HOUSE = 'ocd-organization/00000000-0000-4000-8000-0000000000c1';
const SENATE = 'ocd-organization/00000000-0000-4000-8000-0000000000c2';
const BILL_ID = 'ocd-bill/00000000-0000-4000-8000-00000000b101';
const SESSION_ID = '00000000-0000-4000-8000-000000000051';

const personId = (n: number): string =>
  `ocd-person/00000000-0000-4000-8000-0000000000a${String(n)}`;

function sampleRollCall(overrides: Partial<RecordsRollCallRow> = {}): RecordsRollCallRow {
  return {
    source_key: 'openstates:ocd-vote/00000000-0000-4000-8000-00000000e001',
    body_key: 'wa-house',
    session: '2025-2026',
    roll_number: '00000000e001',
    vote_date: '2026-02-10',
    motion_text: 'Third Reading',
    question: 'Third Reading',
    procedure: ['passage'],
    measure_key: `openstates:${BILL_ID}`,
    measure_type: 'bill',
    measure_title: 'Fixture Act',
    yes_count: 58,
    no_count: 40,
    present_count: 0,
    not_voting_count: 0,
    party_tallies: null,
    tally_only: false,
    result: 'pass',
    passed: true,
    source_url: 'https://openstates.org/wa/bills/2025-2026/HB1001/',
    cross_check: 'openstates',
    checked_at: '2026-02-11T00:00:00.000Z',
    kind: 'passage',
    yes_relation: 'for_measure',
    fast_track_statute: null,
    rule_id: 'passage',
    contest: 'contested',
    version_key: null,
    not_counted_reason: null,
    ...overrides,
  };
}

describe('NameIndex structured and cross-chamber name matching', () => {
  it('matches surname, initial, first-name, title, diacritics, and cross-chamber roster profiles', () => {
    const alice = personId(1);
    const bob = personId(2);
    const carlos = personId(3);
    const johnSmith = personId(4);
    const janeSmith = personId(5);
    const index = new NameIndex({
      // Alice was previously linked in the House; now she serves in the Senate.
      dumpLinks: [{ orgId: HOUSE, name: 'Alice Henderson', personId: alice }],
      aliases: [],
      memberships: new Map([
        [
          alice,
          [
            { orgId: HOUSE, start: '2023-01-01', end: '2024-12-31' },
            { orgId: SENATE, start: '2025-01-01', end: null },
          ],
        ],
        [bob, [{ orgId: HOUSE, start: '2025-01-01', end: null }]],
        [carlos, [{ orgId: HOUSE, start: '2025-01-01', end: null }]],
        [johnSmith, [{ orgId: HOUSE, start: '2025-01-01', end: null }]],
        [janeSmith, [{ orgId: HOUSE, start: '2025-01-01', end: null }]],
      ]),
      roster: [
        {
          personId: bob,
          name: 'Robert "Bob" O\'Connor Jr.',
          givenName: 'Robert',
          familyName: "O'Connor",
          district: '14',
          party: 'Democratic',
        },
        {
          personId: carlos,
          name: 'Carlos Arreguín',
          givenName: 'Carlos',
          familyName: 'Arreguín',
          district: '7',
          party: 'Democratic',
        },
        {
          personId: johnSmith,
          name: 'John Smith',
          givenName: 'John',
          familyName: 'Smith',
          district: '12',
          party: 'Republican',
          town: 'Portland',
        },
        {
          personId: janeSmith,
          name: 'Jane Smith',
          givenName: 'Jane',
          familyName: 'Smith',
          district: '45',
          party: 'Democratic',
          town: 'Bangor',
        },
      ],
    });

    // Cross-chamber member matched on her new chamber by surname-only and surname+initial.
    expect(index.resolve(SENATE, 'Henderson', '2026-02-01')).toEqual({ personId: alice });
    expect(index.resolve(SENATE, 'Henderson, A.', '2026-02-01')).toEqual({ personId: alice });
    expect(index.resolve(SENATE, 'Sen. A. Henderson', '2026-02-01')).toEqual({ personId: alice });
    // Not serving in House in 2026.
    expect(index.resolve(HOUSE, 'Henderson', '2026-02-01')).toEqual({ miss: 'unmatched' });

    // Apostrophe, suffix, quoted nickname, and diacritic normalization.
    expect(index.resolve(HOUSE, 'Rep. Bob OConnor', '2026-02-01')).toEqual({ personId: bob });
    expect(index.resolve(HOUSE, 'OConnor, R.', '2026-02-01')).toEqual({ personId: bob });
    expect(index.resolve(HOUSE, 'Arreguin', '2026-02-01')).toEqual({ personId: carlos });

    // Two serving Smiths: surname-only and same initial stay ambiguous (never guesses).
    expect(index.resolve(HOUSE, 'Smith', '2026-02-01')).toEqual({ miss: 'ambiguous' });
    expect(index.resolve(HOUSE, 'Smith, J.', '2026-02-01')).toEqual({ miss: 'ambiguous' });
    // First name, district, party, or town breaks the tie cleanly.
    expect(index.resolve(HOUSE, 'Smith, John', '2026-02-01')).toEqual({ personId: johnSmith });
    expect(index.resolve(HOUSE, 'Smith (45)', '2026-02-01')).toEqual({ personId: janeSmith });
    expect(index.resolve(HOUSE, 'Smith (R)', '2026-02-01')).toEqual({ personId: johnSmith });
    expect(index.resolve(HOUSE, 'Smith of Bangor', '2026-02-01')).toEqual({ personId: janeSmith });
  });
});

describe('presiding-officer aliases wired through ownSiteBase with date and chamber', () => {
  it('resolves Speaker and Mr. President by chamber and date range', () => {
    expect(loadPresidingOfficers(repoRoot()).length).toBeGreaterThan(0);

    const speaker2025 = personId(1);
    const speaker2027 = personId(2);
    const president = personId(3);
    const presiding: PresidingOfficerEntry[] = [
      {
        state: 'WA',
        chamber: 'wa-house',
        title: 'speaker',
        person: `openstates:${speaker2025}`,
        from: '2025-01-13',
        to: '2026-12-31',
      },
      {
        state: 'WA',
        chamber: 'wa-house',
        title: 'speaker',
        person: `openstates:${speaker2027}`,
        from: '2027-01-11',
        to: null,
      },
      {
        state: 'WA',
        chamber: 'wa-senate',
        title: 'president',
        person: `openstates:${president}`,
        from: '2025-01-13',
        to: null,
      },
    ];
    const context: OwnSiteContextFile = {
      state: 'WA',
      dump_month: '2026-12',
      last_modified: '2026-12-01',
      built_at: '2026-12-02T00:00:00.000Z',
      sessions: [{ id: SESSION_ID, identifier: '2025-2026', start: '2025-01-13', end: null }],
      chambers: { 'wa-house': HOUSE, 'wa-senate': SENATE },
      names: [],
      tables: {
        opencivicdata_membership: [
          {
            person_id: speaker2025,
            organization_id: HOUSE,
            start_date: '2025-01-13',
            end_date: '2026-12-31',
          },
          {
            person_id: speaker2027,
            organization_id: HOUSE,
            start_date: '2027-01-11',
            end_date: null,
          },
        ],
        opencivicdata_person: [
          {
            id: speaker2025,
            name: 'Fixture Speaker Old',
            given_name: 'Fixture',
            family_name: 'Old',
          },
          {
            id: speaker2027,
            name: 'Fixture Speaker New',
            given_name: 'Fixture',
            family_name: 'New',
          },
        ],
        opencivicdata_bill: [],
      },
    };

    const base = ownSiteBase(context, '2025-01-01', { presiding });
    expect(presidingAliasesForState(presiding, 'WA', context.chambers).length).toBeGreaterThan(0);

    // Date-scoped Speaker lookup selects the right officer for each date.
    expect(base.names.resolve(HOUSE, 'Mr. Speaker', '2026-03-01')).toEqual({
      personId: speaker2025,
    });
    expect(base.names.resolve(HOUSE, 'Speaker', '2027-02-01')).toEqual({
      personId: speaker2027,
    });
    // Out of date range resolves to unmatched.
    expect(base.names.resolve(HOUSE, 'Mr. Speaker', '2027-01-05')).toEqual({ miss: 'unmatched' });
    // Chamber-scoped: Speaker does not resolve in the Senate, President does not resolve in the House.
    expect(base.names.resolve(SENATE, 'Mr. Speaker', '2026-03-01')).toEqual({ miss: 'unmatched' });
    expect(base.names.resolve(SENATE, 'Mr. President', '2026-03-01')).toEqual({
      personId: president,
    });
    expect(base.names.resolve(HOUSE, 'Mr. President', '2026-03-01')).toEqual({ miss: 'unmatched' });
  });
});

describe('sameRollCall deduplication between own-site and Open States dump', () => {
  it('deduplicates by chamber + bill + date + vote counts even when URL and motion differ', () => {
    const dumpRow = sampleRollCall({
      source_key: 'openstates:ocd-vote/00000000-0000-4000-8000-00000000d001',
      source_url: 'https://openstates.org/wa/votes/1',
      motion_text: 'Final Passage as Amended',
      roll_number: '00000000d001',
    });
    const ownSiteRow = sampleRollCall({
      source_key: 'openstates:ocd-vote/00000000-0000-4000-8000-00000000f001',
      source_url:
        'https://wslwebservices.leg.wa.gov/LegislationService.asmx/GetRollCalls?bill=1001',
      motion_text: '3rd Reading & Final Passage',
      roll_number: '00000000f001',
    });

    expect(sameRollCall(dumpRow)).toBe(sameRollCall(ownSiteRow));

    const monthly = {
      rollCalls: [dumpRow],
      memberVotes: [],
      members: [],
      measures: [],
      versions: [],
      sponsors: [],
      datasets: {},
    };
    const daily: DailyRows = {
      rollCalls: [ownSiteRow],
      memberVotes: [],
      members: [],
      measures: [],
      versions: [],
      sponsors: [],
    };
    const merged = mergeDailyAdditions(monthly, daily);
    expect(merged.duplicates).toBe(1);
    expect(merged.added).toBe(0);
    expect(merged.output.rollCalls).toHaveLength(1);
    expect(pruneDaily(monthly, daily).rollCalls).toEqual([]);
  });

  it('keeps two real same-day votes on one bill with the same tally when explicit roll numbers differ', () => {
    const first = sampleRollCall({
      source_key: 'openstates:ocd-vote/00000000-0000-4000-8000-00000000d101',
      roll_number: '101',
    });
    const second = sampleRollCall({
      source_key: 'openstates:ocd-vote/00000000-0000-4000-8000-00000000f102',
      roll_number: '102',
      source_url: 'https://leg.wa.gov/vote/102',
    });
    const monthly = {
      rollCalls: [first],
      memberVotes: [],
      members: [],
      measures: [],
      versions: [],
      sponsors: [],
      datasets: {},
    };
    const daily: DailyRows = {
      rollCalls: [second],
      memberVotes: [],
      members: [],
      measures: [],
      versions: [],
      sponsors: [],
    };
    const merged = mergeDailyAdditions(monthly, daily);
    expect(merged.duplicates).toBe(0);
    expect(merged.added).toBe(1);
    expect(merged.output.rollCalls).toHaveLength(2);
  });
});

describe('tally-mismatched roll calls stored with held-back flag', () => {
  it('stores mismatched roll calls with heldBack metadata and withholds them in bundleRollCall', () => {
    const p1 = personId(1);
    const parsed: ParsedRollCall[] = [
      {
        key: 'wa|2025-26|HB1001|1',
        bodyKey: 'wa-house',
        sessionId: SESSION_ID,
        motionText: 'Final Passage',
        motionClassification: '{passage}',
        startDate: '2026-02-10',
        result: 'pass',
        billIdentifier: 'HB 1001',
        counts: [
          ['yes', 2],
          ['no', 0],
        ],
        votes: [{ option: 'yes', name: 'Alice Henderson' }],
        tallies: [{ option: 'yes', stated: 2, listed: 1 }],
        sourceUrl: 'https://leg.wa.gov/vote/1',
        dedupeKey: null,
      },
    ];
    const counts: Record<string, number> = {};
    const assembled = assembleRows(
      parsed,
      {
        url: 'https://leg.wa.gov/vote/1',
        chambers: { 'wa-house': HOUSE },
        sessions: [{ id: SESSION_ID, identifier: '2025-2026', start: '2025-01-13', end: null }],
        bills: new Map([[`${SESSION_ID}|HB 1001`, BILL_ID]]),
        names: new NameIndex({
          dumpLinks: [{ orgId: HOUSE, name: 'Alice Henderson', personId: p1 }],
          aliases: [],
          memberships: new Map([[p1, [{ orgId: HOUSE, start: '2025-01-01', end: null }]]]),
        }),
      },
      counts,
    );

    // Stored in output rows (not dropped silently), flagged heldBack, and counted.
    expect(assembled.rows.opencivicdata_voteevent).toHaveLength(1);
    expect(assembled.rollCalls[0]).toMatchObject({
      heldBack: true,
      heldBackReason: 'tally_mismatch',
    });
    expect(assembled.counts['roll_calls_held_back']).toBe(1);
    expect(assembled.reports).toHaveLength(1);

    // Public bundle conversion withholds held_back rows while allowing clean rows.
    const cleanRow = sampleRollCall();
    const heldRow = sampleRollCall({ held_back: true, held_back_reason: 'tally_mismatch' });
    expect(bundleRollCall(cleanRow)).not.toBeNull();
    expect(bundleRollCall(heldRow)).toBeNull();
  });
});

describe('own-site reader runs alongside Open States API key', () => {
  it('merges own-site roll calls when API key is set and API returns no bills for the session', async () => {
    const p1 = personId(1);
    const p2 = personId(2);
    const billId = 'ocd-bill/00000000-0000-4000-8000-00000000b555';
    const waDaily: DailyRecordsFile = {
      state: 'WA',
      openstates: {
        jurisdiction: 'ocd-jurisdiction/country:us/state:wa/government',
        sessions: [{ id: '2025-2026', name: '2025-2026', start: '2025-01-13', end: null }],
      },
      own_source: {
        host: 'wslwebservices.leg.wa.gov',
        listing_url: 'https://wslwebservices.leg.wa.gov/LegislationService.asmx',
        format: 'soap_xml',
        parser: 'wa-lws',
        reason: null,
      },
      chambers: ['wa-house', 'wa-senate'],
    };
    const waBodies: RecordsBodyEntry[] = [
      {
        key: 'wa-house',
        name: 'Washington House',
        tier: 'state',
        scope: 'WA',
        state: 'WA',
        office_type_ids: ['state-house'],
        jurisdiction: null,
        legistar_client: null,
        source: 'openstates',
        screen: 'off',
        clerk_contact_url: null,
        coverage: 'votes',
        coverage_reason: null,
        stage_target: 'listed',
        window_from: '2025-01-01',
        minutes_url: null,
        official_hosts: ['wslwebservices.leg.wa.gov', 'app.leg.wa.gov'],
        sort: 100,
      },
    ];
    const ownSiteContext: OwnSiteContextFile = {
      state: 'WA',
      dump_month: '2026-02',
      last_modified: '2026-02-01',
      built_at: '2026-02-02T00:00:00.000Z',
      sessions: [{ id: SESSION_ID, identifier: '2025-2026', start: '2025-01-13', end: null }],
      chambers: { 'wa-house': HOUSE },
      names: [],
      tables: {
        opencivicdata_jurisdiction: [
          {
            id: 'ocd-jurisdiction/country:us/state:wa/government',
            name: 'Washington',
            classification: 'government',
          },
        ],
        opencivicdata_legislativesession: [
          {
            id: SESSION_ID,
            identifier: '2025-2026',
            start_date: '2025-01-13',
            end_date: null,
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:wa/government',
          },
        ],
        opencivicdata_organization: [
          {
            id: HOUSE,
            name: 'House',
            classification: 'lower',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:wa/government',
          },
        ],
        opencivicdata_membership: [
          { person_id: p1, organization_id: HOUSE, start_date: '2025-01-13', end_date: null },
          { person_id: p2, organization_id: HOUSE, start_date: '2025-01-13', end_date: null },
        ],
        opencivicdata_person: [
          { id: p1, name: 'Alice Henderson', given_name: 'Alice', family_name: 'Henderson' },
          { id: p2, name: 'Bob Miller', given_name: 'Bob', family_name: 'Miller' },
        ],
        opencivicdata_bill: [
          {
            id: billId,
            identifier: 'HB 1155',
            title: 'Fixture Own-Site Bill',
            classification: '{bill}',
            subject: '{}',
            legislative_session_id: SESSION_ID,
            from_organization_id: HOUSE,
          },
        ],
        opencivicdata_billabstract: [],
        opencivicdata_billversion: [],
        opencivicdata_billsponsorship: [],
        opencivicdata_billsource: [
          { id: 'bs1', bill_id: billId, url: 'https://app.leg.wa.gov/billsummary?BillNumber=1155' },
        ],
      },
    };
    const statusXml = `<?xml version="1.0" encoding="utf-8"?>
<ArrayOfLegislativeStatus xmlns="http://WSLWebServices.leg.wa.gov/">
  <LegislativeStatus>
    <BillId>HB 1155</BillId>
    <HistoryLine>Third reading, passed; yeas, 2; nays, 0.</HistoryLine>
  </LegislativeStatus>
</ArrayOfLegislativeStatus>`;
    const rollCallsXml = `<?xml version="1.0" encoding="utf-8"?>
<ArrayOfRollCall xmlns="http://WSLWebServices.leg.wa.gov/">
  <RollCall>
    <Agency>House</Agency>
    <BillId>HB 1155</BillId>
    <Biennium>2025-26</Biennium>
    <Motion>Final Passage</Motion>
    <SequenceNumber>12</SequenceNumber>
    <VoteDate>2026-03-08T14:00:00</VoteDate>
    <YeaVotes><Count>2</Count></YeaVotes>
    <NayVotes><Count>0</Count></NayVotes>
    <AbsentVotes><Count>0</Count></AbsentVotes>
    <ExcusedVotes><Count>0</Count></ExcusedVotes>
    <Votes>
      <Vote><MemberId>1</MemberId><Name>Henderson</Name><VOte>Yea</VOte></Vote>
      <Vote><MemberId>2</MemberId><Name>Mr. Speaker</Name><VOte>Yea</VOte></Vote>
    </Votes>
  </RollCall>
</ArrayOfRollCall>`;

    const rcUrl = rollCallsUrl('2025-26', 1155);
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const fetcher = scriptFetcher(bucket, (req): Answer | undefined => {
      if (req.url.startsWith('https://v3.openstates.org/bills')) {
        return {
          body: JSON.stringify({
            results: [],
            pagination: { per_page: 20, page: 1, max_page: 1, total_items: 0 },
          }),
          contentType: 'application/json',
        };
      }
      if (req.url.includes('GetLegislativeStatusChangesByDateRange')) {
        return { body: statusXml, contentType: 'application/xml' };
      }
      if (req.url === rcUrl) return { body: rollCallsXml, contentType: 'application/xml' };
      return undefined;
    });
    const env: PipelineEnv = Object.assign({}, FIXTURE_ENV, {
      OPENSTATES_API_KEY: 'fixture-openstates-key-0123456789',
    });
    const ctx = createRunContext({
      env,
      now: new Date('2026-03-09T12:00:00.000Z'),
      bucket,
      fetcher,
      log,
    });
    const method = stubRecordsMethod();

    const outcome = await runOpenstatesDaily(ctx, method, 'WA', {
      dailyFiles: new Map([['WA', waDaily]]),
      bodies: waBodies,
      ownSiteContext: () => Promise.resolve(ownSiteContext),
      aliases: new Map(),
      presiding: [
        {
          state: 'WA',
          chamber: 'wa-house',
          title: 'speaker',
          person: `openstates:${p2}`,
          from: '2025-01-13',
          to: null,
        },
      ],
    });

    // Both API and wa-lws ran; own-site roll call was added with both surname and Mr. Speaker linked!
    expect(outcome.skipped).toBeNull();
    expect(outcome.sources).toEqual(['api', 'wa-lws']);
    expect(outcome.rollCalls).toBe(1);
    expect(outcome.added).toBe(1);
    const stored = await readDailyAdditions(
      createRunContext({ env, now: ctx.now, bucket, fetcher, log: quietLog() }),
      'WA',
    );
    expect(stored?.rollCalls).toHaveLength(1);
    expect(stored?.memberVotes.map((v) => v.person_key).sort()).toEqual([
      `openstates:${p1}`,
      `openstates:${p2}`,
    ]);
  });
});
