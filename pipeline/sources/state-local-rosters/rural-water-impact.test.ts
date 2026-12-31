import { describe, expect, it } from 'vitest';
import { RURAL_WATER_IMPACT_SITES } from './rural-water-impact-data.ts';
import type { RuralWaterImpactSite } from './rural-water-impact-data.ts';
import { RURAL_WATER_IMPACT_SOURCE, parseRuralWaterImpactHtml } from './rural-water-impact.ts';

const SITE: RuralWaterImpactSite = {
  unitKey: 'census:250906',
  state: 'TX',
  body: 'North Collin Sud of Collin County',
  county: 'Collin County',
  url: 'https://www.northcollinsud.com/board-members',
  seats: 7,
};

describe('rural-water-impact', () => {
  it('registers verified elected Rural Water Impact / MunicipalImpact sites across states', () => {
    expect(RURAL_WATER_IMPACT_SITES.length).toBeGreaterThanOrEqual(70);
    expect(RURAL_WATER_IMPACT_SOURCE.key).toBe('rural-water-impact-boards');
    expect(
      RURAL_WATER_IMPACT_SITES.some((s) => s.unitKey === 'census:250906' && s.seats === 7),
    ).toBe(true);
    expect(
      RURAL_WATER_IMPACT_SITES.some((s) => s.unitKey === 'census:237211' && s.seats === 10),
    ).toBe(true);
  });

  it('reads Position/Name/Contact table, excludes staff and appointed persons, counts vacancies, and drops contacts', () => {
    const html = `
      <html>
        <head><title>Board Members | North Collin Special Utility District</title></head>
        <body>
          <main>
            <h1>Board Members</h1>
            <p>We will be listing this information soon.</p>
            <table>
              <tr><th>Position</th><th>Name</th><th>Contact</th></tr>
              <tr><td>President</td><td>Jordan Avery</td><td>555-010-1111 president@example.test</td></tr>
              <tr><td>Vice President</td><td>Morgan Ellis</td><td>555-010-2222 vp@example.test</td></tr>
              <tr><td>Secretary/Treasurer</td><td>Casey Quinn</td><td>555-010-3333</td></tr>
              <tr><td>Director</td><td>Vacant</td><td></td></tr>
              <tr><td>General Manager</td><td>Taylor Brooks</td><td>gm@example.test</td></tr>
              <tr><td>Director (Appointed)</td><td>Riley Mercer</td><td>riley@example.test</td></tr>
              <tr><td>District Bookkeeper</td><td>Drew Harper</td><td>books@example.test</td></tr>
            </table>
          </main>
          <footer>Melissa, TX 75454</footer>
        </body>
      </html>
    `;
    const parsed = parseRuralWaterImpactHtml(html, SITE, '2026-12-30');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.members.map((m) => [m.name, m.position])).toEqual([
      ['Jordan Avery', 'President'],
      ['Morgan Ellis', 'Vice President'],
      ['Casey Quinn', 'Secretary/Treasurer'],
    ]);
    expect(parsed.vacancies).toBe(1);
    expect(parsed.skippedStaff).toBe(3);
    expect(parsed.footerState).toBe('TX');
    expect(parsed.footerZip).toBe('75454');
    expect(JSON.stringify(parsed)).not.toMatch(/555-010|example\.test/u);
  });

  it('parses inline line layouts while rejecting 404 redirects and cross-state namesake footers', () => {
    const inlineHtml = `
      <html>
        <head><title>Board Members | North Collin Special Utility District</title></head>
        <body>
          <main>
            <h1>Board Members</h1>
            <p>We will be listing this information soon.</p>
            <ul>
              <li>Robin Parker, President, 2025 to 2029</li>
              <li>Alex Mercer, Director, 2024 to 2028</li>
              <li>Sam Brooks, Operator, 2024 to 2028</li>
            </ul>
          </main>
          <footer>Melissa, TX 75454</footer>
        </body>
      </html>
    `;
    const ok = parseRuralWaterImpactHtml(inlineHtml, SITE, '2026-12-30');
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.members.map((m) => [m.name, m.termEnd])).toEqual([
        ['Robin Parker', '2029'],
        ['Alex Mercer', '2028'],
      ]);
      expect(ok.skippedStaff).toBe(1);
    }

    // Redirect to /404.html is refused.
    const notFound =
      '<html><head><title>404 | North Collin SUD</title></head><body>404</body></html>';
    expect(parseRuralWaterImpactHtml(notFound, SITE, '2026-12-30').kind).toBe('not_found');

    // Cross-state namesake footer (Oregon instead of Texas) places nobody.
    const wrongState = inlineHtml.replace('Melissa, TX 75454', 'Springfield, OR 97477');
    expect(parseRuralWaterImpactHtml(wrongState, SITE, '2026-12-30').kind).toBe('wrong_state');
  });

  it('preserves Subdistrict/Ward/Zone seat labels and keeps omitted subdistricts unknown rather than vacant', () => {
    const andrewSite: RuralWaterImpactSite = {
      unitKey: 'census:291001',
      state: 'MO',
      body: 'Andrew County Public Water Supply District #1',
      county: 'Andrew County',
      url: 'https://pwsd1andrewcountymo.myruralwater.com/board-members',
      seats: 5,
    };
    const html = `
      <html>
        <head><title>Board Members | Andrew County Public Water Supply District #1</title></head>
        <body>
          <main>
            <h1>Board Members</h1>
            <table>
              <tr><th>Position</th><th>Name</th><th>Contact</th></tr>
              <tr><td>Subdistrict 2 - President</td><td>Alice Rivera</td><td>555-019-2222</td></tr>
              <tr><td>Subdistrict 3</td><td>Devon Carter</td><td>555-019-3333</td></tr>
              <tr><td>Subdistrict 4</td><td>Jordan Patel</td><td>555-019-4444</td></tr>
              <tr><td>Subdistrict 5 - Secretary</td><td>Morgan Ellis</td><td>555-019-5555</td></tr>
              <tr><td>District Clerk</td><td>Taylor Brooks</td><td>clerk@example.test</td></tr>
            </table>
          </main>
          <footer>Savannah, MO 64485</footer>
        </body>
      </html>
    `;
    const parsed = parseRuralWaterImpactHtml(html, andrewSite, '2026-12-30');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.members.map((m) => [m.name, m.seat])).toEqual([
      ['Alice Rivera', 'Subdistrict 2'],
      ['Devon Carter', 'Subdistrict 3'],
      ['Jordan Patel', 'Subdistrict 4'],
      ['Morgan Ellis', 'Subdistrict 5'],
    ]);
    // Subdistrict 1 is omitted from the table, NOT explicitly marked Vacant.
    expect(parsed.vacancies).toBe(0);
    expect(parsed.skippedStaff).toBe(1);
    expect(JSON.stringify(parsed)).not.toMatch(/555-019|example\.test/u);
  });

  it('extracts Ward and Zone seat labels in inline board layouts', () => {
    const html = `
      <html>
        <head><title>Board Members | North Collin Special Utility District</title></head>
        <body>
          <main>
            <h1>Board Members</h1>
            <ul>
              <li>Casey Quinn, Director Ward 2, 2025 to 2029</li>
              <li>Skyler Monroe, Zone 4 Trustee, 2024 to 2028</li>
            </ul>
          </main>
          <footer>Melissa, TX 75454</footer>
        </body>
      </html>
    `;
    const parsed = parseRuralWaterImpactHtml(html, SITE, '2026-12-30');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.members.map((m) => [m.name, m.seat])).toEqual([
      ['Casey Quinn', 'Ward 2'],
      ['Skyler Monroe', 'Zone 4'],
    ]);
    expect(parsed.vacancies).toBe(0);
  });
});
