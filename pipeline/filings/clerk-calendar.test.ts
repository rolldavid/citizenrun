import { describe, expect, it } from 'vitest';
import {
  MA_ME_2027_CLERK_CALENDARS,
  detectPrintedWeekdayConflict,
  diffClerkNoticeAgainstTemplates,
  isBeforeClerkDeadline,
  orderClerkReportEditions,
  parseNatickRegisterRows,
  parseNortonIncumbentRows,
  parseWrenthamCandidateRows,
  reconcileNatick2026ReturnRow,
  resolveClerkTrackDeadline,
} from './clerk-calendar.ts';

describe('CR-53 Clerk calendar precedence, multi-track Natick/ME deadlines, edition ordering, and pre-discovery diffs', () => {
  it('applies all 11 published differences across 7 MA communities above Part 9 forecasts and keeps South Bristol Jan 8 strictly exclusive', () => {
    const diffs = MA_ME_2027_CLERK_CALENDARS.filter(
      (e) => e.daysVsPart9 !== null && e.daysVsPart9 !== 0,
    );
    expect(diffs).toHaveLength(11);
    expect(new Set(diffs.map((d) => d.town)).size).toBe(7);

    // Natick: three separate election tracks (townwide Jan 5, TM incumbent Jan 26, TM new Feb 9)
    expect(
      resolveClerkTrackDeadline({
        state: 'MA',
        town: 'Natick',
        track: 'townwide',
        event: 'submit_papers',
        fallbackDerivedDate: '2027-02-09',
      }),
    ).toMatchObject({
      source: 'clerk_published',
      dateLocal: '2027-01-05T17:00',
      supersededEstimate: '2027-02-09',
    });

    expect(
      resolveClerkTrackDeadline({
        state: 'MA',
        town: 'Natick',
        track: 'town_meeting_incumbent',
        event: 'incumbent_notice_of_intent',
      }),
    ).toMatchObject({
      source: 'clerk_published',
      dateLocal: '2027-01-26T17:00',
    });

    expect(
      resolveClerkTrackDeadline({
        state: 'MA',
        town: 'Natick',
        track: 'town_meeting_new',
        event: 'submit_papers',
      }),
    ).toMatchObject({
      source: 'clerk_published',
      dateLocal: '2027-02-09T17:00',
    });

    // South Bristol, ME: strictly BEFORE January 8 (Jan 7 ok, Jan 8 rejected!); month-only March terms.
    const sb = resolveClerkTrackDeadline({
      state: 'ME',
      town: 'South Bristol',
      track: 'townwide',
      event: 'submit_papers',
    });
    expect(sb.exclusive).toBe(true);
    expect(sb.dateLocal).toBe('2027-01-08');
    const sbDate = sb.dateLocal ?? '';
    expect(
      isBeforeClerkDeadline('2027-01-07', { dateLocal: sbDate, exclusive: sb.exclusive }),
    ).toBe(true);
    expect(
      isBeforeClerkDeadline('2027-01-08', { dateLocal: sbDate, exclusive: sb.exclusive }),
    ).toBe(false);

    expect(
      resolveClerkTrackDeadline({
        state: 'ME',
        town: 'South Bristol',
        track: 'townwide',
        event: 'annual_meeting',
      }),
    ).toMatchObject({ dateLocal: '2027-03', precision: 'month_only' });

    // Norton printed weekday conflict: "Tuesday, January 4, 2027" vs actual Monday.
    expect(detectPrintedWeekdayConflict('Tuesday', '2027-01-04')).toContain('monday');
    expect(detectPrintedWeekdayConflict('Monday', '2027-01-04')).toBeNull();
  });

  it('keeps Natick Planning Board Associate separate, detects withdrawal before certified date, and quarantines retrograde/anomalous years', () => {
    const parsed = parseNatickRegisterRows({
      electionYear: 2027,
      openings: [
        { office: 'Select Board', seatsUp: 1, termYears: 3 },
        { office: 'School Committee', seatsUp: 2, termYears: 3 },
        { office: 'Board of Assessors', seatsUp: 1, termYears: 3 },
        { office: 'Planning Board', seatsUp: 1, termYears: 5 },
        { office: 'Planning Board Associate Member', seatsUp: 1, termYears: 5 },
        { office: 'Recreation and Parks', seatsUp: 1, termYears: 3 },
      ],
      rows: [
        // Row 5: Withdrawn 12/14/2026 in Certified column -> withdrawn, NOT certified!
        {
          office: 'School Committee',
          candidateName: 'Alex Rivera',
          drawnCell: '12/03/2026',
          certifiedOrActionCell: 'Withdrawn 12/14/2026',
        },
        // Row 7: Assessor certified 12/08/2026
        {
          office: 'Board of Assessors',
          candidateName: 'Jordan Patel',
          drawnCell: '12/01/2026',
          certifiedOrActionCell: '12/08/2026',
        },
        // Rows 8 & 9: Same person pulls Planning Board AND Planning Board Associate Member on Dec 7
        {
          office: 'Planning Board',
          candidateName: 'Morgan Chen',
          drawnCell: '12/07/2026',
          certifiedOrActionCell: '',
        },
        {
          office: 'Planning Board Associate Member',
          candidateName: 'Morgan Chen',
          drawnCell: '12/07/2026',
          certifiedOrActionCell: '',
        },
        // Row 10: Impossible retrograde cert date 01/06/2026 after 12/02/2026 pull -> quarantined!
        {
          office: 'Recreation and Parks',
          candidateName: 'Taylor Brooks',
          drawnCell: '12/02/2026',
          certifiedOrActionCell: '01/06/2026',
        },
        // Truro anomalous year tokens: 3/30/3036 and 3/16/2016
        {
          office: 'Select Board',
          candidateName: 'Casey Nguyen',
          drawnCell: '3/30/3036',
          certifiedOrActionCell: '',
        },
        {
          office: 'School Committee',
          candidateName: 'Riley Morales',
          drawnCell: '3/16/2016',
          certifiedOrActionCell: '',
        },
      ],
    });

    expect(parsed[0]).toMatchObject({ status: 'withdrawn', printedActionDate: '2026-12-14' });
    expect(parsed[1]).toMatchObject({ status: 'certified', printedActionDate: '2026-12-08' });
    expect(parsed[2]?.officeKey).toBe('natick-planning-board');
    expect(parsed[3]?.officeKey).toBe('natick-planning-board-associate');
    expect(parsed[4]).toMatchObject({
      status: 'hold_impossible_date',
      drawnDate: '2026-12-02',
      printedActionDate: '2026-01-06',
    });
    expect(parsed[5]?.status).toBe('hold_bad_year');
    expect(parsed[6]?.status).toBe('hold_bad_year');

    // Natick 2026 return `Assocate` typo reconciliation and results-only guard.
    const certKeys = new Set(['natick-planning-board-associate|quinn foster']);
    expect(
      reconcileNatick2026ReturnRow({
        returnContestLabel: 'Planning Board Assocate Member',
        candidateName: 'Quinn Foster',
        electionYear: 2026,
        certifiedRegisterKeys: certKeys,
      }),
    ).toEqual({
      canonicalContest: 'Planning Board Associate Member',
      matchStatus: 'matched_certified_register',
      infersFilingOrWin: false,
    });
    expect(
      reconcileNatick2026ReturnRow({
        returnContestLabel: 'Select Board',
        candidateName: 'Avery Collins',
        electionYear: 2026,
        certifiedRegisterKeys: certKeys,
      }).matchStatus,
    ).toBe('results_only');
  });

  it('orders clerk report editions by internal printed body date and SHA-256 rather than URL suffix', () => {
    // Reproduces Natick sources 67/68/69 swapped suffixes and 63/76 identical SHA-256 bodies.
    const ordered = orderClerkReportEditions([
      {
        sourceId: '69',
        url: 'https://natickma.gov/DocumentCenter/View/9001/Candidate-Report-1-11226',
        anchorText: 'Candidate Report #3 (2/2/26)',
        internalReportDateIso: '2026-02-02',
        bodyText: 'Report #3 body 37 filings',
      },
      {
        sourceId: '67',
        url: 'https://natickma.gov/DocumentCenter/View/9003/Candidate-Report-3-2226',
        anchorText: 'Candidate Report #1 (1/12/26)',
        internalReportDateIso: '2026-01-12',
        bodyText: 'Report #1 body 28 filings',
      },
      {
        sourceId: '68',
        url: 'https://natickma.gov/DocumentCenter/View/9002/Candidate-Report-2-12726',
        anchorText: 'Candidate Report #2 (1/26/26)',
        internalReportDateIso: '2026-01-26',
        bodyText: 'Report #2 body 35 filings',
      },
      {
        sourceId: '76',
        url: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
        anchorText: '2027 Political Calendar',
        internalReportDateIso: '2026-11-30',
        bodyText: 'IDENTICAL-2027-CALENDAR-BYTES',
      },
      {
        sourceId: '63',
        url: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2026',
        anchorText: '2026 Political Calendar',
        internalReportDateIso: '2026-11-30',
        bodyText: 'IDENTICAL-2027-CALENDAR-BYTES',
      },
    ]);

    expect(ordered.map((e) => e.sourceId)).toEqual(['67', '68', '69', '63', '76']);
    expect(ordered.find((e) => e.sourceId === '67')?.urlSuffixConflict).toBe(true);
    expect(ordered.find((e) => e.sourceId === '69')?.urlSuffixConflict).toBe(true);
    expect(ordered.find((e) => e.sourceId === '76')?.duplicateOfSourceId).toBe('63');
  });

  it('distinguishes Wrentham reelection stars from Norton appointed-incumbent stars and surfaces pre-discovery board omissions', () => {
    const wrentham = parseWrenthamCandidateRows([
      {
        officeCell: 'Select Board',
        nameCell: 'Alex Rivera*',
        drawnCell: '01/05/2026',
        returnedCell: '01/15/2026',
      },
      { officeCell: '', nameCell: 'Jordan Patel', drawnCell: '01/08/2026', returnedCell: '' },
    ]);
    expect(wrentham).toHaveLength(2);
    expect(wrentham[0]).toMatchObject({
      office: 'Select Board',
      candidateName: 'Alex Rivera',
      reelectionClaim: true,
      appointedInferred: false,
      returnedDate: '2026-01-15',
    });
    expect(wrentham[1]).toMatchObject({
      office: 'Select Board', // inherited from continuation line
      candidateName: 'Jordan Patel',
      reelectionClaim: false,
    });

    const norton = parseNortonIncumbentRows([
      { office: 'School Committee', termYears: 3, holderCell: 'Morgan Chen*' },
      { office: 'Planning Board', termYears: 1, holderCell: 'Taylor Brooks' },
    ]);
    expect(norton[0]).toMatchObject({
      holderName: 'Morgan Chen',
      appointedIncumbent: true,
      electionWinnerInferred: false,
      candidateFor2027Inferred: false,
    });

    // Pre-discovery diff catches Carver assessors & health, Canton assessors, Lincoln Bemis & regional high school.
    const diff = diffClerkNoticeAgainstTemplates({
      noticeOffices: [
        {
          municipality: 'Carver',
          censusKey: 'census:128150',
          officeTitle: 'Board of Assessors',
          templateKey: 'town-board-of-assessors',
          openingsThisYear: 1,
          termYears: 3,
        },
        {
          municipality: 'Carver',
          censusKey: 'census:128150',
          officeTitle: 'Board of Health',
          templateKey: 'town-board-of-health',
          openingsThisYear: 1,
          termYears: 3,
        },
        {
          municipality: 'Canton',
          censusKey: 'census:166535',
          officeTitle: 'Board of Assessors',
          templateKey: 'town-board-of-assessors',
          openingsThisYear: 1,
          termYears: 3,
        },
        {
          municipality: 'Lincoln',
          censusKey: 'census:166517',
          officeTitle: 'Trustee of Bemis',
          templateKey: 'trustee-of-bemis',
          openingsThisYear: 1,
          termYears: 3,
        },
        {
          municipality: 'Lincoln',
          censusKey: 'census:166517',
          officeTitle: 'Lincoln-Sudbury Regional School Committee',
          templateKey: 'regional-school-committee',
          openingsThisYear: 3,
          termYears: 3,
          isRegionalSchool: true,
          signatureRequirement: 50,
        },
      ],
      enabledTemplateKeysByUnit: new Map([
        ['census:128150', new Set(['town-select-board'])],
        ['census:166535', new Set(['town-select-board'])],
      ]),
    });

    expect(diff.missingFromTemplates.map((m) => `${m.municipality}:${m.templateKey}`)).toEqual([
      'Carver:town-board-of-assessors',
      'Carver:town-board-of-health',
      'Canton:town-board-of-assessors',
    ]);
    expect(diff.reviewOnlyCustomBodies.map((r) => r.officeTitle)).toEqual(['Trustee of Bemis']);
    expect(diff.regionalSchoolSeparateBucket).toHaveLength(1);
    expect(diff.regionalSchoolSeparateBucket[0]?.signatureRequirement).toBe(50);
  });
});
