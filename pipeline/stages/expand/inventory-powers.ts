// Step 3a. The inventory establishes seats, not duties. Only the reviewed statutory powers
// of the exact elected body replaced by these seats apply. No powers for placeholders,
// other roles added alongside a template or offices made from a unit placeholder.
import { BOfficePowerSchema } from '@citizenrun/shared';
import type { BOfficePower } from '@citizenrun/shared';
import { FRESHNESS_DAYS } from '../../lib/confidence.ts';
import { matchesSubDistrictKey } from '../../lib/district-keys.ts';
import { officeIdentity } from '../../lib/slug.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import type { InventoryRow } from '../contests/inventory.ts';
import { inventoryKey, labelKey } from '../contests/resolve.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { inventoryIdentity } from './inventory-offices.ts';
import type { InventoryOfficePlan, InventoryUnitOffice } from './inventory-offices.ts';
import type { ExpandUnit } from './units.ts';

// MIT Election Data and Science Lab via Harvard Dataverse, medsl-precinct-2024 and
// medsl-precinct-2022 in data/sources.yaml. Titles follow data/local-contests.yaml.
const EDITIONS = new Map([
  ['2024-11-05', 'https://doi.org/10.7910/DVN/NYTPDU'],
  ['2022-11-08', 'https://doi.org/10.7910/DVN/UYQIEP'],
]);

// Source credit in data/sources.yaml. ga-cic-code is the Code Revision Commission's
// release 86 via UniCourt and Public.Resource.Org. The Utah Legislature (ut-code) publishes both
// Utah Code sections. A contest date never substitutes for a statutory check.
const GA_CODE =
  'https://unicourt.github.io/cic-code-ga/transforms/ga/ocga/r86/gov.ga.ocga.title.36.html';
const REVIEWED = {
  GA: {
    kind: 'county',
    government: 'county',
    key: 'county-commission-placeholder',
    role: 'county-commission',
    title: '{jurisdiction} Governing Authority',
    seat: 'Commission',
    powers: new Map([
      [
        'property-tax-levy',
        { url: GA_CODE, citation: 'O.C.G.A. § 36-5-22.1(a)(2) (release 86, 2022)' },
      ],
      [
        'public-fund-investment',
        { url: GA_CODE, citation: 'O.C.G.A. § 36-80-3(a) (release 86, 2022)' },
      ],
    ]),
  },
  UT: {
    kind: 'school_district',
    government: 'school-district',
    key: 'local-board-of-education',
    role: 'school-board',
    title: '{jurisdiction} Board of Education',
    seat: 'School Board',
    powers: new Map([
      [
        'school-governance',
        {
          url: 'https://le.utah.gov/xcode/Title53G/Chapter7/C53G-7-S303_2025110620251206.html',
          citation: 'Utah Code 53G-7-303(2)(a)',
        },
      ],
      [
        'property-tax-levy',
        {
          url: 'https://le.utah.gov/xcode/Title53F/Chapter8/C53F-8-S302_2018050820180508.html',
          citation: 'Utah Code 53F-8-302(2)',
        },
      ],
    ]),
  },
} as const;

type Inputs = {
  state: string;
  now: Date;
  template: TemplateOutput;
  rows: readonly InventoryRow[];
  units: ReadonlyMap<string, ExpandUnit>;
  unitOffices: ReadonlyMap<string, readonly InventoryUnitOffice[]>;
  refBySlug: ReadonlyMap<string, OfficeRefRow>;
  plan: InventoryOfficePlan;
};

function reviewedBody(row: InventoryRow, unit: ExpandUnit): boolean {
  const name = unit.name.toUpperCase();
  const body = row.body_text;
  if (row.state === 'GA') {
    if (!name.endsWith(' COUNTY') || row.magnitudes.length !== 1) return false;
    return row.last_seen === '2024-11-05'
      ? body === name + ' COMMISSION'
      : /^(?:COUNTY COMMISSION(?:ER|ERS)?|COUNTY COMM|BOARD OF COMMISSIONERS|BD OF COMMISSIONERS)$/.test(
          body,
        );
  }
  // The Alpine transition has separate boards for the successor districts.
  if (
    !name.endsWith(' SCHOOL DISTRICT') ||
    name === 'ALPINE SCHOOL DISTRICT' ||
    unit.schoolLevel !== '03 - ELEMENTARY AND SECONDARY'
  )
    return false;
  const base = name.slice(0, -' SCHOOL DISTRICT'.length);
  return [
    'LOCAL SCHOOL BOARD DISTRICT',
    'SCHOOL BOARD DISTRICT',
    base + ' SCHOOL BOARD DISTRICT',
    base + ' LOCAL SCHOOL BOARD DISTRICT',
    base + ' COUNTY SCHOOL BOARD DISTRICT',
    base + ' SCHOOL BOARD',
    base + ' COUNTY SCHOOL BOARD',
    base + ' CITY SCHOOL BOARD',
    'SCHOOL BOARD ' + base,
  ].includes(body);
}

/** Carry exact quotes from the replaced entry, one proof per power. */
export function inventoryPowers(input: Inputs): BOfficePower[] {
  const { state, template, now, rows, plan } = input;
  if (
    (state !== 'GA' && state !== 'UT') ||
    template.state !== state ||
    template.template.state !== state
  )
    return [];
  const rule = REVIEWED[state];
  const groups = template.template.government_types;
  const i = groups.findIndex((g) => g.key === rule.government);
  const group = groups[i];
  if (!group?.elected.value || group.kind !== rule.kind) return [];
  const j = group.offices.findIndex((e) => e.key === rule.key);
  const entry = group.offices[j];
  const appliesPattern =
    entry?.applies_to === undefined || entry.applies_to === null
      ? null
      : state === 'UT' &&
          entry.applies_to.population_min === null &&
          entry.applies_to.population_max === null &&
          entry.applies_to.name_pattern !== null
        ? new RegExp(entry.applies_to.name_pattern, 'u')
        : 'disallowed';
  if (
    !entry?.placeholder ||
    entry.office_type !== rule.role ||
    entry.title !== rule.title ||
    appliesPattern === 'disallowed' ||
    group.offices.filter((e) => e.key === rule.key).length !== 1
  )
    return [];
  const proofs = entry.powers.flatMap((power, k) => {
    const reviewed = rule.powers.get(power.power);
    const mark =
      template.grounded[`government_types.${String(i)}.offices.${String(j)}.powers.${String(k)}`];
    if (
      !reviewed ||
      power.source_url !== reviewed.url ||
      power.citation !== reviewed.citation ||
      entry.powers.filter((p) => p.power === power.power).length !== 1 ||
      !mark?.grounded ||
      mark.reason !== 'grounded' ||
      !mark.text_sha256 ||
      !mark.checked_at
    )
      return [];
    const age = now.getTime() - Date.parse(mark.checked_at);
    if (!(age >= 0 && age <= FRESHNESS_DAYS * 86400000)) return [];
    return [
      {
        power_id: power.power,
        relevance: power.relevance,
        source_url: power.source_url,
        quote: power.quote,
        checked_at: mark.checked_at,
        confidence: 'medium',
      },
    ];
  });
  if (!proofs.length) return [];
  const replaced = new Set(plan.replacedPlaceholders);
  const assigned = new Map(plan.refs.map((r) => [r.identity, r]));
  // Withhold both seats if the catalogue uses aliases such as 001 and SEAT 1.
  const keys = new Map<string, number>();
  const numbered = rows.filter(
    (r) => r.office_type_id === rule.role && r.label !== null && /^(?:SEAT )?\d+$/.test(r.label),
  );
  const seatKey = (row: InventoryRow) =>
    row.jurisdiction_key + '|' + String(Number(row.label?.replace('SEAT ', '')));
  for (const r of numbered) keys.set(seatKey(r), (keys.get(seatKey(r)) ?? 0) + 1);
  const powers: BOfficePower[] = [];
  for (const row of numbered) {
    const { label, jurisdiction_key: key } = row;
    const unit = input.units.get(key);
    const contest = row.contests[0];
    if (
      !unit ||
      unit.key !== key ||
      unit.kind !== rule.kind ||
      unit.censusActive !== true ||
      (appliesPattern !== null && !appliesPattern.test(unit.name)) ||
      !/^census:\d{6}$/.test(key) ||
      row.state !== state ||
      !label ||
      !/^00[1-9]$/.test(label) ||
      keys.get(seatKey(row)) !== 1 ||
      row.key !== inventoryKey(state, key, rule.role, label) ||
      row.special_only ||
      row.magnitudes.some((n) => n !== 1) ||
      row.title !== `${unit.name} ${rule.seat}, ${label}` ||
      contest?.source !== 'medsl' ||
      contest.kind !== 'general' ||
      contest.election_date !== row.last_seen ||
      contest.source_url !== EDITIONS.get(row.last_seen) ||
      contest.district_text !== label ||
      contest.office_text !== row.body_text ||
      row.contests.slice(1).some((c) => c.election_date >= row.last_seen) ||
      !reviewedBody(row, unit)
    )
      continue;
    const matches = input.unitOffices.get(key)?.filter((o) => o.officeTypeId === rule.role);
    const old = matches?.[0];
    if (
      matches?.length !== 1 ||
      !old?.placeholder ||
      !old.fromPlaceholderEntry ||
      !replaced.has(old.slug)
    )
      continue;
    const previous = input.refBySlug.get(old.slug);
    const target = assigned.get(inventoryIdentity(row.key));
    if (
      previous?.template_key !== entry.key ||
      previous.identity !== officeIdentity(key, entry.key, unit.ownDistrictKey) ||
      previous.jurisdiction_key !== key ||
      previous.office_type_id !== rule.role ||
      previous.jurisdiction_kind !== unit.kind ||
      !target ||
      target.jurisdiction_key !== key ||
      target.office_type_id !== rule.role ||
      !matchesSubDistrictKey(target.district_key, key, labelKey(label))
    )
      continue;
    for (const proof of proofs)
      powers.push(
        BOfficePowerSchema.parse({
          source_key: target.slug + '|' + proof.power_id,
          office_key: target.slug,
          ...proof,
        }),
      );
  }
  return powers;
}
