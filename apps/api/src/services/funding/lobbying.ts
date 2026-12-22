import type { Db, Tx } from '@citizenrun/db';
import { stateLobbyingForEntity, stateLobbyingForPerson } from '@citizenrun/db/records';
import type { StateLobbyingRead } from '@citizenrun/db/records';
import { SOURCE_URL_MAX, parseSafeUrl } from '@citizenrun/shared';
import type { CommitteeStateLobbying, RenderedLine, StateLobbyingLine } from '@citizenrun/shared';
import { hostMatchesPattern } from '@citizenrun/shared/kinds';
import { fundingShown, line } from '@citizenrun/shared/record';
import type { FundingReadContext } from './rows.ts';

// The state lobbying lines of the money API (D-942): `PersonMoney.lobbying` (E-FND-01) and
// `CommitteeDetail.stateLobbying` (E-FND-03). Facts about the filing only: the reviewed employer's
// display name, never a filed spelling, a lobbyist or a firm (INV-75), and no vote (INV-77).

const FEDERAL = 'federal';
const OFFICIAL_KINDS = ['official_employment', 'official_benefit'] as const;
const BENEFIT_KINDS = ['employment', 'entertainment', 'gift', 'travel', 'other'] as const;
const CROSS_CHECKS = ['agrees', 'conflict', 'single_source'] as const;

function oneOf<T extends string>(value: string | null, options: readonly T[]): value is T {
  return value !== null && (options as readonly string[]).includes(value);
}

/**
 * True when the row's stored link may be sent as a state link is (L-money-links): a safe `https:`
 * URL whose host matches the scope's `money_scopes.official_hosts`; no official hosts, no link.
 */
export function lobbyingLinkShown(row: Pick<StateLobbyingRead, 'sourceUrl' | 'officialHosts'>) {
  if (row.officialHosts === null || row.officialHosts.length === 0) {
    return false;
  }
  const safe = parseSafeUrl(row.sourceUrl, SOURCE_URL_MAX);
  if (safe === null) {
    return false;
  }
  // parseSafeUrl gives `https://<lower-case host><:port?><rest>`; a pattern read, never URL (L-links).
  const authority = /^https:\/\/([^/?#]*)/.exec(safe.url)?.[1] ?? '';
  const host = authority.replace(/:\d+$/, '');
  return row.officialHosts.some((pattern) => hostMatchesPattern(pattern.toLowerCase(), host));
}

/** The rows whose link passes; every other row is left out and logged with its key only. */
function withShownLink(ctx: FundingReadContext, rows: readonly StateLobbyingRead[]) {
  return rows.filter((row) => {
    if (lobbyingLinkShown(row)) {
      return true;
    }
    ctx.log.warn('funding.link_invalid', { key: row.key, parts: 'lobbying:source_url' });
    return false;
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
 * `PersonMoney.lobbying` for the answered scope: the person's official rows in a state scope whose
 * money scope is shown (`fundingShown`), newest year first, then key; `[]` for `federal`, and for a
 * state whose money scope is not loaded (the rows are stored but not sent).
 */
export async function personLobbyingLines(
  tx: Db | Tx,
  ctx: FundingReadContext,
  personId: string,
  scope: string,
  personName: string,
): Promise<StateLobbyingLine[]> {
  if (scope === FEDERAL || !fundingShown(ctx, scope)) {
    return [];
  }
  const rows = await stateLobbyingForPerson(tx, personId, scope);
  return withShownLink(ctx, rows).flatMap((row) => {
    const shown = lobbyingLineOf(row, personName);
    return shown === null ? [] : [shown];
  });
}

/**
 * `CommitteeDetail.stateLobbying`: the employer years linked by review to the committee's entity,
 * newest year first, then scope; `[]` when none. The caller has already checked `funding_on`.
 */
export async function committeeStateLobbying(
  tx: Db | Tx,
  ctx: FundingReadContext,
  entityId: string,
): Promise<CommitteeStateLobbying[]> {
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
