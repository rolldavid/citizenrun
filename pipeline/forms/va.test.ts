import { expect, it } from 'vitest';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';

it('uses the reviewed 2027 Virginia forms and limits the sealed-petition statement to its four races', async () => {
  const { entries, maps } = await loadFormsLibrary('VA');
  expect(maps.size).toBe(0);
  const edition = entries.filter((e) => e.reviewed_sha256);
  expect(edition.map((e) => e.reviewed_sha256)).toEqual([
    'ce3a12a8968d6cbda11721c4e8401c1130f8f9e9b710b5b5a4e3132e9d42c145',
    '5af20af016ccac76b9b9b1f4e2c8c787251a011e8deecd8d412b0e2f92abeb57',
    '0157d7dc62fd69ddd9c32e9fdbbf913ffffedad54c0d0002966f9b1086db7b8d',
    '2f21ff6b281fca7a8df3b19593790bf3971d49c6754b31ac34d95e387d7b53e3',
  ]);
  for (const entry of edition) {
    expect(entry.source_url).toMatch(
      /^https:\/\/www\.elections\.virginia\.gov\/media\/candidatesandpacs\/2027-candidate-access-documents\/ELECT-.+\(Rev-1-2027\)\.pdf$/,
    );
    expect(entry.office_types).toHaveLength(18);
    expect(entry.office_types).toEqual(
      expect.arrayContaining([
        'us-house',
        'us-senate',
        'city-council',
        'school-board',
        'state-house',
      ]),
    );
    expect(entry.office_types).not.toContain('president');
    expect(entry.ballot_line).toBeNull();
    expect(entry.field_map).toBeNull();
  }
  const statement = entries.find((e) => e.id === 'va-statement-of-petition-signatures-primary');
  if (!statement) throw Error('Missing ELECT-522(C)');
  expect(statement.office_types).toEqual([
    'us-senate',
    'governor',
    'statewide-executive-other',
    'attorney-general',
  ]);
  expect(statement.ballot_line).toEqual(['party:democratic', 'party:republican']);
  const rows = entries.flatMap((e) => entryRows('VA', e));
  expect(new Set(rows.map((r) => r.sourceKey)).size).toBe(80);
});
