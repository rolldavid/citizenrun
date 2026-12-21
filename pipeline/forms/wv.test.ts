import { describe, expect, it } from 'vitest';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';

describe('West Virginia certificate editions', async () => {
  const { entries, maps } = await loadFormsLibrary('WV');
  it('holds the 2026 certificates and convention form and monitors their stable URLs for replacements', () => {
    const held = entries.filter((e) => e.past_sha256);
    expect(held.map((e) => [e.source_url, e.past_sha256])).toEqual([
      [
        'https://sos.wv.gov/media/407/download?inline',
        '19d745aa2215d563105cd6689924a9fd0b9970e429543dcff697c43943c68004',
      ],
      [
        'https://sos.wv.gov/media/408/download?inline',
        'b99236c0a34faa6d5ecdae1d95c0a655a03a637af0084a11bda14714dba0e672',
      ],
      [
        'https://sos.wv.gov/media/411/download?inline',
        '9a1fcc133fefccaa330eb8c9cfe52fbe15b5a1f28759b06b40db028b34148a93',
      ],
    ]);
    expect(held.every((e) => !e.distribution && e.field_map === null)).toBe(true);
    expect(held.flatMap((e) => entryRows('WV', e))).toHaveLength(43);
  });

  it('preserves the separate municipal originals, reviewed field map and independent petition', () => {
    const id = 'wv-municipal-certificate-of-announcement';
    expect(maps.has(id)).toBe(true);
    expect(entries.find((e) => e.id === id)?.source_url).toBe(
      'https://sos.wv.gov/media/410/download?inline',
    );
    expect(
      entries.find((e) => e.id === 'wv-municipal-write-in-certificate-of-announcement'),
    ).toMatchObject({
      ballot_line: 'write_in',
      source_url: 'https://sos.wv.gov/media/403/download?inline',
    });
    expect(entries.find((e) => e.id === 'wv-independent-petition')).toMatchObject({
      ballot_line: 'independent',
      kind: 'petition',
    });
  });
});
