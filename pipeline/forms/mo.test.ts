import { expect, it } from 'vitest';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';

it('links the reviewed Missouri candidate affidavit separately from a local declaration', async () => {
  const { entries } = await loadFormsLibrary('MO');
  const form = entries.find((entry) => entry.id === 'mo-dor-5120-candidate-affidavit');
  if (!form) throw new Error('missing Missouri DOR form');
  expect(form).toMatchObject({
    kind: 'other',
    ballot_line: null,
    jurisdiction_key: null,
    field_map: null,
    source_url: 'https://dor.mo.gov/forms/5120.pdf',
    reviewed_sha256: '8199a0f44237fdc01918e36379c63d7c9d0609d8f79e7c316ce489eccb9ae5dc',
  });
  // An exact list prevents accidental expansion to party offices or all candidates.
  expect(
    entryRows('MO', form)
      .map((row) => row.officeTypeId)
      .sort(),
  ).toEqual([
    'city-council',
    'city-officer',
    'community-college-board',
    'hospital-district-board',
    'mayor',
    'school-board',
    'special-district-other',
    'township-board',
    'township-officer',
    'water-district-board',
  ]);
});
