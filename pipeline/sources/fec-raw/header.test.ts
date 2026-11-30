import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { amendmentOf, formOf, parseHdr } from './header.ts';
import { loadFecMapping } from './mapping.ts';

const mapping = loadFecMapping(repoRoot());

describe('the HDR line', () => {
  it('reads the version and the amended filing', () => {
    expect(
      parseHdr(['HDR', 'FEC', '8.5', 'Fixture', '1', 'FEC-1999956', '1', ''], mapping),
    ).toEqual({
      version: '8.5',
      amendsFileNumber: 1999956,
    });
    expect(parseHdr(['HDR', 'FEC', '8.4', 'Fixture', '1', '', '', ''], mapping)).toEqual({
      version: '8.4',
      amendsFileNumber: null,
    });
  });

  it('refuses another version and a line that is not a header', () => {
    expect(parseHdr(['HDR', 'FEC', '7.0'], mapping)).toEqual({ error: 'version_unsupported' });
    expect(parseHdr(['HDR', 'FEC', '8.6'], mapping)).toEqual({ error: 'version_unsupported' });
    expect(parseHdr(['HDR', 'FEC'], mapping)).toEqual({ error: 'malformed_line' });
    expect(parseHdr(['SB23', 'FEC', '8.5'], mapping)).toEqual({ error: 'malformed_line' });
  });

  it('names the form and the amendment from the form code', () => {
    expect(formOf('F3XN')).toBe('F3XN');
    expect(formOf('f3xa')).toBe('F3XA');
    expect(formOf('F3LA')).toBe('F3L');
    expect(formOf('F1N')).toBe('F1N');
    expect(formOf('F99')).toBe('other');
    expect(amendmentOf('F3XT')).toBe('T');
    expect(amendmentOf('F3LA')).toBe('A');
    expect(amendmentOf('F3XN')).toBe('N');
    expect(amendmentOf('F99')).toBe('N');
  });
});
