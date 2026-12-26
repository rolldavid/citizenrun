import { describe, it, expect } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { currentSite, sitesFor, siteDay } from './officer-sites.ts';
import { parseOfficers } from './site-officers.ts';

const sites = sitesFor('NJ');
const sample = sites[0];
if (!sample) throw Error('No NJ borough sites');
const s = sample;
const today = '2026-12-31';
const unit = jurisdiction(s.unit, {
  name: s.name,
  state: 'NJ',
  kind: 'city',
  website: new URL('/', s.url).href,
  census_active: true,
});
const html =
  '<h1>Governing Body</h1><ul><li>Mayor: Alex Sample</li><li>Council President River Example</li><li>Councilwoman Jamie First</li><li>Taylor Second – Council Man</li><li>Casey Third, Councilman</li><li>Council Member Robin Fourth</li><li>Councilmember Dale Fifth</li></ul>';
function model() {
  const refs = ['Mayor', 'Council'].map((role) =>
    officeRef('nj-test-' + role.toLowerCase(), {
      jurisdiction_key: s.unit,
      jurisdiction_kind: 'city',
      district_key: s.district,
      template_key: 'borough-' + role.toLowerCase(),
      seats: role === 'Mayor' ? 1 : 6,
      office_type_id: role === 'Mayor' ? 'mayor' : 'city-council',
      county_geoid: '34029',
    }),
  );
  const offices = refs.map((r) =>
    office(r.slug, {
      title: s.name + (r.seats === 1 ? ' Mayor' : ' Council'),
      seats: r.seats,
      jurisdiction_key: s.unit,
      district_key: s.district,
      office_type_id: r.office_type_id,
    }),
  );
  return {
    refs,
    units: [unit],
    offices: offices.map(bodyOfficeOf),
    records: new Map(offices.map((o) => [o.slug, o])),
    today,
    checkedAt: today + 'T09:00:00.000Z',
    rows: parseOfficers(html, s, today)
      .map(directoryHolderOf)
      .filter((r) => r !== null),
  };
}
describe('NJ borough roster reads', () => {
  it('requires a mayor and binds only a complete at-large council to its exact legal form', () => {
    const m = model();
    const held = placeDirectoryRows(m).holdings;
    expect(held).toHaveLength(7);
    expect(held.filter((h) => h.officeKey === 'nj-test-council')).toHaveLength(6);
    expect(
      held.every((h) => h.termEnd === null && h.since === null && h.proof.source_url === s.url),
    ).toBe(true);
    for (const refs of [
      m.refs.map((r) => ({ ...r, template_key: 'town-mayor' })),
      m.refs.map((r) => ({ ...r, district_key: 'tiger:place:3499999' })),
      m.refs.map((r) => ({ ...r, office_type_id: 'township-board' })),
    ])
      expect(placeDirectoryRows({ ...m, refs }).holdings).toHaveLength(0);
    expect(
      placeDirectoryRows({ ...m, refs: m.refs.map((r) => ({ ...r, seats: 1 })) }).holdings,
    ).toHaveLength(1);
    expect(
      placeDirectoryRows({
        ...m,
        units: [{ ...unit, name: s.name.replace(' borough', ' township') }],
      }).holdings,
    ).toHaveLength(0);
  });
  it('holds the entire council for vacancies, stale terms or ward labels and rejects ambiguous mayors', () => {
    for (const value of [
      'Dale Fifth, Ward 1',
      'Vacant',
      'Dale Fifth (term expires 2025)',
      'Dale Fifth, Ward 3',
    ])
      expect(parseOfficers(html.replace('Dale Fifth', value), s, today)).toHaveLength(1);
    for (const bad of [
      html.replace('Mayor:', 'Deputy Mayor:'),
      html.replace('Alex Sample', 'Robin Fourth'),
      html.replace('Governing Body', 'Former Council'),
      html.replace('</ul>', '<li>Mayor: Jamie Sample</li></ul>'),
    ])
      expect(parseOfficers(bad, s, today)).toEqual([]);
  });
  it('keeps NJ borough sites active past January 1 and filters each row by its own term on 2027-01-05', () => {
    const jan5 = '2027-01-05';
    expect(currentSite(s, '2027-01-01')).toBe(true);
    expect(currentSite(s, jan5)).toBe(true);
    expect(currentSite({ ...s, holdFrom: '2027-01-01' }, '2027-01-01')).toBe(false);

    // The weekly NJ rotation remains populated in January 2027 instead of stopping on Jan 1.
    const weekKeys = Array.from({ length: 7 }, (_, i) => [
      ...siteDay('NJ', '2027-01-' + String(1 + i).padStart(2, '0')),
    ]).flat();
    expect(weekKeys).toContain(s.key);

    // Undated live page read on 2027-01-05 remains active.
    expect(parseOfficers(html, s, jan5)).toHaveLength(7);

    // Multi-year staggered terms: active rows stay on 2027-01-05 while rows ending Dec 31 2026 expire.
    const staggeredHtml =
      '<h1>Governing Body</h1><ul>' +
      '<li>Mayor: Alex Sample (Term Expires 12/31/2028)</li>' +
      '<li>Council President River Example (Term Expires 12/31/2027)</li>' +
      '<li>Councilwoman Jamie First (Term Expires 12/31/2028)</li>' +
      '<li>Taylor Second – Council Man (Term Expires 2027)</li>' +
      '<li>Casey Third, Councilman (Term Expires 12/31/2029)</li>' +
      '<li>Council Member Robin Fourth (Term Expires 12/31/2026)</li>' +
      '<li>Councilmember Dale Fifth (Term Expires 2026)</li>' +
      '</ul>';

    const freshRows = parseOfficers(staggeredHtml, s, jan5);
    expect(freshRows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Mayor', 'Alex Sample', '2028-12-31'],
      ['Council', 'River Example', '2027-12-31'],
      ['Council', 'Jamie First', '2028-12-31'],
      ['Council', 'Taylor Second', '2027-12-31'],
      ['Council', 'Casey Third', '2029-12-31'],
    ]);

    const m = model();
    const placedFresh = placeDirectoryRows({
      ...m,
      today: jan5,
      checkedAt: jan5 + 'T09:00:00.000Z',
      rows: freshRows.map(directoryHolderOf).filter((r) => r !== null),
    }).holdings;
    expect(placedFresh.map((h) => [h.officeKey, h.name, h.termEnd])).toEqual([
      ['nj-test-mayor', 'Alex Sample', '2028-12-31'],
      ['nj-test-council', 'River Example', '2027-12-31'],
      ['nj-test-council', 'Jamie First', '2028-12-31'],
      ['nj-test-council', 'Taylor Second', '2027-12-31'],
      ['nj-test-council', 'Casey Third', '2029-12-31'],
    ]);

    // A cached Dec 31 read re-evaluated on 2027-01-05 also keeps active rows and expires ended rows.
    const cachedDec31Rows = parseOfficers(staggeredHtml, s, today)
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    expect(cachedDec31Rows).toHaveLength(7);
    const placedCached = placeDirectoryRows({
      ...m,
      today: jan5,
      checkedAt: today + 'T09:00:00.000Z',
      rows: cachedDec31Rows,
    }).holdings;
    expect(placedCached.map((h) => h.name)).toEqual([
      'Alex Sample',
      'River Example',
      'Jamie First',
      'Taylor Second',
      'Casey Third',
    ]);
  });
});
