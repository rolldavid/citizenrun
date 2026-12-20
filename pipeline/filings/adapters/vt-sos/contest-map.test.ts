import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { vtParseContext as ctx } from './__fixtures__/zz-parse-context.fixtures.ts';
import { vtSos, vtSosPrimaryElection } from './adapter.ts';
import { legislativeKey, resolveOffice } from './contest-map.ts';

const general = await readSavedSample(
  join(import.meta.dirname, '__fixtures__', 'vt-sos-general.xlsx'),
);
const primary = await readSavedSample(
  join(import.meta.dirname, '__fixtures__', 'vt-sos-primary.xlsx'),
);
const rows = [
  ...vtSos.parse(general.bytes, ctx).rows,
  ...vtSosPrimaryElection.parse(primary.bytes, ctx).rows,
];

describe('Vermont office hints', () => {
  it.each([
    ['REPRESENTATIVE TO CONGRESS', 'vt-vermont-u-s-representative-congressional-district-at-large'],
    ['GOVERNOR', 'vt-governor-of-vermont'],
    ['LIEUTENANT GOVERNOR', 'vt-lieutenant-governor-of-vermont'],
    ['STATE TREASURER', 'vt-state-treasurer-of-vermont'],
    ['SECRETARY OF STATE', 'vt-secretary-of-state-of-vermont'],
    ['AUDITOR OF ACCOUNTS', 'vt-auditor-of-accounts-of-vermont'],
    ['ATTORNEY GENERAL', 'vt-attorney-general-of-vermont'],
    ['STATE SENATOR, CHI CT 1', 'vt-vermont-chittenden-central-senatorial-district'],
    ['STATE REPRESENTATIVE, ESX ORL', 'vt-vermont-essex-orleans-state-house-district'],
    ['PROBATE JUDGE, CHITTENDEN', 'vt-chittenden-county-probate-judge'],
    ['ASSISTANT JUDGE, ADDISON', 'vt-addison-county-assistant-judge'],
    ["STATE'S ATTORNEY, CHITTENDEN", 'vt-chittenden-county-state-s-attorney'],
    ['SHERIFF, ADDISON', 'vt-addison-county-sheriff'],
    ['HIGH BAILIFF, ADDISON', 'vt-addison-county-high-bailiff'],
    ['JUSTICE OF THE PEACE, BURLINGTON', 'vt-justice-of-the-peace-burlington-city'],
    ['JUSTICE OF THE PEACE, ATHENS', 'vt-justice-of-the-peace-athens-town'],
    ['STATE SENATE, CHITTENDEN-SOUTHEAST', 'vt-vermont-chittenden-south-east-senatorial-district'],
    [
      'U.S. Representative to Congress',
      'vt-vermont-u-s-representative-congressional-district-at-large',
    ],
    ['STATE SENATOR, ADD 1', 'vt-vermont-addison-senatorial-district'],
    ['STATE REPRESENTATIVE, ADD 1', 'vt-vermont-addison-1-state-house-district'],
  ])('contest map: %s', (text, slug) => {
    const matches = rows.filter((f) => f.row.office_text === text);
    expect(matches.length).toBeGreaterThan(0);
    for (const match of matches) expect(match.officeHint).toBe(slug);
  });

  it('preserves county order, compound names and numbered subdivisions', () => {
    expect(legislativeKey('lower', 'CAL ESX')).toBe('tiger:sldl:50CAE');
    expect(legislativeKey('lower', 'ESX CAL')).toBe('tiger:sldl:50E-C');
    expect(legislativeKey('lower', 'GI CHI')).toBe('tiger:sldl:50GIC');
    expect(legislativeKey('lower', 'WDR ORA 2')).toBe('tiger:sldl:50YO2');
    expect(legislativeKey('lower', 'LAMOILLE WASHINGTON')).toBe('tiger:sldl:50L-W');
    expect(legislativeKey('lower', 'WDR ORA 3')).toBeNull();
    expect(legislativeKey('upper', 'CHI CT 2')).toBeNull();
  });

  it('two offices match gives null', () => {
    const filing = rows.find((f) => f.row.office_text === 'GOVERNOR');
    const office = ctx.offices.find((o) => o.slug === filing?.officeHint);
    if (!filing || !office) throw new Error('missing governor');
    expect(
      resolveOffice(filing.row, {
        ...ctx,
        offices: [...ctx.offices, { ...office, slug: 'vt-fixture' }],
      }),
    ).toBeNull();
  });

  it('distinguishes city and town and refuses an ambiguous name', () => {
    const filing = rows.find((f) => f.row.district_text === 'ATHENS');
    if (!filing) throw new Error('missing justice');
    const match = (label: string) =>
      resolveOffice(
        { ...filing.row, office_text: 'JUSTICE OF THE PEACE', district_text: label },
        ctx,
      );
    expect(match('BARRE')).toBeNull();
    expect(match('BARRE CITY')).toBe('vt-justice-of-the-peace-barre-city');
    expect(match('BARRE TOWN')).toBe('vt-justice-of-the-peace-barre-town');
    expect(match('SAINT ALBANS CITY')).toBe('vt-justice-of-the-peace-st-albans-city');
    expect(match('SAINT ALBANS TOWN')).toBe('vt-justice-of-the-peace-st-albans-town');
    expect(match('ALBURGH')).toBe('vt-justice-of-the-peace-alburgh-town');
  });
});
