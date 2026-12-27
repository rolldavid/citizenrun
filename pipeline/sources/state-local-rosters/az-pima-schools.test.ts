import { describe, expect, it } from 'vitest';
import type { PdfLine } from './batch23-shared.ts';
import {
  AZ_PIMA_SCHOOLS,
  PIMA_CANCELED_ELECTIONS_URL,
  PIMA_DEFAULT_TERMS_PDF_URL,
  combinePimaSchoolBoards,
  extractPimaTermsPdfUrl,
  parsePimaBoardTermsLines,
  parsePimaCanceledElections,
} from './az-pima-schools.ts';
import { rowCarriesContact } from './types.ts';
import { containsPii } from './unopposed-winners.ts';

function item(x: number, y: number, str: string) {
  return { x, y, width: 0, str };
}

const CANCELED_HTML_FIXTURE = `<!doctype html>
<html><body>
<div class="cms">
  <h1>Canceled Elections</h1>
  <p class="summary">2026 PIMA COUNTY SCHOOL DISTRICT GOVERNING BOARD ELECTION CANCELLATIONS</p>
  <p>NOVEMBER 3, 2026 | GENERAL ELECTION</p>
  <p>The following Pima County school districts and Community College will all have uncontested governing board positions for the General Election on November 3, 2026. Pursuant to A.R.S. &sect;15-424 and &sect;15-1442, candidates shall be appointed to a four (4) year term through December 31, 2030, unless otherwise indicated on the listing below.</p>
  <p><strong>Ajo Unified School District No. 15<br/>(3 Positions)</strong></p>
  <ul>
    <li>Alice "Ally" Rivera</li>
    <li>Robert Mendoza</li>
    <li>Carla Gomez</li>
  </ul>
  <p><strong>Baboquivari Unified School District No. 40<br/>(2 Positions)</strong></p>
  <ul>
    <li>Ben Standifer, Jr.</li>
    <li>Diana Leonard &ndash; TWO-YEAR TERM (Write-in)</li>
  </ul>
  <p><strong>Pima County JTED No. 11 (District 3)<br/>(1 Position)</strong></p>
  <p>ONE (1) VACANCY</p>
  <p><strong>Pima Community College (District 1)<br/>(1 Position)</strong></p>
  <ul>
    <li>Nadia Salazar (1 seat / 6-year term)</li>
  </ul>
</div>
<footer>
  <p>(520) 724-8451 200 N. Stone Ave., Tucson AZ, 85701</p>
</footer>
</body></html>`;

const TERMS_PAGE_HTML_FIXTURE = `<!doctype html>
<html><body>
  <a href="http://www.schools.pima.gov/?ACT=25&amp;fid=5&amp;d=45&amp;f=board_member_terms_2022-2026_update_july_2024.pdf">2022-2026</a>
  <a href="https://www.schools.pima.gov/?ACT=25&amp;fid=5&amp;d=45&amp;f=board_member_terms_2024-2028_updated_october_2025.pdf">2024-2028</a>
</body></html>`;

const TERMS_PDF_PAGES_FIXTURE: readonly (readonly PdfLine[])[] = [
  // Cover page
  [
    [
      item(
        42,
        500,
        'The following Governing Board members & terms of office are based on the November 2024 General Election.',
      ),
    ],
    [
      item(
        237,
        50,
        '200 North Stone Avenue | Tucson, Arizona 85701 | schools.pima.gov | 520-724-8451',
      ),
    ],
  ],
  // Ajo Unified: 1 continuing 2028 Appointed as if Elected + 1 expiring 2026 Elected
  [
    [item(208, 700, 'Ajo Unified School District No. 15')],
    [item(321, 680, '111 N. Well Road')],
    [item(337, 665, 'Ajo, AZ 85321')],
    [item(329, 650, '(520) 387-5618')],
    [item(350, 635, 'Contact Info')],
    [
      item(130, 600, 'Governing Board Member'),
      item(390, 600, 'Term Expires'),
      item(527, 600, 'Year Elected'),
      item(652, 600, 'Election Type'),
    ],
    [item(656, 580, 'Appointed')],
    [item(146, 570, 'Lonnie Guthrie Jr.'), item(375, 570, 'Dec. 31, 2028'), item(549, 570, '2024')],
    [item(649, 560, 'as if Elected')],
    [
      item(137, 540, 'Carla Gomez'),
      item(375, 540, 'Dec. 31, 2026'),
      item(549, 540, '2022'),
      item(668, 540, 'Elected'),
    ],
    [
      item(
        237,
        50,
        '200 North Stone Avenue | Tucson, Arizona 85701 | schools.pima.gov | 520-724-8451',
      ),
    ],
  ],
  // Amphitheater: 1 continuing Elected + 1 vacancy Appointee whose seat is on the 2026 ballot
  [
    [item(150, 700, 'Amphitheater Unified School District No. 10')],
    [item(298, 680, '701 W. Wetmore Rd.')],
    [item(317, 665, 'Tucson, AZ 85705')],
    [item(323, 650, '(520) 696-5000')],
    [
      item(130, 600, 'Governing Board Member'),
      item(390, 600, 'Term Expires'),
      item(527, 600, 'Year Elected'),
      item(652, 600, 'Election Type'),
    ],
    [
      item(167, 570, 'Deanna Day'),
      item(375, 570, 'Dec. 31, 2028'),
      item(549, 570, '2024'),
      item(668, 570, 'Elected'),
    ],
    [item(277, 558, '1')],
    [
      item(148, 550, 'Michael Gemma'),
      item(375, 550, 'Dec. 31, 2028'),
      item(549, 550, '2024'),
      item(656, 550, 'Appointed'),
    ],
    [item(180, 530, 'VACANT'), item(375, 530, 'Dec. 31, 2026'), item(549, 530, '2024')],
    [
      item(72, 480, '1.'),
      item(
        90,
        480,
        'Michael Gemma was appointed to this seat in 2025. This seat will be on the ballot',
      ),
    ],
    [item(90, 468, 'in 2026 for a two-year term.')],
  ],
  // Pima Community College: District 1 expiring 2026 + District 3 continuing 2030
  [
    [item(268, 700, 'Pima Community College')],
    [item(304, 680, '4905 E. Broadway Blvd.')],
    [item(326, 650, '(520) 206-4971')],
    [
      item(130, 600, 'Governing Board Member'),
      item(390, 600, 'Term Expires'),
      item(527, 600, 'Year Elected'),
      item(652, 600, 'Election Type'),
    ],
    [
      item(121, 570, 'Nadia Salazar'),
      item(252, 570, '(District 1)'),
      item(375, 570, 'Dec. 31, 2026'),
      item(549, 570, '2024'),
      item(656, 570, 'Appointed'),
    ],
    [item(649, 560, 'As if Elected')],
    [
      item(118, 540, 'Kristen Randall'),
      item(255, 540, '(District 3)'),
      item(375, 540, 'Dec. 31, 2030'),
      item(549, 540, '2024'),
      item(668, 540, 'Elected'),
    ],
  ],
];

describe('Pima County cancelled elections and terms reader', () => {
  it('holds cancelled-election winners strictly as incoming before Jan 1, 2027 (never seating early)', () => {
    const preJan1 = parsePimaCanceledElections(
      CANCELED_HTML_FIXTURE,
      '2026-12-26',
      PIMA_CANCELED_ELECTIONS_URL,
    );
    expect(preJan1.kind).toBe('ok');
    if (preJan1.kind !== 'ok') return;

    expect(preJan1.electionDate).toBe('2026-11-03');
    expect(preJan1.termStart).toBe('2027-01-01');
    // NEVER seated before January 1, 2027!
    expect(preJan1.seated).toHaveLength(0);
    expect(preJan1.incoming).toHaveLength(6);
    expect(preJan1.unopposedWinners).toHaveLength(6);
    expect(preJan1.vacancies).toHaveLength(1);

    // Check 4-year, 2-year write-in, and 6-year community college terms.
    const twoYear = preJan1.incoming.find((r) => r.holder?.full === 'Diana Leonard');
    expect(twoYear).toMatchObject({
      termStart: '2027-01-01',
      termEnd: '2028-12-31',
      termYears: 2,
      selection: 'elected',
      electionMethod: 'unopposed',
    });

    const college = preJan1.incoming.find((r) => r.holder?.full === 'Nadia Salazar');
    expect(college).toMatchObject({
      seat: 'District 1',
      termStart: '2027-01-01',
      termEnd: '2032-12-31',
      termYears: 6,
      selection: 'elected',
      electionMethod: 'unopposed',
    });
    expect(college?.unit.kind).toBe('special_district');

    // JTED District 3 vacancy is recorded as a VacancySignal, never as a holder.
    expect(preJan1.vacancies[0]).toMatchObject({
      state: 'AZ',
      jurisdiction: 'Pima County JTED No. 11',
      seat: 'District 3',
      reason: 'no_qualified_candidates',
      unfilledSeats: 1,
    });

    // Zero PII anywhere in incoming rows or unopposed winner records.
    for (const row of preJan1.incoming) {
      expect(rowCarriesContact(row)).toBe(false);
    }
    for (const winner of preJan1.unopposedWinners) {
      expect(containsPii(winner.candidateName)).toBe(false);
      expect(containsPii(winner.quote)).toBe(false);
      expect(winner.statusFlag).toBe('unopposed');
    }
  });

  it('seats cancelled-election winners on and after January 1, 2027', () => {
    const onJan1 = parsePimaCanceledElections(
      CANCELED_HTML_FIXTURE,
      '2027-01-01',
      PIMA_CANCELED_ELECTIONS_URL,
    );
    expect(onJan1.kind).toBe('ok');
    if (onJan1.kind !== 'ok') return;

    expect(onJan1.seated).toHaveLength(6);
    expect(onJan1.incoming).toHaveLength(0);
    expect(onJan1.seated.every((r) => r.termStart === '2027-01-01')).toBe(true);
    expect(onJan1.seated.every((r) => r.electionMethod === 'unopposed')).toBe(true);
  });

  it('extracts the newest terms PDF URL from the governing board members page', () => {
    expect(extractPimaTermsPdfUrl(TERMS_PAGE_HTML_FIXTURE)).toBe(PIMA_DEFAULT_TERMS_PDF_URL);
  });

  it('filters expired Dec 31, 2026 terms and 2026-ballot vacancy appointees on Jan 1, 2027', () => {
    // On Dec 26, 2026: continuing + expiring 2026 members are still sitting (through Dec 31).
    const dec26 = parsePimaBoardTermsLines(
      TERMS_PDF_PAGES_FIXTURE,
      '2026-12-26',
      PIMA_DEFAULT_TERMS_PDF_URL,
    );
    expect(dec26.kind).toBe('ok');
    if (dec26.kind !== 'ok') return;
    expect(dec26.vacantSkipped).toBe(1);
    expect(dec26.expiredDropped).toBe(0);
    expect(dec26.rows.map((r) => r.holder?.full)).toEqual([
      'Lonnie Guthrie Jr.',
      'Carla Gomez',
      'Deanna Day',
      'Michael Gemma',
      'Nadia Salazar',
      'Kristen Randall',
    ]);
    // Michael Gemma's footnote caps his appointment at 2026-12-31.
    expect(dec26.rows.find((r) => r.holder?.full === 'Michael Gemma')?.termEnd).toBe('2026-12-31');
    // Lonnie Guthrie Jr. is "Appointed as if Elected" -> selection: 'elected', electionMethod: 'unopposed'.
    expect(dec26.rows.find((r) => r.holder?.full === 'Lonnie Guthrie Jr.')).toMatchObject({
      selection: 'elected',
      electionMethod: 'unopposed',
      termEnd: '2028-12-31',
      asOf: '2025-10',
    });

    // On Jan 1, 2027: all Dec 31, 2026 terms AND Michael Gemma (2026-ballot appointee) are dropped!
    const jan1 = parsePimaBoardTermsLines(
      TERMS_PDF_PAGES_FIXTURE,
      '2027-01-01',
      PIMA_DEFAULT_TERMS_PDF_URL,
    );
    expect(jan1.kind).toBe('ok');
    if (jan1.kind !== 'ok') return;
    expect(jan1.expiredDropped).toBe(3);
    expect(jan1.rows.map((r) => [r.holder?.full, r.termEnd, r.seat])).toEqual([
      ['Lonnie Guthrie Jr.', '2028-12-31', null],
      ['Deanna Day', '2028-12-31', null],
      ['Kristen Randall', '2030-12-31', 'District 3'],
    ]);
    for (const row of jan1.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('combines cancelled elections and terms cleanly before and after January 1, 2027', () => {
    const canceledPre = parsePimaCanceledElections(CANCELED_HTML_FIXTURE, '2026-12-26');
    const termsPre = parsePimaBoardTermsLines(TERMS_PDF_PAGES_FIXTURE, '2026-12-26');
    if (canceledPre.kind !== 'ok' || termsPre.kind !== 'ok') throw new Error('expected ok');
    const combinedPre = combinePimaSchoolBoards(canceledPre, termsPre);
    expect(combinedPre.directoryRead.kind).toBe('ok');
    if (combinedPre.directoryRead.kind !== 'ok') return;
    // Before Jan 1: only sitting terms PDF rows are seated; cancelled winners stay incoming!
    expect(combinedPre.directoryRead.rows).toHaveLength(6);
    expect(combinedPre.incoming).toHaveLength(6);
    expect(combinedPre.unopposedWinners).toHaveLength(6);
    expect(combinedPre.vacancies).toHaveLength(1);

    const canceledJan1 = parsePimaCanceledElections(CANCELED_HTML_FIXTURE, '2027-01-01');
    const termsJan1 = parsePimaBoardTermsLines(TERMS_PDF_PAGES_FIXTURE, '2027-01-01');
    if (canceledJan1.kind !== 'ok' || termsJan1.kind !== 'ok') throw new Error('expected ok');
    const combinedJan1 = combinePimaSchoolBoards(canceledJan1, termsJan1);
    expect(combinedJan1.directoryRead.kind).toBe('ok');
    if (combinedJan1.directoryRead.kind !== 'ok') return;
    // On Jan 1: 6 newly seated cancelled winners + 3 continuing 2028/2030 members = 9 rows, 0 incoming!
    expect(combinedJan1.directoryRead.rows).toHaveLength(9);
    expect(combinedJan1.incoming).toHaveLength(0);
    expect(combinedJan1.expiredDropped).toBe(3);
    expect(combinedJan1.directoryRead.directory).toBe(AZ_PIMA_SCHOOLS.key);
  });
});
