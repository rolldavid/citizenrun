import { describe, expect, it } from 'vitest';
import { sitesFor } from './officer-sites.ts';
import { officerCard, parseOfficers } from './site-officers.ts';

const njSite = sitesFor('NJ')[0];
const miSite = sitesFor('MI').find((s) => s.seats === 2 && !s.terms);
if (!njSite || !miSite) throw Error('Missing officer site fixtures');

describe('Direct official site officer cards', () => {
  it('preserves comma-delimited generational suffixes and gender-neutral councilperson labels', () => {
    expect(officerCard('Mayor: Alex Sample, Jr.', njSite)?.holder).toMatchObject({
      full: 'Alex Sample, Jr.',
      suffix: 'jr',
    });
    expect(officerCard('Casey Third, III, Councilman', njSite)?.holder).toMatchObject({
      full: 'Casey Third, III',
      suffix: 'iii',
    });
    expect(officerCard('Councilperson Robin Fourth', njSite)).toMatchObject({
      role: 'Council',
      holder: { full: 'Robin Fourth' },
    });
    expect(officerCard('Dale Fifth – Council Person', njSite)).toMatchObject({
      role: 'Council',
      holder: { full: 'Dale Fifth' },
    });
    const njHtml =
      '<h1>Governing Body</h1><ul>' +
      '<li>Mayor: Alex Sample, Jr.</li>' +
      '<li>Council President River Example</li>' +
      '<li>Councilwoman Jamie First</li>' +
      '<li>Taylor Second – Council Person</li>' +
      '<li>Casey Third, III, Councilman</li>' +
      '<li>Councilperson Robin Fourth</li>' +
      '<li>Councilmember Dale Fifth</li></ul>';
    expect(parseOfficers(njHtml, njSite, '2026-12-31')).toHaveLength(7);

    const miHtml =
      '<main><h1>Township Board</h1><ul>' +
      '<li>Supervisor: Alex Sample, Jr.</li>' +
      '<li>Township Clerk: Casey Demo</li>' +
      '<li>Taylor Third, III, Treasurer</li>' +
      '<li>Trustee: Robin Fourth</li>' +
      '<li>River Fifth, II – Trustee</li></ul></main>';
    expect(parseOfficers(miHtml, miSite, '2026-12-20')).toHaveLength(5);
  });

  it('still rejects non-suffix commas, credentials, and ward labels', () => {
    for (const bad of [
      'Mayor: Sample, Alex',
      'Mayor: Alex Sample, Esq.',
      'Councilmember Dale Fifth, Ward 1',
      'Councilperson Vacant Seat',
    ])
      expect(officerCard(bad, njSite)).toBeNull();
    for (const bad of ['Supervisor: Sample, Alex', 'Clerk: Casey Demo, CPA'])
      expect(officerCard(bad, miSite)).toBeNull();
  });
});
