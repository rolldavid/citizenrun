import type { TFunction } from '../i18n/format/t-function.ts';
import type { CandidacyStatus } from '../schemas/index.ts';

/** A status as C-Tag and C-PersonRow take it: its word and its form (PC6A-14). */
export type CandidacyTag = { label: string; variant: 'solid' | 'outline' };

/**
 * The status tag of a candidacy. A filing that stands is a solid tag; a committee registration,
 * which is not a filing, and a candidacy that ended are outlines. A status newer than this build
 * is an outline that says only that the status changed.
 */
export function candidacyTagFor(status: CandidacyStatus, t: TFunction): CandidacyTag {
  switch (status) {
    case 'filed':
      return { label: t('profile:status.filed'), variant: 'solid' };
    case 'qualified':
      return { label: t('profile:status.qualified'), variant: 'solid' };
    case 'on_ballot':
      return { label: t('profile:status.onBallot'), variant: 'solid' };
    case 'advanced':
      return { label: t('profile:status.advanced'), variant: 'solid' };
    case 'won':
      return { label: t('profile:status.won'), variant: 'solid' };
    case 'committee_registered':
      return { label: t('profile:status.committeeRegistered'), variant: 'outline' };
    case 'withdrawn':
      return { label: t('profile:status.withdrawn'), variant: 'outline' };
    case 'disqualified':
      return { label: t('profile:status.disqualified'), variant: 'outline' };
    case 'lost':
      return { label: t('profile:status.lost'), variant: 'outline' };
    default:
      return { label: t('profile:status.other'), variant: 'outline' };
  }
}

/** The word of a status under a race; null for one newer than this build. */
export function statusWord(status: CandidacyStatus, t: TFunction): string | null {
  const { label } = candidacyTagFor(status, t);
  return label === t('profile:status.other') ? null : label;
}

/** The words of one step of a filing timeline. */
export function timelineStatusLabel(status: CandidacyStatus, t: TFunction): string {
  switch (status) {
    case 'committee_registered':
      return t('profile:timeline.status.committeeRegistered');
    case 'filed':
      return t('profile:timeline.status.filed');
    case 'qualified':
      return t('profile:timeline.status.qualified');
    case 'on_ballot':
      return t('profile:timeline.status.onBallot');
    case 'advanced':
      return t('profile:timeline.status.advanced');
    case 'withdrawn':
      return t('profile:timeline.status.withdrawn');
    case 'disqualified':
      return t('profile:timeline.status.disqualified');
    case 'won':
      return t('profile:timeline.status.won');
    case 'lost':
      return t('profile:timeline.status.lost');
    default:
      return t('profile:timeline.status.other');
  }
}
