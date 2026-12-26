import type { Db, Tx } from '@citizenrun/db';
import { stateLobbyingForEntity, stateLobbyingForPerson } from '@citizenrun/db/records';
import type { StateLobbyingRead } from '@citizenrun/db/records';
import type { CommitteeStateLobbying, RenderedLine, StateLobbyingLine } from '@citizenrun/shared';
import { lobbyingLinkOf } from '@citizenrun/shared/kinds';
import { line, lobbyingShown } from '@citizenrun/shared/record';
import type { FundingReadContext } from './rows.ts';

// The state lobbying lines of the money API (D-942): `PersonMoney.lobbying` (E-FND-01) and
// `CommitteeDetail.stateLobbying` (E-FND-03). Facts about the filing only: the reviewed employer's
// display name, never a filed spelling, a lobbyist or a firm (INV-75), and no vote (INV-77).
// One rule for all states: the rows show with their own switch (`lobbyingShown`) and a link a reader
// can read (`lobbyingLinkOf`), whether or not the state's campaign money is loaded.

const OFFICIAL_KINDS = ['official_employment', 'official_benefit'] as const;
const BENEFIT_KINDS = ['employment', 'entertainment', 'gift', 'travel', 'other'] as const;
const CROSS_CHECKS = ['agrees', 'conflict', 'single_source'] as const;

function oneOf<T extends string>(value: string | null, options: readonly T[]): value is T {
  return value !== null && (options as readonly string[]).includes(value);
}

/**
 * The rows, each with the address its link leads to: its own, or its state's page in place of a data
 * file (L-money-links). A row with neither is left out and logged with its key only.
 */
function withShownLink(
  ctx: FundingReadContext,
  rows: readonly StateLobbyingRead[],
): StateLobbyingRead[] {
  return rows.flatMap((row) => {
    const sourceUrl = lobbyingLinkOf(row.scope, row.sourceUrl);
    if (sourceUrl !== null) {
      return [{ ...row, sourceUrl }];
    }
    ctx.log.warn('funding.link_invalid', { key: row.key, parts: 'lobbying:source_url' });
    return [];
  });
}

/**
 * The row as a sentence about the official: an employment report, or the employer's spending
 * related to the official with its amount when the report gives one in cents (the filed text stays
 * in `amountText`). No lobbyist is named.
 */
export function lobbyingSentence(
  row: Pick<StateLobbyingRead, 'kind' | 'employerName' | 'year' | 'amountCents'>,
  personName: string,
): RenderedLine {
  const parties = { organization: row.employerName, person: personName, period: row.year };
  if (row.kind === 'official_employment') {
    return line('money.lobby_employment', parties);
  }
  return row.amountCents === null
    ? line('money.lobby_expense_no_amount', parties)
    : line('money.lobby_expense', { ...parties, amountCents: row.amountCents });
}

/** One stored official row as a `StateLobbyingLine`, or null when a stored value is outside the vocabulary. */
export function lobbyingLineOf(
  row: StateLobbyingRead,
  personName: string,
): StateLobbyingLine | null {
  if (!oneOf(row.kind, OFFICIAL_KINDS) || !oneOf(row.benefitKind, BENEFIT_KINDS)) {
    return null;
  }
  return {
    key: row.key,
    state: row.scope,
    kind: row.kind,
    year: row.year,
    employerName: row.employerName,
    roleText: row.roleText,
    benefitKind: row.benefitKind,
    amountCents: row.amountCents,
    amountText: row.amountText,
    sourceUrl: row.sourceUrl,
    checkedAt: row.checkedAt,
    line: lobbyingSentence(row, personName),
  };
}

/**
 * `PersonMoney.lobbying` for the answered scope, newest year first, then key; `[]` while the
 * lobbying switch is off. A state's rows stand in that state's answer. The rows of a state that is
 * none of the person's `scopes` (its campaign money is not loaded, or names nobody) stand in the
 * answer the section opens with, the first of `scopes`, so no stored row is without a place.
 */
export async function personLobbyingLines(
  tx: Db | Tx,
  ctx: FundingReadContext,
  person: { id: string; name: string },
  answer: { scope: string; scopes: readonly string[] },
): Promise<StateLobbyingLine[]> {
  if (!lobbyingShown(ctx)) {
    return [];
  }
  const opensWith = answer.scopes[0] === answer.scope;
  const rows = (await stateLobbyingForPerson(tx, person.id)).filter(
    (row) => row.scope === answer.scope || (opensWith && !answer.scopes.includes(row.scope)),
  );
  return withShownLink(ctx, rows).flatMap((row) => {
    const shown = lobbyingLineOf(row, person.name);
    return shown === null ? [] : [shown];
  });
}

/**
 * `CommitteeDetail.stateLobbying`: the employer years linked by review to the committee's entity,
 * newest year first, then scope; `[]` when none, and while the lobbying switch is off.
 */
export async function committeeStateLobbying(
  tx: Db | Tx,
  ctx: FundingReadContext,
  entityId: string,
): Promise<CommitteeStateLobbying[]> {
  if (!lobbyingShown(ctx)) {
    return [];
  }
  const rows = await stateLobbyingForEntity(tx, entityId);
  return withShownLink(ctx, rows).flatMap((row): CommitteeStateLobbying[] =>
    row.kind === 'employer_year' && oneOf(row.crossCheck, CROSS_CHECKS)
      ? [
          {
            scope: row.scope,
            year: row.year,
            employerName: row.employerName,
            compensationCents: row.compensationCents,
            expensesCents: row.expensesCents,
            crossCheck: row.crossCheck,
            crossCheckCents: row.crossCheckCents,
            sourceUrl: row.sourceUrl,
            checkedAt: row.checkedAt,
          },
        ]
      : [],
  );
}
