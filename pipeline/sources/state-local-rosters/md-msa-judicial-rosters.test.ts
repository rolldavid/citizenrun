import { describe, expect, it } from 'vitest';
import {
  MD_APPELLATE_COURT_URL,
  MD_SUPREME_COURT_URL,
  parseMdAppellateHtml,
} from './md-msa-appellate-judges.ts';
import {
  MD_CIRCUIT_BY_COUNTY_URL,
  deriveMdCircuitJudgeSchedules,
  findMdJudicialBranchPages,
  mdJudicialUnitFromHtml,
  parseMdJudicialJudgesHtml,
} from './md-msa-circuit-judges.ts';
import {
  MD_CIRCUIT_HOME_URL,
  mdMsaCourtOfficerTitle,
  parseMdCourtOfficersHtml,
} from './md-msa-court-officers.ts';
import { cleanRows } from './types.ts';

describe('Maryland Manual On-Line judicial and court officer rosters', () => {
  it('discovers county judicial branch pages and normalizes Baltimore City and counties', () => {
    const html = `
      <a href="../../36loc/al/html/alj.html">Allegany</a>
      <a href="../../36loc/bcity/html/bcityj.html">Baltimore City</a>
      <a href="../../36loc/al/html/ale.html">Executive</a>
    `;
    expect(findMdJudicialBranchPages(html, MD_CIRCUIT_BY_COUNTY_URL)).toEqual([
      'https://msa.maryland.gov/msa/mdmanual/36loc/al/html/alj.html',
      'https://msa.maryland.gov/msa/mdmanual/36loc/bcity/html/bcityj.html',
    ]);
    expect(
      mdJudicialUnitFromHtml('<title>Baltimore, Maryland - Government, Judicial Branch</title>'),
    ).toEqual({
      unit: { state: 'MD', name: 'Baltimore city', kind: 'city', county: null },
      label: 'Baltimore City',
    });
    expect(mdMsaCourtOfficerTitle('Baltimore city', 'Clerk of the Circuit Court')).toBe(
      'Clerk of the Circuit Court for Baltimore City',
    );
    expect(mdMsaCourtOfficerTitle('Allegany County', 'Register of Wills')).toBe(
      'Register of Wills for Allegany County',
    );
  });

  it('parses Circuit Court Judges and Orphans Court Judges while excluding District Court and vacancies', () => {
    const html = `
      <html><head><title>Prince George's County, Maryland - Government, Judicial Branch</title></head>
      <body>
        <p>CIRCUIT COURT<br>
        Appointed by Governor and/or elected by Voters to 15-year terms (25 Judges):<br>
        Morgan A. Avery, Circuit Administrative Judge (chosen by Chief Judge), County Administrative Judge &amp; Chief Judge, 2035<br>
        Jordan B. Ellis, Associate Judge, 2039<br>
        Vacancy, Associate Judge<br>
        Appointed by Circuit Court<br>
        Taylor Brooks, Magistrate (301) 555-0100</p>
        <p>ORPHANS' COURT<br>
        Elected by Voters to 4-year terms:<br>
        Casey (Chip) Vance (D), Dist. 1, Chief Judge, 2026<br>
        Riley M. Mercer*, Associate Judge, 2026</p>
        <p>DISTRICT COURT<br>
        Devon Quinn, Associate Judge, 2032</p>
      </body></html>
    `;
    const parsed = parseMdJudicialJudgesHtml(html, {
      sourceUrl: 'https://msa.maryland.gov/msa/mdmanual/36loc/pg/html/pgj.html',
      readOn: '2026-12-23',
    });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(parsed?.unread).toEqual([]);
    expect(cleaned.rows).toHaveLength(4);
    expect(cleaned.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ["Judge of the Circuit Court for Prince George's County", 'Morgan A. Avery', '2035'],
      ["Judge of the Circuit Court for Prince George's County", 'Jordan B. Ellis', '2039'],
      ["Judge of the Orphans' Court for Prince George's County", 'Casey Vance', '2026'],
      ["Judge of the Orphans' Court for Prince George's County", 'Riley M. Mercer', '2026'],
    ]);
  });

  it('derives even-year circuit court election dates from odd term ends and holds even or past years', () => {
    const html = `
      <html><head><title>Prince George's County, Maryland - Government, Judicial Branch</title></head>
      <body>
        <p>CIRCUIT COURT<br>
        Appointed by Governor and/or elected by Voters to 15-year terms:<br>
        Morgan A. Avery, Associate Judge, 2027<br>
        Jordan B. Ellis, Associate Judge, 2035<br>
        Casey R. Vance, Associate Judge, 2024<br>
        Riley M. Mercer, Associate Judge, 2030</p>
        <p>ORPHANS' COURT<br>
        Elected by Voters to 4-year terms:<br>
        Taylor Brooks (D), Associate Judge, 2026</p>
      </body></html>
    `;
    const parsed = parseMdJudicialJudgesHtml(html, {
      sourceUrl: 'https://msa.maryland.gov/msa/mdmanual/36loc/pg/html/pgj.html',
      readOn: '2026-12-23',
    });
    const summary = deriveMdCircuitJudgeSchedules(parsed?.rows ?? []);
    expect(summary.dated).toBe(2);
    expect(summary.held).toBe(2);
    expect(summary.heldRows.map((r) => r.termEnd)).toEqual(['2024', '2030']);
    const pgCounts = summary.byUnit.get("Prince George's County");
    expect(pgCounts ? [...pgCounts.entries()] : []).toEqual([
      [2028, 1],
      [2036, 1],
    ]);
  });

  it('parses Clerks of the Circuit Court and Registers of Wills and skips appointed deputies', () => {
    const html = `
      <html><head><title>Queen Anne's County, Maryland - Government, Judicial Branch</title></head>
      <body>
        <p>CLERK<br>
        Elected by Voters to 4-year term:<br>
        Morgan Avery, (R), Clerk, 2030<br>
        Jordan Ellis, Chief Deputy Clerk (410) 555-0199</p>
        <p>REGISTER OF WILLS<br>
        Taylor Brooks,* (D), Register of Wills, 2026<br>
        e-mail: clerk@example.gov</p>
      </body></html>
    `;
    const parsed = parseMdCourtOfficersHtml(html, {
      sourceUrl: MD_CIRCUIT_HOME_URL,
      readOn: '2026-12-23',
    });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(parsed?.unread).toEqual([]);
    expect(cleaned.rows.map((r) => [r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Clerk of the Circuit Court', 'Morgan Avery', 'Republican'],
      ['Register of Wills', 'Taylor Brooks', 'Democratic'],
    ]);
  });

  it('parses Maryland Supreme Court Justices and Appellate Court Judges', () => {
    const supremeHtml = `
      <body>
        <p>Appointed by Governor with Senate consent &amp; retained by Voters (10-year terms):<br>
        Morgan Avery, Chief Justice, 4th Appellate Judicial Circuit, 2030<br>
        Jordan Ellis, Justice, 1st Appellate Judicial Circuit, 2034<br>
        Senior Judges<br>
        Taylor Brooks, Senior Justice</p>
      </body>
    `;
    const appHtml = `
      <body>
        <p>Appointed by Governor with Senate consent &amp; retained by Voters (10-year terms):<br>
        Casey Vance, Chief Judge, 3rd Appellate Judicial Circuit, 2032<br>
        Riley Mercer, Judge, At Large, 2034</p>
      </body>
    `;
    const sup = parseMdAppellateHtml(supremeHtml, 'supreme', {
      sourceUrl: MD_SUPREME_COURT_URL,
      readOn: '2026-12-23',
    });
    const app = parseMdAppellateHtml(appHtml, 'appellate', {
      sourceUrl: MD_APPELLATE_COURT_URL,
      readOn: '2026-12-23',
    });
    expect(cleanRows(sup?.rows ?? []).droppedContact).toBe(0);
    expect(cleanRows(app?.rows ?? []).droppedContact).toBe(0);
    expect(sup?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      [
        'Justice of the Supreme Court of Maryland, Fourth Appellate Judicial Circuit',
        'Morgan Avery',
        'Chief Justice',
      ],
      [
        'Justice of the Supreme Court of Maryland, First Appellate Judicial Circuit',
        'Jordan Ellis',
        null,
      ],
    ]);
    expect(app?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      [
        'Judge of the Appellate Court of Maryland, Third Appellate Judicial Circuit',
        'Casey Vance',
        'Chief Judge',
      ],
      ['Judge of the Appellate Court of Maryland, At Large', 'Riley Mercer', null],
    ]);
  });
});
