import { formatDate } from '../i18n/format/date.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { CandidacyView } from '../schemas/index.ts';
import { statusDay } from '../time/status-day.ts';
import type { PageCtx } from './words.ts';

/**
 * Where a candidacy stands, as one sentence, with its date when that is known. Null for a status
 * the grid is never sent: the card then names the office alone.
 */
export function candidacyLine(candidacy: CandidacyView, t: TFunction, ctx: PageCtx): string | null {
  const day = statusDay(candidacy);
  const date = day === null ? null : formatDate(day, ctx.locale, 'short');
  switch (candidacy.status) {
    case 'committee_registered':
      return date === null
        ? t('explore:candidate.committee')
        : t('explore:candidate.committeeOn', { date });
    case 'filed':
      return date === null
        ? t('explore:candidate.filed')
        : t('explore:candidate.filedOn', { date });
    case 'qualified':
      return date === null
        ? t('explore:candidate.qualified')
        : t('explore:candidate.qualifiedOn', { date });
    case 'on_ballot':
      return date === null
        ? t('explore:candidate.onBallot')
        : t('explore:candidate.onBallotOn', { date });
    case 'advanced':
      return date === null
        ? t('explore:candidate.advanced')
        : t('explore:candidate.advancedOn', { date });
    case 'withdrawn':
    case 'disqualified':
    case 'won':
    case 'lost':
      return null;
    default:
      // A status this build does not know is stored data, and has no sentence here.
      return null;
  }
}

/** The lines under a candidate's name on a row card: the office the filing is for, and where it stands. */
export function candidateCardLines(candidacy: CandidacyView, t: TFunction, ctx: PageCtx): string[] {
  const status = candidacyLine(candidacy, t, ctx);
  return status === null ? [candidacy.office.title] : [candidacy.office.title, status];
}
