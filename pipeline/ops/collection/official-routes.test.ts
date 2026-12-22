import { it, expect, describe } from 'vitest';
import { publicSitePolicy } from '../../env.ts';
import { leadIndex } from './official-routes.ts';
import { currentSite } from '../../sources/state-local-rosters/officer-sites.ts';
import { officerSite } from '../../lib/data-files-officers.ts';
const today = '2026-09-20',
  revision = 'a'.repeat(40);
const state = 'MI',
  unit = 'census:123456';
const u = {
  kind: 'township' as const,
  state,
  source_key: unit,
  census_active: true,
  name: 'Sample township',
  website: 'https://www.sample.example.org/',
};
const county = {
  ...u,
  kind: 'county' as const,
  source_key: 'census:123457',
  name: 'Model County',
  website: null,
};
const refs = ['clerk', 'supervisor', 'treasurer', 'trustees'].map((role) => ({
  jurisdiction_key: unit,
  jurisdiction_kind: 'township' as const,
  origin: 's04-expand' as const,
  template_key: 'mi-muni-township-' + role,
  seats: role === 'trustees' ? 2 : 1,
  district_key: 'tiger:cousub:2600123456',
  office_type_id: ['supervisor', 'trustees'].includes(role) ? 'township-board' : 'township-officer',
  county_geoid: '26001',
}));
const countyRef = {
  jurisdiction_key: county.source_key,
  jurisdiction_kind: 'county' as const,
  origin: 's04-expand' as const,
  template_key: 'county-clerk',
  seats: 1,
  district_key: 'tiger:county:26001',
  office_type_id: 'county-clerk',
  county_geoid: '26001',
};
const file = 'county_model__place_sample.yml';
const url = 'https://sample.example.org/township-board';
const path = 'country:us/state:mi/county:model/place:sample';
const records = ['Alex Sample', 'Taylor Example', 'River First'].map((name, i) => ({
  name,
  updated_at: '2026-05-01T12:45:00+00:00',
  source_urls: [url],
  roles: [
    {
      role_id: ['clerk', 'supervisor', 'treasurer'][i],
      jurisdiction_ocdid: 'ocd-jurisdiction/' + path + '/government',
      division_ocdid: 'ocd-division/' + path,
    },
  ],
}));
const html =
  '<ul><li>Clerk Alex Sample</li><li>Supervisor Taylor Example</li><li>Treasurer River First</li></ul>';
const find = leadIndex([u, county], [...refs, countyRef], { today, revision, state });
describe('Official URL discovery from a local public reference', () => {
  it('retains a route with provenance only after exact agency and official roster checks', () => {
    const lead = find(file, records);
    expect(lead?.route).toMatchObject({
      url,
      unit,
      district: 'tiger:cousub:2600123456',
      revision,
      leadDate: '2026-05-01',
    });
    expect(lead?.verify(html)).toBe(3);
    expect(lead?.verify(html.replace('Taylor Example', 'Taylor Second'))).toBe(0);
    expect(lead?.verify(html.replace('Taylor Example', 'Alex Sample'))).toBe(0);
    expect(
      lead?.verify(
        html
          .replace('Taylor Example', 'River First')
          .replace('Treasurer River First', 'Treasurer Taylor Example'),
      ),
    ).toBe(0);
    expect(JSON.stringify(lead)).not.toContain('Taylor');
  });
  it('does not credit doubled links, unrelated files, shared hosts, wrong FIPS or a broken template', () => {
    expect(find('county_model__place_another.yml', records)).toBeNull();
    expect(
      find(
        file,
        records.map((r, i) => ({ ...r, source_urls: i === 0 ? [url, url, url] : [] })),
      ),
    ).toBeNull();
    expect(
      find(
        file,
        records.map((r) => ({ ...r, source_urls: [url + '?extra'] })),
      ),
    ).toBeNull();
    expect(
      find(
        file,
        records.map((r) => ({
          ...r,
          roles: r.roles.map((a) => ({ ...a, division_ocdid: a.division_ocdid + '/ward:2' })),
        })),
      ),
    ).toBeNull();
    expect(
      leadIndex([county, u, { ...u, source_key: 'census:123499' }], [...refs, countyRef], {
        today,
        revision,
        state,
      })(file, records),
    ).toBeNull();
    expect(
      leadIndex([county, u], [...refs, { ...countyRef, district_key: 'tiger:county:26007' }], {
        today,
        revision,
        state,
      })(file, records),
    ).toBeNull();
    expect(
      leadIndex([county, u], [...refs.slice(1), countyRef], { today, revision, state })(
        file,
        records,
      ),
    ).toBeNull();
  });
  it('uses partial dates only to block post-term or future claims', () => {
    const dated = (dates: Record<string, string>) =>
      records.map((r) => ({ ...r, roles: r.roles.map((a) => ({ ...a, ...dates })) }));
    expect(find(file, dated({ end_date: '2026-09' }))).toBeNull();
    expect(find(file, dated({ start_date: '2026-09' }))).toBeNull();
    expect(find(file, dated({ end_date: '2025' }))).toBeNull();
    expect(find(file, dated({ end_date: '2026-15' }))).toBeNull();
    expect(find(file, dated({ end_date: '2027-02-29' }))).toBeNull();
    const lead = find(file, dated({ end_date: '2026-11' }));
    if (!lead) throw Error();
    expect(lead.route.holdFrom).toBe('2026-11-01');
    expect(currentSite(officerSite(lead.route), '2026-11-01')).toBe(false);
  });
});

it('reads only public site limits and refuses invalid caps', () => {
  expect(publicSitePolicy({ CI: 'true', PIPELINE_HOST_DAILY_CAP: '10' })).toEqual({
    isCi: true,
    hostDailyCap: 10,
  });
  expect(() => publicSitePolicy({ PIPELINE_HOST_DAILY_CAP: 'invalid' })).toThrow();
});
