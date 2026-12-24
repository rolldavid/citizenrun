import { describe, expect, it } from 'vitest';
import { buildBoardPage, readBoardByWinnerKey } from './winner-key.ts';
import { extractNameKey, samePersonName } from './winner-key-names.ts';
import {
  createBoardPageScorer,
  evaluateBoardPageScorer,
  fitBoardPageScorer,
  readAndSecondCheckBoard,
  scoreBoardPageForSecondCheck,
  secondCheckWinnerKeyRows,
} from './winner-key-scorer.ts';
import type { LabeledBoardPage } from './winner-key-scorer.ts';

describe('winner-key-names matching', () => {
  it('matches nicknames, initials, comma-flipped surnames, suffixes, and diacritics', () => {
    expect(samePersonName('Bob Miller', 'Robert Miller')).toBe(true);
    expect(samePersonName('Miller, Robert Jr.', 'Robert "Bob" Miller')).toBe(true);
    expect(samePersonName('José García', 'Jose Garcia')).toBe(true);
    expect(samePersonName('K. Thompson', 'Katherine Thompson')).toBe(true);
    expect(samePersonName('Elizabeth Warren', 'Beth Warren')).toBe(true);
    expect(samePersonName('Jane Smith', 'John Smith')).toBe(false);
    expect(samePersonName('Jane Smith', 'Jane Jones')).toBe(false);
  });
});

describe('readBoardByWinnerKey across DOM layouts', () => {
  it('reads an HTML table, matches winner nicknames, and excludes known losers and leavers', () => {
    const html = `
      <html>
        <head><title>City Council | City of Oakridge</title></head>
        <body>
          <main>
            <h1>Oakridge City Council</h1>
            <table class="roster-table">
              <thead><tr><th>Name</th><th>Title</th><th>District</th></tr></thead>
              <tbody>
                <tr><td>Bob Miller</td><td>Councilmember</td><td>District 1</td></tr>
                <tr><td>Maria Garcia</td><td>Councilmember</td><td>District 2</td></tr>
                <tr><td>David Chen</td><td>Councilmember</td><td>District 3</td></tr>
                <tr><td>Patricia Johnson</td><td>Councilmember</td><td>District 4</td></tr>
                <tr><td>Thomas Alvarez</td><td>Councilmember</td><td>District 5</td></tr>
                <tr><td>Kevin Brooks</td><td>Councilmember</td><td>District 6</td></tr>
              </tbody>
            </table>
            <h2>Past Members</h2>
            <p>Former Councilmember: Carol Davis</p>
          </main>
        </body>
      </html>
    `;

    const result = readBoardByWinnerKey({
      url: 'https://www.oakridge.gov/city-council',
      html,
      kind: 'city',
      winners: ['Robert Miller'],
      losers: ['Thomas Alvarez'],
      left: ['Kevin Brooks', 'Carol Davis'],
    });

    expect(result.status).toBe('ok');
    expect(result.stats.matchedWinners).toBe(1);
    expect(result.stats.excludedLosers).toBe(1);
    expect(result.stats.excludedLeavers).toBe(2);

    const names = result.rows.map((r) => r.name);
    expect(names).toEqual(['Bob Miller', 'Maria Garcia', 'David Chen', 'Patricia Johnson']);
    expect(names).not.toContain('Thomas Alvarez');
    expect(names).not.toContain('Kevin Brooks');
    expect(names).not.toContain('Carol Davis');
    expect(result.rows[0]?.matchedWinner).toBe('Robert Miller');
  });

  it('reads a card-grid layout and scrubs emails, phones, and street addresses from snippets', () => {
    const html = `
      <html>
        <head><title>Board of Supervisors - Cedar County</title></head>
        <body>
          <nav><a href="/home">Home</a><a href="/staff">Sarah Staffer</a></nav>
          <main>
            <h1>Cedar County Board of Supervisors</h1>
            <div class="member-grid">
              <div class="member-card">
                <img src="/a.jpg" alt="photo" />
                <h3 class="member-name">Angela Martinez</h3>
                <p class="member-role">Supervisor, District 1</p>
                <p class="member-contact"><a href="mailto:amartinez@cedar.gov">amartinez@cedar.gov</a> (555) 234-5678 120 Main Street</p>
              </div>
              <div class="member-card">
                <img src="/b.jpg" alt="photo" />
                <h3 class="member-name">Kenneth Wright</h3>
                <p class="member-role">Supervisor, District 2</p>
                <p class="member-contact"><a href="mailto:kwright@cedar.gov">kwright@cedar.gov</a> 555-234-5679</p>
              </div>
              <div class="member-card">
                <img src="/c.jpg" alt="photo" />
                <h3 class="member-name">Susan Bennett</h3>
                <p class="member-role">Supervisor, District 3</p>
                <p class="member-contact">Term expires 2028</p>
              </div>
              <div class="member-card">
                <img src="/d.jpg" alt="photo" />
                <h3 class="member-name">Michael Foster</h3>
                <p class="member-role">Supervisor, District 4</p>
                <p class="member-contact">Term expires 2028</p>
              </div>
            </div>
            <section>
              <h2>County Administration</h2>
              <p>County Administrator: Gregory Stone</p>
            </section>
          </main>
        </body>
      </html>
    `;

    const result = readBoardByWinnerKey({
      url: 'https://www.cedarcounty.gov/board-of-supervisors',
      html,
      kind: 'county',
      winners: ['Angela Martinez'],
    });

    expect(result.status).toBe('ok');
    const names = result.rows.map((r) => r.name);
    expect(names).toEqual(['Angela Martinez', 'Kenneth Wright', 'Susan Bennett', 'Michael Foster']);
    expect(names).not.toContain('Gregory Stone');
    expect(names).not.toContain('Sarah Staffer');

    for (const row of result.rows) {
      expect(row.contextSnippet).not.toMatch(/@/);
      expect(row.contextSnippet).not.toMatch(/\d{3}[-.\s)]\d{3}/);
      expect(row.contextSnippet).not.toMatch(/120 Main Street/i);
    }
  });

  it('reads a definition-list (<dl><dt><dd>) board roster', () => {
    const html = `
      <html>
        <head><title>Village Board of Trustees - Maplewood</title></head>
        <body>
          <main>
            <h1>Board of Trustees</h1>
            <dl class="trustee-list">
              <dt>Trustee, Ward 1</dt>
              <dd>Rachel Green</dd>
              <dt>Trustee, Ward 2</dt>
              <dd>Daniel Kim</dd>
              <dt>Trustee, Ward 3</dt>
              <dd>Laura Nelson</dd>
              <dt>Trustee, Ward 4</dt>
              <dd>Samuel Carter</dd>
            </dl>
          </main>
        </body>
      </html>
    `;

    const result = readBoardByWinnerKey({
      url: 'https://www.maplewood.gov/trustees',
      html,
      kind: 'city',
      winners: ['Daniel Kim'],
    });

    expect(result.status).toBe('ok');
    expect(result.rows.map((r) => r.name)).toEqual([
      'Rachel Green',
      'Daniel Kim',
      'Laura Nelson',
      'Samuel Carter',
    ]);
  });

  it('reads a heading-per-member layout and picks up a separate Mayor box', () => {
    const html = `
      <html>
        <head><title>Mayor and City Council - Pinehurst</title></head>
        <body>
          <main>
            <h1>Pinehurst City Council</h1>
            <div class="mayor-feature">
              <h2>Mayor Margaret Collins</h2>
              <p>Elected 2024</p>
            </div>
            <section class="council-members">
              <h3>James Porter</h3>
              <p>Council Member, Ward 1</p>
              <h3>Linda Morales</h3>
              <p>Council Member, Ward 2</p>
              <h3>Charles Reed</h3>
              <p>Council Member, Ward 3</p>
              <h3>Diane Phillips</h3>
              <p>Council Member, Ward 4</p>
            </section>
          </main>
        </body>
      </html>
    `;

    const result = readBoardByWinnerKey({
      url: 'https://www.pinehurst.gov/mayor-and-council',
      html,
      kind: 'city',
      winners: ['Linda Morales'],
    });

    expect(result.status).toBe('ok');
    const names = result.rows.map((r) => r.name);
    expect(names).toContain('Margaret Collins');
    expect(names).toContain('James Porter');
    expect(names).toContain('Linda Morales');
    expect(names).toContain('Charles Reed');
    expect(names).toContain('Diane Phillips');
    expect(result.rows.find((r) => r.name === 'Margaret Collins')?.method).toBe('presiding');
  });

  it('rejects news articles, press releases, and blog posts', () => {
    const newsHtml = `
      <html>
        <head>
          <title>Press Release: City Council Swears In New Members</title>
          <script type="application/ld+json">{"@type":"NewsArticle","headline":"Swearing in"}</script>
        </head>
        <body>
          <main>
            <p>FOR IMMEDIATE RELEASE - November 15, 2026</p>
            <p>Councilmember Robert Miller and Councilmember Maria Garcia were sworn in today alongside David Chen and Patricia Johnson.</p>
          </main>
        </body>
      </html>
    `;

    const byUrl = readBoardByWinnerKey({
      url: 'https://www.oakridge.gov/news/2026/11/council-swearing-in',
      html: newsHtml,
      kind: 'city',
      winners: ['Robert Miller'],
    });
    expect(byUrl.status).toBe('rejected_news_page');
    expect(byUrl.rows).toEqual([]);

    const byJsonLd = readBoardByWinnerKey({
      url: 'https://www.oakridge.gov/city-council-update',
      html: newsHtml,
      kind: 'city',
      winners: ['Robert Miller'],
    });
    expect(byJsonLd.status).toBe('rejected_news_page');
    expect(byJsonLd.rows).toEqual([]);

    const civicAlert = readBoardByWinnerKey({
      url: 'https://www.oakridge.gov/CivicAlerts.aspx?AID=42',
      html: '<html><body><p>Councilmember Robert Miller announced a new park.</p></body></html>',
      kind: 'city',
      winners: ['Robert Miller'],
    });
    expect(civicAlert.status).toBe('rejected_news_page');
    expect(civicAlert.rows).toEqual([]);
  });

  it('returns no_winner_key when no certified winner appears on the page', () => {
    const html = `
      <html>
        <head><title>City Council</title></head>
        <body>
          <main>
            <ul>
              <li>Councilmember Alice Brown</li>
              <li>Councilmember Mark Taylor</li>
            </ul>
          </main>
        </body>
      </html>
    `;
    const result = readBoardByWinnerKey({
      url: 'https://www.example.gov/city-council',
      html,
      kind: 'city',
      winners: ['Zackary Unlisted'],
    });
    expect(result.status).toBe('no_winner_key');
    expect(result.rows).toEqual([]);
  });
});

describe('winner-key-scorer second check and pure-TS retraining', () => {
  it('filters low-scoring noise rows while retaining winner keys and genuine board members', () => {
    const html = `
      <html>
        <head><title>City Council - City of Riverview</title></head>
        <body>
          <main>
            <h1>City Council</h1>
            <table>
              <tbody>
                <tr><td><strong>Robert Miller</strong></td><td>Councilmember, Ward 1</td><td>Term expires 2028</td></tr>
                <tr><td><strong>Maria Garcia</strong></td><td>Councilmember, Ward 2</td><td>Term expires 2028</td></tr>
                <tr><td><strong>David Chen</strong></td><td>Councilmember, Ward 3</td><td>Term expires 2028</td></tr>
                <tr><td><strong>Patricia Johnson</strong></td><td>Councilmember, Ward 4</td><td>Term expires 2028</td></tr>
              </tbody>
            </table>
          </main>
          <footer>
            <p>Website by Kevin Webmaster, Staff Coordinator, 1998-2026</p>
          </footer>
        </body>
      </html>
    `;

    const result = readAndSecondCheckBoard({
      url: 'https://www.riverview.gov/city-council',
      html,
      kind: 'city',
      winners: ['Robert Miller'],
    });

    expect(result.read.status).toBe('ok');
    expect(result.verifiedRows.map((r) => r.name)).toEqual([
      'Robert Miller',
      'Maria Garcia',
      'David Chen',
      'Patricia Johnson',
    ]);
    expect(result.verifiedRows[0]?.verifiedBy).toBe('winner_key');
    expect(result.verifiedRows[1]?.verifiedBy).toBe('second_check');

    // Inject a synthetic stray footer noise row alongside a winner row and verify secondCheck drops it.
    const page = result.read.page;
    const scores = scoreBoardPageForSecondCheck(page);
    expect(scores.kind).toBe('second_check_scores');
    expect(scores.publishableAlone).toBe(false);

    const footerCand = page.candidates.find((c) => c.name === 'Kevin Webmaster');
    expect(footerCand).toBeDefined();
    if (footerCand !== undefined) {
      const noiseRow = {
        name: footerCand.name,
        nameKey: footerCand.key,
        segmentIndex: footerCand.segmentIndex,
        charStart: footerCand.charStart,
        charEnd: footerCand.charEnd,
        matchedWinner: null,
        method: 'next_to',
        confidence: 0.7,
        heading: '',
        sectionHeadings: [],
        domSignature: '',
        contextSnippet: '',
        isLenientRecovery: false,
      };
      const checked = secondCheckWinnerKeyRows([...result.read.rows, noiseRow], scores, 0.3);
      expect(checked.kept.map((r) => r.name)).not.toContain('Kevin Webmaster');
      expect(checked.dropped.map((d) => d.row.name)).toContain('Kevin Webmaster');
    }
  });

  it('refuses to publish rows in secondCheckWinnerKeyRows when no winner key anchors the list', () => {
    const page = buildBoardPage({
      url: 'https://www.riverview.gov/city-council',
      html: `
        <html>
          <head><title>City Council</title></head>
          <body>
            <table>
              <tbody>
                <tr><td><strong>Maria Garcia</strong></td><td>Councilmember, Ward 1</td></tr>
                <tr><td><strong>David Chen</strong></td><td>Councilmember, Ward 2</td></tr>
              </tbody>
            </table>
          </body>
        </html>
      `,
      kind: 'city',
      winners: [],
    });

    const scores = scoreBoardPageForSecondCheck(page);
    const unanchoredRows = page.candidates.map((cand) => ({
      name: cand.name,
      nameKey: cand.key,
      segmentIndex: cand.segmentIndex,
      charStart: cand.charStart,
      charEnd: cand.charEnd,
      matchedWinner: null,
      method: 's3/+1',
      confidence: 0.85,
      heading: '',
      sectionHeadings: [],
      domSignature: '',
      contextSnippet: '',
      isLenientRecovery: false,
    }));

    const checked = secondCheckWinnerKeyRows(unanchoredRows, scores, 0.3);
    expect(checked.kept).toEqual([]);
    expect(checked.dropped).toHaveLength(unanchoredRows.length);
  });

  it('re-fits weights in pure TypeScript and evaluates accurately on held-out pages', () => {
    const makeRosterPage = (
      city: string,
      members: readonly string[],
      staff: readonly string[],
    ): LabeledBoardPage => {
      const memberRows = members
        .map(
          (name, idx) =>
            `<tr><td><strong>${name}</strong></td><td>Councilmember, Ward ${String(idx + 1)}</td><td>Term expires 2028</td></tr>`,
        )
        .join('');
      const staffItems = staff
        .map((name) => `<li>${name} - City Manager, Administration Office</li>`)
        .join('');
      const html = `
        <html>
          <head><title>City Council - City of ${city}</title></head>
          <body>
            <main>
              <h1>City Council</h1>
              <table><tbody>${memberRows}</tbody></table>
              <h2>City Staff</h2>
              <ul>${staffItems}</ul>
            </main>
          </body>
        </html>
      `;
      const page = buildBoardPage({
        url: `https://www.${city.toLowerCase()}.gov/city-council`,
        html,
        kind: 'city',
      });
      const positiveKeys = members
        .map((m) => extractNameKey(m))
        .filter((k): k is readonly [string, string] => k !== null);
      return { page, positiveKeys };
    };

    const trainingPages: LabeledBoardPage[] = [
      makeRosterPage(
        'Mapleton',
        ['Robert Miller', 'Maria Garcia', 'David Chen', 'Patricia Johnson'],
        ['Gregory Stone', 'Paula Jenkins'],
      ),
      makeRosterPage(
        'Brookside',
        ['James Porter', 'Linda Morales', 'Charles Reed', 'Diane Phillips'],
        ['Arthur Baker', 'Nancy Adams'],
      ),
      makeRosterPage(
        'Fairview',
        ['Kenneth Wright', 'Susan Bennett', 'Michael Foster', 'Angela Martinez'],
        ['Raymond Clark', 'Sandra White'],
      ),
      makeRosterPage(
        'Clearwater',
        ['Daniel Kim', 'Rachel Green', 'Samuel Carter', 'Laura Nelson'],
        ['Walter Evans', 'Sharon Moore'],
      ),
    ];

    const heldOutPages: LabeledBoardPage[] = [
      makeRosterPage(
        'Summit',
        ['Thomas Alvarez', 'Rebecca Turner', 'Andrew Scott', 'Elizabeth Hall'],
        ['Howard Young', 'Brenda King'],
      ),
    ];

    const fitted = fitBoardPageScorer(trainingPages);
    const metrics = evaluateBoardPageScorer(fitted, heldOutPages, 0.3);
    expect(metrics.pagesEvaluated).toBe(1);
    expect(metrics.recall).toBeGreaterThanOrEqual(0.75);
    expect(metrics.precision).toBeGreaterThanOrEqual(0.75);

    // Verify round-tripping serialized model produces identical predictions.
    const reloaded = createBoardPageScorer(fitted.model);
    const metricsReloaded = evaluateBoardPageScorer(reloaded, heldOutPages, 0.3);
    expect(metricsReloaded).toEqual(metrics);
  });
});
