import { describe, expect, it } from 'vitest';
import { resolveDeMunicipalFiling } from '@citizenrun/rules/states/de/charter-filing';
import { federalHolidays } from '@citizenrun/rules';
import { parseDeMunicipalityIndex, parseDeSolicitationNotice } from './de-municipal-notices.ts';

describe('Delaware municipal Candidate Solicitation Notice parser', () => {
  it('discovers Candidate Solicitation Notice PDFs from the state municipality portal', () => {
    const html = `<!doctype html><html><body>
      <ul>
        <li><a href="/municipality/frankford/2027_FrankfordCandidateSolicitationNotice.pdf">Town of Frankford 2027 Candidate Solicitation Notice</a></li>
        <li><a href="ellendale/2027_EllendaleCandidateSolicitationNotice.pdf">Town of Ellendale 2027 Candidate Solicitation Notice</a></li>
        <li><a href="/municipality/dover/results.pdf">Dover 2026 Election Results</a></li>
      </ul>
    </body></html>`;

    const links = parseDeMunicipalityIndex(html);
    expect(links).toEqual([
      {
        municipality: 'frankford',
        slug: 'frankford',
        year: 2027,
        title: 'Town of Frankford 2027 Candidate Solicitation Notice',
        url: 'https://elections.delaware.gov/municipality/frankford/2027_FrankfordCandidateSolicitationNotice.pdf',
      },
      {
        municipality: 'ellendale',
        slug: 'ellendale',
        year: 2027,
        title: 'Town of Ellendale 2027 Candidate Solicitation Notice',
        url: 'https://elections.delaware.gov/municipality/ellendale/2027_EllendaleCandidateSolicitationNotice.pdf',
      },
    ]);
  });

  it('extracts seats, terms, eligibility, closing date/time, and strips contact PII', () => {
    const noticeText = [
      'TOWN OF FRANKFORD',
      '2027 CANDIDATE SOLICITATION NOTICE',
      'The Annual Municipal Election will be held on Saturday, February 6, 2027.',
      'Offices up for election:',
      'Three (3) Town Council seats for a two (2) year term',
      'Candidate Qualifications:',
      '- Must be a citizen of the United States and the State of Delaware.',
      '- At least 21 years of age on the date of the election.',
      '- Resident of the Town of Frankford for at least one (1) year prior to election.',
      'Filing Deadline: Written notice of intention must be received no later than January 15, 2027 at 4:30 p.m.',
      'Where to File: Town Hall, 9 Main Street, Frankford, DE (call 302-555-0199 or email clerk@frankford.gov).',
    ].join('\n');

    const url =
      'https://elections.delaware.gov/municipality/frankford/2027_FrankfordCandidateSolicitationNotice.pdf';
    const parsed = parseDeSolicitationNotice(noticeText, url);

    expect(parsed.municipality).toBe('Frankford');
    expect(parsed.electionDate).toBe('2027-02-06');
    expect(parsed.closesOn).toBe('2027-01-15');
    expect(parsed.closesTime).toBe('16:30');
    expect(parsed.seats).toEqual([
      { officeTitle: 'Town Council seats', seatCount: 3, termYears: 2 },
    ]);
    expect(parsed.eligibility).toHaveLength(3);
    expect(parsed.whereToFile).not.toContain('302-555-0199');
    expect(parsed.whereToFile).not.toContain('clerk@frankford.gov');

    // End-to-end integration with rules package: Frankford notice supplies deadline missing from charter.
    const resolved = resolveDeMunicipalFiling({
      municipality: parsed.municipality,
      electionDate: parsed.electionDate,
      holidays: (year) => ({ state: 'DE', year, holidays: federalHolidays(year) }),
      notice: parsed,
    });
    expect(resolved.source).toBe('solicitation_notice');
    expect(resolved.closesOn).toBe('2027-01-15');
    expect(resolved.closesTime).toBe('16:30');
    expect(resolved.solicitationOpensOn).toBe('2026-12-26');
  });

  it('extracts Ellendale notice closing earlier than its charter', () => {
    const noticeText = [
      'Town of Ellendale',
      'Notice of Solicitation of Candidates',
      'Election Date: January 2, 2027',
      'Two (2) Council members for a 2-year term',
      'Mayor: 1 seat, 2-year term',
      'Filing Deadline: December 10, 2026 by 2:00 PM',
      'Qualifications: Registered voter of the Town of Ellendale and 21 years of age.',
    ].join('\n');

    const parsed = parseDeSolicitationNotice(
      noticeText,
      'https://elections.delaware.gov/municipality/ellendale/2027_EllendaleCandidateSolicitationNotice.pdf',
    );
    expect(parsed.electionDate).toBe('2027-01-02');
    expect(parsed.closesOn).toBe('2026-12-10');
    expect(parsed.closesTime).toBe('14:00');
    expect(parsed.seats).toEqual([
      { officeTitle: 'Council members', seatCount: 2, termYears: 2 },
      { officeTitle: 'Mayor', seatCount: 1, termYears: 2 },
    ]);
  });
});
