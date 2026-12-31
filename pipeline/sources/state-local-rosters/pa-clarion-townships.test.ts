import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  CLARION_COUNTY_TOWNSHIPS,
  PA_CLARION_TOWNSHIPS,
  SOURCE_IDS,
  canonicalClarionTownshipName,
  extractClarionTownshipLinks,
  parseClarionTermRange,
  parsePaClarionTownshipHtml,
} from './pa-clarion-townships.ts';
import { rowCarriesContact } from './types.ts';

describe('pa-clarion-townships (Clarion County CCATO directory)', () => {
  it('declares source metadata and all 22 Clarion County townships including namesake townships', () => {
    expect(SOURCE_IDS).toEqual(['pa-clarion-townships']);
    expect(PA_CLARION_TOWNSHIPS.key).toBe('pa-clarion-townships');
    expect(PA_CLARION_TOWNSHIPS.state).toBe('PA');
    expect(PA_CLARION_TOWNSHIPS.hosts).toEqual(['www.clarioncountyato.org']);
    expect(CLARION_COUNTY_TOWNSHIPS).toHaveLength(22);

    for (const namesake of [
      'Redbank',
      'Washington',
      'Monroe',
      'Perry',
      'Richland',
      'Limestone',
      'Madison',
      'Porter',
    ]) {
      expect(canonicalClarionTownshipName(`${namesake} Township`)).toBe(namesake);
    }
  });

  it('discovers township officer links on www.clarioncountyato.org only', () => {
    const html = `
      <html><body>
        <nav>
          <a href="/redbank-township">Redbank Township</a>
          <a href="https://clarioncountyato.org/washington-township/">Washington</a>
          <a href="https://www.clarioncountyato.org/monroe.html">Monroe Township</a>
          <a href="https://example.org/redbank-township">External Redbank</a>
          <a href="/about">About CCATO</a>
        </nav>
      </body></html>
    `;
    const links = extractClarionTownshipLinks(html);
    expect(links).toEqual([
      { townshipName: 'Monroe', url: 'https://www.clarioncountyato.org/monroe.html' },
      { townshipName: 'Redbank', url: 'https://www.clarioncountyato.org/redbank-township' },
      { townshipName: 'Washington', url: 'https://www.clarioncountyato.org/washington-township/' },
    ]);
  });

  it('parses two-year term ranges cleanly', () => {
    expect(parseClarionTermRange('Term: 2022 - 2027')).toEqual({
      termStart: '2022',
      termEnd: '2027',
    });
    expect(parseClarionTermRange('Term 2020–2025')).toEqual({
      termStart: '2020',
      termEnd: '2025',
    });
    expect(parseClarionTermRange('Term: 2018-2023')).toEqual({
      termStart: '2018',
      termEnd: '2023',
    });
  });

  it('strips home addresses and phones in memory, drops ended 2023/2024 terms, handles Vacant explicitly, and qualifies Clarion County', () => {
    const html = `
      <html><body><main>
        <h1>Redbank Township</h1>
        <h2>Supervisors</h2>
        <p>Avery Hollow, Chairman<br/>123 Maple Ridge Road<br/>New Bethlehem, PA 16242<br/>(814) 555-0101<br/>Term: 2022 - 2027</p>
        <p>Jordan Brook<br/>PO Box 412, Fairmount City, PA 16224<br/>814-555-0102 | jbrook@example.org<br/>Term: 2018 - 2023</p>
        <p>Casey Vale<br/>Term: 2024 – 2029</p>

        <h2>Auditors</h2>
        <p>Morgan Pine<br/>456 Cedar Lane, Clarion, PA 16214<br/>Phone: 814-555-0199<br/>Term: 2020 - 2024</p>
        <p>Vacant<br/>Term: 2022 - 2027</p>
        <p>Taylor Reed<br/>Term: 2024 - 2029</p>

        <h2>Tax Collector</h2>
        <p>Quinn Cedar<br/>300 Example Street, PA 16242<br/>Term: 2022 - 2027</p>

        <h2>Constable</h2>
        <p>Rowan Frost<br/>Term: 2022 - 2027</p>

        <h2>Secretary/Treasurer</h2>
        <p>Sage Meadow<br/>100 Township Bldg Rd<br/>Term: 2022 - 2027</p>
      </main></body></html>
    `;

    const parsed = parsePaClarionTownshipHtml(html, {
      townshipName: 'Redbank Township',
      sourceUrl: 'https://www.clarioncountyato.org/redbank-township',
      readOn: '2026-12-30',
    });

    // Vacant is tracked explicitly and NEVER emitted as a holder.
    expect(parsed.vacancies).toBe(1);
    expect(parsed.unread.some((u) => u.includes('Vacant'))).toBe(true);
    expect(parsed.rows.some((r) => r.holder?.full.toLowerCase().includes('vacant'))).toBe(false);

    // Ended 2023 and 2024 terms are dropped via isTermEndBeyondReaderFloor.
    expect(parsed.droppedEndedTerms).toBe(2);
    expect(parsed.rows.map((r) => r.holder?.full)).not.toContain('Jordan Brook');
    expect(parsed.rows.map((r) => r.holder?.full)).not.toContain('Morgan Pine');

    // Non-elected Secretary/Treasurer is excluded.
    expect(parsed.rows.map((r) => r.holder?.full)).not.toContain('Sage Meadow');

    // Active elected officers are kept with Clarion County qualification.
    expect(parsed.rows).toHaveLength(5);
    for (const row of parsed.rows) {
      expect(row.unit).toEqual({
        state: 'PA',
        name: 'Redbank',
        kind: 'township',
        county: 'Clarion County',
      });
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toMatch(/123 Maple|555-01|PO Box|16242|@/iu);
    }

    const avery = parsed.rows.find((r) => r.holder?.full === 'Avery Hollow');
    expect(avery).toMatchObject({
      officeTitle: 'Supervisor',
      bodyName: 'Board of Supervisors',
      role: 'Chairman',
      termStart: '2022',
      termEnd: '2027',
    });

    const quinn = parsed.rows.find((r) => r.holder?.full === 'Quinn Cedar');
    expect(quinn).toMatchObject({
      officeTitle: 'Tax Collector',
      termStart: '2022',
      termEnd: '2027',
    });

    const rowan = parsed.rows.find((r) => r.holder?.full === 'Rowan Frost');
    expect(rowan).toMatchObject({
      officeTitle: 'Constable',
      termStart: '2022',
      termEnd: '2027',
    });

    for (const line of parsed.unread) {
      expect(looksPersonal(line)).toBe(false);
    }
  });
});
