import { describe, expect, it } from 'vitest';
import {
  NM_COUNTIES_OFFICERS_BASE,
  nmCountiesOfficerTitle,
  parseNmCountiesOfficersPage,
} from './nm-counties-officers.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<div>
  <div class="directory-block">
    <h3>Riley Stone</h3>
    <p>County Sheriff<br/><span class="type">Dona Ana County</span><a href="tel:575-555-0100">575-555-0100</a><a href="mailto:rstone@example.gov">rstone@example.gov</a></p>
  </div>
  <div class="directory-block">
    <h3>Devon Mercer</h3>
    <p>Undersheriff<br/><span class="type">Dona Ana County</span></p>
  </div>
  <div class="directory-block">
    <h3>Quinn Hollis</h3>
    <p>Sheriff<br/><span class="type">DeBaca County</span></p>
  </div>
  <div class="pagination"><div class="nav-previous"><a href="/member-directory/page/2/?_sft_directory_position=sheriff">Next</a></div></div>
</div>`;

describe('nm-counties-officers', () => {
  it('extracts sitting elected NM county officers, skips deputies, and strips contact info', () => {
    const parsed = parseNmCountiesOfficersPage(SAMPLE_HTML, 'Sheriff', {
      sourceUrl: `${NM_COUNTIES_OFFICERS_BASE}?_sft_directory_position=sheriff`,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.unit.name).toBe('Doña Ana County');
    expect(parsed.rows[0]?.holder?.full).toBe('Riley Stone');
    expect(parsed.rows[1]?.unit.name).toBe('De Baca County');
    expect(parsed.nextUrl).toBe(
      'https://www.nmcounties.org/member-directory/page/2/?_sft_directory_position=sheriff',
    );

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('maps exact canonical NM county officer titles', () => {
    expect(nmCountiesOfficerTitle('Doña Ana County', 'Assessor')).toBe('Doña Ana County Assessor');
    expect(nmCountiesOfficerTitle('Santa Fe County', 'Sheriff')).toBe('Santa Fe County Sheriff');
    expect(nmCountiesOfficerTitle('Bernalillo County', 'Treasurer')).toBe(
      'Bernalillo County Treasurer',
    );
    expect(nmCountiesOfficerTitle('Taos County', 'Probate Judge')).toBe(
      'Taos County Probate Judge',
    );
    expect(nmCountiesOfficerTitle('Taos County', 'Commissioner')).toBeNull();
  });
});
