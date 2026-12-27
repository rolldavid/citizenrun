import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { federalHolidays } from '@citizenrun/rules';
import { resolveDeMunicipalFiling } from '@citizenrun/rules/states/de/charter-filing';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  VERIFIED_DE_SOLICITATION_NOTICES_2027,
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
      notice: frankford,
    });
    expect(resolved.source).toBe('solicitation_notice');
    expect(resolved.closesOn).toBe('2027-01-15');
    expect(resolved.closesTime).toBe('16:30');
    expect(resolved.solicitationOpensOn).toBe('2026-12-26');
  });
});
