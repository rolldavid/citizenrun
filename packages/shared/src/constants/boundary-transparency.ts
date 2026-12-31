// District boundary-kind transparency: tells a reader what kind of border a district has
// (legal border, county tax map, fire department response area, or whole town/county by law)
// and plainly discloses when we have no border yet (`may serve your address`, never `your district`).
import { z } from 'zod';
import type { TFunction } from '../i18n/index.ts';

export const DISTRICT_BOUNDARY_KINDS = [
  'legal_border',
  'tax_map',
  'service_area',
  'coterminous',
  'none',
] as const;

export type DistrictBoundaryKind = (typeof DISTRICT_BOUNDARY_KINDS)[number];
export const DistrictBoundaryKindSchema = z.enum(DISTRICT_BOUNDARY_KINDS);

export type BoundaryTransparencyInput = {
  readonly geometryQuality: 'exact' | 'parent_fallback' | 'county_approx';
  readonly boundaryKind?: Exclude<DistrictBoundaryKind, 'none'> | null;
  readonly mapYear?: string | null;
  readonly coterminousScope?: 'town' | 'county' | null;
  readonly countyName?: string | null;
};

export type BoundaryTransparencyNotice = {
  readonly kind: DistrictBoundaryKind;
  /** True when the district has no exact boundary and must be listed under "May serve your address". */
  readonly mayServeOnly: boolean;
  /** Heading label ("May serve your address" when no line exists; null for exact lines). */
  readonly sectionHeading: string | null;
  /** Plain-English reader sentence explaining the border or the missing line. */
  readonly sentence: string;
};

function isOlderMapYear(mapYear: string | null | undefined): boolean {
  if (!mapYear) return false;
  const yearMatch = /\b(20\d{2})\b/u.exec(mapYear);
  if (yearMatch?.[1] === undefined) return false;
  return Number(yearMatch[1]) <= 2023;
}

/**
 * Produces the plain-English boundary transparency notice for a district (never claiming
 * "your district" when no boundary line is on file).
 */
export function describeDistrictBoundary(
  input: BoundaryTransparencyInput,
): BoundaryTransparencyNotice {
  if (input.geometryQuality !== 'exact') {
    const county = input.countyName?.trim();
    const sentence = county
      ? `This district covers parts of ${county}. We do not know yet if your address lies in it. Your property tax bill usually names the districts that tax you.`
      : 'We do not know yet if your address lies in this district. Your property tax bill usually names the districts that tax you.';
    return {
      kind: 'none',
      mayServeOnly: true,
      sectionHeading: 'May serve your address',
      sentence,
    };
  }

  const kind = input.boundaryKind ?? 'legal_border';
  const year = input.mapYear?.trim() || null;

  if (kind === 'tax_map') {
    if (year !== null && isOlderMapYear(year)) {
      return {
        kind,
        mayServeOnly: false,
        sectionHeading: null,
        sentence: `Map of ${year}, the border may have moved since.`,
      };
    }
    return {
      kind,
      mayServeOnly: false,
      sectionHeading: null,
      sentence:
        year !== null
          ? `Border from the county tax map, ${year}.`
          : 'Border from the county tax map.',
    };
  }

  if (kind === 'service_area') {
    return {
      kind,
      mayServeOnly: false,
      sectionHeading: null,
      sentence: 'Area where this fire department answers, the tax border can differ.',
    };
  }

  if (kind === 'coterminous') {
    return {
      kind,
      mayServeOnly: false,
      sectionHeading: null,
      sentence:
        input.coterminousScope === 'county'
          ? 'This district covers the whole county.'
          : 'This district covers the whole town.',
    };
  }

  return {
    kind: 'legal_border',
    mayServeOnly: false,
    sectionHeading: null,
    sentence: year !== null ? `Border from the state map, ${year}.` : 'Legal district border.',
  };
}

/** Translated variant of `describeDistrictBoundary` backed by the `office:boundary` catalog. */
export function presentDistrictBoundaryNotice(
  input: BoundaryTransparencyInput,
  t: TFunction,
): BoundaryTransparencyNotice {
  if (input.geometryQuality !== 'exact') {
    const county = input.countyName?.trim();
    return {
      kind: 'none',
      mayServeOnly: true,
      sectionHeading: t('office:boundary.mayServeHeading'),
      sentence: county
        ? t('office:boundary.noLineCounty', { county })
        : t('office:boundary.noLineGeneric'),
    };
  }

  const kind = input.boundaryKind ?? 'legal_border';
  const year = input.mapYear?.trim() || null;

  if (kind === 'tax_map') {
    if (year !== null && isOlderMapYear(year)) {
      return {
        kind,
        mayServeOnly: false,
        sectionHeading: null,
        sentence: t('office:boundary.taxMapOlder', { year }),
      };
    }
    return {
      kind,
      mayServeOnly: false,
      sectionHeading: null,
      sentence:
        year !== null ? t('office:boundary.taxMapYear', { year }) : t('office:boundary.taxMap'),
    };
  }

  if (kind === 'service_area') {
    return {
      kind,
      mayServeOnly: false,
      sectionHeading: null,
      sentence: t('office:boundary.serviceArea'),
    };
  }

  if (kind === 'coterminous') {
    return {
      kind,
      mayServeOnly: false,
      sectionHeading: null,
      sentence:
        input.coterminousScope === 'county'
          ? t('office:boundary.coterminousCounty')
          : t('office:boundary.coterminousTown'),
    };
  }

  return {
    kind: 'legal_border',
    mayServeOnly: false,
    sectionHeading: null,
    sentence:
      year !== null
        ? t('office:boundary.legalBorderYear', { year })
        : t('office:boundary.legalBorder'),
  };
}
