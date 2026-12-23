import { describe, expect, it } from 'vitest';
import {
  CA_ALAMEDA_INDEX_URL,
  findCaAlamedaPdfUrl,
  parseCaAlamedaPdfPages,
} from './ca-alameda-judges.ts';
import { CA_APPELLATE_PAGES, parseCaAppellateHtml } from './ca-appellate-judges.ts';
import { CA_FRESNO_JUDGES_URL, parseCaFresnoJudgesHtml } from './ca-fresno-judges.ts';
import { CA_MARIN_JUDGES_URL, parseCaMarinJudgesHtml } from './ca-marin-judges.ts';
import { CA_MONTEREY_JUDGES_URL, parseCaMontereyJudgesHtml } from './ca-monterey-judges.ts';
import { CA_OC_JUDGES_URL, parseCaOcJudgesHtml } from './ca-oc-judges.ts';
import { CA_STANISLAUS_JUDGES_URL, parseCaStanislausJudgesHtml } from './ca-stanislaus-judges.ts';
import { cleanRows } from './types.ts';
import type { PdfItem } from './va.ts';

function pdfItem(x: number, y: number, str: string, width = 40): PdfItem {
  return { x, y, width, str };
}

describe('ca-judicial-rosters', () => {
  it('parses CA Supreme Court and Court of Appeal pages and stops before Former Justices', () => {
    const supHtml = `
      <nav>
        <a href="/about-court/justices-court/associate-justice-jordan-ellis">Associate Justice Jordan Ellis</a>
      </nav>
      <main>
        <p>Chief Justice Morgan Avery is the Chief Justice of California.</p>
      </main>
    `;
    const supPage = CA_APPELLATE_PAGES[0];
    const coaPage = CA_APPELLATE_PAGES[1];
    expect(supPage).toBeDefined();
    expect(coaPage).toBeDefined();
    if (!supPage || !coaPage) return;

    const supParsed = parseCaAppellateHtml(supHtml, supPage, {
      sourceUrl: supPage.url,
      readOn: '2026-12-23',
    });
    expect(supParsed?.rows).toHaveLength(2);
    expect(supParsed?.rows.map((r) => r.holder?.full).sort()).toEqual([
      'Jordan Ellis',
      'Morgan Avery',
    ]);

    const coaHtml = `
      <main>
        <h2>Current Justices</h2>
        <h3>Division One</h3>
        <h4>Taylor Brooks</h4>
        <h4>Casey Bennett</h4>
        <h2>Former Justices</h2>
        <h4>Riley Harper</h4>
      </main>
    `;
    const coaParsed = parseCaAppellateHtml(coaHtml, coaPage, {
      sourceUrl: coaPage.url,
      readOn: '2026-12-23',
    });
    expect(coaParsed?.rows).toHaveLength(2);
    expect(coaParsed?.rows[0]?.seat).toBe('Division One');
    expect(coaParsed?.rows[0]?.officeTitle).toBe(
      'Justice of the Court of Appeal, First Appellate District',
    );
  });

  it('parses Orange County Superior Court Judges and skips Commissioners and phones', () => {
    const html = `
      <table><tbody>
        <tr><td>AVERY, MORGAN S.</td><td>Civil</td><td>7</td><td>C25</td><td>(657) 555-0100</td></tr>
        <tr><td>ELLIS, JORDAN (COMM.)</td><td>Probate</td><td>2</td><td>CM08</td><td>(657) 555-0101</td></tr>
      </tbody></table>
    `;
    const parsed = parseCaOcJudgesHtml(html, {
      sourceUrl: CA_OC_JUDGES_URL,
      readOn: '2026-12-23',
    });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(1);
    expect(cleaned.rows[0]?.officeTitle).toBe('Orange County Superior Court Judge');
    expect(cleaned.rows[0]?.holder?.full).toBe('Morgan S. Avery');
  });

  it('finds Alameda PDF link and parses rotated Judicial Directory PDF pages without Commissioners', () => {
    const indexHtml = `<a href="/system/files/general/2026-judicial-directory-and-assignments.pdf">Directory</a>`;
    expect(findCaAlamedaPdfUrl(indexHtml)).toBe(
      'https://www.alameda.courts.ca.gov/system/files/general/2026-judicial-directory-and-assignments.pdf',
    );

    const rotatedPage: PdfItem[] = [
      pdfItem(169, 406, 'Judicial Officer'),
      pdfItem(169, 613, 'Calendar Type'),
      pdfItem(180, 345, 'AVERY, MORGAN (Presiding Judge)'),
      pdfItem(180, 520, 'PJ/Civil Writs'),
      pdfItem(200, 345, 'ELLIS, JORDAN and BROOKS, TAYLOR'),
      pdfItem(220, 345, 'HARPER, RILEY, Comm.'),
      pdfItem(240, 345, 'UNASSIGNED'),
    ];
    const parsed = parseCaAlamedaPdfPages([rotatedPage], {
      sourceUrl: CA_ALAMEDA_INDEX_URL,
      readOn: '2026-12-23',
    });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(parsed?.unread).toEqual([]);
    expect(cleaned.rows).toHaveLength(3);
    expect(cleaned.rows[0]?.officeTitle).toBe('Alameda County Superior Court Judge');
  });

  it('parses Fresno, Stanislaus, Monterey, and Marin Superior Court tables cleanly', () => {
    const fresnoHtml = `
      <table><tbody>
        <tr><td>Dept. 1</td><td>B-2</td><td>Retired Judges</td><td>555-0100</td></tr>
        <tr><td>Dept. 2</td><td>B-2</td><td>Morgan Avery</td><td>555-0101</td></tr>
        <tr><td>Dept. 3</td><td>B-2</td><td>Jordan Ellis (Comm.)</td><td>555-0102</td></tr>
      </tbody></table>
    `;
    const fresno = parseCaFresnoJudgesHtml(fresnoHtml, {
      sourceUrl: CA_FRESNO_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(fresno?.rows).toHaveLength(1);
    expect(fresno?.rows[0]?.holder?.full).toBe('Morgan Avery');

    const stanislausHtml = `
      <table><tbody>
        <tr><td>1</td><td>Morgan Avery</td><td>Criminal</td></tr>
        <tr><td>2</td><td>Commissioner Jordan Ellis</td><td>Traffic</td></tr>
      </tbody></table>
    `;
    const stanislaus = parseCaStanislausJudgesHtml(stanislausHtml, {
      sourceUrl: CA_STANISLAUS_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(stanislaus?.rows).toHaveLength(1);
    expect(stanislaus?.rows[0]?.officeTitle).toBe('Stanislaus County Superior Court Judge');

    const montereyHtml = `
      <table><tbody>
        <tr><td>DEPARTMENT 1</td><td><strong>Hon. Morgan Avery</strong><br/>Felony Trials</td></tr>
        <tr><td>DEPARTMENT 20</td><td><strong>Comm. Jordan Ellis</strong><br/>Traffic</td></tr>
      </tbody></table>
    `;
    const monterey = parseCaMontereyJudgesHtml(montereyHtml, {
      sourceUrl: CA_MONTEREY_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(monterey?.rows).toHaveLength(1);
    expect(monterey?.rows[0]?.officeTitle).toBe('Monterey County Superior Court Judge');

    const marinHtml = `
      <table><tbody>
        <tr><td>Judge Morgan Avery – Presiding Judge • Civil Law</td><td>A</td></tr>
        <tr><td>Traffic Referee Jordan Ellis • Traffic</td><td>N</td></tr>
        <tr><td>Commission Taylor Brooks • DCSS</td><td>O</td></tr>
      </tbody></table>
    `;
    const marin = parseCaMarinJudgesHtml(marinHtml, {
      sourceUrl: CA_MARIN_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(marin?.rows).toHaveLength(1);
    expect(marin?.rows[0]?.role).toBe('Presiding Judge');
    expect(marin?.rows[0]?.officeTitle).toBe('Marin County Superior Court Judge');
  });
});
