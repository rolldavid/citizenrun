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
import type { PersonRowProps, PersonRowTag } from '@/ui/components/person-row';

import { personOfficeLine } from './person-office-line';
import { presentPartyFacts } from './present-party';
import type { PartyTags } from './present-party';

export type PersonRowInput =
  | {
      kind: 'holder';
      entry: PersonEntry;
      /** Whether the office is partisan; null when that is not known. */
      partisan: boolean | null;
      /** The day the holder took the seat, as a calendar date. */
      since: string | null;
      seatLabel: string | null;
      /** The party as this seat reads it, where the page holds it; else the person's own is read. */
      party?: PartyFacts;
      testID: string;
    }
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
      /**
       * The current status of the candidacy of the person the account owns, where the caller holds
       * it; null or absent: not known, and no tag is drawn.
       */
      claimedStatus?: CandidacyView['status'] | null;
      /** Where the row leads; null draws a row that is not a link (a blocked account). */
      href: string | null;
      testID: string;
    };

const NO_PARTY: PartyTags = { tags: [], note: null };

/** A candidacy's status as a tag: solid while the person is in the race or has won it (PC6A-14). */
function statusTag(status: CandidacyView['status'], t: TFunction): PersonRowTag {
  switch (status) {
    case 'committee_registered':
      return { text: t('common:candidacy.committeeRegistered'), variant: 'neutral' };
    case 'filed':
      return { text: t('common:candidacy.filed'), variant: 'solid' };
    case 'qualified':
      return { text: t('common:candidacy.qualified'), variant: 'solid' };
    case 'on_ballot':
      return { text: t('common:candidacy.onBallot'), variant: 'solid' };
    case 'advanced':
      return { text: t('common:candidacy.advanced'), variant: 'solid' };
    case 'withdrawn':
      return { text: t('common:candidacy.withdrawn'), variant: 'neutral' };
    case 'disqualified':
      return { text: t('common:candidacy.disqualified'), variant: 'neutral' };
    case 'won':
      return { text: t('common:candidacy.won'), variant: 'solid' };
    case 'lost':
      return { text: t('common:candidacy.lost'), variant: 'neutral' };
    default: {
      // A status this build does not know is stored data, shown as it is sent.
      const sent: string = status;
      return { text: sent.replaceAll('_', ' '), variant: 'neutral' };
    }
  }
}

/**
 * The party tags of a person in a seat or a race (D-944): from the party facts the page holds, else
 * from the person's own party under the seat's reading of its ballot. With neither there is no seat
 * to read the party in, and no tag.
 */
function partyTags(
  entry: PersonEntry,
  facts: PartyFacts | undefined,
  partisan: boolean | null,
  t: TFunction,
): PartyTags {
  if (facts !== undefined) {
    return presentPartyFacts(facts, t);
  }
  return partisan === null ? NO_PARTY : presentPartyFacts(partyFactsOf(entry.person, partisan), t);
}

/** The status tag, then the party tags, and the one-tag form of the two for a row that reads it. */
function tagged(
  status: PersonRowTag | null,
  party: PartyTags,
): Pick<PersonRowProps, 'tags' | 'note' | 'tag'> {
  // The one tag a row drew before it drew several: the status, else a party every source agrees on.
  const one =
    status ?? (party.tags.length === 1 && party.note === null ? (party.tags[0] ?? null) : null);
  return {
    tags: status === null ? party.tags : [status, ...party.tags],
    note: party.note,
    tag:
      one === null || one.variant === 'unknown'
        ? null
        : { label: one.text, variant: one.variant === 'solid' ? 'solid' : 'outline' },
  };
}

function candidateLine(candidacy: CandidacyView, t: TFunction, ctx: CardContext): string {
  // A registered committee is not a filing, and is never worded as one.
  if (candidacy.status === 'committee_registered') {
    return t('office:candidate.committee');
  }
  const filed = filingDay(candidacy);
  return filed === null
    ? t('office:candidate.fromFilings')
    : t('office:candidate.filedOn', { date: formatDate(filed, ctx.locale, 'short') });
}

/**
 * C-PersonRow's props for a holder, a candidate or a declared runner of an office, for a person
 * alone, or for an account. A holder's tags are the party words; a candidate's are the filing
 * status, then the party words (D-944); a declared runner's says the run is not verified (PC6A-14)
 * and names no party. `partisan` is the seat's reading of its ballot for a row that gives no party
 * facts of its own: a holder's row falls back to its office's, and a row with no reading draws no
 * party tag. A person alone is the picture and the name, with no line and no tag. An account shows
 * its avatar, its name and its handle, or the handle alone where it has no name, and no line; one
 * that owns a person carries that person's filing status as a candidate's row does, where the
 * caller knows it. No photo draws the initials. `tag` is the one-tag form of `tags`, for a row that
 * still reads it.
 */
export function presentPersonRow(
  input: PersonRowInput,
  t: TFunction,
  ctx: CardContext,
  partisan: boolean | null = null,
): PersonRowProps {
  if (input.kind === 'declaration') {
    const { user } = input.declaration;
    return {
      image: user.avatar === null ? null : { key: user.avatar.key, url: user.avatar.url },
      name: user.name,
      handle: user.handle,
      line: t('office:running.declared'),
      ...tagged({ text: t('common:notVerifiedTag'), variant: 'neutral' }, NO_PARTY),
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
      ...tagged(status === null ? null : statusTag(status, t), NO_PARTY),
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
      ...tagged(
        statusTag(input.candidacy.status, t),
        partyTags(input.entry, input.party, partisan, t),
      ),
    };
  }
  if (input.kind === 'person') {
    // An office that is not known is not made up, and the row says nothing of it.
    const office = input.office ?? null;
    return {
      ...shared,
      line: office === null ? null : personOfficeLine(office, t),
      ...tagged(null, NO_PARTY),
    };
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
    ...tagged(null, partyTags(input.entry, input.party, partisan ?? input.partisan, t)),
  };
}
