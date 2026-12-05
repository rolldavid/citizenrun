// Fixture template outputs of stage 3 for the coverage report's tests: the ZZ fixture template,
// whose party committees are chosen on the primary ballot, and a ZY copy with no party committee.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TemplateOutputSchema } from '../../../templates/output.ts';
import type { TemplateOutput } from '../../../templates/output.ts';
import { StateTemplateSchema } from '../../../templates/schema.ts';
import type { StateTemplate } from '../../../templates/schema.ts';

export const ZZ_SELECTION_CITATION = 'ZZ Fixture Code 24';
export const ZY_SELECTION_CITATION = 'ZY Fixture Code 7';
const CHECKED_AT = '2026-11-01T00:00:00.000Z';

function zzTemplate(): StateTemplate {
  const path = join(import.meta.dirname, '../../../templates/__fixtures__/zz-template.yaml');
  return StateTemplateSchema.parse(parse(readFileSync(path, 'utf8')));
}

/** The ZZ template output: `party_committee.selection` is `primary_ballot`. */
export function zzTemplateOutput(): TemplateOutput {
  return TemplateOutputSchema.parse({
    schema_version: 1,
    state: 'ZZ',
    template: zzTemplate(),
    grounded: {},
    checked_at: CHECKED_AT,
  });
}

/** A ZY template output whose `party_committee.selection` is `none`. */
export function zyTemplateOutput(): TemplateOutput {
  const template = zzTemplate();
  return TemplateOutputSchema.parse({
    schema_version: 1,
    state: 'ZY',
    template: {
      ...template,
      state: 'ZY',
      name: 'Fixture State Two',
      party_committee: {
        ...template.party_committee,
        selection: {
          ...template.party_committee.selection,
          value: 'none',
          quote: 'Fixture text: no party elects precinct or county committee members.',
          citation: ZY_SELECTION_CITATION,
        },
      },
    },
    grounded: {},
    checked_at: CHECKED_AT,
  });
}
