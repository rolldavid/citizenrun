// Each charter has its own template keys for citation and election lookup.
// Keep the registered identities of the same office and electoral geography.
// The obsolete default wards and Hilliard's internal presidency have no successor.
import type { OfficeEntry } from '../../templates/schema.ts';
import type { ExpandUnit } from './units.ts';

type Choice = { readonly entry: OfficeEntry; readonly path: string };
const HILLIARD = new Map([['hilliard-council-at-large', 'city-council-at-large']]);
const REYNOLDSBURG = new Map([
  ['reynoldsburg-council-at-large', 'city-council-at-large'],
  ['reynoldsburg-council-ward', 'city-council-7-wards'],
  ['reynoldsburg-council-president', 'city-council-president'],
]);

function reviewedKeys(unitKey: string, districtKey: string) {
  return unitKey === 'census:209051' && districtKey === 'tiger:place:3935476'
    ? HILLIARD
    : unitKey === 'census:172406' && districtKey === 'tiger:place:3966390'
      ? REYNOLDSBURG
      : null;
}

export function ohioCouncilIdentityKey(
  unitKey: string,
  districtKey: string,
  entryKey: string,
): string {
  return reviewedKeys(unitKey, districtKey)?.get(entryKey) ?? entryKey;
}

export function ohioCouncilChoices(
  unit: ExpandUnit,
  choices: readonly Choice[],
): readonly Choice[] {
  const local = choices.filter(
    ({ entry }) => HILLIARD.has(entry.key) || REYNOLDSBURG.has(entry.key),
  );
  // An older template without the charter entries remains usable.
  if (local.length === 0) return choices;
  const aliases = reviewedKeys(unit.key, unit.ownDistrictKey);
  const complete =
    aliases !== null &&
    aliases.size === local.length &&
    local.every(({ entry }) => aliases.has(entry.key));
  const selected: Choice[] = [];
  for (const choice of choices) {
    const { key } = choice.entry;
    if (HILLIARD.has(key) || REYNOLDSBURG.has(key)) {
      if (complete) selected.push(choice);
      continue;
    }
    if (complete && /^city-council-(?:at-large|president|\d+-wards)$/.test(key)) continue;
    selected.push(choice);
  }
  return selected;
}
