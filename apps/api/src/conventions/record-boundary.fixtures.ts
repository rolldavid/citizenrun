import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { buildOpenApiDocument } from '../openapi.ts';

// Helpers of the record boundary suites (TEST-records-no-ranking, TEST-records-surfaces): the keys a
// record value would travel under, the featured officeholder's fields a live body may change
// (12c 13.1), the win line's money and record items (D-948), and a structural diff of two bodies.

/** The keys of a record value; no surface schema or body carries one outside the win line (12c 13.2 item 4). */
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

/** The person a run-against item of the feed names beside its office: the same officeholder (L-22). */
const FEATURED_PERSON_KEY = 'featuredPerson';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a diff path ends in a field of the featured officeholder. */
export function isFeaturedPath(path: string): boolean {
  const parts = path.split('.');
  const last = parts.at(-1) ?? '';
  if (FEATURED_KEYS.includes(last) || last === FEATURED_PERSON_KEY) {
    return true;
  }
  return parts.at(-2) === 'fieldMeta' && last.startsWith('featuredHolder');
}

/**
 * The value with every featured-officeholder field of every office summary, and the person of every
 * run-against item, set to null.
 */
export function maskFeatured(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(maskFeatured);
  }
  if (!isObject(value)) {
    return value;
  }
  const summary = 'featuredOfficeholder' in value;
  const runAgainst = value['type'] === 'run_against';
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      if ((summary && FEATURED_KEYS.includes(key)) || (runAgainst && key === FEATURED_PERSON_KEY)) {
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

/** The office of every run-against item in a parsed body, with the person its card names, or null. */
export function runAgainstPersonsOf(value: unknown): Map<unknown, unknown> {
  const items = isObject(value) && Array.isArray(value['items']) ? value['items'] : [];
  return new Map(
    items.flatMap((item): Array<[unknown, unknown]> => {
      if (!isObject(item) || item['type'] !== 'run_against' || !isObject(item['office'])) {
        return [];
      }
      const person = item[FEATURED_PERSON_KEY];
      return [[item['office']['id'], isObject(person) ? person['id'] : null]];
    }),
  );
}

/** The component of the win line, the one place 12c 3.7 lets an office summary carry money and record values (D-948). */
export const WIN_LINE_SCHEMA = 'OfficeWinLine';

/** The component of what a share is about, the one place a person's post may carry a vote or an amount (D-1160). */
export const SHARED_THING_SCHEMA = 'SharedThing';

/** The win line's items that carry money and record values (D-948, 12c 13.2 item 3). */
const WIN_LINE_ITEMS: readonly string[] = ['money', 'record'];

/** Every win line inside a parsed body, with the id of the summary that holds it. */
export function winLinesOf(value: unknown): Array<{ officeId: unknown; winLine: WinLineBody }> {
  const found: Array<{ officeId: unknown; winLine: WinLineBody }> = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isObject(node)) {
      return;
    }
    const line = node['winLine'];
    if (isObject(line)) {
      found.push({ officeId: node['id'], winLine: line });
    }
    Object.values(node).forEach(walk);
  };
  walk(value);
  return found;
}

/** A win line as a body carries it, read loosely. */
export type WinLineBody = {
  money?: { personId?: unknown; proof?: { checkedAt?: unknown } } | null;
  record?: {
    personId?: unknown;
    latest?: { itemUrl?: unknown } | null;
    proof?: { sourceUrl?: unknown; checkedAt?: unknown };
  } | null;
  notKnown?: unknown[];
};

/**
 * The value with every win line's money and record items taken out, and their `notKnown` entries:
 * the differences D-948 allows on a card path (12c 13.2 item 3).
 */
export function withoutWinLineItems(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutWinLineItems);
  }
  if (!isObject(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      if (key === 'winLine' && isObject(child)) {
        const kept = Object.entries(child).filter(([part]) => !WIN_LINE_ITEMS.includes(part));
        return [
          key,
          Object.fromEntries(
            kept.map(([part, item]) =>
              part === 'notKnown' && Array.isArray(item)
                ? [part, item.filter((entry) => !WIN_LINE_ITEMS.includes(String(entry)))]
                : [part, withoutWinLineItems(item)],
            ),
          ),
        ];
      }
      return [key, withoutWinLineItems(child)];
    }),
  );
}

/** Whether a diff path lies in a win line's money or record item, or its `notKnown` list. */
export function isWinLineItemPath(path: string): boolean {
  const parts = path.split('.');
  const at = parts.indexOf('winLine');
  return at >= 0 && ['money', 'record', 'notKnown'].includes(parts[at + 1] ?? '');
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

/**
 * Every property name a schema of the document reaches, following $ref and combinators, and never
 * entering a component named in `exclude`.
 */
export function propertyNames(
  schemas: Record<string, unknown>,
  schema: unknown,
  exclude: ReadonlySet<string> = new Set(),
): Set<string> {
  return walkSchema(schemas, schema, exclude).names;
}

/** Every component a schema of the document reaches through $ref. */
export function referencedSchemas(schemas: Record<string, unknown>, schema: unknown): Set<string> {
  return walkSchema(schemas, schema, new Set()).seen;
}

function walkSchema(
  schemas: Record<string, unknown>,
  schema: unknown,
  exclude: ReadonlySet<string>,
): { names: Set<string>; seen: Set<string> } {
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
      if (!seen.has(name) && !exclude.has(name)) {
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
  return { names, seen };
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
