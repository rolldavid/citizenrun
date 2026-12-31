import { describe, expect, it } from 'vitest';
import {
  AL_COUNTY_FIPS,
  applyAlCertificationTimeline,
  canonicalizeAlControlledTitle,
  classifyAlContestFamily,
  extractAlSampleBallotContests,
  isAlInternalPartyContest,
  parseAlCountyPartySlateHtml,
  partitionAlCertificationAttachments,
  reconcileAlLocalCandidateChain,
  reconcileAlReturnsWithSampleBallots,
  resolveAlCountyFromFilename,
} from './al.ts';
import type { AlPdfTextItem, AlReturnRow, AlSampleBallotObservation } from './al.ts';

describe('CR-49: Alabama local qualifications, sample ballot matching, and revised certificates', () => {
  it('covers all 67 Alabama counties and resolves underscore/hyphen/St. Clair filenames without relying on archive order', () => {
    expect(Object.keys(AL_COUNTY_FIPS)).toHaveLength(67);
    expect(resolveAlCountyFromFilename('2026_GENERAL_ELECTION-ST._CLAIR.xlsx')).toEqual({
      countyFips: '01115',
      countyKey: 'stclair',
    });
    expect(resolveAlCountyFromFilename('2026_General_St_Clair_Sample.pdf')).toEqual({
      countyFips: '01115',
      countyKey: 'stclair',
    });
    expect(resolveAlCountyFromFilename('2026-General-Shelby.xls')).toEqual({
      countyFips: '01117',
      countyKey: 'shelby',
    });
    expect(resolveAlCountyFromFilename('2026-General-DeKalb.xlsx')).toEqual({
      countyFips: '01049',
      countyKey: 'dekalb',
    });
  });

  it('parses local county party qualifying lists and reused-URL nominee pages using visible headings, with zero holder or finance credit', () => {
    const limestoneHtml = `
      <article>
        <h1 class="entry-title">Limestone County GOP Qualified Candidates 2026</h1>
        <div class="entry-content">
          <h6>Sheriff</h6>
          <ul><li>Devon Carter</li></ul>
          <h6>County Commission District 3</h6>
          <ul><li>Jamie Park</li></ul>
          <h6>County Republican Executive Committee Member</h6>
          <ul><li>Samira Patel</li></ul>
        </div>
      </article>
    `;
    const limestone = parseAlCountyPartySlateHtml(limestoneHtml, {
      countyFips: '01083',
      party: 'REP',
      sourceUrl: 'https://example-gop.org/2026/02/02/limestone-qualified/',
      articleDate: '2026-02-02',
    });
    expect(limestone).toHaveLength(3);
    expect(limestone[0]).toMatchObject({
      year: 2026,
      stage: 'qualified',
      printedContest: 'Sheriff',
      candidateLabel: 'Devon Carter',
      contestFamily: 'civic',
      qualificationDate: '2026-02-02',
      incumbentCredit: false,
      financeCoverage: false,
    });
    expect(limestone[2]?.contestFamily).toBe('internal_party_local_committee');

    // Reused 2024 URL carrying a 2026 nominees visible heading: takes 2026 & nominees, null qualification date
    const mobileReusedUrlHtml = `
      <main>
        <h1>2026 Nominees</h1>
        <h4>District Judge Place 3</h4>
        <ul><li>Taylor Brooks</li></ul>
      </main>
    `;
    const mobile = parseAlCountyPartySlateHtml(mobileReusedUrlHtml, {
      countyFips: '01097',
      party: 'REP',
      sourceUrl: 'https://example-mobile-gop.org/2024-qualifying',
      articleDate: null,
    });
    expect(mobile).toHaveLength(1);
    expect(mobile[0]).toMatchObject({
      year: 2026,
      stage: 'nominees',
      qualificationDate: null,
      printedContest: 'District Judge Place 3',
      candidateLabel: 'Taylor Brooks',
      incumbentCredit: false,
      financeCoverage: false,
    });
  });

  it('extracts sequential multi-column sample ballot layers, applies the Washington source 364 fixture, and reconciles direct, controlled-alias, and held rows', () => {
    // Two columns side-by-side at x=100 and x=400 plus repeated precinct layer on page 2
    const items: AlPdfTextItem[] = [
      // Page 1, column 1 (Washington source 364 fixture: omits leading FOR)
      {
        page: 1,
        tokenOrdinal: 1,
        x: 100,
        y: 100,
        text: 'UNITED STATES REPRESENTATIVE, 7TH CONGRESSIONAL DISTRICT',
      },
      { page: 1, tokenOrdinal: 2, x: 100, y: 120, text: 'Vote for One' },
      { page: 1, tokenOrdinal: 3, x: 100, y: 140, text: 'Morgan Ellis' },
      { page: 1, tokenOrdinal: 4, x: 100, y: 152, text: 'Democrat' },
      { page: 1, tokenOrdinal: 5, x: 100, y: 170, text: 'Write-In' },
      // Page 1, column 2 (Lauderdale controlled alias example placed on separate x)
      {
        page: 1,
        tokenOrdinal: 6,
        x: 400,
        y: 100,
        text: 'FOR MEMBER LAUDERDALE COUNTY COMMISSION DISTRICT 1 PLACE 2',
      },
      { page: 1, tokenOrdinal: 7, x: 400, y: 120, text: 'Vote for One' },
      { page: 1, tokenOrdinal: 8, x: 400, y: 140, text: 'Jordan Reyes' },
      { page: 1, tokenOrdinal: 9, x: 400, y: 152, text: 'Republican' },
      // Page 2 repeats the same contest layer (different precinct)
      {
        page: 2,
        tokenOrdinal: 1,
        x: 100,
        y: 100,
        text: 'UNITED STATES REPRESENTATIVE, 7TH CONGRESSIONAL DISTRICT',
      },
      { page: 2, tokenOrdinal: 2, x: 100, y: 120, text: 'Vote for One' },
      { page: 2, tokenOrdinal: 3, x: 100, y: 140, text: 'Morgan Ellis' },
      { page: 2, tokenOrdinal: 4, x: 100, y: 152, text: 'Democrat' },
    ];

    const extracted = extractAlSampleBallotContests(items, {
      countyFips: '01129',
      sourceId: '364',
      electionDate: '2026-11-03',
    });
    expect(extracted).toHaveLength(3);
    expect(extracted[0]?.printedContest).toBe(
      'FOR UNITED STATES REPRESENTATIVE, 7TH CONGRESSIONAL DISTRICT',
    );
    expect(extracted[0]?.printedParty).toBe('DEM');

    // Verify all bounded controlled-title normalizations while preserving sub-district qualifiers
    expect(
      canonicalizeAlControlledTitle('ASST TAX ASSESSOR BESSEMER DIVISION OF JEFFERSON CO'),
    ).toBe('ASSISTANT TAX ASSESSOR BESSEMER DIVISION OF JEFFERSON COUNTY');
    expect(
      canonicalizeAlControlledTitle(
        'MEMBER CULLMAN COUNTY COMMISSION ASSOC COMMISSIONER DISTRICT 1',
      ),
    ).toBe('MEMBER CULLMAN COUNTY COMMISSION ASSOCIATE COMMISSIONER DISTRICT 1');
    expect(canonicalizeAlControlledTitle('MEMBER LAUDERDALE CO COMMISSION DISTRICT 1 PL 2')).toBe(
      'MEMBER LAUDERDALE COUNTY COMMISSION DISTRICT 1 PLACE 2',
    );
    expect(canonicalizeAlControlledTitle('STATE BOARD OF EDUCATION MEMBER DISTRICT 6')).toBe(
      'MEMBER STATE BOARD OF EDUCATION DISTRICT 6',
    );
    // Sub-district qualifier (Fairview / Moody) stays distinct so holds are NEVER collapsed!
    expect(
      canonicalizeAlControlledTitle('MEMBER CULLMAN COUNTY BOARD OF EDUCATION DISTRICT 2'),
    ).not.toBe(
      canonicalizeAlControlledTitle('MEMBER CULLMAN COUNTY BOARD OF EDUCATION FAIRVIEW DISTRICT 2'),
    );

    const sampleObs: AlSampleBallotObservation[] = [
      ...extracted,
      {
        countyFips: '01077',
        sourceId: '338',
        electionDate: '2026-11-03',
        page: 1,
        voteTokenOrdinal: 10,
        candidateTokenOrdinal: 11,
        printedContest: 'MEMBER LAUDERDALE COUNTY COMMISSION DISTRICT 1 PLACE 2',
        candidateLabel: 'Jordan Reyes',
        normalizedCandidate: 'JORDAN REYES',
        printedParty: 'REP',
      },
      {
        countyFips: '01043',
        sourceId: '321',
        electionDate: '2026-11-03',
        page: 1,
        voteTokenOrdinal: 20,
        candidateTokenOrdinal: 21,
        printedContest: 'MEMBER CULLMAN COUNTY BOARD OF EDUCATION FAIRVIEW DISTRICT 2',
        candidateLabel: 'Casey Quinn',
        normalizedCandidate: 'CASEY QUINN',
        printedParty: 'REP',
      },
      {
        countyFips: '01121',
        sourceId: '360',
        electionDate: '2026-11-03',
        page: 1,
        voteTokenOrdinal: 30,
        candidateTokenOrdinal: 31,
        printedContest: 'MEMBER TALLADEGA COUNTY COMMISSION DISTRICT 4',
        candidateLabel: 'Avery N. Collins',
        normalizedCandidate: 'AVERY N COLLINS',
        printedParty: 'REP',
      },
    ];

    const returns: AlReturnRow[] = [
      // Direct match collapsing 2 PDF layers into 1 county return row
      {
        eventId: 'E1',
        stage: 'general',
        electionDate: '2026-11-03',
        countyFips: '01129',
        printedParty: 'DEM',
        resultTitle: 'UNITED STATES REPRESENTATIVE 7TH CONGRESSIONAL DISTRICT',
        candidateLabel: 'Morgan Ellis',
      },
      // Controlled alias match (CO -> COUNTY, PL -> PLACE)
      {
        eventId: 'E2',
        stage: 'general',
        electionDate: '2026-11-03',
        countyFips: '01077',
        printedParty: 'REP',
        resultTitle: 'MEMBER LAUDERDALE CO COMMISSION DISTRICT 1 PL 2',
        candidateLabel: 'Jordan Reyes',
      },
      // Hold title (Cullman Fairview qualifier discrepancy)
      {
        eventId: 'E3',
        stage: 'general',
        electionDate: '2026-11-03',
        countyFips: '01043',
        printedParty: 'REP',
        resultTitle: 'MEMBER CULLMAN COUNTY BOARD OF EDUCATION DISTRICT 2',
        candidateLabel: 'Casey Quinn',
      },
      // Hold label (Talladega candidate spelling discrepancy)
      {
        eventId: 'E4',
        stage: 'general',
        electionDate: '2026-11-03',
        countyFips: '01121',
        printedParty: 'REP',
        resultTitle: 'MEMBER TALLADEGA COUNTY COMMISSION DISTRICT 4',
        candidateLabel: 'Avery Collins',
      },
    ];

    const summary = reconcileAlReturnsWithSampleBallots(returns, sampleObs);
    expect(summary.directMatches).toBe(1);
    expect(summary.controlledTitleAliases).toBe(1);
    expect(summary.heldTitleDiscrepancies).toBe(1);
    expect(summary.heldLabelDiscrepancies).toBe(1);
    expect(summary.totalCollapsedPdfOccurrences).toBe(3); // 2 layers on E1 + 1 layer on E2
    expect(summary.matches[0]?.pdfOccurrences).toBe(2);
    expect(summary.matches[1]?.status).toBe('alias');
    expect(summary.matches[2]?.status).toBe('hold_title');
    expect(summary.matches[3]?.status).toBe('hold_label');
  });

  it('excludes internal party committee roles before civic matching and preserves general candidates without an earlier local return', () => {
    expect(classifyAlContestFamily('DEMOCRATIC STATE EXECUTIVE COMMITTEE DISTRICT 10')).toBe(
      'internal_party_state_committee',
    );
    expect(isAlInternalPartyContest('COUNTY REPUBLICAN EXECUTIVE COMMITTEE PLACE 1')).toBe(true);
    expect(isAlInternalPartyContest('LIMESTONE COUNTY SHERIFF')).toBe(false);

    const generalRows: AlReturnRow[] = [
      // Candidate with NO exact earlier local civic return, only an earlier internal party committee role!
      {
        eventId: 'G1',
        stage: 'general',
        electionDate: '2026-11-03',
        countyFips: '01083',
        printedParty: 'REP',
        resultTitle: 'LIMESTONE COUNTY SHERIFF',
        candidateLabel: 'Devon Carter',
      },
      // Candidate with May primary + June runoff match
      {
        eventId: 'G2',
        stage: 'general',
        electionDate: '2026-11-03',
        countyFips: '01083',
        printedParty: 'REP',
        resultTitle: 'LIMESTONE COUNTY COMMISSION DISTRICT 1',
        candidateLabel: 'Jamie Park',
      },
      // Candidate with same name in another civic title (Macon Place vs District) -> held for review
      {
        eventId: 'G3',
        stage: 'general',
        electionDate: '2026-11-03',
        countyFips: '01087',
        printedParty: 'DEM',
        resultTitle: 'MACON COUNTY COMMISSION DISTRICT 2',
        candidateLabel: 'Riley Stone',
      },
    ];

    const earlierRows: AlReturnRow[] = [
      // Internal party role for Devon Carter — MUST NOT match civic Sheriff contest!
      {
        eventId: 'P-PARTY-1',
        stage: 'primary',
        electionDate: '2026-05-19',
        countyFips: '01083',
        printedParty: 'REP',
        resultTitle: 'REPUBLICAN STATE EXECUTIVE COMMITTEE PLACE 4',
        candidateLabel: 'Devon Carter',
      },
      {
        eventId: 'P-CIVIC-2',
        stage: 'primary',
        electionDate: '2026-05-19',
        countyFips: '01083',
        printedParty: 'REP',
        resultTitle: 'LIMESTONE COUNTY COMMISSION DISTRICT 1',
        candidateLabel: 'Jamie Park',
      },
      {
        eventId: 'R-CIVIC-2',
        stage: 'runoff',
        electionDate: '2026-06-16',
        countyFips: '01083',
        printedParty: 'REP',
        resultTitle: 'LIMESTONE COUNTY COMMISSION DISTRICT 1',
        candidateLabel: 'Jamie Park',
      },
      {
        eventId: 'P-OTHER-3',
        stage: 'primary',
        electionDate: '2026-05-19',
        countyFips: '01087',
        printedParty: 'DEM',
        resultTitle: 'MACON COUNTY BOARD OF EDUCATION PLACE 2',
        candidateLabel: 'Riley Stone',
      },
    ];

    const chain = reconcileAlLocalCandidateChain(generalRows, earlierRows);
    expect(chain.totalLocalGeneral).toBe(3);
    expect(chain.noExactEarlierCount).toBe(2);
    expect(chain.primaryAndRunoffCount).toBe(1);
    expect(chain.partyRoleLeakageBlockedCount).toBe(1);
    expect(chain.otherTitleReviewHoldCount).toBe(1);

    const g1 = chain.rows.find((r) => r.generalEventId === 'G1');
    expect(g1).toMatchObject({
      comparison: 'no_exact_earlier',
      primaryEventIds: [],
      excludedPartyRoleEventIds: ['P-PARTY-1'],
      unopposedInferred: false,
      financeCoverage: false,
    });
    const g3 = chain.rows.find((r) => r.generalEventId === 'G3');
    expect(g3).toMatchObject({
      comparison: 'no_exact_earlier',
      heldOtherTitleEventIds: ['P-OTHER-3'],
    });
  });

  it('versions amended certificate attachments before older pages and preserves HD51 omission recovery with scoped supersession', () => {
    // Source 1213: amended list on pages 2-7 precedes older certification on page 8+
    const partitioned = partitionAlCertificationAttachments([
      {
        sourceId: '1213',
        page: 2,
        section: 'amended_latest',
        certificationAct: '2026-08-26-dem-amended',
        effectiveDate: '2026-08-26',
        party: 'DEM',
        contestTitle: 'GOVERNOR',
        candidateLabel: 'Samira Patel',
        xPerMille: 210,
        yPerMille: 412,
        visionScore: 0.96,
      },
      {
        sourceId: '1213',
        page: 8,
        section: 'older_superseded',
        certificationAct: '2026-08-26-dem-older',
        effectiveDate: '2026-08-01',
        party: 'DEM',
        contestTitle: 'GOVERNOR',
        candidateLabel: 'Samira Patel',
        visionScore: 0.95,
      },
      {
        sourceId: '1214',
        page: 14,
        section: 'special_winners',
        certificationAct: '2026-08-26-rep-special',
        effectiveDate: '2026-08-26',
        party: 'REP',
        contestTitle: 'STATE SENATOR DISTRICT 25',
        candidateLabel: 'Alex Mercer',
        visionScore: 0.94,
      },
      {
        sourceId: '1213',
        page: 4,
        section: 'amended_latest',
        certificationAct: '2026-08-26-dem-amended',
        effectiveDate: '2026-08-26',
        party: 'DEM',
        contestTitle: 'STATE HOUSE DISTRICT 40',
        candidateLabel: 'Blurry Name',
        visionScore: 0.51,
      },
    ]);
    expect(partitioned.active).toHaveLength(1);
    expect(partitioned.supersededOlder).toHaveLength(1);
    expect(partitioned.specialBranch).toHaveLength(1);
    expect(partitioned.heldForOcrReview).toHaveLength(1);
    expect(partitioned.duplicatePairsAvoided).toBe(1);

    // HD51 disappearance & explicit amendment recovery + untouched HD52 + SD25 failed link + SD10 recount
    const timeline = applyAlCertificationTimeline([
      {
        kind: 'initial_certification',
        scopeKey: 'HD51|REP',
        contestTitle: 'STATE REPRESENTATIVE DISTRICT 51',
        party: 'REP',
        candidateLabel: 'Jordan Blake',
        effectiveDate: '2026-03-06',
        observedAt: '2026-03-07T12:00:00Z',
        sourceId: '1181',
        locator: 'page-17-y412',
      },
      {
        kind: 'initial_certification',
        scopeKey: 'HD52|REP',
        contestTitle: 'STATE REPRESENTATIVE DISTRICT 52',
        party: 'REP',
        candidateLabel: 'Quinn Rivera',
        effectiveDate: '2026-03-06',
        observedAt: '2026-03-07T12:00:00Z',
        sourceId: '1181',
        locator: 'page-18-y120',
      },
      {
        kind: 'snapshot_missing',
        scopeKey: 'HD51|REP',
        candidateLabel: 'Jordan Blake',
        observedAt: '2026-08-26T15:00:00Z',
        sourceId: '1214',
      },
      {
        kind: 'explicit_omission_amendment',
        scopeKey: 'HD51|REP',
        contestTitle: 'STATE REPRESENTATIVE DISTRICT 51',
        party: 'REP',
        candidateLabel: 'Jordan Blake',
        effectiveDate: '2026-08-28',
        observedAt: '2026-08-29T10:00:00Z',
        sourceId: '1216',
        locator: 'page-1-plus-line-187',
        corroboratingEventIds: ['7446'],
      },
      {
        kind: 'special_primary_branch',
        scopeKey: 'CD1|CD2|CD6|CD7',
        scheduledVoteDate: '2026-08-11',
        sourceId: '20',
      },
      {
        kind: 'failed_amendment_link',
        scopeKey: 'SD25',
        indexDate: '2026-09-02',
        sourceId: '1217',
      },
      {
        kind: 'recount_certification',
        scopeKey: 'SD10',
        effectiveDate: '2026-12-10',
        affectedCountyFips: ['01015', '01019', '01055'],
        sourceId: '1220',
      },
    ]);

    const hd51 = timeline.records.find((r) => r.scopeKey === 'HD51|REP');
    const hd52 = timeline.records.find((r) => r.scopeKey === 'HD52|REP');
    expect(hd51).toMatchObject({
      status: 'restored_by_amendment',
      firstObservedAt: '2026-03-07T12:00:00Z', // preserved, never backdated or overwritten!
      lastObservedAt: '2026-08-29T10:00:00Z',
      supersededPortionOnly: true,
      corroboratingEventIds: ['7446'],
    });
    expect(hd51?.history).toEqual([
      'certified:1181:page-17-y412:2026-03-06',
      'omission_under_review:1214:2026-08-26T15:00:00Z',
      'restored_by_amendment:1216:page-1-plus-line-187:2026-08-28',
    ]);
    // Untouched contest HD52 stays certified without supersession
    expect(hd52?.status).toBe('certified');
    expect(timeline.workOrders).toHaveLength(3);
    expect(timeline.workOrders.every((w) => w.reopened)).toBe(true);
    expect(new Set(timeline.workOrders.map((w) => w.fabricatedCandidatesFromLink))).toEqual(
      new Set([false]),
    );
    expect(timeline.workOrders[2]?.affectedCountyFips).toEqual(['01015', '01019', '01055']);
  });
});
