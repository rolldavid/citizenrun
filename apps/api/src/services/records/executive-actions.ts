import type { Db, Tx } from '@citizenrun/db';
import {
  executiveOffice,
  officeExecutiveActions,
  personExecutiveActions,
} from '@citizenrun/db/records';
import type { ExecutiveActionListRow, ExecutiveActionsQuery } from '@citizenrun/db/records';
import {
  AGREEMENT_287G_MODELS,
  EXECUTIVE_ACTION_KINDS,
  EXECUTIVE_HOLDER_BASES,
} from '@citizenrun/shared';
import type {
  Agreement287gModel,
  ExecutiveActionKind,
  ExecutiveActionRow,
  ExecutiveHolderBasis,
  Page,
} from '@citizenrun/shared';
import { recordShownForScope } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { resolvePerson } from '../people/resolve-person.ts';

// A person's or an office's executive actions (E-REC-12, E-REC-13): facts with their source, newest
// first then by key, behind `records_on` and each action's scope rule. Nothing here counts, scores
// or summarises an act (D-943), and nothing is cached (INV-87): every request reads the rows.

/** The cursor of E-REC-12 and E-REC-13: the last row's date and key. */
const ExecutiveCursorSchema = z.strictObject({
  d: z.iso.date(),
  k: z.string().min(1).max(300),
});

type PageInput = { kind: ExecutiveActionKind | null; cursor: string | null; limit: number };

function isKind(value: string): value is ExecutiveActionKind {
  return (EXECUTIVE_ACTION_KINDS as readonly string[]).includes(value);
}

function isBasis(value: string): value is ExecutiveHolderBasis {
  return (EXECUTIVE_HOLDER_BASES as readonly string[]).includes(value);
}

function isModel(value: string): value is Agreement287gModel {
  return (AGREEMENT_287G_MODELS as readonly string[]).includes(value);
}

/** The row as served; a stored value outside the vocabularies (which the table's checks forbid) is null. */
function rowOf(row: ExecutiveActionListRow): ExecutiveActionRow | null {
  if (!isKind(row.kind)) {
    return null;
  }
  const basis = row.holderBasis !== null && isBasis(row.holderBasis) ? row.holderBasis : null;
  const person =
    row.personId !== null && row.personName !== null && basis !== null
      ? { id: row.personId, name: row.personName }
      : null;
  return {
    key: row.sourceKey,
    kind: row.kind,
    scope: row.scope,
    office: { id: row.officeId, title: row.officeTitle },
    person,
    holderBasis: person === null ? null : basis,
    holderConflict: row.holderConflict,
    date: row.actionDate,
    actionText: row.actionText,
    identifier: row.identifier,
    title: row.title,
    number: row.number,
    agreementModel:
      row.agreementModel !== null && isModel(row.agreementModel) ? row.agreementModel : null,
    measure: row.measure,
    links: row.links,
    checkedAt: row.checkedAt.toISOString(),
  };
}

/** The scopes whose record shows (`records_on` and the scope's `lists` on), sorted. */
function shownScopes(ctx: RecordContext): string[] {
  return [...ctx.scopeRules.keys()].filter((scope) => recordShownForScope(ctx, scope)).sort();
}

/** One page read with `read`: one row more than the page decides whether a next cursor is sent. */
async function pageOf(
  read: (q: ExecutiveActionsQuery) => Promise<ExecutiveActionListRow[]>,
  scopes: readonly string[],
  input: PageInput,
  after: z.infer<typeof ExecutiveCursorSchema> | null,
): Promise<Page<ExecutiveActionRow>> {
  const rows = await read({
    kinds: input.kind === null ? null : [input.kind],
    scopes,
    cursor: after === null ? null : { date: after.d, key: after.k },
    limit: input.limit + 1,
  });
  const shown = rows.slice(0, input.limit);
  const last = shown.at(-1);
  return {
    items: shown.flatMap((row) => {
      const item = rowOf(row);
      return item === null ? [] : [item];
    }),
    nextCursor:
      rows.length > input.limit && last !== undefined
        ? encodeCursor(ExecutiveCursorSchema, { d: last.actionDate, k: last.sourceKey })
        : null,
  };
}

function cursorOf(raw: string | null): z.infer<typeof ExecutiveCursorSchema> | null {
  return raw === null ? null : decodeCursor(ExecutiveCursorSchema, raw);
}

/**
 * E-REC-12: one page of the person's executive actions in every office they acted in, of the
 * scopes whose record shows, or `not_found` when `records_on` is off or the person does not
 * resolve (L-person-resolve: unknown and roster-only). Writes nothing.
 */
export async function listPersonExecutiveActions(
  tx: Db | Tx,
  ctx: RecordContext,
  input: PageInput & { personId: string },
): Promise<Page<ExecutiveActionRow> | 'not_found'> {
  const after = cursorOf(input.cursor);
  if (!ctx.switches.recordsOn) {
    return 'not_found';
  }
  const person = await resolvePerson(tx, input.personId);
  if (person === null) {
    return 'not_found';
  }
  return pageOf((q) => personExecutiveActions(tx, person.id, q), shownScopes(ctx), input, after);
}

/**
 * E-REC-13: one page of the office's executive actions, or `not_found` for an unknown or retired
 * office, while `records_on` is off, or when the office's scope has `lists` off. Writes nothing.
 */
export async function listOfficeExecutiveActions(
  tx: Db | Tx,
  ctx: RecordContext,
  input: PageInput & { officeId: string },
): Promise<Page<ExecutiveActionRow> | 'not_found'> {
  const after = cursorOf(input.cursor);
  if (!ctx.switches.recordsOn) {
    return 'not_found';
  }
  const office = await executiveOffice(tx, input.officeId);
  if (office === null || office.retired || !recordShownForScope(ctx, office.scope)) {
    return 'not_found';
  }
  return pageOf((q) => officeExecutiveActions(tx, office.id, q), shownScopes(ctx), input, after);
}
