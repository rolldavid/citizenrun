import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataDir } from '../../lib/paths.ts';
import { MN_SOS, readMinnesotaSos } from './mn.ts';

describe('readMinnesotaSos', () => {
  it('requests nothing and reports the refusal of the terms', () => {
    expect(readMinnesotaSos()).toEqual({
      kind: 'terms_refused',
      directory: 'mn-sos-county-governments',
      sentence: MN_SOS.terms.sentence,
    });
    expect(MN_SOS.terms.decision).toBe('refuse');
    expect(MN_SOS.fields).toEqual([]);
  });

  it('quotes the same sentence the sources register records for the Secretary', () => {
    const sources = readFileSync(join(dataDir(), 'sources.yaml'), 'utf8');
    expect(sources).toContain(MN_SOS.terms.sentence ?? 'missing');
    expect(sources).toContain(`terms_url: ${MN_SOS.terms.url ?? 'missing'}`);
  });
});
