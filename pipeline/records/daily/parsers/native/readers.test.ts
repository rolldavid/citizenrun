import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../../../env.ts';
import { createFetcher } from '../../../../lib/fetch/fetcher.ts';
import { nyBillsRequest, nyOpenLegTransport } from '../../../../lib/fetch/ny-openleg.ts';
import {
  EMPTY_RULES,
  FakeTransport,
  TestClock,
  removeStateDirs,
  tempStateDir,
} from '../../../../lib/fetch/test-fakes.ts';
import { userAgent } from '../../../../lib/fetch/user-agent.ts';
import { loadRecordsBodies } from '../../../../lib/data-files-records.ts';
import { dataDir, repoRoot } from '../../../../lib/paths.ts';
import type { RunContext } from '../../../../lib/runner.ts';
import { captureLogger } from '../../../../testing/capture-log.ts';
import { createMemoryBucket } from '../../../../testing/memory-bucket.ts';
import { DAILY_PARSER_IDS, loadDailyFiles } from '../../../daily-file.ts';
import { createRecordsMethod } from '../../../ingest.ts';
import { chamberOrgIdsOf, readDailyAdditions, runOpenstatesDaily } from '../../../openstates.ts';
import type { OwnSiteContextFile } from '../../../openstates.ts';
import {
  INCOMING_MEMBER_STATES,
  WI_ASSEMBLY_MEMBERS_URL_2027,
  WI_SENATE_MEMBERS_URL_2027,
  hasIncomingSessionSource,
  loadIncomingSessionMembers,
} from '../incoming-members.ts';
import { NATIVE_PARSERS, NATIVE_PARSER_IDS } from './index.ts';
import {
  NATIVE_READERS,
  arSessionParam,
  moJournalFolder,
  runNativeReader,
  txJournalSessionParts,
  vaLisSessionCode,
  vtBienniumEndYear,
  wiBienniumYear,
  wvSessionType,
} from './readers.ts';
import { akActionsByDateUrl } from './ak-journals.ts';
import { CO_BILL_SEARCH_URL } from './co-votes.ts';
import { DE_ROLLCALL_LIST_URL } from './de-votes.ts';
import { iaFloorVotesTableUrl } from './ia-votes.ts';
import { idLegislationListUrl } from './id-votes.ts';
import { ksVotesFragmentUrl } from './ks-votes.ts';
import { kyChamberBillsUrl } from './ky-votes.ts';
import { LA_BILL_SEARCH_URL } from './la-votes.ts';
import { MA_HOUSE_JOURNAL_URL } from './ma-journals.ts';
import { MD_INDEX_TABLE_URL } from './md-votes.ts';
import { meRollCallPdfIndexUrl } from './me-rollcalls.ts';
import { MI_JOURNALS_LISTING_URL } from './mi-journals.ts';
import { MN_HOUSE_VOTES_URL } from './mn-votes.ts';
import { msAllMeasuresUrl } from './ms-votes.ts';
import { MT_SESSIONS_URL } from './mt-api.ts';
import { ndAssemblyRollCallsUrl } from './nd-rollcalls.ts';
import { neSummarySheetUrl } from './ne-votes.ts';
import { nhBulkFileUrl } from './nh-rollcalls.ts';
import { njVotesZipUrl } from './nj-votes.ts';
import { nmVotesDirectoryUrl } from './nm-votes.ts';
import { nvBillsTabUrl } from './nv-votes.ts';
import { DC_COUNCIL_SEARCH_URL } from './dc-council.ts';
import { ohLegislatorsUrl } from './oh-lis.ts';
import { orMeasureVotesUrl } from './or-odata.ts';
import { votesFeedUrl } from './pa-rollcalls.ts';
import { riChamberYearUrl } from './ri-votes.ts';
import { SC_SESSIONS_URL } from './sc-votes.ts';
import { SD_SESSIONS_URL } from './sd-api.ts';
import { tnBillsByIndexUrl } from './tn-votes.ts';
import { UT_JOURNALS_LISTING_URL } from './ut-journals.ts';
import { vaFileUrl } from './va-lis.ts';
import { vtBillsIntroducedUrl } from './vt-json.ts';
import { wiChamberVotesUrl } from './wi-votes.ts';
import { wvVotesListingUrl } from './wv-votes.ts';
import { wyBillInformationsUrl } from './wy-odata.ts';
import { pubinfoUrl } from './ca-pubinfo.ts';
import { houseJournalUrl as txHouseJournalUrl } from './tx-journal.ts';
import { houseJournalUrl as moHouseJournalUrl } from './mo-journal.ts';

function fakeContext(opts: {
  readonly today?: string;
  readonly replies:
    | Readonly<Record<string, string | Uint8Array>>
    | ((url: string) => string | Uint8Array | undefined);
  readonly env?: Record<string, string>;
}): {
  readonly ctx: RunContext;
  readonly bucket: ReturnType<typeof createMemoryBucket>;
  readonly requested: string[];
} {
  const bucket = createMemoryBucket();
  const { log } = captureLogger();
  const requested: string[] = [];
  const today = opts.today ?? '2027-01-10';
  const fetcher = {
    async fetch(req: { readonly url: string }) {
      requested.push(req.url);
      const reply =
        typeof opts.replies === 'function' ? opts.replies(req.url) : opts.replies[req.url];
      if (reply === undefined) {
        return { kind: 'error' as const, status: 404, reason: 'http_status' as const };
      }
      const bytes = typeof reply === 'string' ? Buffer.from(reply, 'utf8') : reply;
      const cacheKey = `cache/raw/${String(requested.length)}.dat`;
      await bucket.putBytes(cacheKey, bytes, 'application/octet-stream');
      return {
        kind: 'ok' as const,
        finalUrl: req.url,
        status: 200,
        contentType: 'text/plain',
        etag: null,
        lastModified: null,
        sha256: '0'.repeat(64),
        bytes: bytes.byteLength,
        cacheKey,
      };
    },
    download() {
      return Promise.resolve({
        kind: 'error' as const,
        status: 500,
        reason: 'http_status' as const,
      });
    },
    stream() {
      return Promise.resolve({
        kind: 'error' as const,
        status: 500,
        reason: 'http_status' as const,
      });
    },
  };
  const ctx = {
    runId: 'test-run',
    now: new Date(`${today}T12:00:00.000Z`),
    today,
    env: opts.env ?? {},
    bucket,
    fetcher,
    log,
  } as unknown as RunContext;
  return { ctx, bucket, requested };
}

function emptyMethod() {
  return createRecordsMethod(
    {
      bodies: loadRecordsBodies(dataDir()) ?? [],
      motionRules: new Map(),
      screenKeywords: null,
      labelOverrides: null,
      corrections: null,
      audits: new Map(),
      fairness: null,
      ownWordsSources: null,
      priorOffice: null,
    },
    new Map(),
  );
}

describe('daily native roll-call readers & incoming January 2027 legislators wiring', () => {
  it('registers all 41 native parsers in DAILY_PARSER_IDS, NATIVE_READERS, and data/records/daily/', () => {
    expect(NATIVE_PARSER_IDS).toHaveLength(41);
    const dailyFiles = loadDailyFiles(repoRoot());
    for (const id of NATIVE_PARSER_IDS) {
      expect(DAILY_PARSER_IDS as readonly string[]).toContain(id);
      expect(typeof NATIVE_READERS[id]).toBe('function');
      const state = NATIVE_PARSERS[id].state;
      expect(dailyFiles.get(state)?.own_source.parser).toBe(id);
      expect(dailyFiles.get(state)?.own_source.reason).toBeNull();
    }
    expect(arSessionParam('2027')).toBe('2027/2027R');
    expect(arSessionParam('2026F')).toBe('2025/2026F');
    expect(vaLisSessionCode('2027')).toBe('20271');
    expect(vaLisSessionCode('2026S1')).toBe('20262');
    expect(txJournalSessionParts('90R')).toEqual({ legislature: 90, session: 'r' });
    expect(txJournalSessionParts('891')).toEqual({ legislature: 89, session: '1' });
    expect(moJournalFolder('2027')).toBe('bills271');
    expect(moJournalFolder('2026S1')).toBe('bills262');
    expect(wiBienniumYear('2027')).toBe(2027);
    expect(wiBienniumYear('2026S1')).toBe(2025);
    expect(vtBienniumEndYear('2027-2028')).toBe(2028);
    expect(vtBienniumEndYear('2025-2026')).toBe(2026);
    expect(wvSessionType('2027')).toBe('RS');
    expect(wvSessionType('2026S1')).toBe('1X');
  });

  it('maps body-keyed chambers cleanly in chamberOrgIdsOf and exposes all 9 incoming member states', () => {
    expect(INCOMING_MEMBER_STATES).toEqual(['MO', 'MT', 'NV', 'OK', 'SD', 'VT', 'WA', 'WI', 'WY']);
    for (const st of INCOMING_MEMBER_STATES) {
      expect(hasIncomingSessionSource(st)).toBe(true);
    }
    expect(hasIncomingSessionSource('ZZ')).toBe(false);
    expect(chamberOrgIdsOf({ 'wi-house': 'org-lower', 'wi-senate': 'org-upper' })).toEqual({
      lower: 'org-lower',
      upper: 'org-upper',
    });
    expect(chamberOrgIdsOf({ 'dc-legislature': 'org-dc' })).toEqual({ upper: 'org-dc' });
  });

  it('routes Wisconsin through loadIncomingSessionMembers to loadWiIncomingMembers', async () => {
    const asmCards = Array.from({ length: 90 }, (_, i) => {
      const d = i + 1;
      return `<div class="rounded" id="district${String(d)}"><span class="info"><span><strong>Member${String(d)}, Alex</strong> <small>(R - Town)</small></span><a href="/2027/legislators/assembly/${String(1000 + d)}">Details</a></span></div>`;
    }).join('');
    const senCards = Array.from({ length: 17 }, (_, i) => {
      const d = i * 2 + 1;
      return `<div class="rounded" id="district${String(d)}"><span class="info"><span><strong>Senator${String(d)}, Jordan</strong> <small>(D - Town)</small></span><a href="/2027/legislators/senate/${String(2000 + d)}">Details</a></span></div>`;
    }).join('');
    const { ctx, requested } = fakeContext({
      today: '2027-01-05',
      replies: {
        [WI_ASSEMBLY_MEMBERS_URL_2027]: `<html><body>${asmCards}</body></html>`,
        [WI_SENATE_MEMBERS_URL_2027]: `<html><body>${senCards}</body></html>`,
      },
    });
    const loaded = await loadIncomingSessionMembers(ctx, 'WI');
    expect(requested).toEqual([WI_ASSEMBLY_MEMBERS_URL_2027, WI_SENATE_MEMBERS_URL_2027]);
    expect(loaded).not.toBeNull();
    expect(loaded).toHaveLength(107);
    expect(loaded?.filter((m) => m.chamber === 'lower')).toHaveLength(90);
    expect(loaded?.filter((m) => m.chamber === 'upper')).toHaveLength(17);
  });

  it('links newly seated January 2027 Montana and Wisconsin legislators on API-only daily runs', async () => {
    const mtPersonId = 'ocd-person/00000000-0000-4000-8000-000000000041';
    const mtOrgId = 'ocd-organization/00000000-0000-4000-8000-000000000010';
    const apiReply = JSON.stringify({
      results: [
        {
          id: 'ocd-bill/00000000-0000-4000-8000-000000000099',
          session: '2027',
          jurisdiction: {
            id: 'ocd-jurisdiction/country:us/state:mt/government',
            name: 'Montana',
            classification: 'state',
          },
          from_organization: { id: mtOrgId, name: 'House', classification: 'lower' },
          identifier: 'HB 10',
          title: 'Synthetic Water Infrastructure Act',
          classification: ['bill'],
          subject: [],
          abstracts: [],
          versions: [],
          sponsorships: [],
          sources: [{ url: 'https://leg.mt.gov/bills/2027/hb0010' }],
          actions: [],
          votes: [
            {
              id: 'ocd-vote/00000000-0000-4000-8000-000000000088',
              motion_text: 'Final passage',
              motion_classification: ['passage'],
              start_date: '2027-01-05',
              result: 'pass',
              organization: { id: mtOrgId, name: 'House', classification: 'lower' },
              counts: [
                { option: 'yes', value: 1 },
                { option: 'no', value: 0 },
              ],
              votes: [{ option: 'yes', voter_name: 'Morgan Rivers', voter: null }],
              sources: [{ url: 'https://leg.mt.gov/bills/2027/hb0010/vote1' }],
            },
          ],
          updated_at: '2027-01-05T18:00:00Z',
        },
      ],
      pagination: { per_page: 20, page: 1, max_page: 1, total_items: 1 },
    });

    const { ctx } = fakeContext({
      today: '2027-01-05',
      env: { OPENSTATES_API_KEY: 'test-openstates-key' },
      replies: (url) => {
        if (url.startsWith('https://v3.openstates.org/bills?')) return apiReply;
        if (url === 'https://api.legmt.gov/legislators/v1/legislators') {
          return JSON.stringify([
            {
              id: 101,
              firstName: 'Morgan',
              lastName: 'Rivers',
              chamber: 'House',
              district: '12',
              party: 'R',
              session: '70',
            },
          ]);
        }
        return undefined;
      },
    });
    const dailyFiles = loadDailyFiles(repoRoot());
    const outcome = await runOpenstatesDaily(ctx, emptyMethod(), 'MT', {
      dailyFiles,
      bodies: loadRecordsBodies(dataDir()) ?? [],
      ownSiteContext: () => Promise.resolve(null),
      handover: () =>
        Promise.resolve({
          roster: [
            {
              personId: mtPersonId,
              orgId: mtOrgId,
              name: 'Morgan Rivers',
              givenName: 'Morgan',
              familyName: 'Rivers',
              district: '12',
              party: 'Republican',
              start: '2027-01-04',
              end: null,
            },
          ],
          completeChambers: new Set([mtOrgId]),
          turnoverStartByOrg: new Map([[mtOrgId, '2027-01-04']]),
        }),
    });
    expect(outcome.skipped).toBeNull();
    expect(outcome.source).toBe('api');
    expect(outcome.rollCalls).toBe(1);
    const stored = await readDailyAdditions(ctx, 'MT');
    expect(stored?.memberVotes).toHaveLength(1);
    expect(stored?.memberVotes[0]).toMatchObject({
      person_key: `openstates:${mtPersonId}`,
      option: 'yes',
    });
    expect(stored?.meta.counts['api_incoming_voters_linked']).toBe(1);

    // Wisconsin API-only run: asks loadWiIncomingMembers via loadIncomingSessionMembers and links incoming member!
    const wiPersonId = 'ocd-person/00000000-0000-4000-8000-000000000051';
    const wiOrgId = 'ocd-organization/00000000-0000-4000-8000-000000000011';
    const wiApiReply = JSON.stringify({
      results: [
        {
          id: 'ocd-bill/00000000-0000-4000-8000-000000000098',
          session: '2027',
          jurisdiction: {
            id: 'ocd-jurisdiction/country:us/state:wi/government',
            name: 'Wisconsin',
            classification: 'state',
          },
          from_organization: { id: wiOrgId, name: 'Assembly', classification: 'lower' },
          identifier: 'AB 5',
          title: 'Synthetic School Funding Act',
          classification: ['bill'],
          subject: [],
          abstracts: [],
          versions: [],
          sponsorships: [],
          sources: [{ url: 'https://docs.legis.wisconsin.gov/2027/proposals/ab5' }],
          actions: [],
          votes: [
            {
              id: 'ocd-vote/00000000-0000-4000-8000-000000000087',
              motion_text: 'Passage',
              motion_classification: ['passage'],
              start_date: '2027-01-05',
              result: 'pass',
              organization: { id: wiOrgId, name: 'Assembly', classification: 'lower' },
              counts: [
                { option: 'yes', value: 1 },
                { option: 'no', value: 0 },
              ],
              votes: [{ option: 'yes', voter_name: 'Casey Mercer', voter: null }],
              sources: [{ url: 'https://docs.legis.wisconsin.gov/2027/related/votes/ab5' }],
            },
          ],
          updated_at: '2027-01-05T18:00:00Z',
        },
      ],
      pagination: { per_page: 20, page: 1, max_page: 1, total_items: 1 },
    });
    const wiAsmHtml =
      '<div class="rounded" id="district1"><span class="info"><span><strong>Mercer, Casey</strong> <small>(D - Town)</small></span><a href="/2027/legislators/assembly/1001">Details</a></span></div>' +
      Array.from({ length: 89 }, (_, i) => {
        const d = i + 2;
        return `<div class="rounded" id="district${String(d)}"><span class="info"><span><strong>Member${String(d)}, Sam</strong> <small>(R - Town)</small></span><a href="/2027/legislators/assembly/${String(1000 + d)}">Details</a></span></div>`;
      }).join('');
    const wiSenHtml = Array.from({ length: 17 }, (_, i) => {
      const d = i * 2 + 1;
      return `<div class="rounded" id="district${String(d)}"><span class="info"><span><strong>Senator${String(d)}, Robin</strong> <small>(D - Town)</small></span><a href="/2027/legislators/senate/${String(2000 + d)}">Details</a></span></div>`;
    }).join('');
    const wiHarness = fakeContext({
      today: '2027-01-05',
      env: { OPENSTATES_API_KEY: 'test-openstates-key' },
      replies: (url) => {
        if (url.startsWith('https://v3.openstates.org/bills?')) return wiApiReply;
        if (url === WI_ASSEMBLY_MEMBERS_URL_2027) return `<html><body>${wiAsmHtml}</body></html>`;
        if (url === WI_SENATE_MEMBERS_URL_2027) return `<html><body>${wiSenHtml}</body></html>`;
        return undefined;
      },
    });
    const wiOutcome = await runOpenstatesDaily(wiHarness.ctx, emptyMethod(), 'WI', {
      dailyFiles,
      bodies: loadRecordsBodies(dataDir()) ?? [],
      ownSiteContext: () => Promise.resolve(null),
      handover: () =>
        Promise.resolve({
          roster: [
            {
              personId: wiPersonId,
              orgId: wiOrgId,
              name: 'Casey Mercer',
              givenName: 'Casey',
              familyName: 'Mercer',
              district: '1',
              party: 'Democratic',
              start: '2027-01-04',
              end: null,
            },
          ],
          completeChambers: new Set([wiOrgId]),
          turnoverStartByOrg: new Map([[wiOrgId, '2027-01-04']]),
        }),
    });
    expect(wiOutcome.skipped).toBeNull();
    expect(wiOutcome.source).toBe('api');
    expect(wiOutcome.rollCalls).toBe(1);
    expect(wiHarness.requested).toContain(WI_ASSEMBLY_MEMBERS_URL_2027);
    expect(wiHarness.requested).toContain(WI_SENATE_MEMBERS_URL_2027);
    const wiStored = await readDailyAdditions(wiHarness.ctx, 'WI');
    expect(wiStored?.memberVotes).toHaveLength(1);
    expect(wiStored?.memberVotes[0]).toMatchObject({
      person_key: `openstates:${wiPersonId}`,
      option: 'yes',
    });
    expect(wiStored?.meta.counts['api_incoming_voters_linked']).toBe(1);
  });

  it('dispatches native readers through runOpenstatesDaily (ND, NH, VA, PA, DC)', async () => {
    const dailyFiles = loadDailyFiles(repoRoot());
    const bodies = loadRecordsBodies(dataDir()) ?? [];

    // North Dakota native reader end-to-end through runOpenstatesDaily
    const ndHouseOrg = 'ocd-organization/00000000-0000-4000-8000-000000000021';
    const ndPerson = 'ocd-person/00000000-0000-4000-8000-000000000022';
    const ndContext: OwnSiteContextFile = {
      state: 'ND',
      dump_month: '2026-12',
      last_modified: 'test',
      built_at: '2027-01-05T00:00:00.000Z',
      sessions: [{ id: 'sess-70', identifier: '70', start: '2027-01-05', end: '2028-05-02' }],
      chambers: { 'nd-house': ndHouseOrg },
      names: [],
      tables: {
        opencivicdata_jurisdiction: [
          { id: 'ocd-jurisdiction/country:us/state:nd/government', classification: 'state' },
        ],
        opencivicdata_legislativesession: [
          {
            id: 'sess-70',
            identifier: '70',
            start_date: '2027-01-05',
            end_date: '2028-05-02',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:nd/government',
          },
        ],
        opencivicdata_organization: [
          {
            id: ndHouseOrg,
            name: 'House',
            classification: 'lower',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:nd/government',
          },
        ],
        opencivicdata_person: [
          { id: ndPerson, name: 'Taylor Quinn', given_name: 'Taylor', family_name: 'Quinn' },
        ],
        opencivicdata_membership: [
          {
            person_id: ndPerson,
            organization_id: ndHouseOrg,
            start_date: '2025-01-01',
            end_date: null,
          },
        ],
        opencivicdata_bill: [
          {
            id: 'ocd-bill/00000000-0000-4000-8000-000000000023',
            identifier: 'HB 1001',
            title: 'Synthetic Appropriations Bill',
            classification: '{bill}',
            subject: '{}',
            legislative_session_id: 'sess-70',
            from_organization_id: ndHouseOrg,
          },
        ],
        opencivicdata_billsource: [
          {
            id: '1',
            bill_id: 'ocd-bill/00000000-0000-4000-8000-000000000023',
            url: 'https://ndlegis.gov/assembly/70-2027/regular/bill-overview/bo1001.html',
          },
        ],
      },
    };
    const ndUrl = ndAssemblyRollCallsUrl(70, 2027);
    const ndHarness = fakeContext({
      today: '2027-01-07',
      replies: {
        [ndUrl]: JSON.stringify({
          roll_call: [
            {
              id: 1,
              chamber: 'House',
              date: '2027-01-06',
              bill: 'HB 1001',
              motion: 'Final Passage',
              result: 'Passed',
              total_yeas: 1,
              total_nays: 0,
              total_absent: 0,
              member_votes: [{ member_id: 1, name: 'Taylor Quinn', vote: 'Yea' }],
            },
          ],
        }),
      },
    });
    const ndOut = await runOpenstatesDaily(ndHarness.ctx, emptyMethod(), 'ND', {
      dailyFiles,
      bodies,
      ownSiteContext: () => Promise.resolve(ndContext),
      handover: () =>
        Promise.resolve({
          roster: [],
          completeChambers: new Set(),
          turnoverStartByOrg: new Map(),
        }),
    });
    expect(ndOut.skipped).toBeNull();
    expect(ndOut.source).toBe('nd-rollcalls');
    expect(ndOut.rollCalls).toBe(1);
    const ndStored = await readDailyAdditions(ndHarness.ctx, 'ND');
    expect(ndStored?.memberVotes[0]?.person_key).toBe(`openstates:${ndPerson}`);

    // Verify all 10 remaining keyless/keyed native readers dispatch cleanly to their exact official hosts
    for (const [id, state, expectedUrl, today] of [
      ['nh-rollcalls', 'NH', nhBulkFileUrl('RollCallSummary.txt'), '2027-01-15'],
      ['va-lis', 'VA', vaFileUrl('20271', 'HISTORY.CSV'), '2027-01-15'],
      ['pa-rollcalls', 'PA', votesFeedUrl('house'), '2027-01-15'],
      ['dc-council', 'DC', DC_COUNCIL_SEARCH_URL, '2027-01-15'],
      ['ca-pubinfo', 'CA', pubinfoUrl('Fri'), '2027-01-15'],
      ['ar-votes', 'AR', 'https://www.arkleg.state.ar.us/Bills/RecentActivities', '2027-01-15'],
      ['tx-journal', 'TX', 'https://journals.house.texas.gov/hjrnl/90r/html/', '2027-01-15'],
      [
        'mo-journal',
        'MO',
        'https://documents.house.mo.gov/billtracking/bills271/jrnpdf/',
        '2027-01-15',
      ],
      ['fl-votes', 'FL', 'https://www.flsenate.gov/Session/Bills/2027', '2027-03-05'],
      ['oh-lis', 'OH', ohLegislatorsUrl(137), '2027-01-15'],
      ['or-odata', 'OR', orMeasureVotesUrl('2027R1', '2027-01-15', 0, 500), '2027-01-15'],
      ['nj-votes', 'NJ', njVotesZipUrl('A', 2027), '2027-01-15'],
      ['wi-votes', 'WI', wiChamberVotesUrl(2027, 'assembly'), '2027-01-15'],
      ['sd-api', 'SD', SD_SESSIONS_URL, '2027-01-15'],
      ['wy-odata', 'WY', wyBillInformationsUrl(2027), '2027-01-15'],
      ['mt-api', 'MT', MT_SESSIONS_URL, '2027-01-15'],
      ['ri-votes', 'RI', riChamberYearUrl('House', 2027), '2027-01-15'],
      ['vt-json', 'VT', vtBillsIntroducedUrl(2028), '2027-01-15'],
      ['ne-votes', 'NE', neSummarySheetUrl('2027-01-15'), '2027-01-15'],
      ['id-votes', 'ID', idLegislationListUrl(2027), '2027-01-15'],
      ['sc-votes', 'SC', SC_SESSIONS_URL, '2027-01-15'],
      ['wv-votes', 'WV', wvVotesListingUrl(2027, 'RS'), '2027-01-15'],
      ['nm-votes', 'NM', nmVotesDirectoryUrl('27 Regular'), '2027-01-25'],
      ['ms-votes', 'MS', msAllMeasuresUrl('2027'), '2027-01-15'],
      ['ky-votes', 'KY', kyChamberBillsUrl('27RS', 'house'), '2027-01-15'],
      ['ia-votes', 'IA', iaFloorVotesTableUrl('H'), '2027-01-15'],
      ['de-votes', 'DE', DE_ROLLCALL_LIST_URL, '2027-01-15'],
      ['mn-votes', 'MN', MN_HOUSE_VOTES_URL, '2027-01-15'],
      ['md-votes', 'MD', MD_INDEX_TABLE_URL, '2027-01-15'],
      ['nv-votes', 'NV', nvBillsTabUrl('84th2027', 1), '2027-02-15'],
      ['me-rollcalls', 'ME', meRollCallPdfIndexUrl('133'), '2027-01-15'],
      ['mi-journals', 'MI', MI_JOURNALS_LISTING_URL, '2027-01-15'],
      ['co-votes', 'CO', CO_BILL_SEARCH_URL, '2027-01-15'],
      ['la-votes', 'LA', LA_BILL_SEARCH_URL, '2027-04-15'],
      ['ut-journals', 'UT', UT_JOURNALS_LISTING_URL, '2027-01-25'],
      ['ma-journals', 'MA', MA_HOUSE_JOURNAL_URL, '2027-01-15'],
      ['ak-journals', 'AK', akActionsByDateUrl('35'), '2027-01-25'],
      [
        'ks-votes',
        'KS',
        ksVotesFragmentUrl('b2027_28', 'House', { page: 1, perPage: 20, from: '2027-01-15' }),
        '2027-01-15',
      ],
      ['tn-votes', 'TN', tnBillsByIndexUrl('115'), '2027-01-15'],
    ] as const) {
      const h = fakeContext({ today, replies: {} });
      const daily = dailyFiles.get(state);
      if (daily === undefined) throw new Error(`missing daily file for ${state}`);
      await runNativeReader(id, {
        ctx: h.ctx,
        base: {
          chambers: {
            [`${state.toLowerCase()}-house`]: 'org-h',
            [`${state.toLowerCase()}-senate`]: 'org-s',
            'dc-legislature': 'org-dc',
            'ne-legislature': 'org-ne',
          },
          sessions: daily.openstates.sessions.map((s) => ({
            id: s.id,
            identifier: s.id,
            start: s.start,
            end: s.end,
          })),
          bills: new Map(),
          names: { resolve: () => ({ miss: 'unmatched' as const }) } as unknown as Parameters<
            typeof runNativeReader
          >[1]['base']['names'],
          from: today,
        },
        daily,
        from: today,
        today,
        budget: 10,
      });
      expect(h.requested[0], id).toBe(expectedUrl);
    }
    expect(txHouseJournalUrl(90, 'r', 1)).toBe(
      'https://journals.house.texas.gov/hjrnl/90r/html/90RDAY01FINAL.HTM',
    );
    expect(moHouseJournalUrl('bills271', 1)).toBe(
      'https://documents.house.mo.gov/billtracking/bills271/jrnpdf/jrn001.pdf',
    );

    // NY OpenLeg reader skips gracefully when NY_OPENLEG_API_KEY is unset
    const nyDaily = dailyFiles.get('NY');
    if (nyDaily === undefined) throw new Error('missing NY daily file');
    const nyHarness = fakeContext({ today: '2027-01-15', replies: {} });
    const nyOutcome = await runNativeReader('ny-openleg', {
      ctx: nyHarness.ctx,
      base: {
        chambers: { 'ny-senate': 'org-ny-s' },
        sessions: [],
        bills: new Map(),
        names: { resolve: () => ({ miss: 'unmatched' as const }) } as unknown as Parameters<
          typeof runNativeReader
        >[1]['base']['names'],
        from: '2027-01-06',
      },
      daily: nyDaily,
      from: '2027-01-06',
      today: '2027-01-15',
      budget: 10,
    });
    expect(nyOutcome.counts['ny_openleg_no_key']).toBe(1);
    expect(nyHarness.requested).toEqual([]);
  });

  it('authenticates NY OpenLeg bills endpoints without leaking the API key', async () => {
    const key = 'test-only-credential';
    const updatesUrl =
      'https://legislation.nysenate.gov/api/3/bills/updates/2027-01-06T00:00:00/2027-01-07T23:59:59?filter=vote&limit=1000';
    const billUrl = 'https://legislation.nysenate.gov/api/3/bills/2027/S100';
    const clock = new TestClock();
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const wire = new FakeTransport(clock, (_, u) =>
      u.pathname === '/robots.txt'
        ? { status: 404 }
        : {
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: '{"success":true}',
          },
    );
    const env = loadEnv(
      {
        DATA_BUCKET: 'fixture',
        DATA_ENDPOINT: 'https://example.invalid',
        DATA_REGION: 'fixture',
        DATA_ACCESS_KEY_ID: 'fixture',
        DATA_SECRET_ACCESS_KEY: 'fixture',
        NY_OPENLEG_API_KEY: key,
      },
      log,
    );
    expect(env).toBeDefined();
    const stateDir = await tempStateDir();
    const fetcher = createFetcher({
      clock,
      bucket,
      log,
      transport: nyOpenLegTransport(wire, key),
      repoRoot: repoRoot(),
      stateDir,
      isCi: false,
      userAgent: userAgent('0.0.0'),
      hostRules: EMPTY_RULES,
      apiKeys: {},
      zoneForState: () => null,
      electionDatesForState: () => [],
    });
    try {
      const r1 = await fetcher.fetch(nyBillsRequest(updatesUrl));
      const r2 = await fetcher.fetch(nyBillsRequest(billUrl));
      expect(r1.kind).toBe('ok');
      expect(r2.kind).toBe('ok');
      expect(wire.requests.filter((r) => r.url.includes(key)).map((r) => r.url)).toEqual([
        `${updatesUrl}&key=${key}`,
        `${billUrl}?key=${key}`,
      ]);
      expect(() =>
        nyBillsRequest('https://legislation.nysenate.gov/api/3/bills/2027/S100?extra=1'),
      ).toThrow();
    } finally {
      await fetcher.close();
      await removeStateDirs();
    }
  });
});
