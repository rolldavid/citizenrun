// A synthetic ParseContext of the fixture state ZZ for the notice adapters' tests: a city council
// with a special election and a general, a county commission with a party primary and a general,
// and a school board whose only election is past. Today is 2027-03-01.
import type { ParseContext } from '../../../types.ts';

export const zzNoticeContext: ParseContext = {
  state: 'ZZ',
  today: '2027-03-01',
  checkedAt: '2027-03-01T12:00:00.000Z',
  jurisdictions: [
    { key: 'census:990001', kind: 'municipality', name: 'Fixture City', parentKey: 'census:990002' },
    { key: 'census:990002', kind: 'county', name: 'Fixture County', parentKey: null },
  ],
  districts: [],
  offices: [
    {
      slug: 'zz-fixture-city-council',
      title: 'City Council Member',
      jurisdictionKey: 'census:990001',
      districtKey: 'census:990001',
      officeTypeId: 'city-council',
      seats: 3,
      placeholder: false,
    },
    {
      slug: 'zz-fixture-county-commission',
      title: 'County Commissioner',
      jurisdictionKey: 'census:990002',
      districtKey: 'census:990002',
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'zz-fixture-school-board',
      title: 'School Board Trustee',
      jurisdictionKey: 'census:990002',
      districtKey: 'census:990002',
      officeTypeId: 'school-board',
      seats: 5,
      placeholder: false,
    },
  ],
  elections: [
    {
      key: 'zz-fixture-city-council|2027-06-08|special|',
      officeSlug: 'zz-fixture-city-council',
      date: '2027-06-08',
      kind: 'special',
      party: null,
    },
    {
      key: 'zz-fixture-city-council|2027-11-02|general|',
      officeSlug: 'zz-fixture-city-council',
      date: '2027-11-02',
      kind: 'general',
      party: null,
    },
    {
      key: 'zz-fixture-county-commission|2027-08-03|primary|fixture_party',
      officeSlug: 'zz-fixture-county-commission',
      date: '2027-08-03',
      kind: 'primary',
      party: 'fixture_party',
    },
    {
      key: 'zz-fixture-county-commission|2027-11-02|general|',
      officeSlug: 'zz-fixture-county-commission',
      date: '2027-11-02',
      kind: 'general',
      party: null,
    },
    {
      key: 'zz-fixture-school-board|2026-11-03|general|',
      officeSlug: 'zz-fixture-school-board',
      date: '2026-11-03',
      kind: 'general',
      party: null,
    },
  ],
  tracks: [],
  officeholders: [],
};
