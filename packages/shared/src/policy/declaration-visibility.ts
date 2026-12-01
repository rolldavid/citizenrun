// Who may see what of a declaration (L-declaration-visibility, D-477).
import { daysUntil } from '../time/days-until.ts';

/** Days after the filing deadline a declaration with no matched candidacy stays listed (L-declaration-visibility). */
const LISTED_DAYS_AFTER_DEADLINE = 14;

/** The declaration fields only its owner ever sees (L-declaration-visibility). */
export const DECLARATION_OWNER_ONLY_FIELDS = ['ballotLine', 'planState', 'nameInAlerts'] as const;

/** True when a declaration is listed under "Says they're running" on its office page. */
export function isListedPublicly(
  d: { isPublic: boolean; endedAt: Date | null; hiddenAt: Date | null; candidacyId: string | null },
  election: { filingDeadline: string | null; zone: string | null } | null,
  declarer: { status: 'active' | 'suspended' | 'deleting'; blockedWithViewer: boolean },
  now: Date,
): boolean {
  if (!d.isPublic || d.endedAt !== null || d.hiddenAt !== null || d.candidacyId !== null) {
    return false;
  }
  if (
    election !== null &&
    election.filingDeadline !== null &&
    daysUntil(election.filingDeadline, election.zone, now) < -LISTED_DAYS_AFTER_DEADLINE
  ) {
    return false;
  }
  return declarer.status === 'active' && !declarer.blockedWithViewer;
}
