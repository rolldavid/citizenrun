import { describe, expect, it } from 'vitest';
import { CA_STREAMLINE_CANDIDATES } from './ca-streamline-districts-data.ts';
import type { CaStreamlineCandidate } from './ca-streamline-districts-data.ts';
import {
  CA_STREAMLINE_DISTRICTS,
  caStreamlineDirectoryRows,
  caStreamlineDistrictTitle,
  matchesCaStreamlineCandidate,
  parseCaStreamlineBoardHtml,
  resolveCaStreamlineLetterHost,
} from './ca-streamline-districts.ts';

const NAME_CANDIDATE: CaStreamlineCandidate = {
  host: 'greenstonecsd',
  how: 'name',
  unit: 'Greenstone Community Services District',
  county: 'El Dorado County',
  selection: 'elected',
  seats: 5,
  unitKey: 'census:142032',
  unitsForHost: 1,
  slug: 'ca-greenstone-community-services-district-director',
};

const LETTER_CANDIDATES: readonly CaStreamlineCandidate[] = [
  {
    host: 'brcsd',
    how: 'letters',
    unit: 'Big River Community Services District',
    county: 'San Bernardino County',
    selection: 'elected',
    seats: 5,
    unitKey: 'census:189689',
    unitsForHost: 2,
    slug: 'ca-big-river-community-services-district-director',
  },
  {
    host: 'brcsd',
    how: 'letters',
    unit: 'Big Rock Community Services Dist',
    county: 'Del Norte County',
    selection: 'elected',
    seats: 5,
    unitKey: 'census:142007',
    unitsForHost: 2,
    slug: 'ca-big-rock-community-services-dist-director',
  },
];

describe('ca-streamline-districts', () => {
  it('registers all 324 candidate pairs across 229 unique California districts', () => {
    expect(CA_STREAMLINE_CANDIDATES).toHaveLength(324);
    expect(new Set(CA_STREAMLINE_CANDIDATES.map((c) => c.unitKey)).size).toBe(229);
    expect(CA_STREAMLINE_DISTRICTS.key).toBe('ca-streamline-districts');
    expect(caStreamlineDistrictTitle('Greenstone Community Services District', 'Director')).toBe(
      'Greenstone Community Services District Board of Directors',
    );
  });

  it('verifies name-bearing hosts by title and resolves letter-only hosts by home title and footer', () => {
    const validNameHtml =
      '<html><head><title>Board Members - Greenstone Community Services District</title></head>' +
      '<body><h1>Board Members</h1><footer>Placerville, CA 95667</footer></body></html>';
    expect(matchesCaStreamlineCandidate(validNameHtml, NAME_CANDIDATE)).toBe(true);

    const wrongStateHtml = validNameHtml.replace('CA 95667', 'OR 97201');
    expect(matchesCaStreamlineCandidate(wrongStateHtml, NAME_CANDIDATE)).toBe(false);

    const letterHomeHtml =
      '<html><head><title>Big River Community Services District</title></head>' +
      '<body><h1>Welcome to Big River CSD</h1><footer>Big River, CA 92242 — San Bernardino County</footer></body></html>';
    expect(resolveCaStreamlineLetterHost(letterHomeHtml, LETTER_CANDIDATES)?.unitKey).toBe(
      'census:189689',
    );

    // Out-of-state acronym host is rejected even if initials overlap.
    const otherStateLetterHtml =
      '<html><head><title>Big River Community Services District</title></head>' +
      '<body><h1>Welcome</h1><footer>Big River, TX 78701</footer></body></html>';
    expect(resolveCaStreamlineLetterHost(otherStateLetterHtml, LETTER_CANDIDATES)).toBeNull();
  });

  it('parses Streamline cards, excludes staff/managers, holds expired Dec 2026 terms, and strips PII', () => {
    const html = `
      <html>
        <head><title>Board Members - Greenstone Community Services District</title></head>
        <body>
          <main>
            <h1>Board Members</h1>
            <article><a class="inner" href="/a"><header><h3>Jordan Avery</h3></header>
              <p class="teaser"><strong>Position:</strong> President<br><strong>Term:</strong> Expires December 2028<br><strong>Email:</strong> omit@example.test<br></p>
            </a></article>
            <article><a class="inner" href="/b"><header><h3>Morgan Ellis</h3></header>
              <p class="teaser"><strong>Position:</strong> Director<br><strong>Term:</strong> Expires December 2026<br><strong>Phone:</strong> 555-010-2222<br></p>
            </a></article>
            <article><a class="inner" href="/c"><header><h3>Casey Quinn</h3></header>
              <p class="teaser"><strong>Position:</strong> General Manager<br><strong>Term:</strong> N/A<br></p>
            </a></article>
            <article><a class="inner" href="/d"><header><h3>Taylor Brooks</h3></header>
              <p class="teaser"><strong>Position:</strong> Vice President<br><strong>Term:</strong> 2024 - 2028<br></p>
            </a></article>
            <article><a class="inner" href="/e"><header><h3>Seat Vacant</h3></header>
              <p class="teaser"><strong>Position:</strong> Director<br><strong>Term:</strong> 2024 - 2028<br></p>
            </a></article>
          </main>
          <footer>Placerville, CA 95667</footer>
        </body>
      </html>
    `;
    const parsed = parseCaStreamlineBoardHtml(html, NAME_CANDIDATE, '2026-12-30');
    expect(parsed).not.toBeNull();
    if (parsed === null) throw new Error('expected parsed');
    expect(parsed.members.map((m) => [m.name, m.role, m.termEnd])).toEqual([
      ['Jordan Avery', 'President', '2028-12'],
      ['Taylor Brooks', 'Vice President', '2028'],
    ]);
    expect(parsed.heldExpired).toBe(1);
    expect(parsed.skippedStaff).toBe(1);
    expect(parsed.vacancies).toBe(1);
    expect(JSON.stringify(parsed)).not.toMatch(/omit@example\.test|555-010-2222/u);

    const rows = caStreamlineDirectoryRows(
      NAME_CANDIDATE,
      parsed,
      'https://greenstonecsd.specialdistrict.org/board-members',
      '2026-12-30',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      directory: 'ca-streamline-districts',
      unit: {
        state: 'CA',
        name: 'Greenstone Community Services District',
        kind: 'special_district',
      },
      officeTitle: 'Director',
      termEnd: '2028-12',
    });
  });

  it('parses cardless Streamline table and bullet-list layouts cleanly', () => {
    const tableHtml = `
      <html>
        <head><title>Board Members - Greenstone Community Services District</title></head>
        <body>
          <main>
            <h1>Board of Directors</h1>
            <table>
              <tr><th>Name</th><th>Position</th><th>Term</th><th>Contact</th></tr>
              <tr><td>Robin Harper</td><td>President</td><td>Expires Dec 2028</td><td>robin@example.test 555-019-9999</td></tr>
              <tr><td>Drew Parker</td><td>Director</td><td>Expires Dec 2028</td><td>drew@example.test</td></tr>
              <tr><td>Sam Mercer</td><td>District Clerk</td><td>Staff</td><td>clerk@example.test</td></tr>
              <tr><td>Vacant</td><td>Director</td><td>Expires Dec 2028</td><td></td></tr>
            </table>
          </main>
          <footer>Placerville, CA 95667</footer>
        </body>
      </html>
    `;
    const fromTable = parseCaStreamlineBoardHtml(tableHtml, NAME_CANDIDATE, '2026-12-30');
    expect(fromTable?.members.map((m) => m.name)).toEqual(['Robin Harper', 'Drew Parker']);
    expect(fromTable?.skippedStaff).toBe(1);
    expect(fromTable?.vacancies).toBe(1);
    expect(JSON.stringify(fromTable)).not.toMatch(/example\.test|555-019/u);

    const listHtml = `
      <html>
        <head><title>Board Members - Greenstone Community Services District</title></head>
        <body>
          <main>
            <h1>Board of Directors</h1>
            <ul>
              <li>Avery Jordan - President (Term expires Dec 2028)</li>
              <li>Quinn Morgan - Director (Term expires Dec 2028)</li>
              <li>Riley West - General Manager</li>
            </ul>
          </main>
          <footer>Placerville, CA 95667</footer>
        </body>
      </html>
    `;
    const fromList = parseCaStreamlineBoardHtml(listHtml, NAME_CANDIDATE, '2026-12-30');
    expect(fromList?.members.map((m) => m.name)).toEqual(['Avery Jordan', 'Quinn Morgan']);
    expect(fromList?.skippedStaff).toBe(1);
  });
});
