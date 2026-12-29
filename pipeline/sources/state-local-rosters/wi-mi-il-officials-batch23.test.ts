import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import {
  IL_BATCH23_READERS,
  MI_BATCH23_READERS,
  SOURCE_IDS,
  WI_BATCH23_READERS,
  WI_MI_IL_BATCH23_CONFIGS,
  parseClintonMiLines,
  parseManitowocLines,
  parseMarquetteWiLines,
  parseOgleLines,
  parseWaupacaHtml,
} from './wi-mi-il-officials-batch23.ts';
import { rowCarriesContact } from './types.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('WI, MI, and IL batch 23 bulk county directory adapters', () => {
  it('exposes active five source ids and state-grouped readers', () => {
    expect(SOURCE_IDS).toHaveLength(5);
    expect(WI_MI_IL_BATCH23_CONFIGS).toHaveLength(5);
    expect(WI_BATCH23_READERS).toHaveLength(3);
    expect(MI_BATCH23_READERS).toHaveLength(1);
    expect(IL_BATCH23_READERS).toHaveLength(1);
  });

  it('parses Waupaca semantic HTML cards while ignoring contact rows and staff titles', () => {
    const html = `
      <section>
        <h2>Town Officials</h2>
        <h3>TOWN OF MEADOW</h3>
        <article class="card">
          <p class="card__title">Chair</p>
          <p class="card__name">Alex Mercer</p>
          <div class="card__rows"><p>100 Main St</p><p>555-555-0101</p></div>
        </article>
        <article class="card">
          <p class="card__title">Assessor</p>
          <p class="card__name">Staff Person</p>
        </article>
      </section>
      <section>
        <h2>School Districts</h2>
        <h3>MEADOW PUBLIC SCHOOLS</h3>
        <article class="card">
          <p class="card__title">President</p>
          <p class="card__name">Jordan Rivera</p>
        </article>
      </section>
    `;
    const rows = parseWaupacaHtml(html, 'https://example.gov/waupaca', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.role, r.holder?.full]),
    ).toEqual([
      ['town', 'Meadow', 'Town Chairperson', 'Chair', 'Alex Mercer'],
      [
        'school_district',
        'Meadow Public Schools',
        'School Board Member',
        'President',
        'Jordan Rivera',
      ],
    ]);
  });

  it('parses Marquette WI active 2027 terms and skips terms ended more than one year ago', () => {
    const page1 = [
      [item(217, 700, 'Town, Village, and City Officers')],
      [item(148, 680, 'Town of Pinewood - 1st Monday at 6:00pm')],
      [
        item(148, 665, 'Chairperson - Riley Hayes'),
        item(328, 665, 'Supervisor 1 - Expired Holder (2025)'),
      ],
      [item(148, 650, 'Supervisor 2 - Avery Parker')],
    ];
    const rows = parseMarquetteWiLines([page1], 'https://example.gov/marquette.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Pinewood', 'Town Chairperson', null, 'Riley Hayes'],
      ['Pinewood', 'Town Supervisor', 'Seat 2', 'Avery Parker'],
    ]);
  });

  it('parses Manitowoc odd-year town boards while holding pre-April-2026 county supervisors and cities', () => {
    const p1 = [
      [
        item(70, 700, 'Supervisory'),
        item(335, 700, 'Population'),
        item(444, 700, 'Name of Supervisor'),
      ],
      [item(393, 680, 'Quinn Foster')],
      [item(94, 670, '1'), item(393, 670, '555-555-0103')],
    ];
    const p2 = [
      [item(83, 700, 'MUNICIPAL GOVERNMENT DIRECTORY')],
      [item(178, 685, 'CITY OF LAKEVIEW')],
      [item(72, 665, 'Mayor - Devon Reed .................. 555-555-0104')],
      [item(178, 650, 'TOWN OF CEDAR')],
      [item(72, 635, 'Chairperson - Morgan Ellis .......... 555-555-0105')],
      [item(72, 620, 'Supervisor - Casey Bennett .......... 555-555-0106')],
    ];
    const rows = parseManitowocLines([p1, p2], 'https://example.gov/manitowoc.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.termEnd, r.holder?.full]),
    ).toEqual([
      ['town', 'Cedar', 'Town Chairperson', '2027-04', 'Morgan Ellis'],
      ['town', 'Cedar', 'Town Supervisor', '2027-04', 'Casey Bennett'],
    ]);
    expect(
      parseManitowocLines([p1, p2], 'https://example.gov/manitowoc.pdf', '2028-05-01'),
    ).toEqual([]);
  });

  it('parses Clinton MI commissioners, townships, and multi-name active city council rows', () => {
    const p1 = [
      [item(38, 700, 'CLINTON COUNTY BOARD OF COMMISSIONERS')],
      [item(22, 680, 'DISTRICT NO. 1 - Sample Area')],
      [item(160, 665, 'Alex Mercer (R)')],
      [item(146, 620, 'TOWNSHIPS')],
      [item(128, 600, 'OAKWOOD TOWNSHIP')],
      [item(18, 580, 'Supervisor.....................Jordan Rivera (D), 100 Main St')],
      [item(165, 540, 'CITIES')],
      [item(152, 520, 'CITY OF BROOKSIDE')],
      [item(18, 500, 'Council Members......Morgan Ellis, Casey Bennett (2028)')],
      [item(18, 485, 'Council Members......Expired Person (2024)')],
    ];
    const rows = parseClintonMiLines([p1], 'https://example.gov/clinton.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['county', 'Clinton', 'County Commissioner', 'Alex Mercer'],
      ['township', 'Oakwood', 'Supervisor', 'Jordan Rivera'],
      ['city', 'Brookside', 'City Council Member', 'Morgan Ellis'],
      ['city', 'Brookside', 'City Council Member', 'Casey Bennett'],
    ]);
  });

  it('parses Ogle IL county board and townships while repairing lowercase kerning splits', () => {
    const p1 = [
      [item(123, 700, 'OGLE COUNTY BOARD MEMBERS')],
      [item(154, 685, 'TERMS EXPIRE 2028')],
      [item(121, 670, 'District #1'), item(245, 670, 'District #2')],
      [item(79, 655, 'Quinn Foster (R)'), item(207, 655, 'VACANT')],
    ];
    const p2 = [
      [item(160, 700, 'Pinewood Township')],
      [item(75, 680, 'Supervisor'), item(115, 680, 'Ter ry Mercer')],
      [item(75, 665, 'Clerk'), item(97, 665, 'J ennifer Rivera')],
      [item(75, 650, 'Trustees')],
      [item(77, 635, 'Devon Reed')],
    ];
    const rows = parseOgleLines([p1, p2], 'https://example.gov/ogle.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['county', 'Ogle', 'County Board Member', 'Quinn Foster'],
      ['township', 'Pinewood', 'Supervisor', 'Terry Mercer'],
      ['township', 'Pinewood', 'Clerk', 'Jennifer Rivera'],
      ['township', 'Pinewood', 'Trustee', 'Devon Reed'],
    ]);
  });
});
