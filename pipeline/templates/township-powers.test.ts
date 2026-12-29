import { describe, expect, it } from 'vitest';
import { parseYaml } from '../lib/yaml.ts';
import { defaultTemplatesDir, listTemplateFiles, readTemplateFile } from './load.ts';
import { StateTemplateSchema } from './schema.ts';

// Board powers are collective. Only officers who sit on the board or have
// a named statutory duty share them. Do not extend these to all town offices.
const bank = 'public-fund-investment';
const elections = 'election-administration';
const police = 'police-jail-budget';
const scopes: Record<string, Record<string, string[]>> = {
  MI: {
    'mi-muni-township-supervisor': [bank, police],
    'mi-muni-township-clerk': [bank, police, elections],
    'mi-muni-township-treasurer': [bank, police],
    'mi-muni-township-trustees': [bank, police],
    'mi-muni-large-township-trustees': [bank, police],
    'mi-muni-charter-township-trustees': [bank, police],
  },
  KS: {
    'township-trustee': [bank, 'property-tax-levy'],
    'township-treasurer': [bank],
    'township-clerk': [bank],
  },
  ND: {
    'township-supervisors': ['assessment-appeals', 'local-transport-funding', bank],
    'township-supervisors-5': ['assessment-appeals', 'local-transport-funding', bank],
    'township-clerk': [elections],
    'township-treasurer': [bank],
    'township-assessor': ['property-assessment'],
  },
  WI: {
    'wi-muni-town-board': [bank],
    'wi-muni-town-board-5': [bank],
    'wi-muni-town-treasurer': [bank],
    'wi-muni-town-clerk': [elections],
  },
  IL: { 'township-clerk': [elections] },
};
describe('statutory township authority', () => {
  it.each(Object.entries(scopes))(
    'keeps %s duties on the applicable offices',
    async (state, duties) => {
      const file = (await listTemplateFiles(defaultTemplatesDir())).find((f) => f.state === state);
      if (!file) throw new Error('missing template ' + state);
      const data = StateTemplateSchema.parse(
        parseYaml(await readTemplateFile(file.path), file.path),
      );
      const offices = data.government_types
        .filter((g) => g.kind === 'township')
        .flatMap((g) => g.offices);
      for (const [key, expected] of Object.entries(duties)) {
        const matching = offices.filter((o) => o.key === key);
        expect(matching, key).toHaveLength(1);
        const powers = matching.flatMap((o) => o.powers);
        expect(powers.map((p) => p.power).sort(), key).toEqual([...expected].sort());
        expect(
          powers.every(
            (p) =>
              p.source_url.startsWith('https://') && p.quote.length >= 20 && p.citation.length > 0,
          ),
        ).toBe(true);
      }
    },
  );
});
