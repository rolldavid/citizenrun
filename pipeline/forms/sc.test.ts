import { expect, it } from 'vitest';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows, formsFileSchemaFor } from './collect.ts';

it('rejects mixed scopes outside a known, distinct subset of independent filing offices', () => {
  const validate = formsFileSchemaFor('ZZ', new Set(['mayor', 'sheriff']));
  const mixed = {
    id: 'zz-ballot',
    title: 'Petition',
    kind: 'petition',
    source_url: 'https://elections.example/blank.pdf',
    office_types: ['mayor', 'sheriff'],
    nonpartisan_office_types: ['mayor'],
    ballot_line: 'independent',
    jurisdiction_key: null,
    field_map: null,
  };
  expect(validate.safeParse([mixed]).success).toBe(true);
  for (const bad of [
    { nonpartisan_office_types: [] },
    { nonpartisan_office_types: ['mayor', 'mayor'] },
    { nonpartisan_office_types: ['mayor', 'sheriff'] },
    { nonpartisan_office_types: ['governor'] },
    { office_types: ['mayor', 'unknown'] },
    { office_types: null },
    { kind: 'finance_registration' },
    { kind: 'other' },
    { ballot_line: null },
    { ballot_line: 'write_in' },
    { ballot_line: ['independent', 'party:alpha'] },
  ]) {
    expect(validate.safeParse([{ ...mixed, ...bad }]).success).toBe(false);
  }
});

it('keeps South Carolina primary, independent and nonpartisan documents separate', async () => {
  const { entries, maps } = await loadFormsLibrary('SC');
  const rows = entries.flatMap((e) => entryRows('SC', e).map((row) => ({ ...row, id: e.id })));
  expect(maps.size).toBe(entries.length);
  expect(new Set(rows.map((row) => row.sourceKey)).size).toBe(rows.length);
  const matched = (type: string, line: string | null) =>
    rows
      .filter((r) => r.officeTypeId === type && (r.ballotLine === null || r.ballotLine === line))
      .map((r) => r.id);
  const pledge = 'sc-statement-of-intention-party-pledge';
  const statement = 'sc-statement-of-intention-nonpartisan';
  const petition = 'sc-petition';
  for (const type of [
    'us-house',
    'us-senate',
    'state-house',
    'trial-judge',
    'county-clerk',
    'state-education-board',
  ]) {
    for (const party of ['party:democratic', 'party:republican']) {
      expect(matched(type, party)).toEqual([pledge]);
    }
    expect(matched(type, 'independent')).toEqual([petition]);
    for (const line of ['write_in', 'party:other', null]) {
      expect(matched(type, line)).toEqual([]);
    }
  }
  expect(matched('soil-water-conservation-board', null)).toEqual([statement, petition]);
  expect(matched('school-board', null)).toEqual([statement]);
  expect(matched('party-committee', null)).toEqual([]);
  const petitions = rows.filter((row) => row.id === petition);
  expect(new Set(petitions.map((r) => r.sourceUrl))).toEqual(
    new Set([entries.find((e) => e.id === petition)?.source_url]),
  );
  expect(petitions.filter((r) => !r.ballotLine).map((r) => r.officeTypeId)).toEqual([
    'soil-water-conservation-board',
  ]);
});
