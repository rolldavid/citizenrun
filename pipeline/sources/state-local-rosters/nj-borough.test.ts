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
  it('requires a new verified reference after the January 1 noon turnover, even for a one-day cache', () => {
    for (const day of ['2027-01-01', '2027-01-02']) {
      expect(parseOfficers(html, s, day)).toEqual([]);
      expect(siteDay('NJ', day).size).toBe(0);
      expect(placeDirectoryRows({ ...model(), today: day }).holdings).toHaveLength(0);
      expect(currentSite({ ...s, leadDate: '2027-01-01' }, day)).toBe(false);
    }
    expect(currentSite({ ...s, leadDate: '2027-01-02' }, '2027-01-02')).toBe(true);
  });
});
