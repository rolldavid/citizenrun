import { describe, expect, it } from 'vitest';
import {
  GA_PACGA_INDEX_URL,
  gaPacgaProsecutorTitle,
  parseGaPacgaCircuitHtml,
  parseGaPacgaIndexHtml,
} from './ga-pacga-prosecutors.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const INDEX_HTML = `<div class="court-dropdown">
  <ul>
    <li><a href="https://pacga.org/find-your-prosecutor/court/alapaha">Alapaha</a></li>
    <li><a href="https://pacga.org/find-your-prosecutor/court/bell-forsyth">Bell-Forsyth</a></li>
  </ul>
</div>`;

const CIRCUIT_HTML = `<div>
  <div class="section-block">
    <div class="section-title">JORDAN R. VANCE JR</div>
    <div class="section-position">District Attorney</div>
    <div class="section-address">100 Main St</div>
    <div class="section-number">Phone: 229-555-0100</div>
  </div>
  <div class="section-block">
    <div class="section-title">MORGAN HALE</div>
    <div class="section-position">Solicitor-General</div>
  </div>
</div>`;

describe('ga-pacga-prosecutors', () => {
  it('parses circuit links and sitting GA District Attorneys with title-casing and zero PII', () => {
    const circuits = parseGaPacgaIndexHtml(INDEX_HTML, GA_PACGA_INDEX_URL);
    expect(circuits).toHaveLength(2);
    expect(circuits[0]?.circuit).toBe('Alapaha');
    expect(circuits[1]?.circuit).toBe('Bell-Forsyth');

    const parsed = parseGaPacgaCircuitHtml(CIRCUIT_HTML, 'Alapaha', {
      sourceUrl: 'https://pacga.org/find-your-prosecutor/court/alapaha',
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null || parsed.row === null) return;
    expect(parsed.row.officeTitle).toBe('District Attorney, Alapaha Judicial Circuit');
    expect(parsed.row.holder?.full).toBe('Jordan R. Vance, Jr.');

    const cleaned = cleanRows([parsed.row]);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    expect(gaPacgaProsecutorTitle('Georgia', 'District Attorney, Alapaha Judicial Circuit')).toBe(
      'District Attorney, Alapaha Judicial Circuit',
    );
    expect(
      gaPacgaProsecutorTitle('Georgia', 'District Attorney, Fake Judicial Circuit'),
    ).toBeNull();
  });
});
