// Synthetic unit tests for CMS directory cards, Drupal Views tables/cards, multi-column official
// tables, clean inline seat/role/term extraction, zero-PII enforcement, and fail-closed guards.
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { isQuoteGrounded, textKeys } from '../../../extract/grounding.ts';
import { extractHtmlText } from '../../text-html.ts';
import { readBodyPage } from './index.ts';
import type { BodyPageRead } from './index.ts';
import { memberName, roleOfTitle } from './members.ts';

const TODAY = '2026-12-22';
const BASE_URL = 'https://www.fixturecity.example.gov/officials';

function read(html: string, url = BASE_URL): BodyPageRead {
  return readBodyPage({ url, html, role: 'members', today: TODAY });
}

function expectCleanAndGrounded(page: BodyPageRead, html: string) {
  const keys = textKeys(extractHtmlText(html));
  for (const m of page.members) {
    for (const q of [m.quote, m.termQuote]) {
      if (q === null) continue;
      expect(looksPersonal(q), `PII leaked into quote: ${q}`).toBe(false);
      expect(isQuoteGrounded(q, keys), `Quote not grounded: ${q}`).toBe(true);
    }
    expect(m.memberPage ?? '').not.toMatch(/mailto:|tel:|@/i);
  }
}

describe('Drupal Views tables and cards', () => {
  it('reads Drupal Views tables with inline titles while skipping email, phone, address, and non-sitting rows', () => {
    const html = `<main>
      <h1>Elected Officials Directory</h1>
      <table class="views-table">
        <tbody>
          <tr>
            <td class="views-field views-field-title"><a href="/officials/mayor">Mayor Avery Quill</a></td>
            <td class="views-field views-field-field-email"><a href="mailto:mayor@fixturecity.example.gov">mayor@fixturecity.example.gov</a></td>
            <td class="views-field views-field-field-phone">(555) 010-1000</td>
          </tr>
          <tr>
            <td class="views-field views-field-title"><a href="/officials/d1">Councilmember District 1 - Blake Marrow</a></td>
            <td class="views-field views-field-field-email">cd1@fixturecity.example.gov</td>
            <td class="views-field views-field-field-phone">(555) 010-1001</td>
          </tr>
          <tr>
            <td class="views-field views-field-title"><a href="/officials/d2">Councilmember District 2 - Dana Okafor-Reyes</a></td>
            <td class="views-field views-field-field-email">cd2@fixturecity.example.gov</td>
            <td class="views-field views-field-field-address">200 Main Street, Suite 400</td>
          </tr>
          <tr>
            <td class="views-field views-field-title">Councilmember District 3 - Vacant</td>
            <td class="views-field views-field-field-email">cd3@fixturecity.example.gov</td>
            <td class="views-field views-field-field-phone">(555) 010-1003</td>
          </tr>
          <tr>
            <td class="views-field views-field-title">City Clerk - Pat Ledger</td>
            <td class="views-field views-field-field-email">clerk@fixturecity.example.gov</td>
            <td class="views-field views-field-field-phone">(555) 010-1004</td>
          </tr>
          <tr>
            <td class="views-field views-field-title">Interim Councilmember District 4 - Jordan Pike</td>
            <td class="views-field views-field-field-email">cd4@fixturecity.example.gov</td>
            <td class="views-field views-field-field-phone">(555) 010-1005</td>
          </tr>
        </tbody>
      </table>
    </main>`;
    const page = read(html);
    expect(page.family).toBe('table');
    expect(page.members.map((m) => [m.name.full, m.role, m.seat, m.memberPage])).toEqual([
      ['Avery Quill', 'mayor', null, 'https://www.fixturecity.example.gov/officials/mayor'],
      ['Blake Marrow', 'member', 'District 1', 'https://www.fixturecity.example.gov/officials/d1'],
      [
        'Dana Okafor-Reyes',
        'member',
        'District 2',
        'https://www.fixturecity.example.gov/officials/d2',
      ],
    ]);
    expectCleanAndGrounded(page, html);
  });

  it('reads Drupal Views card rows (.views-row and .field--name-field-*) with terms and zero PII', () => {
    const html = `<main>
      <h1>City Council</h1>
      <div class="view-content">
        <div class="views-row">
          <div class="views-field views-field-title"><a href="/council/emery-vance">Emery Vance</a></div>
          <div class="field--name-field-position">Council President</div>
          <div class="field--name-field-ward">Ward 1</div>
          <div class="field--name-field-term">Term Expires: December 2028</div>
          <div class="views-field views-field-field-email">evance@fixturecity.example.gov</div>
          <div class="views-field views-field-field-phone">555-014-2001</div>
        </div>
        <div class="views-row">
          <div class="views-field views-field-title"><a href="/council/harper-lune">Harper Lune</a></div>
          <div class="field--name-field-position">Councilmember</div>
          <div class="field--name-field-ward">Ward 2</div>
          <div class="field--name-field-term">Term Expires: December 2028</div>
          <div class="views-field views-field-field-email">hlune@fixturecity.example.gov</div>
        </div>
        <div class="views-row">
          <div class="views-field views-field-title">Casey Thornbury</div>
          <div class="field--name-field-position">Council Assistant</div>
          <div class="views-field views-field-field-email">cthornbury@fixturecity.example.gov</div>
        </div>
      </div>
    </main>`;
    const page = read(html);
    expect(page.family).toBe('council_roster');
    expect(page.members.map((m) => [m.name.full, m.role, m.seat, m.termEnd, m.memberPage])).toEqual(
      [
        [
          'Emery Vance',
          'member',
          'Ward 1',
          '2028-12',
          'https://www.fixturecity.example.gov/council/emery-vance',
        ],
        [
          'Harper Lune',
          'member',
          'Ward 2',
          '2028-12',
          'https://www.fixturecity.example.gov/council/harper-lune',
        ],
      ],
    );
    expectCleanAndGrounded(page, html);
  });
});

describe('CMS member cards (Bootstrap, Gutenberg, Divi, OpenCities, CivicEngage)', () => {
  it('reads Bootstrap / CivicEngage article cards with photo, bio, term, and trailing contact PII stripped', () => {
    const html = `<main>
      <h1>Board of Commissioners</h1>
      <div class="row">
        <article class="card">
          <figure><img src="/img/morgan.jpg" alt="Portrait"></figure>
          <div class="card-body">
            <h3 class="card-title"><a href="/board/morgan-ellery">Commissioner Morgan Ellery</a></h3>
            <p class="card-subtitle">District 1</p>
            <p class="term">Term: 2025 - 2029</p>
            <p class="email"><a href="mailto:mellery@fixturecity.example.gov">mellery@fixturecity.example.gov</a></p>
            <p class="phone">Fax: (555) 019-9900</p>
            <div class="bio">Serves on the budget committee.</div>
          </div>
        </article>
        <article class="card">
          <figure><img src="/img/reese.jpg" alt="Portrait"></figure>
          <div class="card-body">
            <h3 class="card-title"><a href="/board/reese-calloway">Commissioner Reese Calloway</a></h3>
            <p class="card-subtitle">District 2</p>
            <p class="term">Term: 2025 - 2029</p>
            <p class="address">125 Oak Avenue, Suite 210</p>
          </div>
        </article>
        <article class="card">
          <div class="card-body">
            <h3 class="card-title">Sam Ledger</h3>
            <p class="card-subtitle">County Administrator</p>
          </div>
        </article>
      </div>
    </main>`;
    const page = read(html);
    expect(page.family).toBe('council_roster');
    expect(
      page.members.map((m) => [m.name.full, m.seat, m.termStart, m.termEnd, m.memberPage]),
    ).toEqual([
      [
        'Morgan Ellery',
        'District 1',
        '2025',
        '2029',
        'https://www.fixturecity.example.gov/board/morgan-ellery',
      ],
      [
        'Reese Calloway',
        'District 2',
        '2025',
        '2029',
        'https://www.fixturecity.example.gov/board/reese-calloway',
      ],
    ]);
    expectCleanAndGrounded(page, html);
  });

  it('reads WordPress Gutenberg columns and Divi team member cards', () => {
    const wpHtml = `<main>
      <h1>Board of Supervisors</h1>
      <div class="wp-block-group">
        <div class="wp-block-column">
          <h3>District 1</h3>
          <p>Kendall Ashby</p>
          <p>Term Expires 2028</p>
        </div>
        <div class="wp-block-column">
          <h3>District 2</h3>
          <p>Logan Reese</p>
          <p>Term Expires 2028</p>
        </div>
      </div>
    </main>`;
    const wpPage = read(wpHtml);
    expect(wpPage.members.map((m) => [m.name.full, m.seat, m.termEnd])).toEqual([
      ['Kendall Ashby', 'District 1', '2028'],
      ['Logan Reese', 'District 2', '2028'],
    ]);
    expectCleanAndGrounded(wpPage, wpHtml);

    const diviHtml = `<main>
      <h1>Township Trustees</h1>
      <div class="et_pb_team_member">
        <h4 class="et_pb_member_header">Quinn Harrow</h4>
        <p class="et_pb_member_position">Trustee, Seat A</p>
      </div>
      <div class="et_pb_team_member">
        <h4 class="et_pb_member_header">Riley Mercer</h4>
        <p class="et_pb_member_position">Trustee, Seat B</p>
      </div>
    </main>`;
    const diviPage = read(diviHtml);
    expect(diviPage.members.map((m) => [m.name.full, m.seat])).toEqual([
      ['Quinn Harrow', 'Seat A'],
      ['Riley Mercer', 'Seat B'],
    ]);
    expectCleanAndGrounded(diviPage, diviHtml);
  });

  it('fails closed on PII bridging name and role, duplicate seats, advisory boards, and past-member sections', () => {
    // Contact email separates name from role -> never read or leak PII.
    const bridgedPiiHtml = `<main>
      <h1>City Council</h1>
      <article class="card">
        <h3>Avery Quill</h3>
        <p>aquill@fixturecity.example.gov</p>
        <p>Councilmember, District 1</p>
      </article>
      <article class="card">
        <h3>Blake Marrow</h3>
        <p>bmarrow@fixturecity.example.gov</p>
        <p>Councilmember, District 2</p>
      </article>
    </main>`;
    expect(read(bridgedPiiHtml).members).toEqual([]);

    // Duplicate District 1 seat across two cards (ambiguous / candidates) -> fail closed.
    const duplicateSeatHtml = `<main>
      <h1>City Council</h1>
      <article class="card"><h3>Avery Quill</h3><p>Councilmember, District 1</p></article>
      <article class="card"><h3>Blake Marrow</h3><p>Councilmember, District 1</p></article>
    </main>`;
    expect(read(duplicateSeatHtml).members).toEqual([]);

    // Advisory / planning commission page -> fail closed.
    const advisoryHtml = `<main>
      <h1>Planning and Zoning Advisory Commission</h1>
      <article class="card"><h3>Avery Quill</h3><p>Commissioner, District 1</p></article>
      <article class="card"><h3>Blake Marrow</h3><p>Commissioner, District 2</p></article>
    </main>`;
    expect(read(advisoryHtml).members).toEqual([]);

    // Past members section excluded while current section is kept.
    const mixedSectionsHtml = `<main>
      <h1>City Council</h1>
      <h2>Current Members</h2>
      <article class="card"><h3>Avery Quill</h3><p>Councilmember, District 1</p></article>
      <article class="card"><h3>Blake Marrow</h3><p>Councilmember, District 2</p></article>
      <h2>Former Members</h2>
      <article class="card"><h3>Dana Okafor-Reyes</h3><p>Councilmember, District 3</p></article>
    </main>`;
    const mixedPage = read(mixedSectionsHtml);
    expect(mixedPage.members.map((m) => m.name.full)).toEqual(['Avery Quill', 'Blake Marrow']);
    expectCleanAndGrounded(mixedPage, mixedSectionsHtml);
  });
});

describe('tabular multi-column official directories and inline seat/role extraction', () => {
  it('reads judicial and municipal tables with Division/Precinct, Judge/Official, Party, and Expires columns', () => {
    const courtHtml = `<main>
      <h1>Superior Court Judges</h1>
      <table>
        <thead>
          <tr><th>Division</th><th>Judge</th><th>Party</th><th>Expires</th><th>Email</th></tr>
        </thead>
        <tbody>
          <tr><td>Division 1</td><td>Hon. Judge Avery Quill</td><td>Nonpartisan</td><td>2028</td><td>div1@court.example.gov</td></tr>
          <tr><td>Division 2</td><td>Hon. Blake Marrow</td><td>Nonpartisan</td><td>2030</td><td>div2@court.example.gov</td></tr>
          <tr><td>Division 3</td><td>Vacant</td><td></td><td>2028</td><td></td></tr>
          <tr><td>Admin</td><td>Jordan Clerkson</td><td></td><td></td><td>clerk@court.example.gov</td></tr>
        </tbody>
      </table>
    </main>`;
    const courtPage = read(courtHtml, 'https://court.example.gov/judges');
    expect(courtPage.family).toBe('table');
    expect(courtPage.members.map((m) => [m.name.full, m.role, m.seat, m.termEnd])).toEqual([
      ['Avery Quill', 'member', 'Division 1', '2028'],
      ['Blake Marrow', 'member', 'Division 2', '2030'],
    ]);
    expectCleanAndGrounded(courtPage, courtHtml);
  });

  it('cleanly strips honorifics and extracts inline seat, role, and term metadata', () => {
    const inlineHtml = `<main>
      <h1>Elected Officials</h1>
      <table class="views-table">
        <tbody>
          <tr><td class="views-field-title">Mayor Avery Quill</td></tr>
          <tr><td class="views-field-title">District 4 - Blake Marrow</td></tr>
          <tr><td class="views-field-title">Dana Okafor-Reyes, Ward 3</td></tr>
          <tr><td class="views-field-title">Councilmember Emery Vance (At-Large)</td></tr>
          <tr><td class="views-field-title">Harper Lune | Seat B | Term Expires 2028</td></tr>
          <tr><td class="views-field-title">Hon. Supervisor Kendall Ashby, Precinct 2</td></tr>
          <tr><td class="views-field-title">Acting Mayor Logan Reese</td></tr>
          <tr><td class="views-field-title">Former Trustee Morgan Ellery</td></tr>
        </tbody>
      </table>
    </main>`;
    const inlinePage = read(inlineHtml);
    expect(inlinePage.members.map((m) => [m.name.full, m.role, m.seat, m.termEnd])).toEqual([
      ['Avery Quill', 'mayor', null, null],
      ['Blake Marrow', 'member', 'District 4', null],
      ['Dana Okafor-Reyes', 'member', 'Ward 3', null],
      ['Emery Vance', 'member', 'At Large', null],
      ['Harper Lune', 'member', 'Seat B', '2028'],
      ['Kendall Ashby', 'member', 'Precinct 2', null],
    ]);
    expectCleanAndGrounded(inlinePage, inlineHtml);

    // Direct unit checks on honorifics and non-sitting rejection.
    expect(memberName('Hon. Judge Avery Quill')?.name.full).toBe('Avery Quill');
    expect(roleOfTitle('Interim Mayor', null)).toBeNull();
    expect(roleOfTitle('Acting Councilmember', 'District 1')).toBeNull();
    expect(roleOfTitle('Former Commissioner', 'District 2')).toBeNull();
  });

  it('reads CivicPlus Staff Directory titles, WordPress Elementor/Divi/MediaText, Revize, and OpenCities cards while rejecting pure staff or advisory pages', () => {
    // 1. CivicPlus non-h-card widgetItem cards on a "Staff Directory • City Council | City of Estes Park" page.
    const cpWidgetHtml = `<html><head><title>Staff Directory &bull; City Council | City of Estes Park</title></head><body>
      <main>
        <h1>City Council</h1>
        <div class="widgetStaffDirectory">
          <div class="widgetItem">
            <h4 class="widgetTitle"><a href="/council/quill">Avery Quill</a></h4>
            <div class="field">Mayor</div>
            <div class="field">Term Expires: 2028</div>
            <a href="mailto:mayor@fixturepark.example.gov">Email</a>
          </div>
          <div class="widgetItem">
            <h4 class="widgetTitle"><a href="/council/marrow">Blake Marrow</a></h4>
            <div class="field">Council Member, Ward 1</div>
            <div class="field">Term Expires: 2026</div>
          </div>
          <div class="widgetItem">
            <h4 class="widgetTitle">Rowan Pell</h4>
            <div class="field">City Manager</div>
          </div>
        </div>
      </main>
    </body></html>`;
    const cpWidget = read(cpWidgetHtml);
    expect(cpWidget.members.map((m) => [m.name.full, m.role, m.seat, m.termEnd])).toEqual([
      ['Avery Quill', 'mayor', null, '2028'],
      ['Blake Marrow', 'member', 'Ward 1', '2026'],
    ]);
    expectCleanAndGrounded(cpWidget, cpWidgetHtml);

    // 2. WordPress Elementor Flexbox .e-con + image-box cards and Divi .et_pb_toggle accordions.
    const elementorFlexHtml = `<main>
      <h1>Elected Officials</h1>
      <div class="e-con">
        <div class="e-con">
          <div class="elementor-widget-image-box">
            <h3 class="elementor-image-box-title">Dana Okafor-Reyes</h3>
            <p class="elementor-image-box-description">President Pro Tem, District 1</p>
          </div>
        </div>
        <div class="e-con">
          <div class="elementor-widget-image-box">
            <h3 class="elementor-image-box-title">Emery Vance</h3>
            <p class="elementor-image-box-description">Councilmember, District 2</p>
          </div>
        </div>
      </div>
    </main>`;
    const elFlex = read(elementorFlexHtml);
    expect(elFlex.members.map((m) => [m.name.full, m.seat])).toEqual([
      ['Dana Okafor-Reyes', 'District 1'],
      ['Emery Vance', 'District 2'],
    ]);
    expectCleanAndGrounded(elFlex, elementorFlexHtml);

    const diviToggleHtml = `<main>
      <h1>Board of Commissioners</h1>
      <div class="et_pb_toggle">
        <h5 class="et_pb_toggle_title">Harper Lune</h5>
        <div class="et_pb_toggle_content"><p>Chair, Precinct 1</p><p>Term: 2024 - 2028</p></div>
      </div>
      <div class="et_pb_toggle">
        <h5 class="et_pb_toggle_title">Kendall Ashby</h5>
        <div class="et_pb_toggle_content"><p>Commissioner, Precinct 2</p><p>Term: 2024 - 2028</p></div>
      </div>
    </main>`;
    const diviToggle = read(diviToggleHtml);
    expect(diviToggle.members.map((m) => [m.name.full, m.seat, m.termEnd])).toEqual([
      ['Harper Lune', 'Precinct 1', '2028'],
      ['Kendall Ashby', 'Precinct 2', '2028'],
    ]);
    expectCleanAndGrounded(diviToggle, diviToggleHtml);

    // 3. Revize .rz-card and Granicus OpenCities .oc-list-item cards.
    const revizeHtml = `<html><body><main>
      <h1>Village Board of Trustees</h1>
      <div class="rz-card"><h4>Logan Reese</h4><p>Village President</p></div>
      <div class="rz-card"><h4>Morgan Ellery</h4><p>Trustee, Place 1</p></div>
      <div class="rz-card"><h4>Pat Staffson</h4><p>Village Administrator</p></div>
    </main><footer>Website by Revize</footer></body></html>`;
    const revizePage = read(revizeHtml);
    expect(revizePage.cmsFamily).toBe('Revize');
    expect(revizePage.members.map((m) => [m.name.full, m.seat])).toEqual([
      ['Logan Reese', null],
      ['Morgan Ellery', 'Place 1'],
    ]);
    expectCleanAndGrounded(revizePage, revizeHtml);

    const openCitiesHtml = `<main>
      <h1>City Council</h1>
      <div class="oc-list">
        <div class="oc-list-item"><h3>Quinn Harrow</h3><p>Mayor</p></div>
        <div class="oc-list-item"><h3>Riley Mercer</h3><p>Councilperson, Zone 3</p></div>
      </div>
    </main>`;
    const ocPage = read(openCitiesHtml);
    expect(ocPage.cmsFamily).toBe('Granicus');
    expect(ocPage.members.map((m) => [m.name.full, m.seat])).toEqual([
      ['Quinn Harrow', null],
      ['Riley Mercer', 'Zone 3'],
    ]);
    expectCleanAndGrounded(ocPage, openCitiesHtml);

    // 4. Pure staff directory or parks advisory board remains strictly rejected.
    const pureStaffHtml = `<html><head><title>Staff Directory | City of Estes Park</title></head><body>
      <main><h1>Staff Directory</h1>
        <div class="widgetItem"><h4 class="widgetTitle">Avery Quill</h4><div class="field">Director of Finance</div></div>
        <div class="widgetItem"><h4 class="widgetTitle">Blake Marrow</h4><div class="field">City Manager</div></div>
      </main></body></html>`;
    expect(read(pureStaffHtml).members).toEqual([]);

    const parksAdvisoryHtml = `<main><h1>Parks and Recreation Advisory Board</h1>
      <div class="rz-card"><h4>Avery Quill</h4><p>Board Chair</p></div>
      <div class="rz-card"><h4>Blake Marrow</h4><p>Board Member</p></div>
    </main>`;
    expect(read(parksAdvisoryHtml).members).toEqual([]);
  });
});
