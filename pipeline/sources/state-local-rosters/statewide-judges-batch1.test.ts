import { describe, expect, it } from 'vitest';
import { cleanRows } from './types.ts';
import type { PdfItem } from './va.ts';
import { CT_PROBATE_PDF_URL, parseCtProbatePdf } from './ct-probate-judges.ts';
import {
  IN_DIRECTORY_PDF_URL,
  IN_SUPREME_URL,
  inTrialCourtTitle,
  parseInDirectoryPdf,
  parseInSupremeHtml,
} from './in-judges.ts';
import {
  ND_JUDGESHIPS_PDF_URL,
  ND_SUPREME_URL,
  findNdJudgeshipsPdfUrl,
  parseNdJudgeshipsPdf,
  parseNdSupremeHtml,
} from './nd-judges.ts';
import { PA_COURT_PAGES, parsePaCourtPage } from './pa-appellate-judges.ts';
import { SD_CIRCUIT_PAGES, parseSdCircuitPage } from './sd-judges.ts';
import { TX_APPELLATE_PAGES, parseTxAppellatePage } from './tx-appellate-judges.ts';
import { UT_COURT_PAGES, parseUtCourtPage } from './ut-judges.ts';
import {
  WI_CIRCUIT_URL,
  WI_SUPREME_URL,
  parseWiCircuitEntry,
  parseWiCircuitHtml,
  parseWiSupremeHtml,
  wiCircuitOfficeTitle,
} from './wi-judges.ts';
import { WY_COURT_PAGES, parseWyCourtPage } from './wy-judges.ts';

const READ_ON = '2026-12-22';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: 40 };
}

describe('statewide judicial roster parsers (batch 1)', () => {
  it('parses Wisconsin Supreme Court and Circuit Courts without contact leakage', () => {
    expect(wiCircuitOfficeTitle('Fond Du Lac County')).toBe(
      'Circuit Court Judge, Fond du Lac County',
    );
    expect(wiCircuitOfficeTitle('Buffalo County')).toBe(
      'Circuit Court Judge, Buffalo and Pepin Counties',
    );
    expect(parseWiCircuitEntry('RIVERA, JR., HON. ALEX M. Br 2 PO Box 89')).toEqual({
      name: 'RIVERA JR., ALEX M.',
      branch: 'Branch 2',
    });

    const circuitHtml = `
      <a id="Adams County"><h2>Adams County</h2></a>
      <div class="groups_container">
        <table class="group_contact_table">
          <tr><td>MERCER, HON. JORDAN K. Br 1 PO Box 101</td><td>(555) 010-1000</td></tr>
          <tr><td>Patel, Morgan - Reporter Br 1</td><td>(555) 010-1001</td></tr>
          <tr><td>BROOKS, JR., HON. CASEY L. Br 2</td><td>(555) 010-1002</td></tr>
        </table>
      </div>
      <a id="Shawano County"><h2>Shawano County</h2></a>
      <div class="groups_container">
        <table class="group_contact_table">
          <tr><td>NGUYEN, HON. TAYLOR A. Br 1</td><td>(555) 010-1003</td></tr>
        </table>
      </div>
    `;
    const circuit = parseWiCircuitHtml(circuitHtml, { sourceUrl: WI_CIRCUIT_URL, readOn: READ_ON });
    expect(circuit?.rows).toHaveLength(3);
    const cleaned = cleanRows(circuit?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Circuit Court Judge, Adams County', 'Branch 1', 'Jordan K. Mercer'],
      ['Circuit Court Judge, Adams County', 'Branch 2', 'Casey L. Brooks Jr.'],
      ['Circuit Court Judge, Menominee and Shawano Counties', 'Branch 1', 'Taylor A. Nguyen'],
    ]);

    const supremeHtml = `
      <div class="team"><img alt="Chief Justice Riley A. Bennett" /><div class="team-title"><a href="a.htm">Chief Justice<br/>Riley A. Bennett</a></div></div>
      <div class="team"><img alt="Justice Avery C. Collins" /></div>
    `;
    const supreme = parseWiSupremeHtml(supremeHtml, { sourceUrl: WI_SUPREME_URL, readOn: READ_ON });
    expect(supreme?.rows.map((r) => [r.role, r.holder?.full])).toEqual([
      ['Justice', 'Avery C. Collins'],
      ['Chief Justice', 'Riley A. Bennett'],
    ]);
  });

  it('parses Indiana Supreme Court and trial-court PDF while skipping clerks and magistrates', () => {
    expect(inTrialCourtTitle('Dearborn County', 'Circuit Court')).toEqual({
      officeTitle: 'Judge, Dearborn and Ohio Circuit Court',
      seat: null,
    });
    expect(inTrialCourtTitle('Lake County', 'Superior Court - Civil Division 2')).toEqual({
      officeTitle: 'Judge, Lake Superior Court, Civil Division 2',
      seat: 'Civil Division 2',
    });
    expect(inTrialCourtTitle('Allen County', 'Superior Court - Criminal Division')).toEqual({
      officeTitle: 'Judge, Allen Superior Court',
      seat: null,
    });
    expect(inTrialCourtTitle('Marion County', 'City Court of Beech Grove')).toEqual({
      officeTitle: 'Judge, Beech Grove City Court',
      seat: null,
    });

    const pages: PdfItem[][] = [
      [item(72, 620, 'Table of Contents')],
      [
        item(72, 700, 'Adams County'),
        item(72, 680, 'Clerk’s Office'),
        item(72, 660, 'Quinn Alvarez, Clerk'),
        item(72, 640, 'Circuit Court'),
        item(72, 620, 'Hon. Alex M. Rivera, Judge'),
        item(72, 600, 'Devon Campbell, Magistrate'),
        item(72, 580, 'Pho: 555-010-2000'),
        item(324, 700, 'Superior Court #1'),
        item(324, 680, 'Hon. Jordan K. Mercer, Judge'),
      ],
    ];
    const parsed = parseInDirectoryPdf(pages, { sourceUrl: IN_DIRECTORY_PDF_URL, readOn: READ_ON });
    expect(parsed?.rows).toHaveLength(2);
    expect(cleanRows(parsed?.rows ?? []).droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge, Adams Circuit Court', 'Alex M. Rivera'],
      ['Judge, Adams Superior Court No. 1', 'Jordan K. Mercer'],
    ]);

    const supHtml = `
      <main>
        <h2>Current Justices</h2>
        <p><a href="/courts/supreme/a">Chief Justice Morgan Patel (101) [January 1, 2020 -]</a></p>
        <p><a href="/courts/supreme/b">Justice Casey Brooks (102) [March 5, 2021 -]</a></p>
        <h2>Biographies of Former Justices</h2>
        <p><a href="/courts/supreme/c">Justice Skyler Morales (90)</a></p>
      </main>
    `;
    const sup = parseInSupremeHtml(supHtml, { sourceUrl: IN_SUPREME_URL, readOn: READ_ON });
    expect(sup?.rows.map((r) => [r.role, r.holder?.full])).toEqual([
      ['Justice', 'Casey Brooks'],
      ['Chief Justice', 'Morgan Patel'],
    ]);
  });

  it('parses Utah court pages and skips commissioners and senior judges', () => {
    const html = `
      <div class="cmp-teaser__content">
        <h2 class="cmp-teaser__title"><a>PRESIDING JUDGE ALEX M. RIVERA</a></h2>
        <div class="cmp-teaser__description"><p>First District Court Judge</p></div>
      </div>
      <div class="cmp-teaser__content">
        <h2 class="cmp-teaser__title"><a>COMMISSIONER JORDAN MERCER</a></h2>
        <div class="cmp-teaser__description"><p>Domestic Relations Commissioner</p></div>
      </div>
      <div class="cmp-teaser__content">
        <h2 class="cmp-teaser__title"><a>SENIOR JUDGE TAYLOR NGUYEN</a></h2>
        <div class="cmp-teaser__description"><p>Senior Judge</p></div>
      </div>
    `;
    const page = UT_COURT_PAGES[3];
    if (page === undefined) throw new Error('missing page');
    const parsed = parseUtCourtPage(html, page, { sourceUrl: page.url, readOn: READ_ON });
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder?.full).toBe('Alex M. Rivera');
    expect(parsed.rows[0]?.officeTitle).toBe(
      'Judge of the District Court, First Judicial District',
    );
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
  });

  it('parses Texas appellate court pages by Place number', () => {
    const html = `
      <div class="bioSummary">
        <h2><a href="/supreme/a">Chief Justice Alex M. Rivera</a></h2>
        <p>Chief Justice Alex M. Rivera was elected to the Court.</p>
      </div>
      <div class="bioSummary">
        <h2><a href="/supreme/b">Justice Jordan K. Mercer</a></h2>
        <p>Place 3</p>
      </div>
    `;
    const page = TX_APPELLATE_PAGES[0];
    if (page === undefined) throw new Error('missing page');
    const parsed = parseTxAppellatePage(html, page, { sourceUrl: page.url, readOn: READ_ON });
    expect(parsed.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Chief Justice, Supreme Court', 'Place 1', 'Alex M. Rivera'],
      ['Justice, Supreme Court, Place 3', 'Place 3', 'Jordan K. Mercer'],
    ]);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
  });

  it('parses North Dakota Supreme Court and Designation of Judgeships PDF while skipping Vacant', () => {
    const linkHtml = `<a href="/Media/Default/district-courts/DESIGNATION%20OF%20JUDGESHIPS.pdf">Designation of Judgeships and Chambers</a>`;
    expect(
      findNdJudgeshipsPdfUrl(
        linkHtml,
        'https://www.ndcourts.gov/district-court/district-court-judges',
      ),
    ).toBe(ND_JUDGESHIPS_PDF_URL);

    const pdfPages: PdfItem[][] = [
      [
        item(280, 500, 'East Central Judicial District'),
        item(78, 470, 'Judgeship No. 1'),
        item(263, 470, 'Fargo'),
        item(404, 470, 'Morgan Patel'),
        item(78, 450, 'Judgeship No. 2'),
        item(263, 450, 'Fargo'),
        item(404, 450, 'Vacant'),
      ],
    ];
    const parsed = parseNdJudgeshipsPdf(pdfPages, {
      sourceUrl: ND_JUDGESHIPS_PDF_URL,
      readOn: READ_ON,
    });
    expect(parsed?.rows).toHaveLength(1);
    expect(parsed?.rows[0]?.officeTitle).toBe(
      'District Judge, East Central Judicial District, Judgeship No. 1',
    );
    expect(parsed?.rows[0]?.holder?.full).toBe('Morgan Patel');

    const supHtml = `<main><h5>Chief Justice Casey L. Brooks</h5><h5>Justice Taylor Nguyen</h5></main>`;
    const sup = parseNdSupremeHtml(supHtml, { sourceUrl: ND_SUPREME_URL, readOn: READ_ON });
    expect(sup?.rows).toHaveLength(2);
    expect(cleanRows(sup?.rows ?? []).droppedContact).toBe(0);
  });

  it('parses Pennsylvania appellate portrait cards and Philadelphia Municipal table without senior judges', () => {
    const appHtml = `
      <h2>Chief Justice</h2>
      <a title="Alex M. Rivera"><span>Chief Justice<br/>Alex M. Rivera</span></a>
      <h2>Justices</h2>
      <a title="Jordan K. Mercer"><span>Justice<br/>Jordan K. Mercer</span></a>
      <h2>Senior Judges</h2>
      <a title="Riley Bennett"><span>Senior Judge<br/>Riley Bennett</span></a>
    `;
    const supPage = PA_COURT_PAGES[0];
    if (supPage === undefined) throw new Error('missing page');
    const app = parsePaCourtPage(appHtml, supPage, {
      sourceUrl: supPage.url,
      readOn: READ_ON,
    });
    expect(app.rows.map((r) => [r.role, r.holder?.full])).toEqual([
      ['Chief Justice', 'Alex M. Rivera'],
      ['Justice', 'Jordan K. Mercer'],
    ]);

    const muniHtml = `
      <table><tbody>
        <tr><td headers="first_column"><strong>Honorable Avery Collins</strong></td><td headers="address_column">100 Main St</td></tr>
        <tr><td headers="first_column"><strong>Senior Judge Quinn Alvarez</strong></td><td></td></tr>
      </tbody></table>
    `;
    const muniPage = PA_COURT_PAGES[3];
    if (muniPage === undefined) throw new Error('missing page');
    const muni = parsePaCourtPage(muniHtml, muniPage, {
      sourceUrl: muniPage.url,
      readOn: READ_ON,
    });
    expect(muni.rows).toHaveLength(1);
    expect(muni.rows[0]?.holder?.full).toBe('Avery Collins');
    expect(cleanRows(muni.rows).droppedContact).toBe(0);
  });

  it('parses Wyoming Supreme Court and trial court .judgeCard blocks with term expiration', () => {
    const supHtml = `<h3>Chief Justice Alex M. Rivera</h3><h3>Justice Jordan Mercer</h3>`;
    const wySupPage = WY_COURT_PAGES[0];
    if (wySupPage === undefined) throw new Error('missing page');
    const sup = parseWyCourtPage(supHtml, wySupPage, {
      sourceUrl: wySupPage.url,
      readOn: READ_ON,
    });
    expect(sup.rows).toHaveLength(2);

    const trialHtml = `
      <div class="judgeCard">
        <h3>Honorable Morgan Patel</h3>
        <p><strong>Appointed Date:</strong> April 2020</p>
        <p><strong>Term Expires:</strong> January 2029</p>
      </div>
    `;
    const wyTrialPage = WY_COURT_PAGES[2];
    if (wyTrialPage === undefined) throw new Error('missing page');
    const trial = parseWyCourtPage(trialHtml, wyTrialPage, {
      sourceUrl: wyTrialPage.url,
      readOn: READ_ON,
    });
    expect(trial.rows).toHaveLength(1);
    expect(trial.rows[0]?.holder?.full).toBe('Morgan Patel');
    expect(trial.rows[0]?.termEnd).toBe('2029-01');
    expect(cleanRows(trial.rows).droppedContact).toBe(0);
  });

  it('parses Connecticut Probate PDF without contact leakage including Region #14', () => {
    const pages: PdfItem[][] = [
      [
        item(22, 549, 'Alphabetical List of Probate Courts'),
        item(22, 520, 'BERLIN'),
        item(86, 520, '(PD-08)'),
        item(22, 508, 'Hon. Alex M. Rivera'),
        item(22, 497, 'Chief Clerk, Morgan Patel'),
        item(22, 470, 'Tel. (555) 010-4000'),
        item(22, 430, 'REGION #14'),
        item(86, 430, '(PD-14)'),
        item(22, 418, 'Hon. Jordan K. Mercer'),
        item(22, 380, 'CHILDREN COURT'),
        item(86, 380, '(PD-56)'),
        item(22, 368, 'Hon. Casey Brooks, Adm. Judge'),
      ],
    ];
    const parsed = parseCtProbatePdf(pages, { sourceUrl: CT_PROBATE_PDF_URL, readOn: READ_ON });
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.unread).toEqual([]);
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows.map((r) => [r.seat, r.officeTitle, r.holder?.full])).toEqual([
      ['PD-08', 'Judge of probate, Berlin Probate District', 'Alex M. Rivera'],
      ['PD-14', 'Judge of probate, Region #14 Probate District', 'Jordan K. Mercer'],
    ]);
  });

  it('parses South Dakota Circuit Judge rows while skipping magistrates and staff', () => {
    const html = `
      <div class="profile-feed__row">
        <div class="profile-feed__col"><strong>Alex M. Rivera</strong><br/>Circuit Court Administrator</div>
        <div class="profile-feed__col"><address>100 Main St</address></div>
      </div>
      <div class="profile-feed__row">
        <div class="profile-feed__col"><strong>Judge Jordan K. Mercer</strong><br/>Presiding Circuit Judge</div>
        <div class="profile-feed__col"><address>100 Main St</address></div>
      </div>
      <div class="profile-feed__row">
        <div class="profile-feed__col"><strong>Judge Morgan Patel</strong><br/>Magistrate Judge</div>
      </div>
    `;
    const page = SD_CIRCUIT_PAGES[0];
    if (page === undefined) throw new Error('missing page');
    const parsed = parseSdCircuitPage(html, page, { sourceUrl: page.url, readOn: READ_ON });
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder?.full).toBe('Jordan K. Mercer');
    expect(parsed.rows[0]?.role).toBe('Presiding Circuit Judge');
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
  });
});
