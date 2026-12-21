import type { BForm } from '@citizenrun/shared';
import { hostIsOrUnder } from '../lib/fetch/hosts.ts';

// The Office of the Minnesota Secretary of State's site terms §B.5 limit redistribution.
// S12 can verify a privately supplied blank, but BForm always grants a signed download,
// even with status link_only. Apply this on every release, including reused S12 outputs.
// A second publisher's link to identical bytes must not put a withheld file in the manifest.
export function distributableForms(forms: readonly BForm[]): BForm[] {
  const held = new Set<string>();
  for (const row of forms) {
    const source = URL.parse(row.source_url);
    if (!source || hostIsOrUnder(source.hostname.replace(/\.$/, ''), 'sos.mn.gov'))
      held.add(row.sha256);
  }
  return forms.filter((row) => !held.has(row.sha256));
}
