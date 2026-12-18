import { describe, expect, it } from 'vitest';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { MO_MANUAL, manualOfficeTitle, readManualPages } from './mo.ts';
import type { PdfItem } from './va.ts';

const day = '2026-12-17';
const item = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 4 });
function pages() {
  const doc: PdfItem[][] = Array.from({ length: 94 }, () => []);
  doc[1] = [
    item(216, 543, 'Auditor, Alex Audit, (R), office'),
    item(36, 588, 'Fixture County'),
    item(36, 550, 'Sheriff,'),
    item(84, 550, 'Taylor Sample, (D), office'),
    item(36, 490, 'Treasurer*, Pat Sample, office'),
    item(36, 460, 'County Surveyor, Vacant Position, office'),
    item(36, 440, 'Commissioner, Eastern District, Sam Sample, office'),
    item(36, 425, 'Coroner, Blake'),
    item(49, 414, 'Example, office'),
    item(36, 400, 'Recorder of Deeds, Sam Sample, Jr., office'),
    item(36, 370, 'Assessor, Alex Sample, office'),
    item(36, 364, 'Assessor, Lee Sample, office'),
    item(36, 340, 'Commissioner, First District, Max Sample, office'),
  ];
  for (let i = 0; i < 112; i++) {
    const letter =
      String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
    doc[2]?.push(item(48, 580 - i * 4, 'Sample' + letter + ' County'));
  }
  doc[71] = [item(216, 120, 'Wright County')];
  return doc;
}
function saved() {
  const read = readManualPages(pages(), day);
  if (read.kind !== 'ok') throw Error('No rows');
  return read.rows.map((r) => {
    const row = directoryHolderOf(r);
    if (row === null) throw Error('Invalid stored directory row');
    return row;
  });
}
describe('Missouri county directory', () => {
  it('reads in column order and excludes appointments, contact details, conflicts and incomplete names', () => {
    const rows = saved();
    expect(rows.map((r) => r.quote)).toEqual([
      'Sheriff, Taylor Sample',
      'Commissioner, First District, Max Sample',
      'Auditor, Alex Audit',
    ]);
    expect(
      rows.every(
        (r) => r.unit_name === 'Fixture County' && r.source_url === MO_MANUAL.url + '#page=2',
      ),
    ).toBe(true);
  });
  it('keeps unresolved selection and unnumbered districts separate', () => {
    expect(manualOfficeTitle('Cole County', 'Coroner')).toBeNull();
    expect(manualOfficeTitle('Fixture County', 'Commissioner, Eastern District')).toBeNull();
    expect(manualOfficeTitle('Fixture County', 'Clerk County Commission')).toBe(
      'Fixture County Clerk of the County Commission',
    );
  });

  it('rejects an unknown layout or an outdated issue', () => {
    const incomplete = pages();
    incomplete[71] = [];
    expect(readManualPages(incomplete, day).kind).toBe('format');
    expect(readManualPages(pages(), '2027-01-01').kind).toBe('format');
  });
  it('requires one matching seat in the correct county and never falls back to a board seat', () => {
    const rows = saved();
    const unit = BJurisdictionSchema.parse({
      state: 'MO',
      source_key: 'census:990001',
      name: 'Fixture County',
      kind: 'county',
      census_id: '990001',
      parent_key: null,
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    const office = {
      slug: 'fixture-sheriff',
      jurisdictionKey: unit.source_key,
      officeTypeId: 'sheriff',
      seats: 1,
      label: null,
    };
    const record = { title: 'Fixture County Sheriff', placeholder: false };
    const input = {
      rows,
      units: [unit],
      offices: [office],
      records: new Map([[office.slug, record]]),
      today: day,
      checkedAt: day + 'T12:00:00.000Z',
    };
    const result = placeDirectoryRows(input);
    expect(result.holdings).toHaveLength(1);
    expect(result.holdings[0]).toMatchObject({
      name: 'Taylor Sample',
      officeKey: office.slug,
      proof: { confidence: 'medium', source_url: MO_MANUAL.url + '#page=2' },
    });
    expect(result.listed).toHaveLength(2);
    for (const variant of [
      { ...input, today: '2027-01-01' },
      { ...input, units: [{ ...unit, state: 'KS' }] },
      { ...input, offices: [{ ...office, seats: 2 }] },
      { ...input, records: new Map([[office.slug, { ...record, placeholder: true }]]) },
      { ...input, records: new Map([[office.slug, { ...record, title: 'Other County Sheriff' }]]) },
      {
        ...input,
        offices: [office, { ...office, slug: 'duplicate' }],
        records: new Map([
          [office.slug, record],
          ['duplicate', record],
        ]),
      },
    ])
      expect(placeDirectoryRows(variant).holdings).toHaveLength(0);
  });
});
