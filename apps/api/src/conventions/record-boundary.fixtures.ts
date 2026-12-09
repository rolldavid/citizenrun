import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { buildOpenApiDocument } from '../openapi.ts';

// Helpers of the record boundary suites (TEST-records-no-ranking, TEST-records-surfaces): the keys a
// record value would travel under, the featured officeholder's fields a live body may change
// (12c 13.1), and a structural diff of two bodies.

/** The keys of a record value; no surface schema or body carries one (12c 13.2 item 4). */
export const RECORD_KEYS: readonly string[] = [
  'record',
  'recordPointer',
  'topics',
  'families',
  'moneyLine',
  'claimKey',
  'kSide',
  'mCounted',
  'category',
  'rollCallKey',
  'ownWords',
  'reply',
  'measure',
  'reportTargets',
  'underReview',
];

/**
 * The fields of an OfficeSummary that name its featured officeholder: the one thing a live body
 * changes on a card path (12c 13.1, L-office-summary step 8). The summary's holder party (D-944)
 * and the holder dates' field metadata follow the holder.
 */
export const FEATURED_KEYS: readonly string[] = [
  'featuredOfficeholder',
  'featuredHolderSince',
  'featuredHolderTermEnd',
  'featuredHolderParty',
];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a diff path ends in a field of the featured officeholder. */
export function isFeaturedPath(path: string): boolean {
  const parts = path.split('.');
  const last = parts.at(-1) ?? '';
  if (FEATURED_KEYS.includes(last)) {
    return true;
  }
  return parts.at(-2) === 'fieldMeta' && last.startsWith('featuredHolder');
}

/** The value with every featured-officeholder field of every office summary set to null. */
export function maskFeatured(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(maskFeatured);
  }
  if (!isObject(value)) {
    return value;
  }
  const summary = 'featuredOfficeholder' in value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      if (summary && FEATURED_KEYS.includes(key)) {
        return [key, null];
      }
      if (summary && key === 'fieldMeta' && isObject(child)) {
        return [
          key,
          Object.fromEntries(
            Object.entries(child).filter(([name]) => !name.startsWith('featuredHolder')),
          ),
        ];
      }
      return [key, maskFeatured(child)];
    }),
  );
}

/** The dotted paths where two JSON values differ. */
export function diffPaths(a: unknown, b: unknown, path = ''): string[] {
  if (Array.isArray(a) && Array.isArray(b)) {
    const length = Math.max(a.length, b.length);
    return Array.from({ length }, (_, index) =>
      diffPaths(a[index], b[index], `${path}.${String(index)}`),
    ).flat();
  }
  if (isObject(a) && isObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    return keys.flatMap((key) => diffPaths(a[key], b[key], `${path}.${key}`));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [path];
}

/** Every property name a schema of the document reaches, following $ref and combinators. */
export function propertyNames(schemas: Record<string, unknown>, schema: unknown): Set<string> {
  const names = new Set<string>();
  const seen = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isObject(node)) {
      return;
    }
    const ref = node['$ref'];
    if (typeof ref === 'string') {
      const name = ref.replace('#/components/schemas/', '');
      if (!seen.has(name)) {
        seen.add(name);
        walk(schemas[name]);
      }
      return;
    }
    const properties = node['properties'];
    if (isObject(properties)) {
      for (const [key, child] of Object.entries(properties)) {
        names.add(key);
        walk(child);
      }
    }
    for (const key of ['items', 'additionalProperties', 'anyOf', 'oneOf', 'allOf']) {
      walk(node[key]);
    }
  };
  walk(schema);
  return names;
}

/** The component schemas of the document the API serves. */
export function documentSchemas(): Record<string, unknown> {
  const components = buildOpenApiDocument()['components'];
  return isObject(components) && isObject(components['schemas']) ? components['schemas'] : {};
}

/** Every key anywhere inside a parsed body. */
export function bodyKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((child) => bodyKeys(child, keys));
  } else if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      keys.add(key);
      bodyKeys(child, keys);
    }
  }
  return keys;
}

/** The district of an office. */
export async function districtOf(db: Db, officeId: string): Promise<string> {
  const [row] = await db.execute<{ district_id: string }>(
    sql`select district_id from offices where id = ${officeId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('no such fixture office');
  }
  return row.district_id;
}
