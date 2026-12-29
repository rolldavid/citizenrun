import { filingDay, formatDate } from '@citizenrun/shared';
import type {
  CandidacyView,
  PublicDeclarationView,
  TFunction,
  UserSummary,
} from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import type { PersonEntry, PersonOffice } from '@/lib/view-models/common.types';
import { partyFactsOf } from '@/lib/view-models/depth';
import type { PartyFacts } from '@/lib/view-models/depth.types';
import type { PersonRowProps } from '@/ui/components/person-row';

import { personOfficeLine } from './person-office-line';
import { joinDots } from './present-over-time';
import { partyWords } from './present-party';

export type PersonRowInput =
  | {
      kind: 'candidate';
      entry: PersonEntry;
      candidacy: CandidacyView;
      /** The party as this race reads it, where the page holds it; else the person's own is read. */
      party?: PartyFacts;
      testID: string;
    }
  /** A person alone: a search result, with the office they hold or run for where that is known. */
  | { kind: 'person'; entry: PersonEntry; office?: PersonOffice | null; testID: string }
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
      /** Where the row leads; null draws a row that is not a link (a blocked account). */
      href: string | null;
      testID: string;
    };

/** How far a filing got, in words: "Filed Nov 12", "Qualified", "Withdrawn". */
export function candidacyWords(candidacy: CandidacyView, t: TFunction, ctx: CardContext): string {
  switch (candidacy.status) {
    case 'committee_registered':
      // A registered committee is not a filing, and is never worded as one.
      return t('office:candidate.committee');
    case 'filed': {
      const filed = filingDay(candidacy);
      return filed === null
        ? t('common:candidacy.filed')
        : t('office:candidate.filedOn', { date: formatDate(filed, ctx.locale, 'short') });
    }
    case 'qualified':
      return t('common:candidacy.qualified');
    case 'on_ballot':
      return t('common:candidacy.onBallot');
    case 'advanced':
      return t('common:candidacy.advanced');
    case 'withdrawn':
      return t('common:candidacy.withdrawn');
    case 'disqualified':
      return t('common:candidacy.disqualified');
    case 'won':
      return t('common:candidacy.won');
    case 'lost':
      return t('common:candidacy.lost');
    default: {
      // A status this build does not know is stored data, shown as it is sent.
      const sent: string = candidacy.status;
      return sent.replaceAll('_', ' ');
    }
  }
}

/**
 * C-PersonRow's props for a candidate, a declared runner of an office, a person alone, or an
 * account. A candidate's line says how far the filing got and the party in words; a declared
 * runner's tag says the run is not verified (PC6A-14) and names no party. A person alone is the
 * picture and the name, with the office where the caller knows it. An account shows its avatar, its
 * name and its handle, or the handle alone where it has no name. No photo draws the initials.
 */
export function presentPersonRow(
  input: PersonRowInput,
  t: TFunction,
  ctx: CardContext,
  partisan: boolean | null = null,
): PersonRowProps {
  if (input.kind === 'declaration' || input.kind === 'account') {
    const { user } = input.kind === 'account' ? input : input.declaration;
    const declared = input.kind === 'declaration';
    return {
      image: user.avatar === null ? null : { key: user.avatar.key, url: user.avatar.url },
      name: user.name,
      handle: user.handle,
      line: null,
      tag: declared ? { label: t('common:notVerifiedTag'), variant: 'outline' } : null,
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
    tag: null,
    action: null,
    href: input.entry.href,
    testID: input.testID,
  };
  if (input.kind === 'person') {
    // An office that is not known is not made up, and the row says nothing of it.
    const office = input.office ?? null;
    return { ...shared, line: office === null ? null : personOfficeLine(office, t) };
  }
  const party =
    input.party ?? (partisan === null ? null : partyFactsOf(input.entry.person, partisan));
  return {
    ...shared,
    line: joinDots(
      [
        candidacyWords(input.candidacy, t, ctx),
        ...(party === null ? [] : [partyWords(party, t)]),
      ].filter((part): part is string => part !== null),
      t,
    ),
  };
}
