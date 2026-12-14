import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { parseYaml } from '../lib/yaml.ts';
import { checkTemplates } from '../stages/s03-templates.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import { defaultTemplatesDir, readTemplateFile } from './load.ts';
import { StateTemplateSchema } from './schema.ts';
import { asWritten } from './testing.ts';

/** The pilot states and their templates' paths: single files, and Texas's family folder. */
const PILOTS = [
  ['nc', 'nc.yaml'],
  ['tx', 'tx'],
  ['wa', 'wa.yaml'],
  ['la', 'la.yaml'],
  ['va', 'va.yaml'],
] as const;

describe('data/templates', () => {
  // It validates every state's template in the repository, so its time grows with each state added.
  it('every template in the repository validates with its registered rules module', async () => {
    const lines = await checkTemplates({
      templatesDir: defaultTemplatesDir(),
      rulesFor,
      loadReference: () => loadReferenceIds(repoRoot()),
    });
    expect(lines.filter((line) => !line.ok)).toEqual([]);
  }, 60_000);

  it.each(PILOTS)(
    'the %s pilot template parses unchanged, a term start or retention it omits read as null',
    async (state, path) => {
      const raw = parseYaml(await readTemplateFile(join(defaultTemplatesDir(), path)), path);
      const parsed = StateTemplateSchema.parse(raw);
      expect(asWritten(parsed)).toEqual(raw);
    },
  );
});
