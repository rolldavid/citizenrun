import { describe, expect, it } from 'vitest';
import {
  ID_BONNER_UNOPPOSED_PRESS,
  ID_BONNER_UNOPPOSED_PRESS_URL,
  ID_BONNER_UNOPPOSED_TERM_END,
  SOURCE_IDS,
  parseBonnerCandidateRacesHtml,
  parseIdBonnerUnopposedPress,
} from './id-bonner-unopposed-press.ts';
import { rowCarriesContact } from './types.ts';

describe('id-bonner-unopposed-press (Bonner County Daily Bee 2023 candidate list)', () => {
  it('declares press metadata with partial coverage and Bonner County Daily Bee host', () => {
    expect(SOURCE_IDS).toEqual(['id-bonner-unopposed-press']);
    expect(ID_BONNER_UNOPPOSED_PRESS.state).toBe('ID');
    expect(ID_BONNER_UNOPPOSED_PRESS.coverage).toBe('partial');
    expect(ID_BONNER_UNOPPOSED_PRESS.url).toBe(ID_BONNER_UNOPPOSED_PRESS_URL);
    expect(ID_BONNER_UNOPPOSED_PRESS.hosts).toEqual(['bonnercountydailybee.com']);
  });

  it('seats lone candidates only when candidates.length <= openPositions, marks press provenance, sets 2028-01 termEnd, and guards Oldtown 1-vs-3 discrepancy', () => {
    const html = `
      <html><body><article>
        <h2>City of Dover</h2>
        <p>Mayor (1 seat): Avery Hollow (incumbent)</p>
        <p>City Council (2 seats): Jordan Brook, Casey Vale</p>

        <h2>City of Sandpoint</h2>
        <p>Mayor (1 seat): Morgan Pine, Taylor Reed</p>

        <h2>City of Oldtown</h2>
        <p>City Council (3 seats): Quinn Cedar, Rowan Frost, Sage Meadow</p>

        <h2>Sagle Fire District</h2>
        <p>Commissioner Subdistrict 2 (1 seat): Skyler Birch</p>
      </article></body></html>
    `;

    const races = parseBonnerCandidateRacesHtml(html);
    expect(races).toHaveLength(5);

    const parsed = parseIdBonnerUnopposedPress(races, {
      readOn: '2026-12-30',
    });

    // Sandpoint Mayor (2 candidates for 1 seat) is contested and skipped.
    expect(parsed.skippedContested).toBe(1);
    expect(parsed.rows.map((r) => r.holder?.full)).not.toContain('Morgan Pine');
    expect(parsed.rows.map((r) => r.holder?.full)).not.toContain('Taylor Reed');

    // Oldtown Council (3 candidates under disputed 1-vs-3 seat count) is conservatively held!
    expect(parsed.heldOldtownDiscrepancy).toBe(3);
    expect(parsed.rows.some((r) => r.unit.name === 'Oldtown')).toBe(false);
    expect(parsed.unread.some((u) => u.includes('Oldtown') && u.includes('discrepancy'))).toBe(
      true,
    );

    // Dover Mayor (1/1), Dover Council (2/2), and Sagle Fire Subdistrict 2 (1/1) are seated.
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual([
      'Casey Vale',
      'Jordan Brook',
      'Avery Hollow',
      'Skyler Birch',
    ]);

    for (const row of parsed.rows) {
      expect(row.unit.state).toBe('ID');
      expect(row.unit.county).toBe('Bonner County');
      expect(row.termEnd).toBe(ID_BONNER_UNOPPOSED_TERM_END);
      expect(row.termEnd).toBe('2028-01');
      expect(row.quote.toLowerCase()).toContain('press');
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('allows a single unopposed Oldtown candidate while still flagging the 1-vs-3 discrepancy', () => {
    const parsed = parseIdBonnerUnopposedPress(
      [
        {
          unitName: 'Oldtown',
          unitKind: 'city',
          officeTitle: 'Councilmember',
          bodyName: 'City Council',
          seat: null,
          openPositions: 3,
          candidates: ['Ellis Harbor'],
        },
      ],
      { readOn: '2026-12-30' },
    );

    expect(parsed.heldOldtownDiscrepancy).toBe(0);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder?.full).toBe('Ellis Harbor');
    expect(parsed.unread.some((u) => u.includes('discrepancy'))).toBe(true);
  });
});
