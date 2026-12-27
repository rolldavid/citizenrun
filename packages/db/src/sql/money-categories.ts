import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// The donor category reads (T-donor_categories, T-money_category_breakdowns; D-946): one person's
// periods or one committee at a time, never a list, and the published scheme. Each function is one
// statement and names the index it uses. Nothing here writes, sorts or filters by these values.

/** One stored line of a breakdown, joined to its scheme row; name, kind and sort are null for a code the scheme lacks. */
export type CategoryBreakdownLine = {
  code: string;
  cents: number;
  name: string | null;
  kind: string | null;
  sort: number | null;
};

/** A money_category_breakdowns row as the funding services and the win path read it. */
export type CategoryBreakdownRead = {
  key: string;
  scope: string;
  cycle: number;
  subjectKind: string;
  givers: string;
  withheld: string | null;
  baseCents: number | null;
  /** In the stored order, which is donor_categories.sort order (F5). */
  lines: CategoryBreakdownLine[];
  smallerCents: number | null;
  smallerIncludesNotClassified: boolean;
  notClassifiedCents: number | null;
  agreement: string;
  secondSourceCents: number | null;
  schemeVersion: string;
  sourceUrl: string;
  checkedAt: string;
};

/** One category of the published scheme. */
export type DonorCategoryRead = {
  code: string;
  kind: string;
  name: string;
  sort: number;
  basisSource: string;
  basisCode: string;
  basisUrl: string;
  schemeVersion: string;
};

/** One scope's `money_scopes.category_split`, as stored (12a section 4). */
export type CategorySplitRead = { scope: string; split: unknown };

type CategoryBreakdownDbRow = Omit<
  CategoryBreakdownRead,
  'baseCents' | 'smallerCents' | 'notClassifiedCents' | 'secondSourceCents' | 'lines'
> & {
  baseCents: number | string | null;
  smallerCents: number | string | null;
  notClassifiedCents: number | string | null;
  secondSourceCents: number | string | null;
  lines: unknown;
};

const BREAKDOWN_COLUMNS = sql`b.source_key as key, b.scope, b.cycle, b.subject_kind as "subjectKind",
  b.givers, b.withheld, b.base_cents::float8 as "baseCents",
  coalesce((select jsonb_agg(jsonb_build_object('code', l.v->>'code', 'cents', l.v->'cents',
                                                'name', c.name, 'kind', c.kind, 'sort', c.sort)
                             order by l.ord)
            from jsonb_array_elements(b.lines) with ordinality as l(v, ord)
            left join donor_categories c on c.code = l.v->>'code'), '[]'::jsonb) as lines,
  b.smaller_cents::float8 as "smallerCents",
  b.smaller_includes_not_classified as "smallerIncludesNotClassified",
  b.not_classified_cents::float8 as "notClassifiedCents", b.agreement,
  b.second_source_cents::float8 as "secondSourceCents", b.scheme_version as "schemeVersion",
  b.source_url as "sourceUrl",
  to_char(b.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "checkedAt"`;

function num(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function linesOf(stored: unknown): CategoryBreakdownLine[] {
  if (!Array.isArray(stored)) {
    return [];
  }
  return (stored as unknown[]).flatMap((entry): CategoryBreakdownLine[] => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const line = entry as Record<string, unknown>;
    const code = str(line['code']);
    const cents = line['cents'];
    if (code === null || typeof cents !== 'number') {
      return [];
    }
    const sort = line['sort'];
    return [
      {
        code,
        cents,
        name: str(line['name']),
        kind: str(line['kind']),
        sort: typeof sort === 'number' ? sort : null,
      },
    ];
  });
}

function breakdownOf(row: CategoryBreakdownDbRow): CategoryBreakdownRead {
  return {
    ...row,
    baseCents: num(row.baseCents),
    lines: linesOf(row.lines),
    smallerCents: num(row.smallerCents),
    notClassifiedCents: num(row.notClassifiedCents),
    secondSourceCents: num(row.secondSourceCents),
  };
}

/** A person's breakdowns in one scope, individuals first within each requested period. */
export async function categoryBreakdownsFor(
  db: Db | Tx,
  input: { personId: string; scope: string } & ({ cycle: number } | { cycles: readonly number[] }),
): Promise<CategoryBreakdownRead[]> {
  const cycles = 'cycles' in input ? input.cycles : [input.cycle];
  if (cycles.length === 0) {
    return [];
  }
  // index: money_category_breakdowns_person; donor_categories_pkey
  const rows = await db.execute<CategoryBreakdownDbRow>(
    sql`select ${BREAKDOWN_COLUMNS}
        from money_category_breakdowns b
        where b.person_id = ${input.personId}::uuid and b.scope = ${input.scope}
          and b.cycle = any(${sql.param([...cycles])}::int[])
        order by b.cycle desc, b.givers desc, b.source_key`,
    'objects',
  );
  return rows.map(breakdownOf);
}

/**
 * A committee's breakdowns in every scope and period: newest period first, then scope, individuals
 * first. Never of a period in which it is a person's own campaign committee: the person's page gives
 * all their campaign committees together, and that sum less this one would be what another committee
 * of theirs received, maybe from a few people (INV-75).
 */
export async function categoryBreakdownsForEntity(
  db: Db | Tx,
  entityId: string,
): Promise<CategoryBreakdownRead[]> {
  // index: money_category_breakdowns_entity; donor_categories_pkey; donor_entities_pkey;
  // finance_filer_links_committee
  const rows = await db.execute<CategoryBreakdownDbRow>(
    sql`select ${BREAKDOWN_COLUMNS}
        from money_category_breakdowns b
        where b.entity_id = ${entityId}::uuid
          and not exists (select 1 from donor_entities e
                          join finance_filer_links l
                            on l.fec_committee_id = e.fec_committee_id and l.cycle = b.cycle
                          where e.id = b.entity_id and l.link_kind = 'campaign')
        order by b.cycle desc, b.scope, b.givers desc, b.source_key`,
    'objects',
  );
  return rows.map(breakdownOf);
}

/**
 * The people whose own campaign committee this one is in a period whose breakdowns are left out for
 * it. A link under a hold or an override in force says nothing of a person.
 */
export async function campaignPeopleOfEntity(db: Db | Tx, entityId: string): Promise<string[]> {
  // index: money_category_breakdowns_entity; donor_entities_pkey; finance_filer_links_committee;
  // record_holds_one_target; record_overrides_one_target
  const rows = await db.execute<{ personId: string }>(
    sql`select distinct l.person_id as "personId"
        from donor_entities e
        join finance_filer_links l
          on l.fec_committee_id = e.fec_committee_id and l.link_kind = 'campaign'
        where e.id = ${entityId}::uuid
          and exists (select 1 from money_category_breakdowns b
                      where b.entity_id = e.id and b.cycle = l.cycle)
          and not exists (select 1 from record_holds h
                          where h.status = 'active' and h.target_type = 'finance_link'
                            and h.target_key = l.source_key)
          and not exists (select 1 from record_overrides o
                          where o.status = 'active' and o.target_type = 'finance_link'
                            and o.target_key = l.source_key)`,
    'objects',
  );
  return rows.map((row) => row.personId);
}

/** The published donor scheme, in sort order. */
export async function donorCategoryScheme(db: Db | Tx): Promise<DonorCategoryRead[]> {
  // index: donor_categories_sort_key
  return db.execute<DonorCategoryRead>(
    sql`select code, kind, name, sort, basis_source as "basisSource", basis_code as "basisCode",
               basis_url as "basisUrl", scheme_version as "schemeVersion"
        from donor_categories
        order by sort`,
    'objects',
  );
}

/** Every scope's stored category split, federal first, then the states in code order; scopes with none are left out. */
export async function categorySplits(db: Db | Tx): Promise<CategorySplitRead[]> {
  // index: money_scopes_scope_key
  return db.execute<CategorySplitRead>(
    sql`select scope, category_split as split
        from money_scopes
        where category_split is not null
        order by scope <> 'federal', scope`,
    'objects',
  );
}
