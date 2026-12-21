import { expect, it } from 'vitest';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';

it('routes Wisconsin school board candidates to the school district declaration alone', async () => {
  const { entries } = await loadFormsLibrary('WI');
  const forOffice = (type: string) =>
    entries
      .filter((e) => e.kind === 'declaration')
      .flatMap((e) => entryRows('WI', e))
      .filter((row) => row.officeTypeId === type)
      .map((row) => decodeURIComponent(new URL(row.sourceUrl).pathname));
  expect(forOffice('school-board')).toEqual([
    '/sites/default/files/documents/EL-162sd Declaration of Candidacy SD Candidates (Rev. 2019-08)_Fillable.pdf',
  ]);
  for (const type of ['state-education-board', 'city-council', 'mayor'])
    expect(forOffice(type)).toEqual([expect.stringMatching(/\/EL-162(?:%20| )Declaration/)]);
});
