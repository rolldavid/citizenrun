import { describe, expect, it } from 'vitest';
import { readBodyPage } from '../crawlers/parsers/bodies/index.ts';
import { rowCarriesContact } from '../sources/state-local-rosters/types.ts';
import {
  classifyParentSquareRole,
  extractParentSquareBoardMembers,
  isParentSquareBoardPage,
  toParentSquareDirectoryRows,
} from './parentsquare-boards.ts';

const PARENTSQUARE_BOARD_HTML = `<!doctype html>
<html>
<head>
  <title>Board of Education | Oakridge Unified School District</title>
  <link rel="stylesheet" href="https://cdn.parentsquare.com/smartsites/theme.css">
</head>
<body>
  <main data-ps-component="board-roster">
    <h1>Board of Education</h1>
    <div class="ps-staff-card" data-ps-staff-id="101" data-ps-area="Trustee Area 1">
      <h3 class="ps-staff-name">Clara Montoya</h3>
      <p class="ps-staff-title">Board President</p>
      <p class="ps-term">Term Expires: 2028</p>
      <a class="ps-email" href="mailto:cmontoya@oakridgeusd.example.org">cmontoya@oakridgeusd.example.org</a>
      <span class="ps-phone">555-555-0101</span>
    </div>
    <div class="ps-staff-card" data-ps-staff-id="102" data-ps-area="Trustee Area 2">
      <h3 class="ps-staff-name">Darius Bennett</h3>
      <p class="ps-staff-title">Vice President</p>
      <p class="ps-term">Term: 2024-2028</p>
    </div>
    <div class="ps-staff-card" data-ps-staff-id="103" data-ps-area="Trustee Area 3">
      <h3 class="ps-staff-name">Keiko Watanabe</h3>
      <p class="ps-staff-title">Clerk</p>
      <p class="ps-term">Term Ends Dec 2026</p>
    </div>
    <div class="ps-staff-card" data-ps-staff-id="104" data-ps-area="Zone 4">
      <h3 class="ps-staff-name">Samuel Okafor</h3>
      <p class="ps-staff-title">Trustee</p>
      <p class="ps-term">Expires 2028</p>
    </div>
    <div class="ps-staff-card" data-ps-staff-id="105" data-ps-area="Zone 5">
      <h3 class="ps-staff-name">Vacant</h3>
      <p class="ps-staff-title">Trustee</p>
      <p class="ps-term">Term Expires 2028</p>
    </div>
    <div class="ps-staff-card" data-ps-staff-id="201">
      <h3 class="ps-staff-name">Dr. Victor Sterling</h3>
      <p class="ps-staff-title">Superintendent</p>
    </div>
    <div class="ps-staff-card" data-ps-staff-id="202">
      <h3 class="ps-staff-name">Brenda Holloway</h3>
      <p class="ps-staff-title">Secretary to the Board</p>
    </div>
    <div class="ps-staff-card" data-ps-staff-id="203">
      <h3 class="ps-staff-name">Paula Desk</h3>
      <p class="ps-staff-title">Administrative Clerk</p>
    </div>
    <div class="ps-staff-card" data-ps-staff-id="204">
      <h3 class="ps-staff-name">School District</h3>
      <p class="ps-staff-title">Trustee</p>
    </div>
  </main>
</body>
</html>`;

const PARENTSQUARE_JSONLD_HTML = `<!doctype html>
<html>
<head>
  <title>Board of Trustees - Meadowvale School District</title>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "ItemList",
    "itemListElement": [
      { "@type": "Person", "name": "Elena Foster", "jobTitle": "Board President", "description": "Trustee Area 1, Term Expires 2028" },
      { "@type": "Person", "name": "Marcus Reed", "jobTitle": "Trustee", "description": "Trustee Area 2, Term Expires 2026" },
      { "@type": "Person", "name": "Dr. Alan Boss", "jobTitle": "Superintendent" }
    ]
  }
  </script>
</head>
<body data-ps-site="meadowvale">
  <main><h1>Board of Trustees</h1><p>Elena Foster Board President. Marcus Reed Trustee.</p></main>
</body>
</html>`;

describe('parentsquare-boards', () => {
  it('recognizes ParentSquare / SmartSites URLs and HTML markers', () => {
    expect(
      isParentSquareBoardPage({
        url: 'https://oakridge.parentsquare.com/board',
        html: '<main></main>',
      }),
    ).toBe(true);
    expect(
      isParentSquareBoardPage({
        url: 'https://www.oakridgeusd.example.org/board',
        html: PARENTSQUARE_BOARD_HTML,
      }),
    ).toBe(true);
    expect(
      isParentSquareBoardPage({
        url: 'https://www.generic.example.org/board',
        html: '<main><h1>Board of Education</h1></main>',
      }),
    ).toBe(false);
  });

  it('enforces CA non-staff Clerk guard and rejects superintendents and secretaries to the board', () => {
    expect(classifyParentSquareRole('Board President', { state: 'CA' })).toBe('President');
    expect(classifyParentSquareRole('Vice President', { state: 'CA' })).toBe('Vice President');
    expect(classifyParentSquareRole('Clerk', { state: 'CA' })).toBe('Clerk');
    expect(classifyParentSquareRole('Board Clerk', { state: 'CA' })).toBe('Clerk');
    expect(classifyParentSquareRole('Trustee', { state: 'CA' })).toBe('Trustee');

    expect(classifyParentSquareRole('Superintendent', { state: 'CA' })).toBeNull();
    expect(classifyParentSquareRole('Assistant Superintendent', { state: 'CA' })).toBeNull();
    expect(classifyParentSquareRole('Secretary to the Board', { state: 'CA' })).toBeNull();
    expect(classifyParentSquareRole('Board Secretary', { state: 'CA' })).toBeNull();
    expect(classifyParentSquareRole('Administrative Clerk', { state: 'CA' })).toBeNull();
    expect(classifyParentSquareRole('District Clerk', { state: 'CA' })).toBeNull();
    expect(classifyParentSquareRole('Student Board Member', { state: 'CA' })).toBeNull();
  });

  it('extracts board cards, officer roles, trustee areas, term ends, explicit vacancies, and strips all PII', () => {
    const result = extractParentSquareBoardMembers(PARENTSQUARE_BOARD_HTML, {
      url: 'https://www.oakridgeusd.example.org/board',
      state: 'CA',
    });
    expect(result.isParentSquare).toBe(true);
    expect(result.members).toHaveLength(5);
    expect(result.skippedStaff).toBe(3);
    expect(result.skippedNonPerson).toBe(1);

    expect(result.members[0]).toMatchObject({
      holder: { full: 'Clara Montoya' },
      role: 'President',
      seat: 'Trustee Area 1',
      termEnd: '2028',
      vacant: false,
    });
    expect(result.members[2]).toMatchObject({
      holder: { full: 'Keiko Watanabe' },
      role: 'Clerk',
      seat: 'Trustee Area 3',
      termEnd: '2026',
    });
    expect(result.members[4]).toMatchObject({
      holder: null,
      role: 'Trustee',
      seat: 'Zone 5',
      vacant: true,
    });

    const rows = toParentSquareDirectoryRows(result, {
      state: 'CA',
      districtName: 'Oakridge Unified School District',
      county: 'Alameda',
      sourceUrl: 'https://www.oakridgeusd.example.org/board',
      readOn: '2026-12-30',
    });
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    for (const row of rows) {
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('555-');
    }
  });

  it('extracts JSON-LD board members on ParentSquare SmartSites pages', () => {
    const result = extractParentSquareBoardMembers(PARENTSQUARE_JSONLD_HTML, {
      url: 'https://www.meadowvale.example.org/board',
    });
    expect(result.isParentSquare).toBe(true);
    expect(result.members).toHaveLength(2);
    expect(result.skippedStaff).toBe(1);
    expect(result.members.map((m) => m.holder?.full)).toEqual(['Elena Foster', 'Marcus Reed']);
  });

  it('integrates end-to-end with readBodyPage() and reports ParentSquare CMS family', () => {
    const read = readBodyPage({
      url: 'https://www.oakridgeusd.example.org/board',
      html: PARENTSQUARE_BOARD_HTML,
      role: 'members',
      today: '2026-12-30',
    });
    expect(read.cmsFamily).toBe('ParentSquare');
    expect(read.family).toBe('parentsquare');
    expect(read.members.map((m) => m.name.full)).toEqual([
      'Clara Montoya',
      'Darius Bennett',
      'Keiko Watanabe',
      'Samuel Okafor',
    ]);
  });

  it('rejects Egg Harbor foundation, booster, nonprofit, advisory, PTA, and PTO boards (CR-46)', () => {
    const foundationPsHtml = `<!doctype html><html><head>
      <title>Education Foundation Board of Trustees | Oakridge USD</title>
      <link rel="stylesheet" href="https://cdn.parentsquare.com/smartsites/theme.css">
    </head><body>
      <nav aria-label="Breadcrumb"><ol class="breadcrumb"><li>Home</li><li>Education Foundation</li></ol></nav>
      <main data-ps-component="board-roster">
        <h1>Board of Trustees</h1>
        <div class="ps-staff-card"><h3 class="ps-staff-name">Clara Montoya</h3><p class="ps-staff-title">President</p></div>
        <div class="ps-staff-card"><h3 class="ps-staff-name">Darius Bennett</h3><p class="ps-staff-title">Trustee</p></div>
      </main>
    </body></html>`;
    const res = extractParentSquareBoardMembers(foundationPsHtml, {
      url: 'https://www.oakridgeusd.example.org/education-foundation',
    });
    expect(res.members).toEqual([]);
  });
});
