import { describe, expect, it } from 'vitest';
import {
  ALLOWED_AR_OPEN_HOSTS,
  AR_CAMPAIGN_ACCOUNTS_URL,
  AR_FAULKNER_CANDIDATES_PDF_URL,
  AR_OPEN_COUNTY_FILINGS,
  AR_OPEN_MUNICIPAL_FILINGS,
  BLOCKED_AR_SUBSCRIBER_HOSTS,
  arOpenFilingTitle,
  arSeatMatchesBallot,
  buildArSeatDescriptor,
  corroborateArCampaignAccounts,
  deriveArUnopposedWinners,
  evaluateArGeneralRunoff,
  isAllowedArOpenUrl,
  parseArCampaignAccountsPayload,
  parseArFaulknerCandidatesText,
  parseArOpenListText,
  preserveLastGoodArRows,
  readArOpenFilingPage,
  summarizeVerifiedVacancyCoverage,
} from './ar-open-filings.ts';
import type { CertifiedArBallotContest } from './ar-open-filings.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';
import type { RunContext } from '../../lib/runner.ts';

const SAMPLE_BALLOT: readonly CertifiedArBallotContest[] = [
  {
    contestName: 'City of Jonesboro Alderman Ward 2 Position 1',
    counties: ['Craighead'],
  },
  {
    contestName: 'Craighead County Justice of the Peace District 3',
    counties: ['Craighead'],
  },
  {
    contestName: 'City of Benton Mayor',
    counties: ['Saline'],
  },
  {
    contestName: 'Cross County Circuit Clerk',
    counties: ['Cross'],
  },
];

describe('ar-open-filings host safety and canonical seat matching', () => {
  it('blocks subscriber-only hosts and allows verified open hosts', () => {
    for (const host of BLOCKED_AR_SUBSCRIBER_HOSTS) {
      expect(isAllowedArOpenUrl(`https://${host}/candidates`)).toBe(false);
    }
    for (const host of ALLOWED_AR_OPEN_HOSTS) {
      expect(isAllowedArOpenUrl(`https://${host}/article`)).toBe(true);
    }
    expect(isAllowedArOpenUrl('https://unknown-paywall.example/list')).toBe(false);
  });

  it('matches seats by canonical county, place, office kind, and numbers rather than raw text', () => {
    const contestedAlderman = buildArSeatDescriptor({
      county: 'Craighead County',
      place: 'Jonesboro',
      rawOffice: 'Alderman 2 1',
    });
    const unopposedAlderman = buildArSeatDescriptor({
      county: 'Craighead County',
      place: 'Jonesboro',
      rawOffice: 'Alderman 2 2',
    });
    const contestedJp = buildArSeatDescriptor({
      county: 'Craighead',
      place: 'county',
      rawOffice: 'JP Dist. Three',
    });
    const unopposedJp = buildArSeatDescriptor({
      county: 'Craighead',
      place: 'county',
      rawOffice: 'Justice of the Peace District 4',
    });

    expect(contestedAlderman).not.toBeNull();
    expect(unopposedAlderman).not.toBeNull();
    expect(contestedJp).not.toBeNull();
    expect(unopposedJp).not.toBeNull();
    if (!contestedAlderman || !unopposedAlderman || !contestedJp || !unopposedJp) return;

    expect(arSeatMatchesBallot(contestedAlderman, SAMPLE_BALLOT)).toBe(true);
    expect(arSeatMatchesBallot(unopposedAlderman, SAMPLE_BALLOT)).toBe(false);
    expect(arSeatMatchesBallot(contestedJp, SAMPLE_BALLOT)).toBe(true);
    expect(arSeatMatchesBallot(unopposedJp, SAMPLE_BALLOT)).toBe(false);
  });

  it('separates township constables by township name so distinct townships do not collide', () => {
    const north = buildArSeatDescriptor({
      county: 'Hempstead County',
      place: 'county',
      rawOffice: 'Constable - DeRoane Township',
    });
    const south = buildArSeatDescriptor({
      county: 'Hempstead County',
      place: 'county',
      rawOffice: 'Constable - Ozan Township',
    });
    expect(north?.canonicalKey).not.toBe(south?.canonicalKey);
  });
});

describe('ar-open-filings parsers and unopposed derivation guards', () => {
  it('parses municipal table lists, subtracts contested ballot seats, skips mayors, and honors term-start hold', () => {
    const tableText = [
      'Alice Carter Jonesboro Alderman 2 1',
      'Robert Hayes Jonesboro Alderman 2 2',
      'Maria Gomez Jonesboro Mayor',
      'Daniel Brooks Brookland Recorder/Treasurer',
    ].join('\n');

    const parsed = parseArOpenListText('table', tableText, { defaultCounty: 'Craighead' });
    expect(parsed.rows).toHaveLength(4);

    // Before 2027-01-01 term start: winners must be held in pendingTermStartRows, not activeRows.
    const held = deriveArUnopposedWinners({
      directory: AR_OPEN_MUNICIPAL_FILINGS.key,
      sourceUrl: AR_OPEN_MUNICIPAL_FILINGS.url,
      readOn: '2026-12-25',
      pageKind: 'table',
      electionDate: '2026-11-03',
      snapshotDate: '2026-08-10',
      finalDeadlineDate: '2026-08-05',
      termStartDate: '2027-01-01',
      today: '2026-12-25',
      parsedRows: parsed.rows,
      ballotContests: SAMPLE_BALLOT,
    });
    expect(held.activeRows).toHaveLength(0);
    expect(
      held.pendingTermStartRows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full]),
    ).toEqual([
      ['Jonesboro', 'City Council', 'Ward 2 Position 2', 'Robert Hayes'],
      ['Brookland', 'Recorder-Treasurer', null, 'Daniel Brooks'],
    ]);
    // Mayor rejected as on-ballot, Jonesboro Alderman 2 1 rejected as present on certified ballot.
    expect(held.rejected.map((r) => r.reason)).toEqual([
      'policy_blocked_on_ballot',
      'present_in_contested_ballot',
    ]);

    // On 2027-01-01: winners become active.
    const active = deriveArUnopposedWinners({
      directory: AR_OPEN_MUNICIPAL_FILINGS.key,
      sourceUrl: AR_OPEN_MUNICIPAL_FILINGS.url,
      readOn: '2027-01-01',
      pageKind: 'table',
      electionDate: '2026-11-03',
      snapshotDate: '2026-08-10',
      finalDeadlineDate: '2026-08-05',
      termStartDate: '2027-01-01',
      today: '2027-01-01',
      parsedRows: parsed.rows,
      ballotContests: SAMPLE_BALLOT,
    });
    expect(active.activeRows).toHaveLength(2);
    expect(active.pendingTermStartRows).toHaveLength(0);
  });

  it('parses WREG TV guides for county officers and JPs while skipping circuit clerks', () => {
    const tvText = [
      'TENNESSEE',
      'SHELBY COUNTY MAYOR',
      '* Ignored Person (D)',
      'ARKANSAS',
      'CROSS COUNTY CORONER',
      '* Samuel Vance (R)',
      'CROSS COUNTY CIRCUIT CLERK',
      '* Rhonda Miller (R)',
      'CROSS COUNTY JUSTICE OF THE PEACE DISTRICT 2',
      '* Evelyn Turner (R)',
    ].join('\n');

    const parsed = parseArOpenListText('tv', tvText);
    const derived = deriveArUnopposedWinners({
      directory: AR_OPEN_COUNTY_FILINGS.key,
      sourceUrl: AR_OPEN_COUNTY_FILINGS.url,
      readOn: '2027-01-02',
      pageKind: 'tv',
      electionDate: '2026-11-03',
      snapshotDate: '2026-10-14',
      finalDeadlineDate: '2026-08-05',
      termStartDate: '2027-01-01',
      today: '2027-01-02',
      parsedRows: parsed.rows,
      ballotContests: SAMPLE_BALLOT,
    });

    expect(
      derived.activeRows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full]),
    ).toEqual([
      ['Cross County', 'Coroner', null, 'Samuel Vance'],
      ['Cross County', 'Justice of the Peace', 'District 2', 'Evelyn Turner'],
    ]);
    expect(derived.rejected.some((r) => r.officeTitle === 'CIRCUIT CLERK')).toBe(true);
  });

  it('parses southeast election guide for constables, JPs, empty seats, and holds multi-filer withdrawals', () => {
    const guideText = [
      'Arkansas County',
      'County offices',
      'Constables',
      'Bayou Meto Township',
      'Thomas Reed (R)',
      'Surveyor',
      'No candidate filed',
      'Municipal elections',
      'Flippin',
      'Alderman Ward 1 Position 1',
      'Laura Jenkins (NP)',
      'Mark Dawson (NP)',
    ].join('\n');

    const parsed = parseArOpenListText('guide', guideText);
    const derived = deriveArUnopposedWinners({
      directory: AR_OPEN_COUNTY_FILINGS.key,
      sourceUrl: 'https://www.deltaplexnews.com/local-news/early-voting-now-open/',
      readOn: '2027-01-02',
      pageKind: 'guide',
      electionDate: '2026-11-03',
      snapshotDate: '2026-10-15',
      finalDeadlineDate: '2026-08-05',
      termStartDate: '2027-01-01',
      today: '2027-01-02',
      parsedRows: parsed.rows,
      ballotContests: [],
    });

    // Constable elected off-ballot; Surveyor emits explicit VacancySignal; Flippin 2-filer seat held!
    expect(derived.activeRows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Constable', 'Bayou Meto Township', 'Thomas Reed'],
    ]);
    expect(derived.vacancies).toHaveLength(1);
    expect(derived.vacancies[0]).toMatchObject({
      jurisdiction: 'Arkansas County',
      officeTitle: 'Surveyor',
      reason: 'no_qualified_candidates',
      unfilledSeats: 1,
    });
    expect(derived.rejected).toContainEqual(
      expect.objectContaining({ reason: 'contested_exceeds_magnitude' }),
    );
  });

  it('holds early filing lists needing a second proof without emitting winners', () => {
    const cityText = 'Benton, City Council, 3/2, Incumbent, Sarah Collins, 8/4/26';
    const parsed = parseArOpenListText('city', cityText, { defaultCounty: 'Saline' });
    const derived = deriveArUnopposedWinners({
      directory: AR_OPEN_MUNICIPAL_FILINGS.key,
      sourceUrl: 'https://www.mysaline.com/filings/',
      readOn: '2027-01-02',
      pageKind: 'city',
      electionDate: '2026-11-03',
      snapshotDate: '2026-08-04',
      finalDeadlineDate: '2026-08-05',
      termStartDate: '2027-01-01',
      today: '2027-01-02',
      needsSecondProof: true,
      parsedRows: parsed.rows,
      ballotContests: [],
    });
    expect(derived.activeRows).toHaveLength(0);
    expect(derived.pendingTermStartRows).toHaveLength(0);
    expect(derived.rejected[0]?.reason).toBe('pre_deadline_snapshot');
  });

  it('strips home addresses, phone numbers, and emails on read and never emits PII', () => {
    const piiGuide = [
      'Columbia County',
      'Municipal elections',
      'Magnolia',
      'Alderman Ward 1 Position 1',
      'James Parker, 412 Oak Street, Magnolia, AR 71753, (870) 555-0192, jparker@example.com (NP)',
      'Alderman Ward 1 Position 2',
      '1200 Pine Ave (NP)',
    ].join('\n');

    const parsed = parseArOpenListText('guide', piiGuide);
    expect(parsed.strippedPiiCount).toBeGreaterThan(0);
    const derived = deriveArUnopposedWinners({
      directory: AR_OPEN_MUNICIPAL_FILINGS.key,
      sourceUrl: 'https://www.magnoliareporter.com/filings/',
      readOn: '2027-01-02',
      pageKind: 'guide',
      electionDate: '2026-11-03',
      snapshotDate: '2026-08-10',
      finalDeadlineDate: '2026-08-05',
      termStartDate: '2027-01-01',
      today: '2027-01-02',
      parsedRows: parsed.rows,
      ballotContests: [],
    });

    expect(derived.activeRows).toHaveLength(1);
    const serialized = JSON.stringify(derived.activeRows);
    expect(serialized).not.toMatch(/412\s+Oak|71753|555-0192|jparker@example\.com|1200\s+Pine/i);
    expect(derived.activeRows[0]?.holder?.full).toBe('James Parker');
  });

  it('enforces Arkansas December runoff thresholds so plurality leaders are not seated early', () => {
    // 46% vs 32% vs 22%: fails strict majority rule -> runoff required
    expect(
      evaluateArGeneralRunoff(
        [
          { name: 'Candidate A', votes: 460 },
          { name: 'Candidate B', votes: 320 },
          { name: 'Candidate C', votes: 220 },
        ],
        'majority',
      ),
    ).toMatchObject({ status: 'runoff_required', topTwo: ['Candidate A', 'Candidate B'] });

    // 44% vs 22% vs 20% vs 14%: meets municipal 40% + 20-point lead rule -> decided
    expect(
      evaluateArGeneralRunoff(
        [
          { name: 'Candidate A', votes: 440 },
          { name: 'Candidate B', votes: 220 },
          { name: 'Candidate C', votes: 200 },
          { name: 'Candidate D', votes: 140 },
        ],
        'municipal_40_20',
      ),
    ).toMatchObject({ status: 'decided', winner: 'Candidate A' });

    // 42% vs 25% vs 33%: 42% but only 9-point lead -> runoff required even under municipal_40_20
    expect(
      evaluateArGeneralRunoff(
        [
          { name: 'Candidate A', votes: 420 },
          { name: 'Candidate B', votes: 330 },
          { name: 'Candidate C', votes: 250 },
        ],
        'municipal_40_20',
      ),
    ).toMatchObject({ status: 'runoff_required', topTwo: ['Candidate A', 'Candidate B'] });
  });

  it('refuses paywalled hosts without fetching and preserves last-good rows on failure', async () => {
    let fetched = false;
    const ctx = {
      today: '2027-01-02',
      fetcher: {
        fetch: () => {
          fetched = true;
          throw new Error('should not fetch blocked host');
        },
      },
    } as unknown as RunContext;

    const result = await readArOpenFilingPage(ctx, {
      directory: AR_OPEN_MUNICIPAL_FILINGS.key,
      url: 'https://www.jonesborosun.com/search/?f=json&q=candidates',
      pageKind: 'table',
      defaultCounty: 'Craighead',
      electionDate: '2026-11-03',
      snapshotDate: '2026-08-10',
      finalDeadlineDate: '2026-08-05',
      termStartDate: '2027-01-01',
      ballotContests: [],
    });

    expect(fetched).toBe(false);
    expect(result.kind).toBe('terms_refused');

    const lastGood = [
      directoryRow({
        directory: AR_OPEN_MUNICIPAL_FILINGS.key,
        unit: { state: 'AR', name: 'Brookland', kind: 'municipality', county: 'Craighead County' },
        officeTitle: 'Recorder-Treasurer',
        holder: holderName('Daniel Brooks'),
        sourceUrl: AR_OPEN_MUNICIPAL_FILINGS.url,
        quote: 'Brookland Recorder-Treasurer | Daniel Brooks',
        readOn: '2027-01-01',
      }),
    ];
    expect(preserveLastGoodArRows(lastGood, result)).toEqual(lastGood);
  });

  it('maps Arkansas open-filing rows to exact template titles', () => {
    expect(arOpenFilingTitle('Craighead County', 'Justice of the Peace', 'District 4')).toBe(
      'Craighead County Justice of the Peace, District 4',
    );
    expect(arOpenFilingTitle('Hempstead County', 'Constable', 'Ozan Township')).toBe(
      'Hempstead County Constable',
    );
    expect(arOpenFilingTitle('Cross County', 'County Judge', null)).toBe('Cross County Judge');
    expect(arOpenFilingTitle('Brookland', 'Recorder-Treasurer', null)).toBe(
      'Brookland Recorder-Treasurer',
    );
  });
});

describe('Arkansas campaign accounts as second proof (never standalone)', () => {
  it('parses real Ethics Disclosures API shape, strips honorifics/stray suffixes, flags wardless councils, and requires second proof', () => {
    expect(isAllowedArOpenUrl(AR_CAMPAIGN_ACCOUNTS_URL)).toBe(true);

    const payload = {
      data: {
        items: [
          {
            filerName: 'Carter, Boone County Treasurer. Sandy F., Ms.',
            firstName: 'Sandy',
            lastName: 'Carter',
            suffix: 'Ms.',
            office: 'County Treasurer',
            officeDistrictName: null,
            jurisdictionName: 'Boone',
            politicalParty: 'Republican Party',
            filerStatus: 'Active',
            filingYear: '2026',
            totalRaised: 1200,
          },
          {
            filerName: 'Tinsley, Sam',
            firstName: 'Sam',
            lastName: 'Tinsley',
            suffix: null,
            office: 'Justice of the Peace',
            officeDistrictName: '6',
            jurisdictionName: 'Boone',
            politicalParty: 'Republican Party',
            filerStatus: 'Active',
            filingYear: '2026',
          },
          {
            filerName: 'Miller, John',
            firstName: 'John',
            lastName: 'Miller',
            suffix: 'Decatur ar',
            office: 'County Assessor',
            officeDistrictName: null,
            jurisdictionName: 'Benton',
            politicalParty: 'Republican Party',
            filerStatus: 'Active',
            filingYear: '2026',
          },
          {
            filerName: 'Sanderson, Patricia',
            firstName: 'Patricia ',
            lastName: 'Sanderson',
            suffix: null,
            office: 'City Council Member',
            officeDistrictName: null,
            jurisdictionName: 'London',
            politicalParty: 'Non-Partisan',
            filerStatus: 'Active',
            filingYear: '2026',
          },
          {
            filerName: 'Withdrew, Carl',
            firstName: 'Carl',
            lastName: 'Withdrew',
            suffix: null,
            office: 'County Coroner',
            officeDistrictName: null,
            jurisdictionName: 'Boone',
            politicalParty: 'Republican Party',
            filerStatus: 'Terminated',
            filingYear: '2026',
          },
        ],
      },
    };

    const parsed = parseArCampaignAccountsPayload(payload, { filingYear: '2026' });
    expect(parsed.totalRows).toBe(5);
    expect(parsed.yearRows).toBe(5);
    expect(parsed.skippedTerminated).toBe(1);
    expect(parsed.wardlessCouncilCount).toBe(1);
    expect(parsed.records.map((r) => r.candidateName)).toEqual([
      'Sandy Carter',
      'Sam Tinsley',
      'John Miller',
      'Patricia Sanderson',
    ]);
    const councilRec = parsed.records.find((r) => r.candidateName === 'Patricia Sanderson');
    expect(councilRec?.noWardSeat).toBe(true);
    expect(councilRec?.seat).toBeNull();

    // Without a second source, 0 accounts are corroborated — all sit strictly as signals!
    const noProof = corroborateArCampaignAccounts({
      accounts: parsed.records,
      secondProofRows: [],
      ballotContests: [],
    });
    expect(noProof.corroborated).toHaveLength(0);
    expect(noProof.uncorroboratedSignals).toHaveLength(3);

    // With an agreeing second proof for Boone County Treasurer, ONLY Sandy Carter is corroborated.
    const treasurerSeat = buildArSeatDescriptor({
      county: 'Boone',
      place: 'county',
      rawOffice: 'County Treasurer',
    });
    expect(treasurerSeat).not.toBeNull();
    if (treasurerSeat === null) return;
    const withProof = corroborateArCampaignAccounts({
      accounts: parsed.records,
      secondProofRows: [
        {
          seat: treasurerSeat,
          candidateName: 'Sandy Carter',
          sourceUrl: 'https://www.arcounties.org/counties/boone/',
          sourceLabel: 'county-page',
        },
      ],
      ballotContests: [],
    });
    expect(withProof.corroborated).toHaveLength(1);
    expect(withProof.corroborated[0]?.account.candidateName).toBe('Sandy Carter');
    expect(withProof.uncorroboratedSignals).toHaveLength(2);

    // Early open-filing list (`needsSecondProof: true`) promotes ONLY the seat corroborated by
    // the campaign account list and keeps the uncorroborated seat held!
    const earlyGuideText = [
      'Boone County',
      'County offices',
      'Treasurer',
      'Sandy Carter (R)',
      'Sheriff',
      'Uncorroborated Candidate (R)',
    ].join('\n');
    const earlyRows = parseArOpenListText('guide', earlyGuideText).rows;
    const derived = deriveArUnopposedWinners({
      directory: AR_OPEN_MUNICIPAL_FILINGS.key,
      sourceUrl: 'https://www.deltaplexnews.com/2026-election-guide/',
      readOn: '2027-01-05',
      pageKind: 'guide',
      electionDate: '2026-11-03',
      snapshotDate: '2026-10-15',
      finalDeadlineDate: '2026-08-05',
      termStartDate: '2027-01-01',
      today: '2027-01-05',
      needsSecondProof: true,
      campaignAccountSecondProof: parsed.records,
      parsedRows: earlyRows,
      ballotContests: [],
    });
    expect(derived.activeRows).toHaveLength(1);
    const firstActive = derived.activeRows[0];
    expect(firstActive?.holder?.full).toBe('Sandy Carter');
    if (firstActive !== undefined) {
      expect(rowCarriesContact(firstActive)).toBe(false);
    }
    expect(
      derived.rejected.some(
        (r) => r.officeTitle === 'Sheriff' && r.reason === 'pre_deadline_snapshot',
      ),
    ).toBe(true);
  });

  it('parses Faulkner County two-column Candidates.pdf with continuation lines, VACANT council seats, and single Recorder/Treasurer', () => {
    expect(isAllowedArOpenUrl(AR_FAULKNER_CANDIDATES_PDF_URL)).toBe(true);

    const samplePdfText = [
      'FAULKNER COUNTY CANDIDATE LIST',
      'CITY OF VILONIA',
      'Mayor                         Avery Hollow',
      'Recorder/Treasurer            Jordan Brook',
      'Ward 1, Pos. 1                Casey Vale',
      '                              Morgan Pine',
      'Ward 1, Pos. 2                VACANT',
      'Ward 2, Pos. 1                VACANT',
      'TOWN OF WOOSTER',
      'Recorder/Treasurer            Taylor Reed',
      'City Council Pos. 1           NO CANDIDATE',
    ].join('\n');

    const parsed = parseArFaulknerCandidatesText(samplePdfText, { snapshotDate: '2026-09-15' });
    expect(parsed.vacantSeats).toHaveLength(3);
    expect(parsed.vacantSeats.every((r) => r.candidateName === null)).toBe(true);
    expect(parsed.vacantSeats[0]?.status).toContain('No Candidate Filed');

    // Continuation line attaches second candidate to Ward 1 Pos. 1 without duplicating office label.
    const w1p1 = parsed.rows.filter(
      (r) => r.place === 'Vilonia' && r.seat.canonicalKey === 'faulkner|vilonia|council|1-1',
    );
    expect(w1p1.map((r) => r.candidateName)).toEqual(['Casey Vale', 'Morgan Pine']);

    // Recorder/Treasurer stays a single combined post, never split into clerk + treasurer.
    const recTreas = parsed.rows.filter((r) => r.seat.officeKind === 'recorder_treasurer');
    expect(recTreas).toHaveLength(2);
    expect(recTreas.map((r) => r.candidateName)).toEqual(['Jordan Brook', 'Taylor Reed']);

    const cov = summarizeVerifiedVacancyCoverage({
      totalSeats: 1000,
      namedSeats: 700,
      verifiedVacantSeats: 150,
    });
    expect(cov.namedPct).toBe(70);
    expect(cov.answeredWithVacantPct).toBe(85);
  });
});
