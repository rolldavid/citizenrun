import { describe, expect, it } from 'vitest';
import { buildHostGovernmentIndex, guardBoardPage } from './board-guard.ts';
import type { GovernmentUnitProfile, GuardRowInput } from './board-guard.ts';
import { buildBoardPage, readBoardByWinnerKey } from './winner-key.ts';

function rowsFromAllCandidates(page: ReturnType<typeof buildBoardPage>): GuardRowInput[] {
  return page.candidates.map((cand) => ({
    name: cand.name,
    nameKey: cand.key,
    segmentIndex: cand.segmentIndex,
    charStart: cand.charStart,
    charEnd: cand.charEnd,
    matchedWinner: cand.matchedWinner,
  }));
}

describe('board-guard heading-scoped exclusion (Fix a)', () => {
  it('excludes a Planning Commission sub-section below a City Council while keeping council rows', () => {
    const html = `
      <html>
        <head><title>City Council - City of Oakridge</title></head>
        <body>
          <main>
            <h1>Oakridge City Government</h1>
            <h2>City Council</h2>
            <ul>
              <li>Robert Miller - Councilmember, Ward 1</li>
              <li>Maria Garcia - Councilmember, Ward 2</li>
              <li>David Chen - Councilmember, Ward 3</li>
              <li>Patricia Johnson - Councilmember, Ward 4</li>
            </ul>
            <h2>Planning Commission</h2>
            <ul>
              <li>Steven Adams - Commissioner</li>
              <li>Nancy Baker - Commissioner</li>
              <li>Paul Clark - Commissioner</li>
            </ul>
          </main>
        </body>
      </html>
    `;

    const page = buildBoardPage({
      url: 'https://www.oakridge.gov/city-council',
      html,
      kind: 'city',
      winners: ['Robert Miller'],
    });
    const unit: GovernmentUnitProfile = {
      name: 'OAKRIDGE CITY',
      kind: 'city',
      state: 'OR',
      website: 'https://www.oakridge.gov',
      county: 'LANE',
    };

    // Pass all extracted names (both City Council and Planning Commission) to verify the guard
    // enforces heading-scoped exclusion independently.
    const guardResult = guardBoardPage({
      unit,
      page,
      rows: rowsFromAllCandidates(page),
    });

    expect(guardResult.accepted).toBe(true);
    expect(guardResult.reason).toBe('ok');
    expect(guardResult.keptRows.map((r) => r.name)).toEqual([
      'Robert Miller',
      'Maria Garcia',
      'David Chen',
      'Patricia Johnson',
    ]);
    expect(
      guardResult.droppedRows
        .filter((d) => d.reason === 'other_board_section')
        .map((d) => d.row.name),
    ).toEqual(['Steven Adams', 'Nancy Baker', 'Paul Clark']);
  });

  it('still rejects a standalone Planning Commission page as another_board', () => {
    const html = `
      <html>
        <head><title>Planning Commission - City of Oakridge</title></head>
        <body>
          <main>
            <h1>Oakridge Planning Commission</h1>
            <ul>
              <li>Steven Adams - Commissioner</li>
              <li>Nancy Baker - Commissioner</li>
              <li>Paul Clark - Commissioner</li>
            </ul>
          </main>
        </body>
      </html>
    `;

    const page = buildBoardPage({
      url: 'https://www.oakridge.gov/planning-commission',
      html,
      kind: 'city',
    });
    const result = guardBoardPage({
      unit: {
        name: 'OAKRIDGE CITY',
        kind: 'city',
        state: 'OR',
        website: 'https://www.oakridge.gov',
      },
      page,
      rows: rowsFromAllCandidates(page),
    });

    expect(result.accepted).toBe(false);
    expect(result.reason).toBe('another_board');
  });
});

describe('board-guard elected Director vs staff Director distinction (Fix b)', () => {
  it('accepts elected Water District Directors while rejecting Finance Director and Executive Director', () => {
    const html = `
      <html>
        <head><title>Board of Directors - Valley Water District</title></head>
        <body>
          <main>
            <h1>Valley Water District Board of Directors</h1>
            <div class="directors">
              <div class="card"><h3>Elena Rodriguez</h3><p>Director</p></div>
              <div class="card"><h3>Kenneth Wright</h3><p>Board Director</p></div>
              <div class="card"><h3>Susan Bennett</h3><p>Director, Division 3</p></div>
              <div class="card"><h3>Michael Foster</h3><p>Director, Division 4</p></div>
              <div class="card"><h3>Gregory Stone</h3><p>Finance Director</p></div>
              <div class="card"><h3>Laura Nelson</h3><p>Executive Director</p></div>
              <div class="card"><h3>Daniel Kim</h3><p>Director of Operations</p></div>
            </div>
          </main>
        </body>
      </html>
    `;

    const page = buildBoardPage({
      url: 'https://www.valleywaterdistrict.org/board-of-directors',
      html,
      kind: 'special',
      winners: ['Elena Rodriguez'],
    });
    const unit: GovernmentUnitProfile = {
      name: 'VALLEY WATER DISTRICT',
      kind: 'special',
      functionCode: '91',
      functionName: 'Water Supply',
      state: 'CA',
      website: 'https://www.valleywaterdistrict.org',
    };

    const guardResult = guardBoardPage({
      unit,
      page,
      rows: rowsFromAllCandidates(page),
    });

    expect(guardResult.accepted).toBe(true);
    expect(guardResult.keptRows.map((r) => r.name)).toEqual([
      'Elena Rodriguez',
      'Kenneth Wright',
      'Susan Bennett',
      'Michael Foster',
    ]);
    expect(
      guardResult.droppedRows.filter((d) => d.reason === 'staff_title').map((d) => d.row.name),
    ).toEqual(['Gregory Stone', 'Laura Nelson', 'Daniel Kim']);

    // Also confirm end-to-end winner-key reader + guard accepts all 4 elected directors.
    const wk = readBoardByWinnerKey(page);
    expect(wk.status).toBe('ok');
    const wkGuarded = guardBoardPage({ unit, page, rows: wk.rows });
    expect(wkGuarded.accepted).toBe(true);
    expect(wkGuarded.keptRows.map((r) => r.name)).toEqual([
      'Elena Rodriguez',
      'Kenneth Wright',
      'Susan Bennett',
      'Michael Foster',
    ]);
  });

  it('accepts School Board Directors while rejecting Curriculum Director and Superintendent', () => {
    const html = `
      <html>
        <head><title>Board of School Directors - Pine Valley School District</title></head>
        <body>
          <main>
            <h1>Pine Valley School District Board of School Directors</h1>
            <table>
              <tbody>
                <tr><td>Rachel Green</td><td>Director</td></tr>
                <tr><td>Samuel Carter</td><td>Director</td></tr>
                <tr><td>James Porter</td><td>Board Director</td></tr>
                <tr><td>Linda Morales</td><td>Director, Region 4</td></tr>
                <tr><td>Charles Reed</td><td>Curriculum Director</td></tr>
                <tr><td>Diane Phillips</td><td>Superintendent</td></tr>
              </tbody>
            </table>
          </main>
        </body>
      </html>
    `;

    const page = buildBoardPage({
      url: 'https://www.pinevalleyschools.org/school-board',
      html,
      kind: 'school',
      winners: ['Rachel Green'],
    });
    const guardResult = guardBoardPage({
      unit: {
        name: 'PINE VALLEY SCHOOL DISTRICT',
        kind: 'school',
        state: 'PA',
        website: 'https://www.pinevalleyschools.org',
      },
      page,
      rows: rowsFromAllCandidates(page),
    });

    expect(guardResult.accepted).toBe(true);
    expect(guardResult.keptRows.map((r) => r.name)).toEqual([
      'Rachel Green',
      'Samuel Carter',
      'James Porter',
      'Linda Morales',
    ]);
    expect(
      guardResult.droppedRows.filter((d) => d.reason === 'staff_title').map((d) => d.row.name),
    ).toEqual(['Charles Reed', 'Diane Phillips']);
  });

  it('rejects Finance Director and bare Director on a City Council page', () => {
    const html = `
      <html>
        <head><title>City Council - City of Fairview</title></head>
        <body>
          <main>
            <h1>Fairview City Council</h1>
            <ul>
              <li>Robert Miller - Councilmember</li>
              <li>Maria Garcia - Councilmember</li>
              <li>David Chen - Councilmember</li>
              <li>Gregory Stone - Finance Director</li>
              <li>Arthur Baker - Director</li>
            </ul>
          </main>
        </body>
      </html>
    `;

    const page = buildBoardPage({
      url: 'https://www.fairview.gov/city-council',
      html,
      kind: 'city',
    });
    const guardResult = guardBoardPage({
      unit: {
        name: 'FAIRVIEW CITY',
        kind: 'city',
        state: 'TX',
        website: 'https://www.fairview.gov',
      },
      page,
      rows: rowsFromAllCandidates(page),
    });

    expect(guardResult.accepted).toBe(true);
    expect(guardResult.keptRows.map((r) => r.name)).toEqual([
      'Robert Miller',
      'Maria Garcia',
      'David Chen',
    ]);
    expect(
      guardResult.droppedRows.filter((d) => d.reason === 'staff_title').map((d) => d.row.name),
    ).toEqual(['Gregory Stone', 'Arthur Baker']);
  });
});

describe('board-guard appointed cemetery, library, and authority rejection (Fix c)', () => {
  it('rejects cemetery boards by default and accepts only when provenElected is true', () => {
    const html = `
      <html>
        <head><title>Board of Trustees - Evergreen Cemetery District</title></head>
        <body>
          <main>
            <h1>Evergreen Cemetery District Board of Trustees</h1>
            <ul>
              <li>Robert Miller - Trustee</li>
              <li>Maria Garcia - Trustee</li>
              <li>David Chen - Trustee</li>
            </ul>
          </main>
        </body>
      </html>
    `;
    const page = buildBoardPage({
      url: 'https://www.evergreencemetery.org/board',
      html,
      kind: 'special',
    });

    const unproven = guardBoardPage({
      unit: {
        name: 'EVERGREEN CEMETERY DISTRICT',
        kind: 'special',
        functionCode: '03',
        functionName: 'Cemeteries',
        state: 'CA',
        website: 'https://www.evergreencemetery.org',
      },
      page,
      rows: rowsFromAllCandidates(page),
    });
    expect(unproven.accepted).toBe(false);
    expect(unproven.reason).toBe('appointed_cemetery_or_library_board');

    const proven = guardBoardPage({
      unit: {
        name: 'EVERGREEN CEMETERY DISTRICT',
        kind: 'special',
        functionCode: '03',
        functionName: 'Cemeteries',
        state: 'CA',
        website: 'https://www.evergreencemetery.org',
        provenElected: true,
      },
      page,
      rows: rowsFromAllCandidates(page),
    });
    expect(proven.accepted).toBe(true);
    expect(proven.keptRows).toHaveLength(3);
  });

  it('rejects library boards unless provenElected, and still rejects if page text says appointed', () => {
    const electedHtml = `
      <html>
        <head><title>Board of Trustees - Lakeside Library District</title></head>
        <body>
          <main>
            <h1>Lakeside Library District Board of Trustees</h1>
            <ul>
              <li>Robert Miller - Trustee</li>
              <li>Maria Garcia - Trustee</li>
              <li>David Chen - Trustee</li>
            </ul>
          </main>
        </body>
      </html>
    `;
    const appointedHtml = `
      <html>
        <head><title>Board of Trustees - Lakeside Library District</title></head>
        <body>
          <main>
            <h1>Lakeside Library District Board of Trustees</h1>
            <p>Board trustees are appointed by the County Board of Supervisors for four-year terms.</p>
            <ul>
              <li>Robert Miller - Trustee</li>
              <li>Maria Garcia - Trustee</li>
              <li>David Chen - Trustee</li>
            </ul>
          </main>
        </body>
      </html>
    `;

    const electedPage = buildBoardPage({
      url: 'https://www.lakesidelibrary.org/board',
      html: electedHtml,
      kind: 'special',
    });

    // Even in a state where some library districts are elected (e.g. IL), require explicit proof.
    const unproven = guardBoardPage({
      unit: {
        name: 'LAKESIDE LIBRARY DISTRICT',
        kind: 'special',
        functionCode: '52',
        functionName: 'Libraries',
        state: 'IL',
        website: 'https://www.lakesidelibrary.org',
      },
      page: electedPage,
      rows: rowsFromAllCandidates(electedPage),
    });
    expect(unproven.accepted).toBe(false);
    expect(unproven.reason).toBe('appointed_cemetery_or_library_board');

    const proven = guardBoardPage({
      unit: {
        name: 'LAKESIDE LIBRARY DISTRICT',
        kind: 'special',
        functionCode: '52',
        functionName: 'Libraries',
        state: 'IL',
        website: 'https://www.lakesidelibrary.org',
        provenElected: true,
      },
      page: electedPage,
      rows: rowsFromAllCandidates(electedPage),
    });
    expect(proven.accepted).toBe(true);

    const appointedPage = buildBoardPage({
      url: 'https://www.lakesidelibrary.org/board',
      html: appointedHtml,
      kind: 'special',
    });
    const saysAppointed = guardBoardPage({
      unit: {
        name: 'LAKESIDE LIBRARY DISTRICT',
        kind: 'special',
        functionCode: '52',
        functionName: 'Libraries',
        state: 'IL',
        website: 'https://www.lakesidelibrary.org',
        provenElected: true,
      },
      page: appointedPage,
      rows: rowsFromAllCandidates(appointedPage),
    });
    expect(saysAppointed.accepted).toBe(false);
    expect(saysAppointed.reason).toBe('page_says_appointed');
  });

  it('rejects normally-appointed authorities and detects shared-host general government sites', () => {
    const html = `
      <html>
        <head><title>Board of Commissioners - Metro Housing Authority</title></head>
        <body>
          <main>
            <h1>Metro Housing Authority Board of Commissioners</h1>
            <ul>
              <li>Robert Miller - Commissioner</li>
              <li>Maria Garcia - Commissioner</li>
              <li>David Chen - Commissioner</li>
            </ul>
          </main>
        </body>
      </html>
    `;
    const page = buildBoardPage({
      url: 'https://www.metrohousing.org/board',
      html,
      kind: 'special',
    });
    const housingRes = guardBoardPage({
      unit: {
        name: 'METRO HOUSING AUTHORITY',
        kind: 'special',
        functionCode: '50',
        state: 'OH',
        website: 'https://www.metrohousing.org',
      },
      page,
      rows: rowsFromAllCandidates(page),
    });
    expect(housingRes.accepted).toBe(false);
    expect(housingRes.reason).toBe('normally_appointed_district');

    // Shared domain check: special district hosted on a city website where the page context
    // does not name the special district.
    const sharedHostHtml = `
      <html>
        <head><title>Board of Directors - Utility Board</title></head>
        <body>
          <main>
            <h1>Board of Directors</h1>
            <p>Serving Riverbend Fire Protection District and surrounding areas.</p>
            <ul>
              <li>Robert Miller - Director</li>
              <li>Maria Garcia - Director</li>
              <li>David Chen - Director</li>
            </ul>
          </main>
        </body>
      </html>
    `;
    const homeHtml = `<html><head><title>City of Riverbend</title></head><body><h1>City of Riverbend</h1></body></html>`;
    const sharedPage = buildBoardPage({
      url: 'https://www.riverbend.gov/board',
      html: sharedHostHtml,
      kind: 'special',
    });
    const homePage = buildBoardPage({
      url: 'https://www.riverbend.gov/',
      html: homeHtml,
      kind: 'special',
    });
    const hostIndex = buildHostGovernmentIndex([
      {
        active: true,
        webAddress: 'https://www.riverbend.gov',
        sourceKind: 1,
        unitType: '2',
        unitName: 'RIVERBEND CITY',
      },
    ]);

    const sharedRes = guardBoardPage({
      unit: {
        name: 'RIVERBEND FIRE PROTECTION DISTRICT',
        kind: 'special',
        functionCode: '24',
        state: 'WA',
        website: 'https://www.riverbend.gov',
      },
      page: sharedPage,
      homePage,
      hostIndex,
      rows: rowsFromAllCandidates(sharedPage),
    });
    expect(sharedRes.accepted).toBe(false);
    expect(sharedRes.reason).toBe('site_belongs_to_another_government');
  });
});
