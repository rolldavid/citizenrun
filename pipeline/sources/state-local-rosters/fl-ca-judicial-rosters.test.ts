import { describe, expect, it } from 'vitest';
import {
  FL_1CIR_INDEX_URL,
  parseFl1CirDetailJson,
  parseFl1CirIndexJson,
} from './fl-1cir-judges.ts';
import { FL_2CIR_URL, parseFl2CirHtml } from './fl-2cir-judges.ts';
import { cleanRows } from './types.ts';

describe('Florida circuits 1-2 judicial rosters', () => {
  it('parses FL 1st Judicial Circuit Gatsby JSON index and detail pages', () => {
    const indexJson = JSON.stringify({
      result: {
        data: {
          judges: {
            group: [
              {
                fieldValue: 'Escambia County',
                nodes: [
                  {
                    title: 'Chief Judge Morgan Avery',
                    county_upper: 'ESCAMBIA COUNTY',
                    slug: { current: 'morgan-avery' },
                  },
                ],
              },
              {
                fieldValue: 'Okaloosa County',
                nodes: [
                  {
                    title: 'Jordan Ellis',
                    county_upper: 'OKALOOSA COUNTY',
                    slug: { current: 'jordan-ellis' },
                  },
                ],
              },
            ],
          },
        },
      },
    });
    const entries = parseFl1CirIndexJson(indexJson);
    expect(entries).toHaveLength(2);
    const eEllis = entries?.find((e) => e.slug === 'jordan-ellis');
    const eAvery = entries?.find((e) => e.slug === 'morgan-avery');
    if (!eEllis || !eAvery) throw new Error('expected entries');

    const circuitDetail = JSON.stringify({
      result: {
        data: {
          judge: {
            title: 'Morgan Avery, Chief Judge',
            judge_type: 'Circuit',
            county_upper: 'ESCAMBIA COUNTY',
            divisions: 'A',
          },
        },
      },
    });
    const countyDetail = JSON.stringify({
      result: {
        data: {
          judge: {
            title: 'Jordan Ellis',
            judge_type: 'County',
            county_upper: 'OKALOOSA COUNTY',
            divisions: null,
          },
        },
      },
    });
    const r1 = parseFl1CirDetailJson(circuitDetail, eAvery, {
      sourceUrl: FL_1CIR_INDEX_URL,
      readOn: '2026-12-23',
    });
    const r2 = parseFl1CirDetailJson(countyDetail, eEllis, {
      sourceUrl: FL_1CIR_INDEX_URL,
      readOn: '2026-12-23',
    });
    const cleaned = cleanRows([r1, r2].filter((r): r is NonNullable<typeof r> => r !== null));
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.role])).toEqual([
      ['Florida', 'Circuit Judge, Judicial Circuit 1', 'Division A', 'Chief Judge'],
      ['Okaloosa County', 'County Court Judge, Okaloosa County', null, null],
    ]);
  });

  it('parses FL 2nd Judicial Circuit HTML table while skipping vacancies and assistant columns', () => {
    const html = `
      <table>
        <tr><td>Last Name</td><td>First Name</td><td>Title</td><td>Assistant</td><td>Address</td></tr>
        <tr><td>Avery</td><td>Morgan</td><td>Chief Judge</td><td>Pat Staff</td><td>301 S. Monroe St Tallahassee, FL 32301</td></tr>
        <tr><td>Ellis</td><td>Jordan</td><td>Circuit Judge</td><td>Sam Staff</td><td>301 S. Monroe St Tallahassee, FL 32301</td></tr>
        <tr><td>Vacant</td><td></td><td>Circuit Judge</td><td>Sam Staff</td><td>301 S. Monroe St Tallahassee, FL 32301</td></tr>
      </table>
    `;
    const parsed = parseFl2CirHtml(html, { sourceUrl: FL_2CIR_URL, readOn: '2026-12-23' });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Circuit Judge, Judicial Circuit 2', 'Jordan Ellis', null],
      ['Circuit Judge, Judicial Circuit 2', 'Morgan Avery', 'Chief Judge'],
    ]);
  });
});
