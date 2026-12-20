import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { nhParseContext as ctx } from './__fixtures__/zz-parse-context.fixtures.ts';
import { resolveOffice } from './contest-map.ts';

function general(text: string) {
  return fixtureFilingRow({
    office_text: text,
    district_text: null,
    jurisdiction_text:
      text.endsWith('Belknap County') || text.startsWith('County Commissioner,')
        ? 'Belknap County'
        : null,
    election_date: '2026-11-03',
    status: 'on_ballot',
    party: 'democratic',
  });
}

describe('New Hampshire contest map', () => {
  it.each([
    ['Governor', 'nh-governor-of-new-hampshire'],
    ['United States Senator', 'nh-new-hampshire-u-s-senator-class-2'],
    [
      'Representative in Congress District 1',
      'nh-new-hampshire-u-s-representative-congressional-district-1',
    ],
    ['State Senator District 1', 'nh-new-hampshire-state-senate-district-1'],
    [
      'State Representative, Belknap County District 1',
      'nh-new-hampshire-state-house-district-belknap-01',
    ],
    [
      'State Representative, Carroll County District 1',
      'nh-new-hampshire-state-house-district-carroll-01',
    ],
    [
      'State Representative, Rockingham County District 9',
      'nh-new-hampshire-state-house-district-rockingham-09',
    ],
    ['Sheriff, Belknap County', 'nh-belknap-county-sheriff'],
    ['County Attorney, Belknap County', 'nh-belknap-county-attorney'],
    ['County Treasurer, Belknap County', 'nh-belknap-county-treasurer'],
    ['Register of Deeds, Belknap County', 'nh-belknap-county-register-of-deeds'],
    ['Register of Probate, Belknap County', 'nh-belknap-county-register-of-probate'],
    ['County Commissioner, Belknap County District 1', 'nh-belknap-county-commissioner-district-1'],
  ])('contest map: %s', (text, slug) => {
    expect(resolveOffice(general(text), ctx)).toBe(slug);
  });

  it.each([
    'Executive Councilor District 1',
    'State Representative, Belknap County District 8',
    'Delegate to the State Convention, Belknap County District 1',
    'State Senator District 0',
    'Representative in Congress District 3',
    'State Representative, Carroll County District 99',
    'County Commissioner, Belknap County',
    'County Commissioner, Belknap County District 2',
    'County Attorney, Belknap County District 1',
    'Unknown',
  ])('leaves %s unresolved without an exact office', (text) => {
    expect(resolveOffice(general(text), ctx)).toBeNull();
  });

  it.each([
    [
      'State Representative, Belknap County District 8',
      'state-house',
      'sldl_union:NH:belknap-8',
      'tiger:sldl:33003',
    ],
    [
      'Executive Councilor District 1',
      'statewide-executive-other',
      'county_union:NH:executive-council-district-1',
      'county_union:NH:executive-council-district-2',
    ],
  ])('requires the exact union for %s', (text, officeTypeId, key, other) => {
    const context = (districtKey: string): ParseContext => ({
      ...ctx,
      offices: [
        {
          slug: 'fixture-union',
          title: text,
          officeTypeId,
          districtKey,
          jurisdictionKey: 'state:NH',
          seats: null,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: 'fixture',
          officeSlug: 'fixture-union',
          party: null,
          kind: 'general',
          date: '2026-11-03',
        },
      ],
    });
    expect(resolveOffice(general(text), context(other))).toBeNull();
    expect(resolveOffice(general(text), context(key))).toBe('fixture-union');
  });

  it('rejects a placeholder, a different jurisdiction, a different state and a missing contest', () => {
    const row = general('Governor');
    expect(resolveOffice(row, { ...ctx, state: 'VT' })).toBeNull();
    expect(
      resolveOffice(row, {
        ...ctx,
        offices: ctx.offices.map((o) => ({ ...o, placeholder: true })),
      }),
    ).toBeNull();
    expect(
      resolveOffice(row, {
        ...ctx,
        offices: ctx.offices.map((o) => ({ ...o, jurisdictionKey: 'state:VT' })),
      }),
    ).toBeNull();
    expect(resolveOffice(row, { ...ctx, elections: [] })).toBeNull();
    expect(
      resolveOffice(
        { ...general('Sheriff, Belknap County'), jurisdiction_text: 'Carroll County' },
        ctx,
      ),
    ).toBeNull();
  });

  it('two offices match gives null, even for a repeated slug', () => {
    const [office] = ctx.offices;
    if (!office) throw new Error('missing governor');
    for (const slug of ['another-governor', office.slug]) {
      expect(
        resolveOffice(general('Governor'), {
          ...ctx,
          offices: [...ctx.offices, { ...office, slug }],
        }),
      ).toBeNull();
    }
  });

  it('rejects duplicate contests and two Senate classes on the same ballot', () => {
    const row = general('United States Senator');
    const election = ctx.elections.find(
      (e) => e.officeSlug.endsWith('class-2') && e.kind === 'general',
    );
    if (!election) throw new Error('missing Senate election');
    for (const officeSlug of [election.officeSlug, 'nh-new-hampshire-u-s-senator-class-3']) {
      expect(
        resolveOffice(row, {
          ...ctx,
          elections: [...ctx.elections, { ...election, officeSlug, key: 'other' }],
        }),
      ).toBeNull();
    }
  });

  it('does not infer a Senate class from incomplete seats, party or an unlabelled primary', () => {
    const row = { ...general('United States Senator'), election_date: '2026-09-08' };
    const primary = ctx.elections.find(
      (e) => e.officeSlug.endsWith('class-2') && e.party === 'democratic',
    );
    if (!primary) throw new Error('missing Senate primary');
    const other = 'nh-new-hampshire-u-s-senator-class-3';
    expect(
      resolveOffice(
        row,
        { ...ctx, offices: ctx.offices.filter((o) => o.slug !== other) },
        'primary',
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row,
        {
          ...ctx,
          elections: [
            primary,
            { ...primary, key: 'other', officeSlug: other, party: 'republican' },
          ],
        },
        'primary',
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        { ...row, party: 'dem_rep' },
        { ...ctx, elections: [{ ...primary, party: null }] },
        'primary',
      ),
    ).toBeNull();
  });

  it('matches the date, kind and final party without splitting a joint nomination', () => {
    const row = {
      ...general('United States Senator'),
      election_date: '2026-09-08',
      status: 'advanced' as const,
    };
    expect(resolveOffice(row, ctx, 'primary')).toBe('nh-new-hampshire-u-s-senator-class-2');
    expect(resolveOffice(row, ctx, 'general')).toBeNull();
    expect(resolveOffice({ ...row, election_date: '2026-09-09' }, ctx, 'primary')).toBeNull();
    expect(resolveOffice({ ...row, party: 'dem_rep' }, ctx, 'primary')).toBeNull();
    expect(resolveOffice({ ...row, party: null }, ctx, 'primary')).toBeNull();
  });
});
