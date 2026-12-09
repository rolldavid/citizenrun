import { PartyTallySchema } from '@citizenrun/shared/kinds';
import { notCountedReason } from '@citizenrun/shared/record';
import type {
  LabelStatus,
  NotCountedReason,
  RollCallKind,
  RollCallNotCountedReason,
  TextBasis,
  YesMeans,
} from '@citizenrun/shared/record';
import { z } from 'zod';

// The facts of one roll-call row the person and measure reads share: its party tallies as sent, and
// why it does not count toward a family (L-claim-rule).

const PartyTalliesSchema = z.array(PartyTallySchema);

/** A party key as a reader sees it: `_` as a space and the first letter upper-cased. */
function partyName(key: string): string {
  const spaced = key.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * The stored party tallies in their stored order, each party by name with its yes and no counts;
 * the stored `other` count is not sent. Null stored gives null; a stored value that is not the
 * tallies shape throws RangeError (a load that broke its gate).
 */
export function partyTalliesOut(
  stored: unknown,
): Array<{ party: string; yes: number; no: number }> | null {
  if (stored === null || stored === undefined) {
    return null;
  }
  const parsed = PartyTalliesSchema.safeParse(stored);
  if (!parsed.success) {
    throw new RangeError('not stored party tallies');
  }
  return parsed.data.map((row) => ({ party: partyName(row.party), yes: row.yes, no: row.no }));
}

/**
 * Why a roll call with this label does not count, or null when it counts. The stored reason holds
 * checks 1 to 6; with none stored the roll call passed them, so those facts take their passing
 * values and only checks 7 to 11 read the label and the body's audit.
 */
export function rowCountability(
  row: {
    storedReason: RollCallNotCountedReason | null;
    kind: RollCallKind;
    yesCount: number;
    noCount: number;
    label: {
      status: LabelStatus;
      yesMeans: YesMeans | null;
      clean: 'clean' | 'mixed' | null;
      binding: boolean | null;
      textBasis: TextBasis;
    } | null;
  },
  bodyAuditStatus: 'none' | 'in_progress' | 'passed' | 'failed',
): NotCountedReason | null {
  const { label } = row;
  return notCountedReason(
    {
      rollCall: {
        storedReason: row.storedReason,
        kind: row.kind,
        isDecidingVote: true,
        twoDecidingKinds: false,
        yesShare: {
          winning: Math.max(row.yesCount, row.noCount),
          losing: Math.min(row.yesCount, row.noCount),
        },
        binding: label?.binding ?? false,
        versionTied: true,
        textChangedAfter: false,
      },
      // A label with a direction always has a clean value; a missing one is never read as clean.
      label:
        label === null
          ? null
          : {
              status: label.status,
              yesMeans: label.yesMeans,
              clean: label.clean ?? 'mixed',
              textBasis: label.textBasis,
            },
      body: { auditStatus: bodyAuditStatus },
    },
    true,
  );
}
