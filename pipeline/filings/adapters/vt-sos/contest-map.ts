import type { AllowedFilingRow } from '@citizenrun/shared';
import { VT_LOWER, VT_UPPER, toGeoid } from '../../../sources/openstates-districts/vt.ts';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

// The listing abbreviates county names. The write-in tabs spell them out
// and alternate between spaces and hyphens. Preserve county order.
const COUNTY_CODES = new Map(
  Object.entries({
    ADD: 'Addison',
    BEN: 'Bennington',
    CAL: 'Caledonia',
    CHI: 'Chittenden',
    ESX: 'Essex',
    FRA: 'Franklin',
    GI: 'Grand Isle',
    LAM: 'Lamoille',
    ORA: 'Orange',
    ORL: 'Orleans',
    RUT: 'Rutland',
    WAS: 'Washington',
    WDH: 'Windham',
    WDR: 'Windsor',
  }),
);
const CHITTENDEN = new Map([
  ['CHI CT 1', 'Chittenden Central'],
  ['CHI N 1', 'Chittenden North'],
  ['CHI SE 1', 'Chittenden Southeast'],
]);

function comparable(label: string): string {
  return label
    .toUpperCase()
    .replace(/[-\s]+/gu, ' ')
    .trim();
}

export function legislativeKey(chamber: 'upper' | 'lower', district: string): string | null {
  const text = comparable(district);
  const upper = chamber === 'upper';
  const words = text.split(' ');
  let expanded = words.map((word) => COUNTY_CODES.get(word) ?? word).join(' ');
  if (upper) {
    // The regular Senate codes all end in 1, including multi-member districts.
    expanded =
      CHITTENDEN.get(text) ??
      (/^[A-Z]+ 1$/u.test(text) ? (COUNTY_CODES.get(words[0] ?? '') ?? text) : text);
  }
  const table = upper ? VT_UPPER : VT_LOWER;
  const label = Object.keys(table).find((name) => comparable(name) === comparable(expanded));
  const geoid = label === undefined ? null : toGeoid(chamber, label);
  return geoid === null ? null : 'tiger:' + (upper ? 'sldu:' : 'sldl:') + geoid;
}

type Rule = {
  pattern: RegExp;
  type: string;
  scope: 'state' | 'county' | 'municipality' | 'upper' | 'lower' | 'congress';
  title?: string;
};

const RULES: readonly Rule[] = [
  { pattern: /^(?:u\.s\. )?representative to congress$/u, type: 'us-house', scope: 'congress' },
  { pattern: /^governor$/u, type: 'governor', scope: 'state' },
  {
    pattern: /^lieutenant governor$/u,
    type: 'statewide-executive-other',
    scope: 'state',
    title: 'Lieutenant Governor of Vermont',
  },
  { pattern: /^state treasurer$/u, type: 'state-treasurer', scope: 'state' },
  { pattern: /^secretary of state$/u, type: 'secretary-of-state', scope: 'state' },
  {
    pattern: /^auditor of accounts$/u,
    type: 'statewide-executive-other',
    scope: 'state',
    title: 'Auditor of Accounts of Vermont',
  },
  { pattern: /^attorney general$/u, type: 'attorney-general', scope: 'state' },
  { pattern: /^state (?:senator|senate)$/u, type: 'state-senate', scope: 'upper' },
  { pattern: /^state representative$/u, type: 'state-house', scope: 'lower' },
  { pattern: /^probate judge$/u, type: 'trial-judge', scope: 'county', title: 'Probate Judge' },
  { pattern: /^assistant judge$/u, type: 'trial-judge', scope: 'county', title: 'Assistant Judge' },
  { pattern: /^state['’]s attorney$/u, type: 'district-attorney', scope: 'county' },
  { pattern: /^sheriff$/u, type: 'sheriff', scope: 'county' },
  { pattern: /^high bailiff$/u, type: 'county-row-other', scope: 'county', title: 'High Bailiff' },
  { pattern: /^justice of the peace$/u, type: 'trial-judge', scope: 'municipality' },
];

function place(name: string): string {
  return normaliseOfficeText(name).replace(/^st\. /u, 'saint ');
}

export function resolveOffice(row: AllowedFilingRow, ctx: ParseContext): string | null {
  const district = row.district_text ?? '';
  const suffix = ', ' + district;
  const contest = normaliseOfficeText(
    district && row.office_text.endsWith(suffix)
      ? row.office_text.slice(0, -suffix.length)
      : row.office_text,
  );
  const rule = RULES.find((r) => r.pattern.test(contest));
  if (!rule) return null;
  let matches: ContestOffice[];
  if (rule.scope === 'county' || rule.scope === 'municipality') {
    const county = rule.scope === 'county';
    const label = place(district);
    const units = ctx.jurisdictions.filter((unit) => {
      const name = place(unit.name);
      if (county) return unit.kind === 'county' && name === label + ' county';
      if (unit.kind !== 'township' && unit.kind !== 'city') return false;
      return (
        / (?:town|city)$/u.test(name) &&
        (name === label || name.replace(/ (?:town|city)$/u, '') === label)
      );
    });
    const [unit] = units;
    if (!unit || units.length !== 1) return null;
    const title = county
      ? rule.title
        ? unit.name + ' ' + rule.title
        : null
      : 'Justice of the peace, ' + unit.name;
    matches = ctx.offices.filter(
      (o) =>
        o.officeTypeId === rule.type &&
        o.jurisdictionKey === unit.key &&
        (title === null || o.title === title),
    );
  } else {
    const key =
      rule.scope === 'state'
        ? 'tiger:state:50'
        : rule.scope === 'congress'
          ? 'tiger:cd:5000'
          : legislativeKey(rule.scope, district);
    matches = ctx.offices.filter(
      (o) =>
        o.officeTypeId === rule.type &&
        o.jurisdictionKey === 'state:VT' &&
        o.districtKey === key &&
        (!rule.title || o.title === rule.title),
    );
  }
  return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
}
