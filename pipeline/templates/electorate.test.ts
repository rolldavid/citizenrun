import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import { readTemplateFile } from './load.ts';
import { effectiveOfficeElectorate } from './schema.ts';
import { validateTemplateText } from './validate.ts';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import { rulesFor } from '@citizenrun/rules';

describe('template electorate support', () => {
  it('validates Colorado restricted-electorate boards with explicit landowner electorate and backward-compatible defaults', async () => {
    const coDir = join(repoRoot(), 'data', 'templates', 'co');
    const text = await readTemplateFile(coDir);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'CO',
      officeTypeIds,
      powerIds,
      rules: rulesFor('CO'),
      isFixture: false,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const specialOffices = result.template.special_districts.flatMap((b) => b.offices);
    const conservation = specialOffices.find((o) => o.key === 'conservation-district-board');
    const groundwater = specialOffices.find(
      (o) => o.key === 'groundwater-management-district-board',
    );
    const metro = specialOffices.find((o) => o.key === 'metropolitan-district-board');

    expect(conservation?.electorate?.value).toBe('landowners');
    expect(groundwater?.electorate?.value).toBe('landowners');
    expect(metro?.electorate).toBeUndefined();

    expect(effectiveOfficeElectorate(conservation ?? {})).toBe('landowners');
    expect(effectiveOfficeElectorate(groundwater ?? {})).toBe('landowners');
    expect(effectiveOfficeElectorate(metro ?? {})).toBe('general_voters');
    expect(effectiveOfficeElectorate({}, 'members')).toBe('members');
    expect(effectiveOfficeElectorate({}, 'public')).toBe('general_voters');
  });
});
