import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { federalHolidays } from '@citizenrun/rules';
import { resolveDeMunicipalFiling } from '@citizenrun/rules/states/de/charter-filing';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  VERIFIED_DE_SOLICITATION_NOTICES_2027,
  parseDeCancellationIndex,
  parseDeCancellationNotice,
  parseDeMunicipalElectionTables,
  parseDeMunicipalityIndex,
  parseDeSolicitationNotice,
} from './de-municipal-notices.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'de-municipal-notices');

async function loadFixtureText(name: string): Promise<{ text: string; url: string }> {
  const { bytes, meta } = await readSavedSample(join(FIXTURES, name));
  return { text: new TextDecoder().decode(bytes), url: meta.url };
}

describe('Delaware municipal election tables and Candidate Solicitation Notice parser', () => {
  it('parses the 3 live county tables, strips HTML comments, and deduplicates Smyrna and Milford', async () => {
    const { text: html, url } = await loadFixtureText('municipality-index.html');
    const rows = parseDeMunicipalElectionTables(html, url);

    // 53 municipalities + Lewes BPW = 54 unique rows: 50 held, 2 cancelled, 2 no election.
    expect(rows).toHaveLength(54);
    expect(rows.filter((r) => r.status === 'held')).toHaveLength(50);
    expect(
      rows
        .filter((r) => r.status === 'cancelled')
        .map((r) => r.slug)
        .sort(),
    ).toEqual(['greenwood', 'magnolia']);
    expect(
      rows
        .filter((r) => r.status === 'no_election')
        .map((r) => r.slug)
        .sort(),
    ).toEqual(['delmar', 'kenton']);

    const smyrna = rows.find((r) => r.slug === 'smyrna');
    expect(smyrna?.counties).toEqual(['New Castle', 'Kent']);
    expect(smyrna?.electionDate).toBe('2027-04-27');

    const milford = rows.find((r) => r.slug === 'milford');
    expect(milford?.counties).toEqual(['Kent', 'Sussex']);
    expect(milford?.electionDate).toBe('2027-04-24');

    const frankford = rows.find((r) => r.slug === 'frankford');
    expect(frankford?.electionDate).toBe('2027-02-06');
    expect(frankford?.solicitationUrl).toBe(
      'https://elections.delaware.gov/municipality/frankford/2027_FrankfordCandidateSolicitationNotice.pdf',
    );

    const links = parseDeMunicipalityIndex(html, url);
    expect(links.map((l) => l.slug).sort()).toEqual([
      'bethel',
      'ellendale',
      'frankford',
      'greenwood',
      'magnolia',
      'milton',
    ]);
  });

  it('ignores commented-out archive rows in HTML tables and links', () => {
    const html = `<!doctype html><html><body>
      <!-- <a href="/municipality/oldtown/2024_OldTownCandidateSolicitationNotice.pdf">Old</a> -->
      <table>
        <tr><th>City/Town</th><th>Info</th><th>Election Date</th><th>Notices</th></tr>
        <!-- <tr><td>Old Town</td><td></td><td>Saturday, January 4th, 2025</td><td></td></tr> -->
        <tr><td>Frankford</td><td></td><td>Saturday, February 6th, 2027</td><td><a href="/municipality/frankford/2027_FrankfordCandidateSolicitationNotice.pdf">Candidate Solicitation</a></td></tr>
      </table>
    </body></html>`;

    expect(parseDeMunicipalElectionTables(html).map((r) => r.slug)).toEqual(['frankford']);
    expect(parseDeMunicipalityIndex(html).map((l) => l.slug)).toEqual(['frankford']);
  });

  it('parses all 6 saved official 2027 Candidate Solicitation Notice text layers cleanly', async () => {
    const cases: readonly {
      file: string;
      municipality: string;
      electionDate: string;
      closesOn: string;
      closesTime: string;
      seatCount: number;
      termYears: number | null;
    }[] = [
      {
        file: '2027-bethel-solicitation.txt',
        municipality: 'Bethel',
        electionDate: '2027-02-20',
        closesOn: '2027-01-13',
        closesTime: '15:00',
        seatCount: 1,
        termYears: 3,
      },
      {
        file: '2027-ellendale-solicitation.txt',
        municipality: 'Ellendale',
        electionDate: '2027-01-02',
        closesOn: '2026-12-10',
        closesTime: '14:00',
        seatCount: 2,
        termYears: null,
      },
      {
        file: '2027-frankford-solicitation.txt',
        municipality: 'Frankford',
        electionDate: '2027-02-06',
        closesOn: '2027-01-15',
        closesTime: '16:30',
        seatCount: 2,
        termYears: 2,
      },
      {
        file: '2027-greenwood-solicitation.txt',
        municipality: 'Greenwood',
        electionDate: '2027-01-16',
        closesOn: '2026-12-11',
        closesTime: '17:00',
        seatCount: 2,
        termYears: 2,
      },
      {
        file: '2027-magnolia-solicitation.txt',
        municipality: 'Magnolia',
        electionDate: '2027-01-11',
        closesOn: '2026-11-09',
        closesTime: '18:00',
        seatCount: 2,
        termYears: 2,
      },
      {
        file: '2027-milton-solicitation.txt',
        municipality: 'Milton',
        electionDate: '2027-03-06',
        closesOn: '2027-01-05',
        closesTime: '17:00',
        seatCount: 2,
        termYears: 3,
      },
    ];

    for (const c of cases) {
      const { text, url } = await loadFixtureText(c.file);
      const parsed = parseDeSolicitationNotice(text, url);
      expect(parsed.municipality, c.file).toBe(c.municipality);
      expect(parsed.electionDate, c.file).toBe(c.electionDate);
      expect(parsed.closesOn, c.file).toBe(c.closesOn);
      expect(parsed.closesTime, c.file).toBe(c.closesTime);
      expect(parsed.seats[0]?.seatCount, c.file).toBe(c.seatCount);
      expect(parsed.seats[0]?.termYears, c.file).toBe(c.termYears);
      expect(parsed.eligibility.length, c.file).toBeGreaterThanOrEqual(1);
      // Zero contact PII in extracted fields.
      expect(parsed.whereToFile ?? '').not.toMatch(/@|302-\d{3}-\d{4}/u);
      for (const item of parsed.eligibility) {
        expect(item).not.toMatch(/@|302-\d{3}-\d{4}/u);
      }
    }

    // Frankford end-to-end integration with charter-filing rules: notice supplies 2027-01-15 16:30.
    const frankford = VERIFIED_DE_SOLICITATION_NOTICES_2027.find(
      (n) => n.municipality === 'Frankford',
    );
    expect(frankford).toBeDefined();
    const resolved = resolveDeMunicipalFiling({
      municipality: 'Frankford',
      electionDate: '2027-02-06',
      holidays: (year) => ({ state: 'DE', year, holidays: federalHolidays(year) }),
      notice: frankford ?? null,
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
