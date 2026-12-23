import { describe, expect, it } from 'vitest';
import {
  FL_8CIR_CIRCUIT_URL,
  FL_8CIR_COUNTY_PAGES,
  FL_8CIR_JUDGES,
  parseFl8CirHtml,
} from './fl-8cir-judges.ts';
import { cleanRows } from './types.ts';

const CIRCUIT_HTML = `
<html><body>
  <h4><a href="/judge-rivera">Judge Alex E. Rivera</a></h4>
  <h4><a href="/judge-chen">Judge Morgan Chen</a></h4>
  <h4>Judge Senior Retired</h4>
</body></html>
`;

const BAKER_HTML = `
<html><body>
  <h4><a href="/judge-patel">Judge Jordan C. Patel</a></h4>
  <h4><a href="/judge-rivera">Judge Alex E. Rivera</a></h4>
</body></html>
`;

describe('fl-8cir-judges', () => {
  it('separates circuit judges from county court judges without double-counting', () => {
    const parsed = parseFl8CirHtml(
      {
        circuitHtml: CIRCUIT_HTML,
        circuitUrl: FL_8CIR_CIRCUIT_URL,
        countyPages: [
          {
            county: FL_8CIR_COUNTY_PAGES[1].county,
            url: FL_8CIR_COUNTY_PAGES[1].url,
            html: BAKER_HTML,
          },
        ],
      },
      '2026-12-23',
    );
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.unread).toHaveLength(0);

    const circuit = parsed.rows.filter(
      (r) => r.officeTitle === 'Circuit Judge, Judicial Circuit 8',
    );
    const baker = parsed.rows.filter((r) => r.officeTitle === 'County Court Judge, Baker County');
    expect(circuit).toHaveLength(2);
    expect(baker).toHaveLength(1);
    expect(baker[0]?.directory).toBe(FL_8CIR_JUDGES.key);
    expect(baker[0]?.holder?.full).toBe('Jordan C. Patel');
    expect(baker[0]?.unit).toEqual({
      state: 'FL',
      name: 'Baker County',
      kind: 'county',
      county: null,
    });

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
  });

  it('returns null when circuit page has no judge headings or date is invalid', () => {
    expect(
      parseFl8CirHtml(
        { circuitHtml: '<html></html>', circuitUrl: FL_8CIR_CIRCUIT_URL, countyPages: [] },
        '2026-12-23',
      ),
    ).toBeNull();
    expect(
      parseFl8CirHtml(
        { circuitHtml: CIRCUIT_HTML, circuitUrl: FL_8CIR_CIRCUIT_URL, countyPages: [] },
        'not-a-date',
      ),
    ).toBeNull();
  });
});
