import { BFormSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { distributableForms } from './publication.ts';

function form(host: string, letter: string) {
  const hash = letter.repeat(64);
  return BFormSchema.parse({
    source_key: 'form:mn:' + letter,
    state: 'MN',
    office_type_id: null,
    jurisdiction_key: null,
    kind: 'declaration',
    ballot_line: null,
    title: 'Blank declaration',
    source_url: 'https://' + host + '/media/example.pdf',
    asset: '../../assets/forms/' + hash + '.pdf',
    sha256: hash,
    field_map: null,
    status: 'link_only',
    check_by_hand: true,
    checked_at: '2026-12-21T00:01:00.000Z',
  });
}

describe('form publishing boundaries', () => {
  it('keeps restricted links and duplicate bytes out of the download set while retaining unrelated Minnesota forms', () => {
    const allowed = form('cfb.mn.gov', 'c');
    const forms = [
      form('example.test', 'a'),
      form('www.sos.mn.gov', 'a'),
      form('SOS.MN.GOV', 'b'),
      allowed,
      form('docs.sos.mn.gov', 'd'),
    ];
    expect(distributableForms(forms)).toEqual([allowed]);
    expect(forms).toHaveLength(5);
  });
});
