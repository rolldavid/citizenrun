import { describe, expect, it } from 'vitest';
import { fixtureItem } from './__fixtures__/zz-fixtures.ts';
import { contentTypeOf, extOf, matchSave, saveIdOf } from './match.ts';

const RETENTION = fixtureItem({
  id: 'tn-courts-retention',
  state: 'TN',
  folder: 'tn-courts',
  save_as: 'tncourts-retention.pdf',
});
const CONSTITUTION = fixtureItem({
  id: 'tn-constitution',
  state: 'TN',
  save_as: 'tn-constitution.pdf',
  also_named: ['2023 TN Constitution.pdf'],
});
const FORMS = fixtureItem({
  id: 'ne-candidate-forms',
  state: 'NE',
  save_as: 'Partisan_Primary.pdf',
  name_pattern: '^forms/[a-z0-9_.()-]+\\.pdf$',
});
const ITEMS = [RETENTION, CONSTITUTION, FORMS];

describe('matchSave', () => {
  it('R4', () => {
    expect(matchSave('tn-courts', 'TNCOURTS-RETENTION.PDF ', ITEMS)).toBe(RETENTION);
    expect(matchSave('tn', '2023 tn constitution.pdf', ITEMS)).toBe(CONSTITUTION);
    expect(matchSave('tx', 'tncourts-retention.pdf', ITEMS)).toBeNull();
    expect(matchSave('tx', '2023 TN Constitution.pdf', ITEMS)).toBeNull();
  });

  it("needs the folder's state part, never its topic", () => {
    // The item's own folder is tn-courts; a file of tn/ or tn-other/ matches it all the same.
    expect(matchSave('tn', 'tncourts-retention.pdf', ITEMS)).toBe(RETENTION);
    expect(matchSave('tn-other', 'tncourts-retention.pdf', ITEMS)).toBe(RETENTION);
  });

  it('matches a name pattern without case, a sub-folder name included', () => {
    expect(matchSave('ne', 'forms/Partisan_Primary.pdf', ITEMS)).toBe(FORMS);
    expect(matchSave('ne', 'FORMS/OTHER.PDF', ITEMS)).toBe(FORMS);
    expect(matchSave('ne', 'calendars/x.pdf', ITEMS)).toBeNull();
    expect(matchSave('ne', 'Partisan_Primary.pdf', ITEMS)).toBe(FORMS);
  });

  it('takes the first matching item in file order', () => {
    const first = fixtureItem({ id: 'tn-first', state: 'TN', name_pattern: '^shared' });
    const second = fixtureItem({ id: 'tn-second', state: 'TN', save_as: 'shared.pdf' });
    expect(matchSave('tn', 'shared.pdf', [first, second])).toBe(first);
    expect(matchSave('tn', 'shared.pdf', [second, first])).toBe(second);
  });

  it('matches nothing in an empty file', () => {
    expect(matchSave('tn', 'tncourts-retention.pdf', [])).toBeNull();
  });
});

describe('keys', () => {
  it('a save id is f- and 24 hex digits of the hash', () => {
    const sha = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    expect(saveIdOf(sha)).toBe('f-0123456789abcdef01234567');
  });

  it('an extension is lower case of the key form, else bin', () => {
    expect(extOf('Report.PDF')).toBe('pdf');
    expect(extOf('me-guide-2026.pdf ')).toBe('pdf');
    expect(extOf('forms/form-2-a.pdf')).toBe('pdf');
    expect(extOf('archive.tar.gz')).toBe('gz');
    expect(extOf('no-extension')).toBe('bin');
    expect(extOf('.hidden')).toBe('bin');
    expect(extOf('odd.toolongext')).toBe('bin');
    expect(extOf('odd.p-f')).toBe('bin');
    // A sidecar ends `.meta.json`, so a saved JSON file keeps its extension.
    expect(extOf('elections-2026.json')).toBe('json');
  });

  it('a content type follows the extension', () => {
    expect(contentTypeOf('x.PDF')).toBe('application/pdf');
    expect(contentTypeOf('x.xlsx')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(contentTypeOf('x.json')).toBe('application/json');
    expect(contentTypeOf('x.js')).toBe('application/octet-stream');
    expect(contentTypeOf('x')).toBe('application/octet-stream');
  });
});
