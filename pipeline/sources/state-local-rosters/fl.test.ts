import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TermsDecisionsFileSchema } from '../../crawl/registry-schema.ts';
import { dataDir } from '../../lib/paths.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { FL_DOS, readFloridaDos } from './fl.ts';

describe('readFloridaDos', () => {
  it('returns an empty ok read while dos.fl.gov is allowed', () => {
    expect(readFloridaDos()).toEqual({
      kind: 'ok',
      directory: 'fl-dos-officials',
      rows: [],
      counts: { documents: 0, rows: 0, holders: 0, droppedContact: 0, unread: 0 },
      refused: [],
      failed: [],
      unreadLines: [],
    });
    expect(FL_DOS.fields).toEqual([]);
  });

  it('matches the allow decision recorded for dos.fl.gov in terms-decisions.yaml', () => {
    const file = join(dataDir(), 'crawl-registries', 'terms-decisions.yaml');
    const decisions = parseYamlWith(
      readFileSync(file, 'utf8'),
      'terms-decisions.yaml',
      TermsDecisionsFileSchema,
    );
    expect(FL_DOS.terms.decision).toBe('allow');
    expect(decisions.find((entry) => entry.host === 'dos.fl.gov')).toMatchObject({
      host: 'dos.fl.gov',
      decision: 'allow',
      sentence: FL_DOS.terms.sentence,
    });
  });
});
