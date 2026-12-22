import { formatDate, partyLabel } from '@citizenrun/shared';
import type {
  CandidacyView,
  PublicDeclarationView,
  TFunction,
  UserSummary,
} from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import type { PersonEntry } from '@/lib/view-models/common.types';
import type { PersonRowProps } from '@/ui/components/person-row';

export type PersonRowInput =
  | {
      kind: 'holder';
      entry: PersonEntry;
      /** Whether the office is partisan; null when that is not known. */
      partisan: boolean | null;
      /** The day the holder took the seat, as a calendar date. */
      since: string | null;
      seatLabel: string | null;
      testID: string;
    }
  | { kind: 'candidate'; entry: PersonEntry; candidacy: CandidacyView; testID: string }
  /** A person with nothing else known of them here: a search result. */
  | { kind: 'person'; entry: PersonEntry; testID: string }
  | {
      kind: 'declaration';
      declaration: PublicDeclarationView;
      /** Where the row leads; null draws a row that is not a link. */
      href: string | null;
      testID: string;
    }
  | {
      kind: 'account';
      user: UserSummary;
      /**
       * The current status of the candidacy of the person the account owns, where the caller holds
       * it; null or absent: not known, and no tag is drawn.
       */
      claimedStatus?: CandidacyView['status'] | null;
      /** Where the row leads; null draws a row that is not a link (a blocked account). */
      href: string | null;
      testID: string;
    };

type RowTag = PersonRowProps['tag'];

/** A candidacy's status as a tag: solid while the person is in the race or has won it (PC6A-14). */
function statusTag(status: CandidacyView['status'], t: TFunction): NonNullable<RowTag> {
  switch (status) {
    case 'committee_registered':
      return { label: t('common:candidacy.committeeRegistered'), variant: 'outline' };
    case 'filed':
      return { label: t('common:candidacy.filed'), variant: 'solid' };
    case 'qualified':
      return { label: t('common:candidacy.qualified'), variant: 'solid' };
    case 'on_ballot':
      return { label: t('common:candidacy.onBallot'), variant: 'solid' };
    case 'advanced':
      return { label: t('common:candidacy.advanced'), variant: 'solid' };
    case 'withdrawn':
      return { label: t('common:candidacy.withdrawn'), variant: 'outline' };
    case 'disqualified':
      return { label: t('common:candidacy.disqualified'), variant: 'outline' };
    case 'won':
      return { label: t('common:candidacy.won'), variant: 'solid' };
    case 'lost':
      return { label: t('common:candidacy.lost'), variant: 'outline' };
    default: {
      // A status this build does not know is stored data, shown as it is sent.
      const sent: string = status;
      return { label: sent.replaceAll('_', ' '), variant: 'outline' };
    }
  }
}

function candidateLine(candidacy: CandidacyView, t: TFunction, ctx: CardContext): string {
  // A registered committee is not a filing, and is never worded as one.
  if (candidacy.status === 'committee_registered') {
    return t('office:candidate.committee');
  }
  return candidacy.filedOn === null
    ? t('office:candidate.fromFilings')
    : t('office:candidate.filedOn', { date: formatDate(candidacy.filedOn, ctx.locale, 'short') });
}

/**
 * C-PersonRow's props for a holder, a candidate or a declared runner of an office, for a person
 * alone, or for an account. A holder's tag is the party word, only where the office is partisan and
 * the party is known; a candidate's is the filing status; a declared runner's says the run is not
 * verified (PC6A-14). A person alone is the picture and the name, with no line and no tag. An
 * account shows its avatar, its name and its handle, or the handle alone where it has no name, and
 * no line; one that owns a person carries that person's filing status as a candidate's row does,
 * where the caller knows it. No photo draws the initials.
 */
export function presentPersonRow(
  input: PersonRowInput,
  t: TFunction,
  ctx: CardContext,
): PersonRowProps {
  if (input.kind === 'declaration') {
    const { user } = input.declaration;
    return {
      image: user.avatar === null ? null : { key: user.avatar.key, url: user.avatar.url },
      name: user.name,
      handle: user.handle,
      line: t('office:running.declared'),
      tag: { label: t('common:notVerifiedTag'), variant: 'outline' },
      action: null,
      href: input.href,
      testID: input.testID,
    };
  }
  if (input.kind === 'account') {
    const { user } = input;
    const status = user.claimedPerson === null ? null : (input.claimedStatus ?? null);
    return {
      image: user.avatar === null ? null : { key: user.avatar.key, url: user.avatar.url },
      name: user.name,
      handle: user.handle,
      line: null,
      tag: status === null ? null : statusTag(status, t),
      action: null,
      href: input.href,
      testID: input.testID,
    };
  }
  const { person } = input.entry;
  const shared = {
    image: person.photo === null ? null : { key: person.photo.key, url: person.photo.url },
    name: person.name,
    handle: null,
    action: null,
    href: input.entry.href,
    testID: input.testID,
  };
  if (input.kind === 'candidate') {
    return {
      ...shared,
      line: candidateLine(input.candidacy, t, ctx),
      tag: statusTag(input.candidacy.status, t),
    };
  }
  if (input.kind === 'person') {
    // The person alone carries no office and no status: neither is made up.
    return { ...shared, line: null, tag: null };
  }
  let line: string;
  if (input.since !== null) {
    // The year of a calendar date; no date is built.
    line = t('office:holder.since', { year: input.since.slice(0, 4) });
  } else {
    line = input.seatLabel ?? t('office:holder.current');
  }
  return {
    ...shared,
    line,
    tag:
      input.partisan === true && person.party !== null
        ? { label: partyLabel(person.party, t), variant: 'outline' }
        : null,
  };
}
