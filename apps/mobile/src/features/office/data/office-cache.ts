import type { OfficeSummary } from '@citizenrun/shared';
import { getListOfficesInfiniteQueryKey, getListOfficesQueryKey } from '@citizenrun/shared/api';
import type { QueryClient, QueryFilters } from '@tanstack/react-query';

export type OfficeViewerPatch = Partial<OfficeSummary['viewer']>;

// The office path the generated keys start with, and the marker the generated infinite keys put
// before it; read from the key functions, never written by hand.
const OFFICE_PATH = getListOfficesQueryKey()[0];
const INFINITE_MARKER = getListOfficesInfiniteQueryKey()[0];

function isOfficePath(value: unknown): boolean {
  return (
    typeof value === 'string' && (value === OFFICE_PATH || value.startsWith(`${OFFICE_PATH}/`))
  );
}

/** Every cached query whose key starts with the generated office path ('/v1/offices'): E-OFF-01 by id or slug, E-EXP-01 and its pages. */
export const OFFICE_CACHE_FILTERS: QueryFilters = {
  predicate: (query) => {
    const [first, second] = query.queryKey;
    return isOfficePath(first) || (first === INFINITE_MARKER && isOfficePath(second));
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An OfficeDetail or OfficeSummary of this id, with its viewer flags patched; else the same value. */
function patchOffice(value: unknown, officeId: string, patch: OfficeViewerPatch): unknown {
  if (!isRecord(value) || value.id !== officeId || !isRecord(value.viewer)) {
    return value;
  }
  return { ...value, viewer: { ...value.viewer, ...patch } };
}

/** A page of offices with its matching items patched; else the same value. */
function patchPage(value: unknown, officeId: string, patch: OfficeViewerPatch): unknown {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    return value;
  }
  const items: unknown[] = value.items;
  const patched = items.map((item) => patchOffice(item, officeId, patch));
  return patched.some((item, index) => item !== items[index])
    ? { ...value, items: patched }
    : value;
}

/** Sets the viewer flags of the office with this id wherever it sits in a cached value; returns the same reference when nothing matched. */
export function patchOfficeViewer(
  data: unknown,
  officeId: string,
  patch: OfficeViewerPatch,
): unknown {
  if (!isRecord(data)) {
    return data;
  }
  if (data.id === officeId && isRecord(data.viewer)) {
    return patchOffice(data, officeId, patch);
  }
  if (Array.isArray(data.items)) {
    return patchPage(data, officeId, patch);
  }
  if (Array.isArray(data.pages)) {
    const pages: unknown[] = data.pages;
    const patched = pages.map((page) => patchPage(page, officeId, patch));
    return patched.some((page, index) => page !== pages[index])
      ? { ...data, pages: patched }
      : data;
  }
  return data;
}

/** Writes `patch` into the viewer flags of the office with this id in every cached place the office appears. Not an optimistic toggle: no snapshot, no rollback. */
export function patchOfficeViewerEverywhere(
  client: QueryClient,
  officeId: string,
  patch: OfficeViewerPatch,
): void {
  for (const query of client.getQueryCache().getAll()) {
    const data: unknown = query.state.data;
    const patched = patchOfficeViewer(data, officeId, patch);
    if (patched !== data) {
      client.setQueryData(query.queryKey, patched);
    }
  }
}

/** A listed person of this id with the viewer's follow set; else the same value. */
function patchPerson(value: unknown, personId: string, following: boolean): unknown {
  if (
    !isRecord(value) ||
    value.id !== personId ||
    !isRecord(value.viewer) ||
    value.viewer.following === following
  ) {
    return value;
  }
  return { ...value, viewer: { ...value.viewer, following } };
}

/** A candidacy or an officeholder whose `person` is this person, patched; else the same value. */
function patchHolder(value: unknown, personId: string, following: boolean): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const person = patchPerson(value.person, personId, following);
  return person === value.person ? value : { ...value, person };
}

/** The list with every holder of this person patched; the same list when none matched. */
function patchHolders(list: unknown, personId: string, following: boolean): unknown {
  if (!Array.isArray(list)) {
    return list;
  }
  const items: unknown[] = list;
  const patched = items.map((item) => patchHolder(item, personId, following));
  return patched.some((item, index) => item !== items[index]) ? patched : list;
}

/** A page of candidacies (E-OFF-02) with this person's rows patched; else the same value. */
function patchHolderPage(value: unknown, personId: string, following: boolean): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const items = patchHolders(value.items, personId, following);
  return items === value.items ? value : { ...value, items };
}

/**
 * Sets the viewer's follow of this person wherever an office read lists them: an office's
 * candidates, officeholders and featured holder (E-OFF-01) and the candidacy pages (E-OFF-02).
 * Returns the same reference when nothing matched.
 */
export function patchOfficePersonFollowing(
  data: unknown,
  personId: string,
  following: boolean,
): unknown {
  if (!isRecord(data)) {
    return data;
  }
  if (Array.isArray(data.pages)) {
    const pages: unknown[] = data.pages;
    const patched = pages.map((page) => patchHolderPage(page, personId, following));
    return patched.some((page, index) => page !== pages[index])
      ? { ...data, pages: patched }
      : data;
  }
  if (Array.isArray(data.items)) {
    return patchHolderPage(data, personId, following);
  }
  if (!Array.isArray(data.candidates) && !Array.isArray(data.officeholders)) {
    return data;
  }
  const candidates = patchHolders(data.candidates, personId, following);
  const officeholders = patchHolders(data.officeholders, personId, following);
  const featured = patchPerson(data.featuredOfficeholder, personId, following);
  if (
    candidates === data.candidates &&
    officeholders === data.officeholders &&
    featured === data.featuredOfficeholder
  ) {
    return data;
  }
  return { ...data, candidates, officeholders, featuredOfficeholder: featured };
}
