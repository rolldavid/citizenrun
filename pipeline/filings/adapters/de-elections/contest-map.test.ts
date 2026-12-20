import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPilotUnits } from '../../../stages/pilots/harness.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { deParseContext as ctx } from './__fixtures__/zz-parse-context.fixtures.ts';
import { deElectionsGeneral, deElectionsSchoolBoard } from './adapter.ts';
import { resolveOffice } from './contest-map.ts';

const rows = (
  await Promise.all(
    [deElectionsGeneral, deElectionsSchoolBoard].map(async (adapter) => {
      const saved = await readSavedSample(
        join(import.meta.dirname, '__fixtures__', adapter.id + '.html'),
      );
      return adapter.parse(saved.bytes, ctx).rows;
    }),
  )
).flat();
function fixture(office: string) {
  const entry = rows.find((f) => f.row.office_text === office);
  if (!entry) throw new Error('missing office fixture');
  return entry.row;
}
describe('Delaware offices', () => {
  it.each([
    ['us-senate', 'U.S. Senator', 'de-delaware-u-s-senator-class-2'],
    [
      'us-house',
      'Representative in Congress',
      'de-delaware-u-s-representative-congressional-district-at-large',
    ],
    ['attorney-general', 'Attorney General', 'de-attorney-general-of-delaware'],
    ['state-treasurer', 'State Treasurer', 'de-state-treasurer-of-delaware'],
    ['auditor', 'Auditor of Accounts', 'de-auditor-of-accounts-of-delaware'],
    ['state-senate', 'State Senator District 1', 'de-delaware-state-senate-district-1'],
    [
      'state-house',
      'State Representative District 1',
      'de-delaware-state-representative-district-1',
    ],
    ['recorder', 'Kent County Recorder of Deeds', 'de-kent-county-recorder-of-deeds'],
    ['register', 'Sussex County Register of Wills', 'de-sussex-county-register-of-wills'],
    ['sheriff', 'New Castle County Sheriff', 'de-new-castle-county-sheriff'],
    [
      'county-council',
      'New Castle County Council District 1',
      'de-new-castle-county-council-member-district-1',
    ],
    [
      'levy-court',
      'Kent County Levy Court District 2',
      'de-kent-county-levy-court-commissioner-district-2',
    ],
    [
      'levy-court-at-large',
      'Kent County Levy Court At-Large',
      'de-kent-county-levy-court-commissioner-at-large',
    ],
    [
      'school-board',
      'Christina School District Board of Education Nominating District C',
      'de-christina-school-district-board-of-education',
    ],
  ])('contest map: %s', (_, text, slug) => {
    expect(resolveOffice(fixture(text), ctx)).toBe(slug);
  });

  it('keeps every captured congressional and legislative slug on its original district', async () => {
    const units = await loadPilotUnits(
      join(import.meta.dirname, '../../../stages/pilots/__fixtures__/de/statewide'),
    );
    expect(units.knownRefs).toHaveLength(65);
    for (const ref of units.knownRefs) {
      expect(ctx.offices.find((o) => o.slug === ref.slug)).toMatchObject({
        officeTypeId: ref.office_type_id,
        districtKey: ref.district_key,
        jurisdictionKey: ref.jurisdiction_key,
      });
    }
  });

  it('two offices match gives null, as does an undated Senate class', () => {
    const row = fixture('Representative in Congress');
    const office = ctx.offices.find((o) => o.officeTypeId === 'us-house');
    if (!office) throw new Error('missing fixture');
    expect(
      resolveOffice(row, {
        ...ctx,
        offices: [...ctx.offices, { ...office, slug: 'fixture-duplicate' }],
      }),
    ).toBeNull();
    expect(resolveOffice(fixture('U.S. Senator'), { ...ctx, elections: [] })).toBeNull();
    expect(resolveOffice(row, { ...ctx, offices: [{ ...office, placeholder: true }] })).toBeNull();
  });

  it('keeps a county filing unplaced when the office and county column disagree', () => {
    const row = fixture('Kent County Recorder of Deeds');
    expect(resolveOffice({ ...row, jurisdiction_text: 'Sussex County' }, ctx)).toBeNull();
  });

  it.each([
    ['Governor', 'de-governor-of-delaware'],
    ['Lieutenant Governor', 'de-lieutenant-governor-of-delaware'],
    ['Insurance Commissioner', 'de-insurance-commissioner-of-delaware'],
  ])('distinguishes %s on the other statewide cycle', (text, slug) => {
    expect(resolveOffice({ ...fixture('Attorney General'), office_text: text }, ctx)).toBe(slug);
  });
});

describe('Delaware local districts', () => {
  it.each([
    ['Mayor', 'Mayor, Wilmington city', 'de-mayor-wilmington-city'],
    ['City Treasurer', 'City Treasurer, Wilmington city', 'de-city-treasurer-wilmington-city'],
    [
      'President of City Council',
      'President of City Council, Wilmington city',
      'de-president-of-city-council-wilmington-city',
    ],
    [
      'City Council District 3',
      'City Council member, Wilmington city District 3',
      'de-city-council-member-wilmington-city-district-3',
    ],
    [
      'City Council Member At-Large',
      'City Council member at large, Wilmington city',
      'de-city-council-member-at-large-wilmington-city',
    ],
  ])('contest map: Wilmington %s', (role, title, slug) => {
    const key = 'census:161529';
    const row = {
      ...fixture('Attorney General'),
      office_text: 'City of Wilmington ' + role,
      jurisdiction_text: 'Wilmington city',
    };
    const office = {
      slug,
      title,
      jurisdictionKey: key,
      districtKey: role.endsWith('3')
        ? 'parent_fallback:census:161529:district-3'
        : 'tiger:place:1077580',
      officeTypeId:
        role === 'Mayor' ? 'mayor' : role === 'City Treasurer' ? 'city-officer' : 'city-council',
      seats: role.endsWith('At-Large') ? 4 : 1,
      placeholder: false,
    };
    expect(
      resolveOffice(row, {
        ...ctx,
        jurisdictions: [{ key, kind: 'city', name: 'Wilmington city', parentKey: 'state:DE' }],
        offices: [office],
      }),
    ).toBe(slug);
  });

  it('matches Indian River by district and uses the full Red Clay jurisdiction name', () => {
    const original = fixture('Christina School District Board of Education Nominating District C');
    const key = 'census:178597';
    const redClay = 'census:213001';
    const context = {
      ...ctx,
      jurisdictions: [
        {
          key,
          kind: 'school_district',
          name: 'Indian River School District',
          parentKey: 'state:DE',
        },
        {
          key: redClay,
          kind: 'school_district',
          name: 'Red Clay Consolidated School District',
          parentKey: 'state:DE',
        },
      ],
      offices: [
        ...['1', '2'].map((n) => ({
          slug: 'de-indian-river-school-district-board-of-education-district-' + n,
          title: 'Indian River School District Board of Education, District ' + n,
          jurisdictionKey: key,
          districtKey: 'parent_fallback:census:178597:district-' + n,
          officeTypeId: 'school-board',
          seats: 2,
          placeholder: false,
        })),
        {
          slug: 'de-red-clay-consolidated-school-district-board-of-education',
          title: 'Red Clay Consolidated School District Board of Education',
          jurisdictionKey: redClay,
          districtKey: 'tiger:unsd:1001300',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
      ],
    };
    const indianRiver = {
      ...original,
      jurisdiction_text: 'Indian River School District',
      office_text: 'Indian River School District Board of Education Nominating District 1*',
      district_text: 'Nominating District 1*',
    };
    expect(resolveOffice(indianRiver, context)).toBe(
      'de-indian-river-school-district-board-of-education-district-1',
    );
    expect(resolveOffice({ ...indianRiver, district_text: null }, context)).toBeNull();
    expect(
      resolveOffice(
        {
          ...original,
          jurisdiction_text: 'Red Clay School District',
          office_text: 'Red Clay School District Board of Education Nominating District C',
        },
        context,
      ),
    ).toBe('de-red-clay-consolidated-school-district-board-of-education');
  });
});
