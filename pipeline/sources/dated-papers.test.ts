import { describe, expect, it } from 'vitest';
import {
  SOLE_CANDIDATE_BALLOT_BASIS,
  addCalendarMonths,
  canonicalKsCounty,
  evaluateBallotNoticeCandidate,
  evaluateDatedPaperCurrency,
  extractPaperDateFromText,
  extractPaperDateFromUrl,
  isValidPaperDate,
  ksCountyFips,
  parseIsoDateStrict,
  parseWrittenCalendarDate,
  resolveNoticeCounty,
  resolvePaperDate,
} from './dated-papers.ts';

describe('dated-papers helper', () => {
  it('validates real calendar ISO dates and written paper dates', () => {
    expect(parseIsoDateStrict('2026-10-01')).toBe('2026-10-01');
    expect(parseIsoDateStrict('2026-02-29')).toBeNull();
    expect(parseIsoDateStrict('2028-02-29')).toBe('2028-02-29');
    expect(parseIsoDateStrict('2026-13-01')).toBeNull();

    expect(parseWrittenCalendarDate('October 1, 2026')).toBe('2026-10-01');
    expect(parseWrittenCalendarDate('Oct. 15, 2026')).toBe('2026-10-15');
    expect(parseWrittenCalendarDate('26th day of February, 2026')).toBe('2026-02-26');
    expect(parseWrittenCalendarDate('02/18/2026')).toBe('2026-02-18');
    expect(addCalendarMonths('2026-07-18', 15)).toBe('2027-10-18');
  });

  it('always extracts paper publication date and never substitutes readOn', () => {
    expect(
      extractPaperDateFromUrl(
        'https://kansaspublicnotices.com/KSLegals/2026/31549-2026-10-01_1001.pdf',
      ),
    ).toBe('2026-10-01');
    expect(extractPaperDateFromText('Published in the Prairie Star on Oct. 1, 2026')).toBe(
      '2026-10-01',
    );
    expect(
      extractPaperDateFromText(
        'Published in The Western Times on the 8th, 15th, and 22nd days of October 2026',
      ),
    ).toBe('2026-10-22');
    expect(
      resolvePaperDate({ url: 'https://example.gov/notice-undated.pdf', text: 'No date here' }),
    ).toBeNull();
    expect(isValidPaperDate('2026-10-01', '2026-12-27', '2027-01-11')).toBe(true);
    expect(isValidPaperDate('2026-12-28', '2026-12-27', '2027-01-11')).toBe(false);
  });

  it('evaluates dated paper currency by paperDate rather than readOn and never removes incumbents', () => {
    // A July 2026 township trustee budget notice remains valid in January 2027 because the trustee
    // term runs 2025-01-13 to 2029-01-08.
    expect(
      evaluateDatedPaperCurrency({
        paperDate: '2026-07-18',
        readOn: '2027-01-15',
        today: '2027-01-15',
        termStart: '2025-01-13',
        nextTermStart: '2029-01-08',
      }),
    ).toEqual({
      status: 'current',
      paperDate: '2026-07-18',
      proofValidUntil: '2027-10-18',
      canFillEmptySeat: true,
      canConfirmHolder: true,
      canRemoveExisting: false,
    });

    // A July 2026 township clerk budget notice read in January 2027 MUST be rejected because
    // a new clerk term started on 2027-01-11 between paperDate and today.
    expect(
      evaluateDatedPaperCurrency({
        paperDate: '2026-07-18',
        readOn: '2027-01-15',
        today: '2027-01-15',
        termStart: '2023-01-09',
        nextTermStart: '2027-01-11',
      }),
    ).toMatchObject({
      status: 'term_intervened',
      canFillEmptySeat: false,
      canConfirmHolder: false,
      canRemoveExisting: false,
    });

    // A paper older than 15 months expires even if read today.
    expect(
      evaluateDatedPaperCurrency({
        paperDate: '2025-07-01',
        readOn: '2026-12-27',
        today: '2026-12-27',
        termStart: '2025-01-13',
        nextTermStart: '2029-01-08',
      }),
    ).toMatchObject({ status: 'expired_proof', canRemoveExisting: false });
  });

  it('qualifies sole ballot candidates only on/after statutory handover and never contested/declined/empty races', () => {
    const base = {
      paperDate: '2026-10-01',
      readOn: '2026-12-27',
      electionDate: '2026-11-03',
      handoverDate: '2027-01-11',
      nextTermEnd: '2031-01-12',
      candidateCount: 1,
    };

    // Before handover: NEVER qualified.
    expect(evaluateBallotNoticeCandidate({ ...base, today: '2027-01-10' })).toEqual({
      status: 'before_handover',
      basis: SOLE_CANDIDATE_BALLOT_BASIS,
      paperDate: '2026-10-01',
      effectiveOn: '2027-01-11',
      canRemoveExisting: false,
    });

    // On handover day: qualified with explicit basis.
    expect(evaluateBallotNoticeCandidate({ ...base, today: '2027-01-11' })).toEqual({
      status: 'qualified',
      basis: SOLE_CANDIDATE_BALLOT_BASIS,
      paperDate: '2026-10-01',
      termStart: '2027-01-11',
      termEnd: '2031-01-12',
      canRemoveExisting: false,
    });

    // Contested race (2 candidates): never qualified as winner.
    expect(
      evaluateBallotNoticeCandidate({ ...base, today: '2027-01-11', candidateCount: 2 }),
    ).toMatchObject({ status: 'contested', basis: null });

    // No filing: never qualified (write-in may have won).
    expect(
      evaluateBallotNoticeCandidate({ ...base, today: '2027-01-11', candidateCount: 0 }),
    ).toMatchObject({ status: 'no_filing', basis: null });

    // Declined sole candidate (e.g., Linn township, Washington County): never qualified.
    expect(
      evaluateBallotNoticeCandidate({ ...base, today: '2027-01-11', declined: true }),
    ).toMatchObject({ status: 'declined', basis: null });

    // Post-election paper date is rejected for a pre-election ballot notice.
    expect(
      evaluateBallotNoticeCandidate({ ...base, paperDate: '2026-11-04', today: '2027-01-11' }),
    ).toMatchObject({ status: 'invalid_paper_date' });
  });

  it('guards against newspaper county != notice county and never places into the wrong county', () => {
    // Sherman County newspaper printing a Decatur County notice -> resolves to Decatur, flags crossCountyPaper.
    expect(
      resolveNoticeCounty({
        text: 'Official General Ballot of Decatur County, Kansas. Diane Zodrow, Decatur County Clerk/County Election Officer.',
        paperCounty: 'Sherman',
      }),
    ).toEqual({
      status: 'ok',
      noticeCounty: 'Decatur',
      paperCounty: 'Sherman',
      crossCountyPaper: true,
    });

    // Chautauqua County paper printing an Elk County notice -> resolves to Elk, never Chautauqua.
    expect(
      resolveNoticeCounty({
        text: 'Done at Howard, Kansas. /s/ Kerry Harrod, Elk County Clerk & Election Officer. Elk County Election.',
        paperCounty: 'Chautauqua',
      }),
    ).toEqual({
      status: 'ok',
      noticeCounty: 'Elk',
      paperCounty: 'Chautauqua',
      crossCountyPaper: true,
    });

    // Notice text omits county -> refuses to fall back to newspaper county.
    expect(
      resolveNoticeCounty({
        text: 'NOTICE OF GENERAL ELECTION. Township Clerk: Jane Doe.',
        paperCounty: 'Sherman',
      }),
    ).toEqual({
      status: 'missing',
      candidates: [],
      paperCounty: 'Sherman',
    });

    // Two counties equally mentioned in high-signal clauses -> ambiguous, refuses placement.
    expect(
      resolveNoticeCounty({
        text: 'Chautauqua County Election Officer and Elk County Election Officer.',
        paperCounty: 'Chautauqua',
      }),
    ).toEqual({
      status: 'ambiguous',
      candidates: ['Chautauqua', 'Elk'],
      paperCounty: 'Chautauqua',
    });

    // Portal typo normalization: Kearney -> Kearny (FIPS 20093).
    expect(canonicalKsCounty('Kearney')).toBe('Kearny');
    expect(ksCountyFips('Kearney')).toBe('20093');
    expect(ksCountyFips('Washington County')).toBe('20201');
  });
});
