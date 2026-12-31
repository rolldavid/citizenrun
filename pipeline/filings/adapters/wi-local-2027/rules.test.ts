import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import type { ParseContext } from '../../types.ts';
import {
  WI_JOINT_COURT_CONSTITUENTS,
  WI_LOCAL_2027_SOURCE_ID,
  WI_SPRING_2027_CLOCKS,
  WI_SPRING_2027_ELECTION_DATE,
  classifyWiNoncandidacyReceipt,
  createWiLocal2027,
  evaluateWiConditionalExtension,
  evaluateWiJudicialEthicsRows,
  matchWiExactPosition,
  parseWiClerkDateStrict,
  parseWiCoordinateCandidateTable,
  parseWiLocal2027,
  type WiLocalCandidateRecord,
  type WiNoncandidacyReceipt,
} from './adapter.ts';

const EMPTY_PARSE: ParseContext = {
  state: 'WI',
  today: '2026-12-30',
  checkedAt: '2026-12-30T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('CR-51 Wisconsin local noncandidacy, candidate tracking, judicial ethics separation, and official clocks', () => {
  it('preserves both candidate filings and noncandidacy receipts, holds incumbent-only and office-unresolved rows, and isolates per-clerk failures', async () => {
    const ncTimely = classifyWiNoncandidacyReceipt({
      authorityKey: 'census:209855',
      officeSlug: 'wi-scott-town-board-supervisor-7',
      role: 'chair',
      incumbentName: 'Alex Rivera',
      date: '2026-10-12',
      dateType: 'filed',
      sourceUrl: 'https://www.townofscott.com/news-and-notices/notification-of-noncandidacy/',
    });
    expect(ncTimely.timing).toBe('timely_individual');
    expect(ncTimely.nonbinding).toBe(true);

    // Cassville explicit no-extension + Port Washington signed date unresolved + Mosinee same-day missing clock
    const ncCassville = classifyWiNoncandidacyReceipt({
      authorityKey: 'census:115065',
      officeSlug: 'wi-cassville-village-board-of-trustees',
      role: 'trustee',
      incumbentName: 'Jordan Patel',
      date: '2026-11-20',
      dateType: 'posted',
      explicitNoExtension: true,
      sourceUrl: 'https://cassville.org/news-and-notices/notice-of-noncandidacy/',
    });
    expect(ncCassville.timing).toBe('explicit_no_extension');

    const ncSigned = classifyWiNoncandidacyReceipt({
      authorityKey: 'census:177624',
      officeSlug: 'wi-port-washington-town-board-supervisor',
      role: 'supervisor',
      incumbentName: 'Morgan Chen',
      date: '2026-12-07',
      dateType: 'signed',
      sourceUrl:
        'https://townofportwashingtonwi.gov/news-and-notices/notification-of-non-candidacy-8/',
    });
    expect(ncSigned.timing).toBe('date_unresolved');

    const ncSameDay = classifyWiNoncandidacyReceipt({
      authorityKey: 'census:209805',
      officeSlug: 'wi-mosinee-city-common-council',
      role: 'alder',
      position: 'ward 3',
      incumbentName: 'Taylor Brooks',
      date: '2026-12-28',
      dateType: 'notice',
      sourceUrl: 'https://mosinee.example.invalid/noncandidacy',
    });
    expect(ncSameDay.timing).toBe('same_day_clock_missing');

    // Nonbinding reversal: a later declaration supersedes noncandidacy intent while retaining the EL-163 receipt.
    const ncReversed = classifyWiNoncandidacyReceipt({
      authorityKey: 'census:194215',
      officeSlug: 'wi-oregon-village-board-of-trustees',
      role: 'trustee',
      incumbentName: 'Casey Nguyen',
      date: '2026-12-21',
      dateType: 'filed',
      laterFilingDate: '2027-01-04',
      sourceUrl: 'https://www.oregonwi.gov/DocumentCenter/View/901/Candidate-Information',
    });
    expect(ncReversed.supersededByLaterFiling).toBe(true);
    expect(ncReversed.supersededOn).toBe('2027-01-04');

    const candidates: WiLocalCandidateRecord[] = [
      // Brown County Executive: approved ballot access
      {
        clerkKey: 'Brown County',
        officeSlug: 'wi-brown-county-executive',
        officeTitle: 'County Executive',
        position: null,
        candidateName: 'Riley Morales',
        electionDate: WI_SPRING_2027_ELECTION_DATE,
        registrationDate: '2026-12-28',
        declarationDate: '2026-11-16',
        nominationDate: '2026-12-28',
        validSignatures: 548,
        stage: 'ballot_access_approved',
        malformedDates: [],
        sourceUrl: 'https://www.browncountywi.gov/tracking.pdf',
      },
      // Suamico Judge: incumbent_only -> MUST NOT enter candidate filings
      {
        clerkKey: 'Brown County',
        officeSlug: 'municipal-judge-joint-suamico-area-joint',
        officeTitle: 'Municipal Judge',
        position: null,
        candidateName: 'Quinn Foster',
        electionDate: WI_SPRING_2027_ELECTION_DATE,
        registrationDate: null,
        declarationDate: null,
        nominationDate: null,
        validSignatures: null,
        stage: 'incumbent_only',
        malformedDates: [],
        sourceUrl: 'https://www.browncountywi.gov/tracking.pdf',
      },
      // Cleveland: declaration without office -> MUST stay held, never assigned from incumbency
      {
        clerkKey: 'Village of Cleveland',
        officeSlug: null,
        officeTitle: null,
        position: null,
        candidateName: 'Avery Collins',
        electionDate: WI_SPRING_2027_ELECTION_DATE,
        registrationDate: null,
        declarationDate: '2026-12-15',
        nominationDate: null,
        validSignatures: null,
        stage: 'office_unresolved_hold',
        malformedDates: [],
        sourceUrl: 'https://clevelandwi.gov/links/elections/',
      },
      // Eau Claire malformed registration date `1216/2026`
      {
        clerkKey: 'City of Eau Claire',
        officeSlug: 'wi-eau-claire-city-common-council',
        officeTitle: 'Alderperson',
        position: 'district 2',
        candidateName: 'Jamie Delgado',
        electionDate: WI_SPRING_2027_ELECTION_DATE,
        registrationDate: null,
        declarationDate: '2026-12-02',
        nominationDate: '2026-12-16',
        validSignatures: 34,
        stage: 'ballot_access_approved',
        malformedDates: ['1216/2026'],
        sourceUrl: 'https://eauclaire.example.invalid/candidates.pdf',
      },
    ];

    const adapter = createWiLocal2027([
      {
        clerkKey: 'Brown-and-EauClaire',
        sourceUrl: 'https://www.browncountywi.gov/tracking.pdf',
        collect: () =>
          Promise.resolve({
            candidates,
            noncandidacies: [
              ncTimely,
              ncCassville,
              ncSigned,
              ncSameDay,
              ncReversed,
            ] as WiNoncandidacyReceipt[],
          }),
      },
      {
        clerkKey: 'PausedClerk',
        sourceUrl: 'https://paused-clerk.example.invalid/list.pdf',
        collect: () => Promise.reject(new Error('clerk_http_503')),
      },
    ]);

    const bucket = createMemoryBucket();
    const run = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date(EMPTY_PARSE.checkedAt),
    });
    const snap = await adapter.fetch({ run, parse: EMPTY_PARSE, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected snapshot bytes');

    const parsed = parseWiLocal2027(raw);
    expect(adapter.id).toBe(WI_LOCAL_2027_SOURCE_ID);
    expect(parsed.errors).toBe(0);
    // 2 valid resolved candidates (Brown Exec + Eau Claire D2); incumbent_only and office_unresolved held separately!
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.incumbentOnlyMarks).toHaveLength(1);
    expect(parsed.heldOfficeUnresolved).toHaveLength(1);
    expect(parsed.malformedDateRecords).toHaveLength(1);
    expect(parsed.noncandidacies).toHaveLength(5);
    expect(parsed.clerkFailures).toEqual([{ clerkKey: 'PausedClerk', reason: 'clerk_http_503' }]);
    expectNoPersonalData(parsed.rows);
  });

  it('reconstructs Neenah x/y table (3, 4, 3 by district; 5 with papers), flags malformed dates, and enforces exact position matching', () => {
    expect(matchWiExactPosition('district 1', 'district 1')).toBe(true);
    expect(matchWiExactPosition('district 1', 'district 10')).toBe(false);
    expect(matchWiExactPosition('district 1', null)).toBe(false);
    expect(parseWiClerkDateStrict('1216/2026')).toEqual({ iso: null, malformed: true });
    expect(parseWiClerkDateStrict('12/16/2026')).toEqual({ iso: '2026-12-16', malformed: false });

    // Synthetic Neenah coordinate table: 3 in District 1, 4 in District 2 (3 with papers), 3 in District 3 (2 with papers).
    const rowsData: readonly {
      district: string;
      name: string;
      reg: string;
      nom: string;
      dec: string;
    }[] = [
      {
        district: 'District 1',
        name: 'Alex Rivera',
        reg: '12/01/2026',
        nom: '',
        dec: '12/01/2026',
      },
      {
        district: 'District 1',
        name: 'Jordan Patel',
        reg: '12/04/2026',
        nom: '',
        dec: '12/04/2026',
      },
      {
        district: 'District 1',
        name: 'Morgan Chen',
        reg: '12/10/2026',
        nom: '',
        dec: '12/10/2026',
      },
      {
        district: 'District 2',
        name: 'Taylor Brooks',
        reg: '12/09/2026',
        nom: '',
        dec: '12/09/2026',
      },
      {
        district: 'District 2',
        name: 'Casey Nguyen',
        reg: '12/03/2026',
        nom: '12/16/2026',
        dec: '12/03/2026',
      },
      {
        district: 'District 2',
        name: 'Riley Morales',
        reg: '12/11/2026',
        nom: '12/11/2026',
        dec: '12/11/2026',
      },
      {
        district: 'District 2',
        name: 'Quinn Foster',
        reg: '12/23/2026',
        nom: '12/23/2026',
        dec: '12/23/2026',
      },
      {
        district: 'District 3',
        name: 'Avery Collins',
        reg: '12/01/2026',
        nom: '12/04/2026',
        dec: '12/01/2026',
      },
      {
        district: 'District 3',
        name: 'Jamie Delgado',
        reg: '12/02/2026',
        nom: '12/15/2026',
        dec: '12/02/2026',
      },
      {
        district: 'District 3',
        name: 'Devon Hayes',
        reg: '12/23/2026',
        nom: '',
        dec: '12/23/2026',
      },
    ];

    const tokens = [];
    let y = 100;
    let lastDist = '';
    for (const r of rowsData) {
      if (r.district !== lastDist) {
        tokens.push({ text: r.district, x: 20, y, page: 1 });
        y += 20;
        lastDist = r.district;
      }
      tokens.push({ text: r.name, x: 20, y, page: 1 });
      tokens.push({ text: r.reg, x: 531, y, page: 1 });
      if (r.nom !== '') tokens.push({ text: r.nom, x: 615, y, page: 1 });
      tokens.push({ text: r.dec, x: 703, y, page: 1 });
      y += 20;
    }
    // Add blank pages 2-4 (must contribute zero rows)
    tokens.push({ text: '   ', x: 20, y: 50, page: 2 });

    const table = parseWiCoordinateCandidateTable({
      tokens,
      clerkKey: 'City of Neenah',
      officeSlug: 'wi-neenah-city-common-council',
      sourceUrl:
        'https://www.ci.neenah.wi.us/wp-content/uploads/2026/12/2027-Candidate-Listing.pdf',
    });

    expect(table.silentSubsetLossWarning).toBe(false);
    expect(table.candidates).toHaveLength(10);
    expect(table.countsByPosition).toEqual({
      'district 1': 3,
      'district 2': 4,
      'district 3': 3,
    });
    expect(table.candidates.filter((c) => c.stage === 'declared_with_papers')).toHaveLength(5);
    expect(table.candidates.filter((c) => c.stage === 'declared')).toHaveLength(5);
  });

  it('keeps judicial ethics (SEI) separate: excludes reserve judge, preserves 6 double-incumbent pairs, routes proposed Somers joint seat, and enforces separate clocks', () => {
    // Joint court constituent checks: Somers (1 seat, 2 members), Eastern Columbia (14 incl Columbus city), Suamico (3 incl Little Suamico town in Oconto).
    const somers = WI_JOINT_COURT_CONSTITUENTS.find(
      (c) => c.courtTemplate === 'proposed-municipal-judge-joint-somers',
    );
    expect(somers?.seatCount).toBe(1);
    expect(somers?.members.map((m) => m.censusKey)).toEqual(['census:244848', 'census:205696']);

    const eColumbia = WI_JOINT_COURT_CONSTITUENTS.find(
      (c) => c.courtTemplate === 'municipal-judge-joint-eastern-columbia-county-joint',
    );
    expect(eColumbia?.members).toHaveLength(14);
    expect(
      eColumbia?.members.some((m) => m.censusKey === 'census:177104' && m.name === 'Columbus city'),
    ).toBe(true);

    const suamico = WI_JOINT_COURT_CONSTITUENTS.find(
      (c) => c.courtTemplate === 'municipal-judge-joint-suamico-area-joint',
    );
    expect(
      suamico?.members.some(
        (m) => m.name === 'Little Suamico town' && m.county === 'Oconto County',
      ),
    ).toBe(true);

    // SEI workbook evaluation: 1 reserve excluded, 6 double-incumbent pairs preserved as conflicts,
    // Somers challenger routed to proposed Somers joint template without seating as incumbent.
    const seiEval = evaluateWiJudicialEthicsRows([
      {
        filerName: 'Reserve, Judge',
        status: 'I',
        seiDate: null,
        postDescription: 'Municipal Court Reserve Judge',
        workbookHeadingYear: 2027,
      },
      // 6 double-incumbent conflict courts (synthetic names)
      ...[
        'City of Verona',
        'Town of Burlington',
        'City of Tomah',
        'Portage and Endeavor Joint Court',
        'Merrill and Tomahawk Joint Court',
        'Hidden Valleys Joint Court',
      ].flatMap((court, idx) => [
        {
          filerName: `IncumbentA${String(idx)}, Alex`,
          status: 'I' as const,
          seiDate: '2026-12-15',
          postDescription: court,
          workbookHeadingYear: 2027,
        },
        {
          filerName: `IncumbentB${String(idx)}, Jordan`,
          status: 'I' as const,
          seiDate: null,
          postDescription: court,
          workbookHeadingYear: 2027,
        },
      ]),
      // Somers challenger with Dec 18 SEI and no paired incumbent in workbook
      {
        filerName: 'Brooks, Taylor',
        status: 'C',
        seiDate: '2026-12-18',
        postDescription: 'Kenosha County (Village and Town of Somers)',
        workbookHeadingYear: 2027,
      },
      // Singleton Ashwaubenon incumbent
      {
        filerName: 'Chen, Morgan',
        status: 'I',
        seiDate: null,
        postDescription: 'Village of Ashwaubenon',
        workbookHeadingYear: 2027,
      },
    ]);

    expect(seiEval.excludedReserveCount).toBe(1);
    expect(seiEval.doubleIncumbentConflicts).toHaveLength(6);
    expect(seiEval.challengers).toEqual([
      {
        courtKey: 'proposed-municipal-judge-joint-somers',
        filerName: 'Brooks, Taylor',
        seiDate: '2026-12-18',
        provesBallotAccess: false,
        seatedAsIncumbent: false,
      },
    ]);
    expect(seiEval.singletonIncumbents).toHaveLength(1);
    expect(seiEval.april2027InferredFromHeadingAlone).toBe(false);

    // Official clocks: 15 assigned clocks (CK01-CK04, CK11-CK21); Ethics SEI is 16:30 vs clerk 17:00.
    expect(WI_SPRING_2027_CLOCKS).toHaveLength(15);
    expect(WI_SPRING_2027_CLOCKS.find((c) => c.id === 'CK03')?.whenLocal).toBe('2027-01-08T16:30');
    expect(WI_SPRING_2027_CLOCKS.find((c) => c.id === 'CK04')?.whenLocal).toBe('2027-01-08T17:00');
    expect(WI_SPRING_2027_CLOCKS.find((c) => c.id === 'CK21')?.whenLocal).toBe('2027-12-01');

    // Conditional 72-hour extension guard
    expect(
      evaluateWiConditionalExtension({
        officeSlug: 'wi-cassville-village-board-of-trustees',
        track: 'nomination_papers',
        clerkConfirmedFailureOfBothNoncandidacyAndPapers: true,
        explicitNoExtensionPrinted: true,
      }).extensionApplies,
    ).toBe(false);

    expect(
      evaluateWiConditionalExtension({
        officeSlug: 'wi-example-town-chair',
        track: 'caucus',
        clerkConfirmedFailureOfBothNoncandidacyAndPapers: true,
      }).extensionApplies,
    ).toBe(false);

    expect(
      evaluateWiConditionalExtension({
        officeSlug: 'wi-example-village-trustee',
        track: 'nomination_papers',
        clerkConfirmedFailureOfBothNoncandidacyAndPapers: true,
      }),
    ).toMatchObject({
      extensionApplies: true,
      deadlineLocal: '2027-01-08T17:00',
      appliesToIncumbent: false,
      appliesToOtherEligibleCandidates: true,
    });
  });
});
