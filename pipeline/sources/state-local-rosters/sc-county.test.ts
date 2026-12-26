import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import type { PdfItem } from './va.ts';
import {
  SC_DIRECTORY,
  parseScCouncilMeets,
  scCouncilMeetingFact,
  scHoldPeriod,
  scPair,
  scPairMeeting,
  scPeriod,
  scPrint,
  scRoleStop,
} from './sc-county.ts';
const day = '2026-12-20',
  area = 'Abbeville County',
  name = 'Taylor Example';
const url = 'https://www.sccounties.org/county/abbeville-county/directory';
const cell = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 50 });
const print = [
  cell(60, 761, area),
  cell(60, 600, name),
  cell(168, 600, 'Auditor'),
  cell(312, 600, 'Private'),
  cell(60, 500, 'Morgan Sample'),
  cell(168, 500, 'Coroner'),
];
const tr = (person: string, role: string) =>
  '<tr><td>' +
  person +
  '</td><td>' +
  role +
  '</td><td>private@example.org</td><td>Private</td></tr>';
const html = (body: string) =>
  '<link rel="canonical" href="' +
  url +
  '"><main><h1>' +
  area +
  '</h1><table><tr><th>Name</th><th>Position</th><th>Phone</th><th>Address</th></tr>' +
  body +
  '</table></main>';
function pair(data = html(tr(name, 'Auditor') + tr('Morgan Sample', 'Coroner')), lines = print) {
  const page = scPrint(lines);
  return page && scPair(page, data, day);
}
function fixture() {
  const u = jurisdiction('census:123456', {
    kind: 'county',
    state: 'SC',
    name: area,
    census_active: true,
  });
  const specs = [
    ['Auditor', 'auditor', 'county-clerk'],
    ['Coroner', 'coroner', 'county-row-other'],
  ] as const;
  const offices = specs.map(([title, key, type]) =>
    office('sc-sample-' + key, {
      jurisdiction_key: u.source_key,
      title: area + ' ' + title,
      district_key: 'tiger:county:45001',
      office_type_id: type,
      seats: 1,
      partisan: true,
    }),
  );
  const refs = offices.map((o, i) =>
    officeRef(o.slug, {
      jurisdiction_key: u.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '45001',
      district_key: o.district_key,
      template_key: specs[i]?.[1] ?? null,
      office_type_id: o.office_type_id,
      seats: 1,
    }),
  );
  const rows = (pair() ?? []).map(directoryHolderOf).filter((r) => r !== null);
  const r = rows[0],
    ref = refs[0];
  if (!r || !ref) throw Error('Bad fixture');
  const input = {
    today: day,
    checkedAt: day + 'T23:01:00.000Z',
    rows,
    refs,
    offices: offices.map(bodyOfficeOf),
    records: new Map(offices.map((o) => [o.slug, o])),
    units: [u],
    outcomes: { [SC_DIRECTORY.key]: 'ok' } as const,
  };
  return { r, ref, input };
}
describe('South Carolina county directory', () => {
  it('matches each reviewed single-seat role in the same county and keeps the two publication links', async () => {
    expect((await loadSources()).find((s) => s.id === SC_DIRECTORY.key)).toMatchObject({
      url: SC_DIRECTORY.url,
      state: 'SC',
      cadence: 'weekly',
    });
    const { r, input } = fixture(),
      placed = placeDirectoryRows(input);
    expect(placed.holdings.map((h) => h.officeKey)).toEqual([
      'sc-sample-auditor',
      'sc-sample-coroner',
    ]);
    expect(placed.holdings[0]).toMatchObject({
      name,
      since: null,
      termEnd: null,
      proof: { source_url: url, quote: [SC_DIRECTORY.pdf, area, 'Auditor', name].join(' … ') },
    });
    expect(placed.holdings[0]?.rosterParty).toBeUndefined();
    expect(r.as_of).toBe('2026-03-26');
    expect(JSON.stringify([input.rows, placed])).not.toMatch(/@|Private/);
    expect(
      placeDirectoryRows({ ...input, rows: [...input.rows, r] }).holdings.map((h) => h.officeKey),
    ).toEqual(['sc-sample-coroner']);
  });
  it('holds conflicting, repeated, missing, ambiguous and unsafe rows', () => {
    const record = tr(name, 'Auditor');
    for (const body of [
      record + record,
      record + tr('Other Example', 'Auditor'),
      tr(name, 'Deputy Auditor'),
      tr('Other Example', 'Auditor'),
      tr('Vacant Position', 'Auditor'),
      record.replace('<tr>', '<tr hidden>'),
    ])
      expect(pair(html(body))).toEqual([]);
    for (const extra of [cell(60, 600, 'Other Example'), cell(168, 412, 'Auditor')])
      expect(pair(html(record), [...print, extra])).toEqual([]);
    for (const invalid of [
      'Former Example',
      'Interim Example',
      'Vacant Position',
      'unknown',
      'private@example.org',
      'Taylor 123',
      'Acting Example',
    ])
      expect(
        pair(
          html(tr(invalid, 'Auditor')),
          print.map((t) => (t.str === name ? { ...t, str: invalid } : t)),
        ),
      ).toEqual([]);
    for (const text of [
      html(record).replace(area, 'Aiken County'),
      html(record).replace('abbeville', 'aiken'),
      html(record).replace('Position', 'Other'),
      html(record).replace('<td>', '<td colspan="2">'),
    ])
      expect(pair(text)).toBeNull();
    expect(scPrint([...print, cell(60, 761, area)])).toBeNull();
    expect(scPrint([cell(60, 761, 'Fairfeld County')])).toBeNull();
    expect(scPeriod('2027-01-01', 'Probate Judge')).toBe(false);
    expect(scHoldPeriod('2027-01-01', 'Probate Judge')).toBe(true);
    expect(scHoldPeriod('2027-03-01', 'Probate Judge')).toBe(true);
    expect(scHoldPeriod('2027-03-02', 'Probate Judge')).toBe(false);
    expect(scPeriod('2027-06-30', 'Treasurer')).toBe(true);
    expect(scPeriod('2027-07-01', 'Treasurer')).toBe(false);
    expect(scPeriod('2027-06-30', 'Auditor')).toBe(true);
    expect(scPeriod('2027-07-01', 'Auditor')).toBe(false);
    expect(scRoleStop('Sheriff')).toBe('2028-12-31');
    expect(scRoleStop('Clerk of Court')).toBe('2028-12-31');
    expect(scRoleStop('Coroner')).toBe('2028-12-31');
    expect(scPeriod('2027-01-01', 'Sheriff')).toBe(true);
    expect(scPeriod('2028-12-31', 'Coroner')).toBe(true);
    expect(scPeriod('2029-01-01', 'Coroner')).toBe(false);
    expect(scPeriod('2028-12-31')).toBe(true);
    expect(scPeriod('2029-01-01')).toBe(false);
  });
  it('rechecks every placed observation against the slot, source and date', () => {
    const { input, r, ref } = fixture();
    expect(placeDirectoryRows({ ...input, rows: [r], today: '2026-12-28' }).holdings).toHaveLength(
      1,
    );
    for (const patch of [
      { outcomes: { [r.directory]: 'refused' } as const },
      ...[
        { template_key: 'coroner' },
        { office_type_id: 'sheriff' },
        { seats: 2 },
        { county_geoid: '45003' },
        { district_key: 'tiger:county:45003' },
      ].map((p) => ({ refs: [{ ...ref, ...p }] })),
      ...[
        { source_url: SC_DIRECTORY.pdf },
        { as_of: day },
        { quote: r.quote.replace('Auditor', 'Coroner') },
        { quote: r.quote.replace('2026', '2025') },
        { unit_name: 'Aiken County' },
        { name: 'Other Example' },
        { term_end: '2027-02-01' },
        { roster_party: 'republican' as const },
      ].map((p) => ({ rows: [{ ...r, ...p }] })),
    ])
      expect(placeDirectoryRows({ ...input, rows: [r], ...patch }).holdings).toEqual([]);
  });

  it('keeps mid-term roles current past January 1 and holds Probate Judge through the 60-day term hold', () => {
    const u = jurisdiction('census:123456', {
      kind: 'county',
      state: 'SC',
      name: area,
      census_active: true,
    });
    const specs = [
      ['Auditor', 'auditor', 'county-clerk', 'Taylor Example'],
      ['Coroner', 'coroner', 'county-row-other', 'Morgan Sample'],
      ['Probate Judge', 'judge-of-probate', 'trial-judge', 'Jordan Fixture'],
    ] as const;
    const offices = specs.map(([title, key, type]) =>
      office('sc-cycle-' + key, {
        jurisdiction_key: u.source_key,
        title: area + ' ' + title,
        district_key: 'tiger:county:45001',
        office_type_id: type,
        seats: 1,
        partisan: true,
      }),
    );
    const refs = offices.map((o, i) =>
      officeRef(o.slug, {
        jurisdiction_key: u.source_key,
        jurisdiction_kind: 'county',
        county_geoid: '45001',
        district_key: o.district_key,
        template_key: specs[i]?.[1] ?? null,
        office_type_id: o.office_type_id,
        seats: 1,
      }),
    );
    const pdfLines = [
      cell(60, 761, area),
      cell(60, 600, 'Taylor Example'),
      cell(168, 600, 'Auditor'),
      cell(60, 500, 'Morgan Sample'),
      cell(168, 500, 'Coroner'),
      cell(60, 400, 'Jordan Fixture'),
      cell(168, 400, 'Probate Judge'),
    ];
    const pageHtml = html(
      tr('Taylor Example', 'Auditor') +
        tr('Morgan Sample', 'Coroner') +
        tr('Jordan Fixture', 'Probate Judge'),
    );
    const rows = (pair(pageHtml, pdfLines) ?? [])
      .map(directoryHolderOf)
      .filter((row) => row !== null);
    const base = {
      checkedAt: day + 'T23:01:00.000Z',
      rows,
      refs,
      offices: offices.map(bodyOfficeOf),
      records: new Map(offices.map((o) => [o.slug, o])),
      units: [u],
      outcomes: { [SC_DIRECTORY.key]: 'ok' } as const,
    };

    const jan1 = placeDirectoryRows({ ...base, today: '2027-01-01' }).holdings;
    expect(jan1).toHaveLength(3);
    expect(jan1.find((h) => h.officeKey === 'sc-cycle-auditor')?.termEndedOn).toBeUndefined();
    expect(jan1.find((h) => h.officeKey === 'sc-cycle-coroner')?.termEndedOn).toBeUndefined();
    expect(jan1.find((h) => h.officeKey === 'sc-cycle-judge-of-probate')?.termEndedOn).toBe(
      '2026-12-31',
    );

    const mar2 = placeDirectoryRows({ ...base, today: '2027-03-02' }).holdings;
    expect(mar2.map((h) => h.officeKey)).toEqual(['sc-cycle-auditor', 'sc-cycle-coroner']);

    const jul1 = placeDirectoryRows({ ...base, today: '2027-07-01' }).holdings;
    expect(jul1.find((h) => h.officeKey === 'sc-cycle-auditor')?.termEndedOn).toBe('2027-06-30');
    expect(jul1.find((h) => h.officeKey === 'sc-cycle-coroner')?.termEndedOn).toBeUndefined();
  });

  it('extracts and classifies the Council Meets line from SC county pages', () => {
    const drupalHtml =
      '<link rel="canonical" href="' +
      url +
      '"><main><h1>' +
      area +
      '</h1><div class="field"><div class="field__label">Council Meets</div><div class="field__item">1st and 3rd Mondays at 6:00 p.m.</div></div><table><tr><th>Name</th><th>Position</th><th>Phone</th><th>Address</th></tr>' +
      tr(name, 'Auditor') +
      '</table></main>';

    expect(parseScCouncilMeets(drupalHtml)).toEqual({
      classes: ['evenings'],
      quote: 'Council Meets: 1st and 3rd Mondays at 6:00 p.m.',
    });

    const inlineHtml =
      '<main><h1>Richland County</h1><p><strong>Council Meets:</strong> 1st and 3rd Tuesdays, 2:00 PM</p></main>';
    expect(parseScCouncilMeets(inlineHtml)).toEqual({
      classes: ['daytime'],
      quote: 'Council Meets: 1st and 3rd Tuesdays, 2:00 PM',
    });

    const placeholderHtml =
      '<main><h1>Abbeville County</h1><p><strong>Council Meets:</strong> TBD / as needed</p></main>';
    expect(parseScCouncilMeets(placeholderHtml)).toBeNull();

    const page = scPrint(print);
    if (!page) throw new Error('expected page');
    const meeting = scPairMeeting(page, drupalHtml, day);
    expect(meeting).toEqual({
      area,
      fips: '45001',
      sourceUrl: url,
      meetingTimes: ['evenings'],
      quote: 'Council Meets: 1st and 3rd Mondays at 6:00 p.m.',
      readOn: day,
    });
    if (!meeting) throw new Error('expected meeting');
    expect(
      scCouncilMeetingFact(meeting, 'sc-abbeville-county-council', day + 'T12:00:00.000Z'),
    ).toMatchObject({
      table: 'offices',
      key: 'sc-abbeville-county-council',
      field: 'meeting_times',
      value: ['evenings'],
      evidence: {
        source_url: url,
        quote: 'Council Meets: 1st and 3rd Mondays at 6:00 p.m.',
      },
    });
  });
});
