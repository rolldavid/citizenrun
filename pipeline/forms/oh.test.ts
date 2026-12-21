import { expect, it } from 'vitest';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';

it('routes Ohio Form 13 separately from party primaries and conditional committee petitions', async () => {
  const { entries } = await loadFormsLibrary('OH');
  const primary = entries.filter((f) => f.id.startsWith('oh-declaration-'));
  expect(primary).toHaveLength(12);
  for (const form of primary) {
    expect(form.ballot_line).toEqual(['party:democratic', 'party:republican']);
  }
  const rows = entries
    .filter((f) => f.kind === 'declaration' || f.kind === 'petition')
    .flatMap((e) => entryRows('OH', e));
  const forms = (type: string, line: string | null) =>
    rows
      .filter((r) => r.officeTypeId === type && (r.ballotLine === line || r.ballotLine === null))
      .map((r) => new URL(r.sourceUrl).pathname);
  const county = 'party-precinct-committee';
  for (const party of ['democratic', 'republican']) {
    expect(forms(county, 'party:' + party)).toEqual(['/assets/2-l.pdf', '/assets/2-m.pdf']);
  }
  for (const line of [null, 'independent', 'party:other']) expect(forms(county, line)).toEqual([]);
  for (const type of [county, 'township-board', 'township-officer'])
    expect(forms(type, 'write_in')).toEqual(['/assets/13.pdf']);
  expect(forms('party-committee', 'write_in')).toEqual([]);
  expect(forms('state-house', 'independent')).toEqual(['/assets/3-g.pdf']);
  expect(forms('us-house', 'write_in')).toEqual(['/assets/13-c.pdf']);
});
