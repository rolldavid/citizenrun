import type { BForm, BJurisdiction, BOffice } from '@citizenrun/shared';
import { entryRows } from './collect.ts';
import type { FormEntry } from './collect.ts';
import { hostIsOrUnder } from '../lib/fetch/hosts.ts';

type MississippiInventory = {
  offices: readonly Pick<
    BOffice,
    'office_type_id' | 'jurisdiction_key' | 'district_key' | 'title' | 'slug' | 'placeholder'
  >[];
  jurisdictions: readonly Pick<BJurisdiction, 'source_key' | 'name' | 'state' | 'kind'>[];
};

// Form scope stops at office type. One new district constable in county-row-other,
// for example, makes the countywide blanks unsafe for that type in this edition.
// Check the assembled offices, including editions that reuse an earlier S12 file.
function confirmedTypes(inventory: MississippiInventory | undefined): Set<string> {
  const valid = new Set<string>();
  if (!inventory) return valid;
  const units = new Map(inventory.jurisdictions.map((unit) => [unit.source_key, unit]));
  for (const type of ['county-row-other', 'county-clerk']) {
    const offices = inventory.offices.filter((office) => office.office_type_id === type);
    const matches = offices.every((office) => {
      const unit = units.get(office.jurisdiction_key);
      if (
        !unit ||
        unit.kind !== 'county' ||
        unit.state !== 'MS' ||
        office.placeholder ||
        !/^tiger:county:28[0-9]{3}$/.test(office.district_key) ||
        !office.title.startsWith(unit.name + ' ') ||
        office.slug !== 'ms-' + office.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      )
        return false;
      const role = office.title.slice(unit.name.length + 1);
      return type === 'county-row-other'
        ? ['Chancery Clerk', 'Circuit Clerk', 'Coroner', 'Surveyor'].includes(role)
        : /^Election Commissioner, District [1-5]$/.test(role);
    });
    if (offices.length && matches) valid.add(type);
  }
  return valid;
}

// The old S12 distribution applied party statements to every ballot line and
// offered both county and county-district blanks under the same type. A cached
// download may be reused only if this registry still produces its exact scope.
function approvedMississippi(
  inventory: MississippiInventory | undefined,
  entries: readonly FormEntry[],
) {
  const confirmed = confirmedTypes(inventory);
  const expected = new Map<string, ReturnType<typeof entryRows>[number] & { entry: FormEntry }>();
  for (const entry of entries) {
    if (entry.distribution) continue;
    for (const binding of entryRows('MS', entry)) {
      const type = binding.officeTypeId;
      if (
        type === 'statewide-executive-other' ||
        ((type === 'county-row-other' || type === 'county-clerk') && !confirmed.has(type))
      )
        continue;
      expected.set(binding.sourceKey, { ...binding, entry });
    }
  }
  return (row: BForm): boolean => {
    if (row.state !== 'MS' || (row.kind !== 'declaration' && row.kind !== 'petition')) return true;
    const binding = expected.get(row.source_key);
    return (
      !!binding &&
      binding.entry.kind === row.kind &&
      binding.entry.jurisdiction_key === row.jurisdiction_key &&
      binding.entry.past_sha256 !== row.sha256 &&
      (!binding.entry.reviewed_sha256 || binding.entry.reviewed_sha256 === row.sha256) &&
      binding.officeTypeId === row.office_type_id &&
      binding.ballotLine === row.ballot_line &&
      binding.sourceUrl === row.source_url
    );
  };
}

// The Office of the Minnesota Secretary of State's site terms §B.5 limit redistribution.
// S12 can verify a privately supplied blank, but BForm always grants a signed download,
// even with status link_only. Apply this on every release, including reused S12 outputs.
// A second publisher's link to identical bytes must not put a withheld file in the manifest.
export function distributableForms(
  forms: readonly BForm[],
  mississippi?: MississippiInventory,
  entries: readonly FormEntry[] = [],
): BForm[] {
  const approved = approvedMississippi(mississippi, entries);
  const held = new Set<string>();
  for (const row of forms) {
    const source = URL.parse(row.source_url);
    if (!source || hostIsOrUnder(source.hostname.replace(/\.$/, ''), 'sos.mn.gov'))
      held.add(row.sha256);
  }
  return forms.filter((row) => !held.has(row.sha256) && approved(row));
}
