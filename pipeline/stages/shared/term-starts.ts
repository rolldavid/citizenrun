// Resolves each office's cited term-start rule from its office reference row, federal
// constitutional rule, or state template entry. Shared between stage 9 and stage 10.
import type { BOffice } from '@citizenrun/shared';
import { CONGRESS_TERM_START } from '../federal.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import type { OfficeRefRow } from './office-ref.ts';

export type TermStartTemplate = {
  readonly state?: string;
  readonly government_types: readonly {
    readonly offices: readonly {
      readonly key: string;
      readonly term_start: { readonly value: TermStartRule } | null;
    }[];
  }[];
  readonly statewide: readonly {
    readonly key: string;
    readonly term_start: { readonly value: TermStartRule } | null;
  }[];
  readonly special_districts: readonly {
    readonly offices: readonly {
      readonly key: string;
      readonly term_start: { readonly value: TermStartRule } | null;
    }[];
  }[];
  readonly party_committee: {
    readonly offices: readonly {
      readonly key: string;
      readonly term_start: { readonly value: TermStartRule } | null;
    }[];
  };
  readonly legislature: readonly {
    readonly office_type: string;
    readonly term_start: { readonly value: TermStartRule } | null;
  }[];
};

/** N.C.G.S. §§ 153A-26, 161-2: county officers qualify on the first Monday in December. */
const NC_COUNTY_TERM_START: TermStartRule = {
  month: 12,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 0,
};

/** N.C.G.S. § 160A-68: municipal officers qualify not later than the first regular meeting in December. */
const NC_MUNICIPAL_TERM_START: TermStartRule = {
  kind: 'window',
  not_before: { kind: 'days_after_election', days: 0 },
  not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
};

/** N.C.G.S. § 115C-37(d): county boards of education qualify at a meeting in December. */
const NC_SCHOOL_TERM_START: TermStartRule = {
  kind: 'window',
  not_before: { kind: 'fixed', month: 12, day: 1, year_offset: 0 },
  not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
};

const NC_COUNTY_TERM_START_TYPES: ReadonlySet<string> = new Set([
  'county-commission',
  'sheriff',
  'county-row-other',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'county-coroner',
  'county-executive',
]);

const NC_MUNICIPAL_TERM_START_TYPES: ReadonlySet<string> = new Set([
  'city-council',
  'mayor',
  'city-officer',
]);

function ncStatutoryTermStart(
  office: Pick<BOffice, 'office_type_id'>,
  ref: OfficeRefRow | undefined,
): TermStartRule | null {
  if (
    ref?.jurisdiction_kind === 'county' ||
    NC_COUNTY_TERM_START_TYPES.has(office.office_type_id)
  ) {
    return NC_COUNTY_TERM_START;
  }
  if (office.office_type_id === 'school-board') {
    return NC_SCHOOL_TERM_START;
  }
  if (NC_MUNICIPAL_TERM_START_TYPES.has(office.office_type_id)) {
    return NC_MUNICIPAL_TERM_START;
  }
  return null;
}

/**
 * Resolves each office's cited term-start rule from its office reference row, federal
 * constitutional rule, or state template entry. Offices with no cited rule are omitted.
 */
export function resolveTermStarts(
  offices: readonly Pick<BOffice, 'slug' | 'office_type_id'>[],
  officeRefs: readonly OfficeRefRow[],
  template: TermStartTemplate | null,
): Map<string, TermStartRule> {
  const byTemplateKey = new Map<string, TermStartRule>();
  const byChamberType = new Map<string, TermStartRule>();
  if (template !== null) {
    const recordEntry = (key: string, rule: TermStartRule | null) => {
      if (rule !== null) byTemplateKey.set(key, rule);
    };
    for (const group of template.government_types) {
      for (const entry of group.offices) recordEntry(entry.key, entry.term_start?.value ?? null);
    }
    for (const entry of template.statewide) {
      recordEntry(entry.key, entry.term_start?.value ?? null);
    }
    for (const block of template.special_districts) {
      for (const entry of block.offices) recordEntry(entry.key, entry.term_start?.value ?? null);
    }
    for (const entry of template.party_committee.offices) {
      recordEntry(entry.key, entry.term_start?.value ?? null);
    }
    for (const chamber of template.legislature) {
      if (chamber.term_start !== null) {
        byChamberType.set(chamber.office_type, chamber.term_start.value);
      }
    }
  }

  const refBySlug = new Map<string, OfficeRefRow>();
  for (const ref of officeRefs) refBySlug.set(ref.slug, ref);

  const termStarts = new Map<string, TermStartRule>();
  for (const office of offices) {
    const ref = refBySlug.get(office.slug);
    if (ref?.term_start !== undefined && ref.term_start !== null) {
      termStarts.set(office.slug, ref.term_start);
      continue;
    }
    if (office.office_type_id === 'us-house' || office.office_type_id === 'us-senate') {
      termStarts.set(office.slug, CONGRESS_TERM_START.value);
      continue;
    }
    if (office.office_type_id === 'state-senate' || office.office_type_id === 'state-house') {
      const chamberRule = byChamberType.get(office.office_type_id);
      if (chamberRule !== undefined) termStarts.set(office.slug, chamberRule);
      continue;
    }
    if (ref?.template_key !== null && ref?.template_key !== undefined) {
      const entryRule = byTemplateKey.get(ref.template_key);
      if (entryRule !== undefined) {
        termStarts.set(office.slug, entryRule);
        continue;
      }
    }
    const isNc =
      template?.state === 'NC' || (template?.state === undefined && office.slug.startsWith('nc-'));
    if (isNc) {
      const fallback = ncStatutoryTermStart(office, ref);
      if (fallback !== null) termStarts.set(office.slug, fallback);
    }
  }
  return termStarts;
}
