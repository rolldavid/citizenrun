import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { loadPrecinctRollout } from '../lib/data-files.ts';
import { parseYaml } from '../lib/yaml.ts';
import { checkTemplates } from '../stages/s03-templates.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import { defaultTemplatesDir, listTemplateFiles, readTemplateFile } from './load.ts';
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
  }, 120_000);

  it('only the entries elected precinct by precinct are marked per_precinct', async () => {
    const marked: string[] = [];
    for (const file of await listTemplateFiles(defaultTemplatesDir())) {
      const template = StateTemplateSchema.parse(
        parseYaml(await readTemplateFile(file.path), file.path),
      );
      for (const entry of template.party_committee.offices) {
        if (entry.per_precinct !== undefined) {
          const narrow = entry.per_precinct === true ? '' : ` ${entry.per_precinct.name_pattern}`;
          marked.push(`${template.state} ${entry.key}${narrow}`);
        }
      }
    }
    // South Dakota's state convention delegates are a county's delegation, and Franklin County's
    // Ohio committee members are elected by township and city ward: neither is marked.
    expect(marked).toEqual([
      'AZ precinct-committeeman',
      'FL precinct-committee-member',
      'ID precinct-committeeman',
      'IL precinct-committeeperson',
      'IN democratic-precinct-committeeman',
      'IN republican-precinct-committeeman',
      'KS precinct-committee-member',
      'MI precinct-delegate',
      'MT precinct-committee-male',
      'MT precinct-committee-female',
      'NJ county-committee-member',
      'NY county-committee-member',
      'OH county-central-committee-member ^(?!Franklin County ).*$',
      'OR precinct-committeeperson',
      'PA county-committee-member',
      'SD precinct-committee-member',
      'TX precinct-chair',
      'WA precinct-committee-officer',
    ]);
    // Every rollout state has an entry to make precinct offices from.
    const states = new Set(marked.map((line) => line.slice(0, 2)));
    for (const row of await loadPrecinctRollout()) {
      expect(states.has(row.state), row.state).toBe(true);
    }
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
