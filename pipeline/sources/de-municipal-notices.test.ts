import { describe, expect, it } from 'vitest';
import { resolveDeMunicipalFiling } from '@citizenrun/rules/states/de/charter-filing';
import { federalHolidays } from '@citizenrun/rules';
import {
  parseDeCancellationIndex,
  parseDeCancellationNotice,
  parseDeMunicipalityIndex,
  parseDeSolicitationNotice,
} from './de-municipal-notices.ts';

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

  it('discovers municipal cancellation notices without colliding with solicitation notices', () => {
    const html = `<!doctype html><html><body>
      <ul>
        <li><a href="/municipality/frankford/2027_FrankfordCandidateSolicitationNotice.pdf">Town of Frankford 2027 Candidate Solicitation Notice</a></li>
        <li><a href="/municipality/greenwood/2027_GreenwoodElectionCanceled.pdf">Town of Greenwood 2027 Election Canceled</a></li>
        <li><a href="/municipality/magnolia/2027_MagnoliaCancellationNotice.pdf">Town of Magnolia 2027 Notice of Election Cancellation</a></li>
      </ul>
    </body></html>`;

    expect(parseDeCancellationIndex(html)).toEqual([
      {
        municipality: 'greenwood',
        slug: 'greenwood',
        year: 2027,
        title: 'Town of Greenwood 2027 Election Canceled',
        url: 'https://elections.delaware.gov/municipality/greenwood/2027_GreenwoodElectionCanceled.pdf',
      },
      {
        municipality: 'magnolia',
        slug: 'magnolia',
        year: 2027,
        title: 'Town of Magnolia 2027 Notice of Election Cancellation',
        url: 'https://elections.delaware.gov/municipality/magnolia/2027_MagnoliaCancellationNotice.pdf',
      },
    ]);
    expect(parseDeMunicipalityIndex(html)).toHaveLength(1);
  });

  it('parses Greenwood cancellation notice with exact February 10, 2027 oath date and strips contact PII', () => {
    const noticeText = [
      'TOWN OF GREENWOOD',
      'NOTICE OF CANCELLATION OF MUNICIPAL ELECTION',
      'The annual municipal election scheduled for January 16, 2027 has been canceled because the number of candidates filed equals the number of seats available.',
      'The following unopposed candidates are declared elected to two (2) year terms on the Town Council:',
      '- Jordan Ellis - Town Council (2-year term)',
      '- Taylor Brooks - Town Council (2-year term)',
      'Both members will take the oath of office on February 10, 2027 at the Town Hall.',
      'For more information call 302-555-0144 or email clerk@greenwood.delaware.gov.',
    ].join('\n');

    const parsed = parseDeCancellationNotice(
      noticeText,
      'https://elections.delaware.gov/municipality/greenwood/2027_GreenwoodElectionCanceled.pdf',
    );
    expect(parsed.municipality).toBe('Greenwood');
    expect(parsed.slug).toBe('greenwood');
    expect(parsed.canceled).toBe(true);
    expect(parsed.scheduledElectionDate).toBe('2027-01-16');
    expect(parsed.oathDate).toBe('2027-02-10');
    expect(parsed.termStartsMonth).toBe('2027-02');
    expect(parsed.winners).toEqual([
      {
        name: 'Jordan Ellis',
        officeTitle: 'Town Council',
        termYears: 2,
        termStartsOn: '2027-02-10',
        termStartsMonth: '2027-02',
        incumbent: null,
      },
      {
        name: 'Taylor Brooks',
        officeTitle: 'Town Council',
        termYears: 2,
        termStartsOn: '2027-02-10',
        termStartsMonth: '2027-02',
        incumbent: null,
      },
    ]);
  });

  it('parses Magnolia cancellation notice with February 2027 term starts and never defaults to January', () => {
    const noticeText = [
      'Town of Magnolia',
      '2027 Municipal Election Canceled',
      'Because no more candidates filed than open seats, no election will be held on January 11, 2027.',
      'Incumbents Morgan Reed and Casey Vance filed unopposed for two (2) Town Council seats for two-year terms beginning in February 2027.',
    ].join('\n');

    const parsed = parseDeCancellationNotice(
      noticeText,
      'https://elections.delaware.gov/municipality/magnolia/2027_MagnoliaCancellationNotice.pdf',
    );
    expect(parsed.municipality).toBe('Magnolia');
    expect(parsed.canceled).toBe(true);
    expect(parsed.scheduledElectionDate).toBe('2027-01-11');
    expect(parsed.oathDate).toBeNull();
    expect(parsed.termStartsMonth).toBe('2027-02');
    expect(parsed.winners).toEqual([
      {
        name: 'Morgan Reed',
        officeTitle: 'Town Council',
        termYears: 2,
        termStartsOn: null,
        termStartsMonth: '2027-02',
        incumbent: true,
      },
      {
        name: 'Casey Vance',
        officeTitle: 'Town Council',
        termYears: 2,
        termStartsOn: null,
        termStartsMonth: '2027-02',
        incumbent: true,
      },
    ]);

    // When no oath or start month is printed, never assume January.
    const undated = parseDeCancellationNotice(
      [
        'Town of Camden',
        'Notice of Election Cancellation',
        'Candidates declared elected:',
        'Mayor: Pat Quinn (2-year term)',
      ].join('\n'),
      'https://elections.delaware.gov/municipality/camden/2027_CamdenCanceled.pdf',
    );
    expect(undated.oathDate).toBeNull();
    expect(undated.termStartsMonth).toBeNull();
    expect(undated.winners).toEqual([
      {
        name: 'Pat Quinn',
        officeTitle: 'Mayor',
        termYears: 2,
        termStartsOn: null,
        termStartsMonth: null,
        incumbent: null,
      },
    ]);
  });
});
