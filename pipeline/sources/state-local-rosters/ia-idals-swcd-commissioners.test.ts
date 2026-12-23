import { describe, expect, it } from 'vitest';
import {
  IA_IDALS_SWCD_COMMISSIONERS,
  parseIaSwcdDetailHtml,
  parseIaSwcdIndexHtml,
} from './ia-idals-swcd-commissioners.ts';
import { cleanRows } from './types.ts';

describe('ia-idals-swcd-commissioners', () => {
  it('parses the IDALS districts index into normalized district entries', () => {
    const html = `
      <select>
        <option value="">Select a District</option>
        <option value="adair-swcd">ADAIR SWCD</option>
        <option value="east-pottawattamie-swcd">EAST POTTAWATTAMIE SWCD</option>
        <option value="obrien-swcd">O'BRIEN SWCD</option>
      </select>
    `;
    const entries = parseIaSwcdIndexHtml(html);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      slug: 'adair-swcd',
      districtName: 'Adair Soil and Water Conservation District',
      county: 'Adair',
      url: 'https://costshare.iowaagriculture.gov/districts/adair-swcd',
    });
    expect(entries[1]?.county).toBe('Pottawattamie');
  });

  it('reads only the Commissioners table and skips Staff and contact fields', () => {
    const html = `
      <div class="contact-box">705 NE 6th St, Greenfield, IA 50849 Phone: (641) 555-0100</div>
      <h3>Staff</h3>
      <table>
        <tbody>
          <tr><td>Riley</td><td>Harper</td><td>Secretary</td><td><a href="/contact">Contact</a></td></tr>
        </tbody>
      </table>
      <h3>Commissioners</h3>
      <table class="contact-table">
        <thead><tr><th>First Name</th><th>Last Name</th><th>Job Title</th><th></th></tr></thead>
        <tbody>
          <tr><td>Morgan</td><td>Avery</td><td>Commissioner</td><td><a href="/contact">Contact</a></td></tr>
          <tr><td>Casey</td><td>Bennett</td><td>Chair</td><td><a href="/contact">Contact</a></td></tr>
          <tr><td>Devon</td><td>Carter</td><td>Assistant Commissioner</td><td><a href="/contact">Contact</a></td></tr>
        </tbody>
      </table>
    `;

    const parsed = parseIaSwcdDetailHtml(
      html,
      {
        districtName: 'Adair Soil and Water Conservation District',
        county: 'Adair',
        url: 'https://costshare.iowaagriculture.gov/districts/adair-swcd',
      },
      '2026-12-23',
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
    expect(cleaned.rows[0]?.directory).toBe(IA_IDALS_SWCD_COMMISSIONERS.key);
    expect(cleaned.rows[0]?.unit.kind).toBe('special_district');
    expect(cleaned.rows[0]?.officeTitle).toBe('Commissioners');
    expect(cleaned.rows[0]?.holder?.full).toBe('Morgan Avery');
    expect(cleaned.rows[1]?.role).toBe('Chair');
  });
});
