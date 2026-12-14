import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataDir } from '../../lib/paths.ts';
import { FL_DOS, readFloridaDos } from './fl.ts';

describe('readFloridaDos', () => {
  it('requests nothing and reports the refusal of the terms', () => {
    expect(readFloridaDos()).toEqual({
      kind: 'terms_refused',
      directory: 'fl-dos-officials',
      sentence: FL_DOS.terms.sentence,
    });
    expect(FL_DOS.fields).toEqual([]);
  });

  it('quotes the same sentence the terms decisions record for the Department', () => {
    const decisions = readFileSync(
      join(dataDir(), 'crawl-registries', 'terms-decisions.yaml'),
      'utf8',
    );
    expect(FL_DOS.terms.decision).toBe('refuse');
    expect(decisions).toContain(
      `host: dos.fl.gov\n  decision: refuse\n  sentence: '${FL_DOS.terms.sentence ?? ''}'`,
    );
  });
});
