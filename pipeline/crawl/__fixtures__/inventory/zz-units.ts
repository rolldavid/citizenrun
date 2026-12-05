// Made-up stage 1 jurisdiction rows for the inventory's tests: every name starts with "Fixture" and
// every site is on example.gov.
import type { BJurisdiction } from '@citizenrun/shared';

/** A stage 1 unit row; `website` null unless given. */
export function fixtureUnit(
  overrides: Partial<BJurisdiction> & { source_key: string },
): BJurisdiction {
  return {
    kind: 'county',
    name: 'Fixture County',
    state: 'NC',
    census_id: null,
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
    ...overrides,
  };
}
