import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BFinanceFilerLinkSchema } from '@citizenrun/shared/kinds';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { LinkEntry } from '../lib/data-files.ts';
import { LinksFileSchema } from '../lib/data-files-funding.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import { createRunContext } from '../lib/runner.ts';
import {
  FIXTURE_ENV,
  fixtureContext,
  quietLog,
} from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { filterCoveredLegislators, parseMoneyLegislators } from './inputs.ts';
import {
  buildLinks,
  campaignGroupOf,
  gatherSponsorEvidence,
  leadershipPacsOf,
  proposeSponsors,
  sponsorCoveredPersons,
} from './links.ts';
import type { LinkBuild, LinkInputs, SponsorCoveredPerson } from './links.ts';
import { LINK_FIXTURES, cclRows, cmRows, cnRows, linkFixture } from './links.fixtures.ts';
import {
  CclRowSchema,
  CmRowSchema,
  CnRowSchema,
  LeadershipRowSchema,
  LegislatorSchema,
} from './types.ts';
import type { CmRow, FiledCandidate, FilingLogEntry, Legislator, LinkQueueItem } from './types.ts';

const CHECKED_AT = '2026-12-04T12:00:00.000Z';
const CYCLES = [2024, 2026];

const CORNYN = 'bioguide:C001056';
const CRUZ = 'bioguide:C001098';
const SULLIVAN = 'bioguide:S001198';
const SESSIONS = 'bioguide:S000250';
const HINSON = 'bioguide:H001091';
const HUNT = 'bioguide:H001095';
const JULIE_JOHNSON = 'bioguide:J000310';
const HINSON_SENATE = 'S6IA00314';
const FILING = 'filing:fec:fixture-iowa-senate-2026';

let legislators: Legislator[];
let base: LinkInputs;

beforeAll(async () => {
  legislators = await parseMoneyLegislators(linkFixture('legislators-current.csv'));
  base = {
    legislators,
    filedCandidates: [],
    cn: cnRows('cn26.txt', 2026),
    ccl: [...cclRows('ccl24.txt', 2024), ...cclRows('ccl26.txt', 2026)],
    cm: [...cmRows('cm24.txt', 2024), ...cmRows('cm26.txt', 2026)],
    links: [],
    loadedCycles: CYCLES,
    previous: [],
  };
});

function build(parts: Partial<LinkInputs> = {}): LinkBuild {
  return buildLinks({ ...base, ...parts }, CHECKED_AT);
}

function entry(parts: Partial<LinkEntry>): LinkEntry {
  return {
    person: CORNYN,
    scope: 'federal',
    decision: 'link',
    cycle: 2026,
    fec_candidate_id: null,
    fec_committee_id: null,
    state_filer_id: null,
    link_kind: null,
    decided_on: '2026-12-01',
    ...parts,
  };
}

/** A filing of the `fec` adapter for the Iowa Senate race of 2026, carrying its FEC candidate id. */
const FEC_FILING: FiledCandidate = {
  personKey: FILING,
  filingKey: 'fec:fixture-iowa-senate-2026',
  officeKey: 'ia-u-s-senator-class-2',
  officeType: 'us-senate',
  state: 'IA',
  district: null,
  electionKey: 'ia-u-s-senator-class-2|2026-11-03|general|',
  source: 'fec',
  fecCandidateId: HINSON_SENATE,
  nameTokens: ['ASHLEY', 'HINSON'],
};

function rowsOf(result: LinkBuild, person: string, cycle: number) {
  return result.rows.filter((row) => row.person_key === person && row.cycle === cycle);
}

describe('buildLinks on the saved excerpts', () => {
  it('a member with fec_ids gets P and A links with method congress_legislators', () => {
    const result = build();
    const hunt2024 = rowsOf(result, HUNT, 2024);
    expect(
      hunt2024
        .filter((row) => row.filer_kind === 'fec_committee')
        .map((row) => [
          row.fec_committee_id,
          row.fec_designation,
          row.link_kind,
          row.campaign_group,
        ]),
    ).toEqual([
      ['C00701003', 'P', 'campaign', 'house'],
      ['C00798306', 'A', 'campaign', 'house'],
    ]);
    for (const row of hunt2024) {
      expect(row.method).toBe('congress_legislators');
      expect(row.reviewed_on).toBeNull();
    }
    const cornyn = rowsOf(result, CORNYN, 2026);
    expect(
      cornyn.map((row) => [row.filer_kind, row.fec_candidate_id, row.fec_committee_id]),
    ).toEqual([
      ['fec_committee', 'S2TX00106', 'C00369033'],
      ['fec_candidate', 'S2TX00106', null],
    ]);
    expect(cornyn[0]?.committee_name).toBe('TEXANS FOR SENATOR JOHN CORNYN INC.');
    expect(cornyn[0]?.campaign_group).toBe('senate_2026');
    // A D or J link is stored with its own kind and no campaign group.
    const cruz = rowsOf(result, CRUZ, 2026).find((row) => row.fec_committee_id === 'C00542423');
    expect(cruz).toMatchObject({ fec_designation: 'J', link_kind: 'jfc', campaign_group: null });
  });

  it('a U link is dropped and queued', () => {
    const result = build();
    expect(result.rows.some((row) => row.fec_committee_id === 'C00363770')).toBe(false);
    expect(
      result.queue
        .filter((item) => item.kind === 'u_link' && item.personKey === SESSIONS)
        .map((item) => [item.cycle, item.committeeId]),
    ).toEqual([
      [2024, 'C00363770'],
      [2026, 'C00363770'],
    ]);
    expect(result.counts.uLinks).toBeGreaterThanOrEqual(2);
  });

  it('a party committee link (the NRSC row) is never stored', () => {
    const result = build();
    for (const party of ['C00027466', 'C00143743']) {
      expect(result.rows.some((row) => row.fec_committee_id === party)).toBe(false);
    }
    expect(
      result.queue.some(
        (item) =>
          item.kind === 'u_link' && item.personKey === SULLIVAN && item.committeeId === 'C00027466',
      ),
    ).toBe(true);
    // The same party row with a designation that could be stored is dropped and counted as party.
    const asJoint = base.ccl.map((row) =>
      row.committeeId === 'C00027466' ? { ...row, designation: 'J' } : row,
    );
    const changed = build({ ccl: asJoint });
    expect(changed.rows.some((row) => row.fec_committee_id === 'C00027466')).toBe(false);
    expect(changed.counts.partyCommittees).toBe(result.counts.partyCommittees + 2);
  });

  it('the Hinson case produces a queued proposal and no finance link row', () => {
    const result = build();
    expect(result.rows.some((row) => row.fec_candidate_id === HINSON_SENATE)).toBe(false);
    const proposal = result.queue.find(
      (item) => item.kind === 'new_candidate_id' && item.candidateId === HINSON_SENATE,
    );
    expect(proposal).toEqual({
      kind: 'new_candidate_id',
      personKey: HINSON,
      cycle: 2026,
      candidateId: HINSON_SENATE,
      committeeId: 'C00706267',
      evidence: { method: 'linked_committee_match', office: 'S', office_state: 'IA' },
    });
    // Without the 2024 link that ties her committee to the Senate id, the name match still proposes it.
    const nameOnly = build({
      ccl: base.ccl.filter((row) => row.cycle === 2026),
      loadedCycles: [2026],
    });
    expect(
      nameOnly.queue.find((item) => item.candidateId === HINSON_SENATE && item.personKey === HINSON)
        ?.evidence,
    ).toEqual({ method: 'candidate_master_match', office: 'S', office_state: 'IA' });
    // Another member's own id is never proposed: Hunt's two ids are both his.
    expect(
      result.queue.some((item) => item.kind === 'new_candidate_id' && item.personKey === HUNT),
    ).toBe(false);
  });

  it('a reviewed unregistered entry maps a filing key to unregistered', () => {
    const filed = { ...FEC_FILING, fecCandidateId: null };
    const result = build({
      filedCandidates: [filed],
      links: [entry({ person: FILING, decision: 'unregistered' })],
    });
    expect(result.unregistered).toEqual([{ personKey: FILING, cycle: 2026 }]);
    expect(result.queue.some((item) => item.personKey === FILING)).toBe(false);
    expect(result.rows.some((row) => row.person_key === FILING)).toBe(false);
  });

  it('a fec adapter filing is queued and has no row until links.yaml records it, then it is written with method admin and reviewed_on its decided_on', () => {
    const before = build({ filedCandidates: [FEC_FILING] });
    expect(before.rows.some((row) => row.person_key === FILING)).toBe(false);
    expect(before.queue.filter((item) => item.personKey === FILING)).toEqual([
      {
        kind: 'filed_candidate_proposal',
        personKey: FILING,
        cycle: 2026,
        candidateId: HINSON_SENATE,
        committeeId: 'C00706267',
        evidence: { method: 'candidate_master_match', source: 'fec' },
      },
    ]);
    const after = build({
      filedCandidates: [FEC_FILING],
      links: [entry({ person: FILING, fec_candidate_id: HINSON_SENATE, decided_on: '2026-12-02' })],
    });
    expect(after.queue.some((item) => item.personKey === FILING)).toBe(false);
    const rows = rowsOf(after, FILING, 2026);
    expect(
      rows.map((row) => [row.filer_kind, row.fec_committee_id, row.method, row.reviewed_on]),
    ).toEqual([
      ['fec_committee', 'C00706267', 'admin', '2026-12-02'],
      ['fec_candidate', null, 'admin', '2026-12-02'],
    ]);
    expect(rows[0]?.campaign_group).toBe('senate_2026');
  });

  it('a state-list filing is matched by office, state and every name token, or is unmatched', () => {
    const stateList: FiledCandidate = { ...FEC_FILING, source: 'ia-sos', fecCandidateId: null };
    const result = build({
      filedCandidates: [
        stateList,
        { ...stateList, personKey: 'filing:fixture-2', nameTokens: ['FIXTURE', 'PERSON'] },
      ],
    });
    expect(
      result.queue.filter((item) => item.personKey === FILING).map((item) => item.candidateId),
    ).toEqual([HINSON_SENATE]);
    expect(result.queue.find((item) => item.personKey === 'filing:fixture-2')?.kind).toBe(
      'unmatched_filed_candidate',
    );
  });

  it('principal_not_pa and a recoded committee are held', () => {
    const result = build();
    const johnson = result.queue.filter(
      (item) => item.personKey === JULIE_JOHNSON && item.cycle === 2026,
    );
    expect(johnson.map((item) => [item.kind, item.committeeId])).toEqual([
      ['principal_not_pa', 'C00843003'],
      ['recoded_committee', 'C00843003'],
      ['u_link', 'C00843003'],
    ]);
    expect(johnson.find((item) => item.kind === 'recoded_committee')?.evidence).toEqual({
      earlier_cycle: 2024,
      committee_type: 'V',
    });
    expect(
      rowsOf(result, JULIE_JOHNSON, 2026).some((row) => row.fec_committee_id === 'C00843003'),
    ).toBe(false);
    // Its 2024 campaign link stays.
    expect(
      rowsOf(result, JULIE_JOHNSON, 2024).some((row) => row.fec_committee_id === 'C00843003'),
    ).toBe(true);
    // Hinson's House id names a principal committee that ccl26 links only to the Senate id.
    expect(
      result.queue.some(
        (item) =>
          item.kind === 'principal_not_pa' && item.personKey === HINSON && item.cycle === 2026,
      ),
    ).toBe(true);
    // A recoded committee keeps no row even when ccl still links it P.
    const stillP = build({
      ccl: base.ccl.map((row) =>
        row.cycle === 2026 && row.committeeId === 'C00843003' ? { ...row, designation: 'P' } : row,
      ),
    });
    expect(
      rowsOf(stillP, JULIE_JOHNSON, 2026).some((row) => row.fec_committee_id === 'C00843003'),
    ).toBe(false);
  });

  it('a no_link entry removes the row the rule made', () => {
    const committee = build({
      links: [entry({ decision: 'no_link', fec_committee_id: 'C00369033', link_kind: 'campaign' })],
    });
    expect(rowsOf(committee, CORNYN, 2026).map((row) => row.filer_kind)).toEqual(['fec_candidate']);
    const candidate = build({
      links: [entry({ decision: 'no_link', fec_candidate_id: 'S2TX00106' })],
    });
    expect(rowsOf(candidate, CORNYN, 2026)).toEqual([]);
    expect(rowsOf(candidate, CORNYN, 2024)).not.toEqual([]);
  });

  it('an id missing from cn keeps the last reviewed link and sets candidateIdsChecked false', () => {
    const full = build();
    const cruzRows = rowsOf(full, CRUZ, 2026);
    expect(cruzRows.length).toBeGreaterThan(0);
    const gone = build({
      cn: base.cn.filter((row) => row.candidateId !== 'S2TX00312'),
      ccl: base.ccl.filter((row) => !(row.cycle === 2026 && row.candidateId === 'S2TX00312')),
      previous: full.rows,
    });
    expect(rowsOf(gone, CRUZ, 2026)).toEqual(cruzRows);
    expect(gone.checked.filter((row) => row.personKey === CRUZ)).toEqual([
      { personKey: CRUZ, cycle: 2024, candidateIds: ['S2TX00312'], candidateIdsChecked: false },
      { personKey: CRUZ, cycle: 2026, candidateIds: ['S2TX00312'], candidateIdsChecked: false },
    ]);
    expect(
      full.checked.find((row) => row.personKey === CRUZ && row.cycle === 2026)?.candidateIdsChecked,
    ).toBe(true);
    expect(full.checked.find((row) => row.personKey === HUNT && row.cycle === 2026)).toEqual({
      personKey: HUNT,
      cycle: 2026,
      candidateIds: ['H0TX07170', 'S6TX00511'],
      candidateIdsChecked: true,
    });
  });

  it('a member with no fec_ids is a missing_candidate_id item', () => {
    const none = { ...(legislators[0] as Legislator), personKey: 'bioguide:Z999999', fecIds: [] };
    const result = build({ legislators: [...legislators, none] });
    expect(result.queue.filter((item) => item.kind === 'missing_candidate_id')).toEqual([
      {
        kind: 'missing_candidate_id',
        personKey: 'bioguide:Z999999',
        cycle: 2026,
        candidateId: null,
        committeeId: null,
        evidence: { chamber: none.chamber, state: none.state },
      },
    ]);
  });

  it('campaignGroupOf gives house, senate_2026 for a 2026 registration and senate_later otherwise', () => {
    const cn = new Map(base.cn.map((row) => [row.candidateId, row]));
    expect(campaignGroupOf('H0TX07170', 2026, cn)).toBe('house');
    expect(campaignGroupOf(HINSON_SENATE, 2026, cn)).toBe('senate_2026');
    expect(campaignGroupOf('S0IA00028', 2026, cn)).toBe('senate_later'); // registered for 2028
    expect(campaignGroupOf('S2TX00312', 2026, cn)).toBe('senate_later'); // registered for 2030
    expect(() => campaignGroupOf('P60000000', 2026, cn)).toThrow(RangeError);
  });

  it('every row parses with BFinanceFilerLinkSchema and no row has designation U or a type X, Y or Z', () => {
    const result = build({
      filedCandidates: [FEC_FILING],
      links: [entry({ person: FILING, fec_candidate_id: HINSON_SENATE })],
    });
    expect(result.rows.length).toBeGreaterThan(20);
    const keys = result.rows.map((row) => row.source_key);
    expect(keys).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of result.rows) {
      expect(BFinanceFilerLinkSchema.parse(row)).toEqual(row);
      expect(row.fec_designation).not.toBe('U');
      expect(['X', 'Y', 'Z']).not.toContain(row.fec_committee_type);
      expect(row.checked_at).toBe(CHECKED_AT);
    }
    // Nothing in a row or the queue carries a candidate's name as the cn file spells it.
    expect(JSON.stringify(result)).not.toContain('ARENHOLZ');
  });

  it('excludes territorial delegates outside covered states so they produce zero links', async () => {
    const header =
      'last_name,first_name,middle_name,suffix,nickname,full_name,birthday,gender,type,state,district,senate_class,party,url,address,phone,contact_form,rss_url,twitter,facebook,youtube,youtube_id,bioguide_id,thomas_id,opensecrets_id,lis_id,fec_ids,cspan_id,govtrack_id,votesmart_id,ballotpedia_id,washington_post_id,icpsr_id,wikipedia_id';
    const csv = [
      header,
      'Delegate,Guam,,,,Guam Delegate,,,rep,GU,0,,Fixture,,,,,,,,,,Z000099,,,,H6GU00099,,,,,,,',
      'Member,Texas,,,,Texas Member,,,rep,TX,1,,Fixture,,,,,,,,,,Z000098,,,,H0TX07170,,,,,,,',
    ].join('\n');
    const covered = filterCoveredLegislators(await parseMoneyLegislators(csv));
    expect(covered.map((member) => [member.personKey, member.state])).toEqual([
      ['bioguide:Z000098', 'TX'],
    ]);
    const result = build({
      legislators: covered,
      cn: [
        ...base.cn,
        {
          cycle: 2026,
          candidateId: 'H6GU00099',
          name: 'DELEGATE, GUAM',
          electionYear: 2026,
          officeState: 'GU',
          office: 'H',
          district: '00',
          incumbentChallenger: 'I',
          status: 'C',
          principalCommitteeId: 'C99999099',
        },
      ],
      ccl: [
        ...base.ccl,
        {
          cycle: 2026,
          candidateId: 'H6GU00099',
          candidateElectionYear: 2026,
          fecElectionYear: 2026,
          committeeId: 'C99999099',
          committeeType: 'H',
          designation: 'P',
          linkageId: '999999901',
        },
      ],
      cm: [
        ...base.cm,
        {
          cycle: 2026,
          committeeId: 'C99999099',
          name: 'GUAM DELEGATE FOR CONGRESS',
          designation: 'P',
          type: 'H',
          filingFrequency: 'Q',
          orgType: null,
          connectedOrgName: null,
          candidateId: 'H6GU00099',
        },
      ],
    });
    expect(result.rows.filter((row) => row.person_key === 'bioguide:Z000099')).toEqual([]);
    expect(
      result.rows.filter((row) => row.person_key === 'bioguide:Z000098').length,
    ).toBeGreaterThan(0);
  });
});

// --- step 7: leadership PAC sponsors (PIPE-money-links) --------------------------------------------

const SPONSORS = z
  .strictObject({
    legislators: z.array(LegislatorSchema),
    cn: z.array(CnRowSchema),
    cm: z.array(CmRowSchema),
    ccl: z.array(CclRowSchema),
    leadership: z.array(LeadershipRowSchema),
    links: LinksFileSchema,
  })
  .parse(JSON.parse(readFileSync(join(LINK_FIXTURES, 'zz-sponsors.json'), 'utf8')));
const ALPHA = 'bioguide:Z000001';
const BETA = 'bioguide:Z000002';
const FORM1_DIR = join(import.meta.dirname, '..', 'sources', 'fec-raw', '__fixtures__');
const OPENFEC_DIR = join(import.meta.dirname, '..', 'sources', 'fec', '__fixtures__');
// The redacted leadership PAC Form 1 of the raw reader's tests: its sponsor is H2MI10150.
const FORM1_COMMITTEE = 'C00774588';
const FORM1_FILE = 2_054_068;
const FORM1_SPONSOR = 'H2MI10150';
const GAMMA: SponsorCoveredPerson = {
  personKey: 'bioguide:Z000003',
  candidateIds: [FORM1_SPONSOR],
  nameTokens: ['FIXTURE', 'GAMMA'],
};
const NOW_SPONSORS = new Date('2026-12-04T12:00:00.000Z');
const KEY = 'fixture-openfec-key';

afterEach(async () => {
  await removeStateDirs();
});

function sponsorLinks(links: LinkEntry[] = SPONSORS.links): LinkBuild {
  return buildLinks(
    {
      legislators: SPONSORS.legislators,
      filedCandidates: [],
      cn: SPONSORS.cn,
      ccl: SPONSORS.ccl,
      cm: SPONSORS.cm,
      links,
      loadedCycles: [2026],
      previous: [],
    },
    CHECKED_AT,
  );
}

function cmMap(extra: CmRow[] = []): Map<string, CmRow> {
  return new Map([...SPONSORS.cm, ...extra].map((row) => [row.committeeId, row]));
}

function propose(
  over: Partial<Parameters<typeof proposeSponsors>[0]> = {},
  links: LinkEntry[] = SPONSORS.links,
) {
  const built = sponsorLinks(links);
  return proposeSponsors({
    cycle: 2026,
    leadership: SPONSORS.leadership,
    ccl: SPONSORS.ccl,
    cm: cmMap(),
    covered: sponsorCoveredPersons(SPONSORS.legislators, [], built.rows),
    apiSponsors: null,
    form1Sponsors: new Map(),
    links,
    existing: built.rows,
    ...over,
  });
}

function itemsOf(queue: readonly LinkQueueItem[], committeeId: string) {
  return queue
    .filter((item) => item.committeeId === committeeId)
    .map((item): Record<string, string | number | boolean | null> => ({
      personKey: item.personKey,
      candidateId: item.candidateId,
      ...item.evidence,
    }));
}

function unlinkedOf(extra: CmRow[] = [], covered: SponsorCoveredPerson[] = []) {
  const built = sponsorLinks();
  return leadershipPacsOf({
    cycle: 2026,
    ccl: SPONSORS.ccl,
    cm: cmMap(extra),
    covered: [...sponsorCoveredPersons(SPONSORS.legislators, [], built.rows), ...covered],
  });
}

const FORM1_PAC: CmRow = {
  cycle: 2026,
  committeeId: FORM1_COMMITTEE,
  name: 'MISSION FIRST PEOPLE ALWAYS PAC',
  designation: 'D',
  type: 'Q',
  filingFrequency: 'Q',
  orgType: null,
  connectedOrgName: null,
  candidateId: null,
};

describe('leadership PAC sponsors', () => {
  it('a leadership PAC that ccl links with designation D is not looked up and keeps its ccl row', async () => {
    const split = unlinkedOf();
    expect(split.linkedByCcl).toEqual(['C99999101']);
    expect(split.unlinked).not.toContain('C99999101');
    expect(split.unlinked).not.toContain('C99999201'); // designation U: not a leadership PAC
    const row = sponsorLinks().rows.find((r) => r.fec_committee_id === 'C99999101');
    expect(row).toMatchObject({
      person_key: ALPHA,
      fec_designation: 'D',
      link_kind: 'leadership_pac',
      method: 'congress_legislators',
    });
    const { queue, counts } = propose();
    expect(queue.some((item) => item.committeeId === 'C99999101')).toBe(false);
    expect(counts.linkedByCcl).toBe(1);
    // Its Form 1 is in the log, yet nothing is fetched for it.
    const { fetcher, transport, bucket } = await makeFetcher({ handler: () => ({ status: 500 }) });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW_SPONSORS });
    const log: FilingLogEntry[] = [
      {
        committeeId: 'C99999101',
        fileNumber: 1_999_001,
        form: 'F1N',
        reportType: null,
        coverageFrom: null,
        coverageThrough: null,
        filedOn: '2026-01-05',
        seenAt: '2026-01-05T12:00:00.000Z',
      },
    ];
    const evidence = await gatherSponsorEvidence(ctx, {
      cycles: [2026],
      unlinked: new Map([[2026, split.unlinked]]),
      log,
    });
    expect(evidence.form1.size).toBe(0);
    expect(transport.requests).toEqual([]);
  });

  it('an API sponsor id of a covered person proposes that person with method api and writes no finance link row', async () => {
    const pages = [1, 2].map((n) =>
      readFileSync(join(OPENFEC_DIR, `zz-openfec-leadership-p${String(n)}.json`), 'utf8'),
    );
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: pages[Number(url.searchParams.get('page')) - 1] ?? '{}',
            },
    });
    const ctx = createRunContext({
      env: { ...FIXTURE_ENV, FEC_API_KEY: KEY },
      now: NOW_SPONSORS,
      bucket,
      fetcher,
      log: quietLog(),
    });
    const split = unlinkedOf();
    const evidence = await gatherSponsorEvidence(ctx, {
      cycles: [2026],
      unlinked: new Map([[2026, split.unlinked]]),
      log: [],
    });
    expect(evidence.lookupsSkipped).toEqual([]);
    expect(transport.pages('api.open.fec.gov')).toHaveLength(2);
    const { queue, counts } = propose({ apiSponsors: evidence.api?.get(2026) ?? null });
    expect(itemsOf(queue, 'C99999102')).toEqual([
      {
        personKey: BETA,
        candidateId: 'S6ZZ00002',
        method: 'api',
        // The API gave the id; no Form 1 and no name match was used.
        fileNumber: null,
        tokensMatched: null,
        candidates: 1,
      },
    ]);
    // An empty API list is no evidence: the name path proposes for that committee.
    expect(itemsOf(queue, 'C99999104').map((item) => item['method'])).toEqual([
      'leadership_file_name',
    ]);
    // A sponsor id of no covered person proposes by id no one; the name matches no one either.
    expect(itemsOf(queue, 'C99999109')).toEqual([]);
    // C99999102 and the reviewed C99999107, which is counted but not queued again.
    expect(counts.api).toBe(2);
    expect(itemsOf(queue, 'C99999107')).toEqual([]);
    expect(sponsorLinks().rows.some((row) => row.fec_committee_id === 'C99999102')).toBe(false);
  });

  it('without the key, a Form 1 sponsor id proposes the person with method form1 and lookupsSkipped names leadership_sponsors', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({ handler: () => ({ status: 500 }) });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW_SPONSORS });
    const rawKey = bucketKeys.rawFecFiling(FORM1_COMMITTEE, FORM1_FILE);
    await bucket.putBytes(
      rawKey,
      new Uint8Array(readFileSync(join(FORM1_DIR, 'form1-2054068.fec'))),
      'text/plain',
    );
    const split = unlinkedOf([FORM1_PAC], [GAMMA]);
    expect(split.unlinked).toContain(FORM1_COMMITTEE);
    const evidence = await gatherSponsorEvidence(ctx, {
      cycles: [2026],
      unlinked: new Map([[2026, split.unlinked]]),
      log: [
        {
          committeeId: FORM1_COMMITTEE,
          fileNumber: FORM1_FILE,
          form: 'F1A',
          reportType: null,
          coverageFrom: null,
          coverageThrough: null,
          filedOn: '2026-12-03',
          seenAt: '2026-12-03T12:00:00.000Z',
        },
      ],
    });
    expect(evidence.api).toBeNull();
    expect(evidence.lookupsSkipped).toEqual(['leadership_sponsors']);
    expect(evidence.form1).toEqual(
      new Map([[FORM1_COMMITTEE, { candidateId: FORM1_SPONSOR, fileNumber: FORM1_FILE }]]),
    );
    // No request at all: no OpenFEC call without the key, and the Form 1 came from the stored object.
    expect(transport.requests).toEqual([]);
    expect(transport.pages('api.open.fec.gov')).toEqual([]);
    // The raw filing is deleted once read.
    expect(await bucket.getBytes(rawKey)).toBeNull();

    const built = sponsorLinks();
    const { queue, counts } = proposeSponsors({
      cycle: 2026,
      leadership: SPONSORS.leadership,
      ccl: SPONSORS.ccl,
      cm: cmMap([FORM1_PAC]),
      covered: [...sponsorCoveredPersons(SPONSORS.legislators, [], built.rows), GAMMA],
      apiSponsors: null,
      form1Sponsors: evidence.form1,
      links: SPONSORS.links,
      existing: built.rows,
    });
    expect(itemsOf(queue, FORM1_COMMITTEE)).toEqual([
      {
        personKey: GAMMA.personKey,
        candidateId: FORM1_SPONSOR,
        method: 'form1',
        fileNumber: FORM1_FILE,
        tokensMatched: null,
        candidates: 1,
      },
    ]);
    expect(counts.form1).toBe(1);
  });

  it("without the key or a Form 1, a sponsor name whose tokens include every token of one member's name proposes that member with method leadership_file_name; two members matched are both queued and counted ambiguous", () => {
    const { queue, counts } = propose();
    expect(itemsOf(queue, 'C99999104')).toEqual([
      {
        personKey: ALPHA,
        candidateId: null,
        method: 'leadership_file_name',
        fileNumber: null,
        tokensMatched: 2,
        candidates: 1,
      },
    ]);
    expect(itemsOf(queue, 'C99999105')).toEqual(
      [ALPHA, BETA].map((personKey) => ({
        personKey,
        candidateId: null,
        method: 'leadership_file_name',
        fileNumber: null,
        tokensMatched: 2,
        candidates: 2,
      })),
    );
    // Without the API, the API's committee is matched by its sponsor name.
    expect(itemsOf(queue, 'C99999102').map((item) => [item['personKey'], item['method']])).toEqual([
      [BETA, 'leadership_file_name'],
    ]);
    // No sponsor name, no Form 1: nothing is proposed.
    for (const committeeId of ['C99999103', 'C99999106', 'C99999109']) {
      expect(itemsOf(queue, committeeId)).toEqual([]);
    }
    expect(counts).toEqual({
      leadershipPacs: 9,
      linkedByCcl: 1,
      api: 0,
      form1: 0,
      name: 5,
      none: 3,
      ambiguous: 1,
    });
    expect(queue.every((item) => item.kind === 'leadership_sponsor' && item.cycle === 2026)).toBe(
      true,
    );
  });

  it('a reviewed links.yaml entry with link_kind leadership_pac writes a fec_committee row with designation D, method admin and reviewed_on its decided_on, and the proposal is not queued again', () => {
    const rows = sponsorLinks().rows.filter((row) => row.fec_committee_id === 'C99999107');
    expect(rows).toEqual([
      expect.objectContaining({
        person_key: BETA,
        cycle: 2026,
        filer_kind: 'fec_committee',
        fec_candidate_id: 'S6ZZ00002',
        fec_committee_type: 'Q',
        fec_designation: 'D',
        link_kind: 'leadership_pac',
        campaign_group: null,
        method: 'admin',
        reviewed_on: '2026-12-01',
      }),
    ]);
    expect(itemsOf(propose().queue, 'C99999107')).toEqual([]);
    // Without the entry the same committee is only proposed, and no row is written.
    const unreviewed = SPONSORS.links.filter((entry) => entry.fec_committee_id !== 'C99999107');
    expect(sponsorLinks(unreviewed).rows.some((row) => row.fec_committee_id === 'C99999107')).toBe(
      false,
    );
    expect(
      itemsOf(propose({}, unreviewed).queue, 'C99999107').map((item) => item['personKey']),
    ).toEqual([BETA]);
  });

  it('a no_link entry stops the proposal from being queued', () => {
    expect(itemsOf(propose().queue, 'C99999108')).toEqual([]);
    const without = SPONSORS.links.filter((entry) => entry.decision !== 'no_link');
    expect(
      itemsOf(propose({}, without).queue, 'C99999108').map((item) => item['personKey']),
    ).toEqual([ALPHA]);
    for (const links of [SPONSORS.links, without]) {
      expect(sponsorLinks(links).rows.some((row) => row.fec_committee_id === 'C99999108')).toBe(
        false,
      );
    }
  });

  it("every queue item's evidence holds ids, codes and counts only", () => {
    const queues = [
      propose().queue,
      propose({ apiSponsors: new Map([['C99999102', ['S6ZZ00002']]]) }).queue,
      propose({
        cm: cmMap([FORM1_PAC]),
        covered: [...sponsorCoveredPersons(SPONSORS.legislators, [], sponsorLinks().rows), GAMMA],
        form1Sponsors: new Map([
          [FORM1_COMMITTEE, { candidateId: FORM1_SPONSOR, fileNumber: FORM1_FILE }],
        ]),
      }).queue,
    ];
    const items = queues.flat();
    expect(new Set(items.map((item) => item.evidence['method']))).toEqual(
      new Set(['api', 'form1', 'leadership_file_name']),
    );
    for (const item of items) {
      expect(Object.keys(item.evidence).sort()).toEqual(
        ['candidateId', 'candidates', 'fileNumber', 'method', 'tokensMatched'].sort(),
      );
      for (const value of Object.values(item.evidence)) {
        expect(value === null || typeof value === 'number' || typeof value === 'string').toBe(true);
      }
    }
    // No sponsor name, nor any token of one, is serialised.
    const text = JSON.stringify(items);
    for (const token of ['FIXTURE', 'ALPHA', 'BETA', 'GAMMA', 'MISSION FIRST']) {
      expect(text).not.toContain(token);
    }
  });
});
