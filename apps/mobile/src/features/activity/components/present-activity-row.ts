import { illustrationFor } from '@citizenrun/cards';
import {
  alertOfficeNote,
  daysUntil,
  filingWindowState,
  formatDate,
  formatLocalTime,
  localDateTimeIn,
  moneyBeforeSentence,
  newMoneySentence,
  newVoteNote,
  newVoteSentence,
  sentOrNull,
} from '@citizenrun/shared';
import type {
  FilingWindowInput,
  NotificationView,
  TFunction,
  UserSummary,
} from '@citizenrun/shared';
import { createElement } from 'react';

import type { FollowButtonProps } from '@/ui/components/follow-button';
import type { NotificationRowProps } from '@/ui/components/notification-row';

import { roomNameOf } from '../view-models/activity.build';
import type { ActivityRow } from '../view-models/activity.types';

import type { ClaimActionButtonProps } from './claim-action-button';
import { RichSentence, markName, splitMarked } from './rich-sentence';
import { rowAge } from './row-age';

export type ActivityRowCtx = {
  locale: string;
  now: Date;
  zone: string;
  /** The address an appeal is sent to; null while there is none (OI-support-email). */
  supportEmail: string | null;
};

/**
 * One row as the screen draws it: C-NotificationRow's props without its action, and what the
 * screen draws as the row's action: the Follow of a single new follower, or "This is me" on a
 * claim prompt.
 */
export type ActivityRowProps = Omit<NotificationRowProps, 'testID' | 'action'> & {
  followBack: Pick<FollowButtonProps, 'following' | 'onToggle' | 'subject' | 'itemKey'> | null;
  claim: ClaimActionButtonProps | null;
};

type Leading = NotificationRowProps['leading'];
type Sentence = Pick<NotificationRowProps, 'text' | 'accessibleText'>;
type Parts = Sentence & { leading: Leading; note?: string | null };
type Notice = Extract<NotificationView, { type: 'account_notice' }>;
type CandidacyNews = Extract<NotificationView, { type: 'candidacy_changed' }>['news'];

/** The closing a reminder names, in the office's own zone. */
function closingWindow(
  n: Extract<NotificationView, { type: 'deadline_reminder' }>,
): FilingWindowInput {
  return { opensOn: null, closesOn: n.closesOn, closesTime: n.closesTime, zone: n.timezone };
}

/** The days whose passing changes what a row says: a closing it reminds of, a government's last day. */
export function activityWindows(rows: readonly ActivityRow[]): FilingWindowInput[] {
  return rows.flatMap(({ notification: n }): FilingWindowInput[] => {
    if (n.type === 'deadline_reminder') return [closingWindow(n)];
    return n.type === 'government_ends'
      ? [{ opensOn: null, closesOn: n.endsOn, closesTime: null, zone: n.timezone }]
      : [];
  });
}

const YEAR_LENGTH = 4;
/** How many people a row's leading element draws. */
const MOST_FACES = 2;
/** A handle as it is written. */
const AT = '@';

function plain(value: string): string {
  return value;
}

/**
 * One sentence from one key, said twice: once with its names marked, drawn with the names in the
 * strong face, and once with them plain, for the accessible name.
 */
function sentence(say: (name: (value: string) => string) => string): Sentence {
  return {
    text: createElement(RichSentence, { parts: splitMarked(say(markName)) }),
    accessibleText: say(plain),
  };
}

function face(user: UserSummary): Extract<Leading, { kind: 'avatar' }> {
  return {
    kind: 'avatar',
    image: user.avatar === null ? null : { key: user.avatar.key, url: user.avatar.url },
    name: user.name,
    handle: user.handle,
  };
}

/**
 * The people a row is about, before its sentence: the newest alone, or the two newest overlapped
 * where the row stands for two or more. Null where nobody is left to show.
 */
function faces(n: NotificationView): { leading: Leading; actor: string; others: number } | null {
  const [first, second] = n.actors;
  if (first === undefined) {
    return null;
  }
  return {
    leading:
      n.actorCount >= MOST_FACES && second !== undefined
        ? { kind: 'avatars', people: [face(first), face(second)] }
        : face(first),
    actor: AT + first.handle,
    // The people the sentence counts beside the one it names.
    others: Math.max(0, n.actorCount - 1),
  };
}

/** The sentence with a note under it, which the row's name says too. */
function noted(
  said: Sentence,
  notes: readonly (string | null)[],
): Sentence & { note: string | null } {
  const note = notes.filter((line) => line !== null).join(' ');
  return note === ''
    ? { ...said, note: null }
    : { ...said, note, accessibleText: `${said.accessibleText} ${note}` };
}

/** "Election of Nov 3, 2026."; null where no day is on file. */
function electionNote(date: string | null, t: TFunction, ctx: ActivityRowCtx): string | null {
  return date === null
    ? null
    : t('notifications:rowElection', { date: formatDate(date, ctx.locale, 'medium') });
}

/** What a list now says of a candidate; null for news this build does not know. */
function candidacyNews(
  news: CandidacyNews,
  values: { person: string; office: string },
  t: TFunction,
): string | null {
  switch (news) {
    case 'qualified':
      return t('notifications:candidacyChanged.qualified', values);
    case 'on_ballot':
      return t('notifications:candidacyChanged.onBallot', values);
    case 'advanced':
      return t('notifications:candidacyChanged.advanced', values);
    case 'withdrawn':
      return t('notifications:candidacyChanged.withdrawn', values);
    case 'disqualified':
      return t('notifications:candidacyChanged.disqualified', values);
    case 'again':
      return t('notifications:candidacyChanged.again', values);
    default:
      return null;
  }
}

/** A filing date as a sentence writes it: "Fri, Nov 27", with the year when it is not this year there. */
function closingDate(date: string, zone: string | null, ctx: ActivityRowCtx): string {
  const thisYear = localDateTimeIn(zone, ctx.now).date.slice(0, YEAR_LENGTH);
  return formatDate(
    date,
    ctx.locale,
    date.slice(0, YEAR_LENGTH) === thisYear ? 'weekdayShort' : 'medium',
  );
}

/** The sentence of a notice about the account; null for a notice this build does not draw. */
function noticeSentence(n: Notice, t: TFunction, ctx: ActivityRowCtx): Sentence | null {
  switch (n.notice) {
    case 'suspended': {
      const { supportEmail } = ctx;
      // With nowhere to appeal to, the row says what the suspension means and names no address.
      if (supportEmail === null || supportEmail === '') {
        return sentence(() => t('system:suspended.banner'));
      }
      // The row carries no reason, so it gives none.
      return sentence(() => t('notifications:accountNotice.suspendedOther', { supportEmail }));
    }
    case 'restored':
      return sentence(() => t('notifications:accountNotice.restored'));
    case 'content_removed':
      switch (n.subjectType) {
        case 'post':
          return sentence(() => t('notifications:accountNotice.removedPost'));
        case 'comment':
          return sentence(() => t('notifications:accountNotice.removedComment'));
        case 'declaration':
          return sentence(() => t('notifications:accountNotice.removedDeclaration'));
        case 'room': {
          // A server from before the field sends none.
          const place = n.room ?? null;
          const room = place === null ? null : roomNameOf(place);
          return room === null
            ? sentence(() => t('notifications:accountNotice.removedMessageUnnamed'))
            : sentence((name) =>
                t('notifications:accountNotice.removedMessage', { room: name(room) }),
              );
        }
        case 'user':
        case 'export':
        case 'person':
          return null;
        default:
          return null;
      }
    case 'profile_reset':
      return sentence(() => t('notifications:accountNotice.profileReset'));
    case 'export_ready':
      return sentence(() => t('notifications:accountNotice.exportReady'));
    case 'chat_removed':
    case 'chat_read_only': {
      const supportEmail = ctx.supportEmail ?? '';
      if (n.notice === 'chat_removed') {
        return sentence(() =>
          supportEmail === ''
            ? t('notifications:accountNotice.chatRemoved')
            : t('notifications:accountNotice.chatRemovedAppeal', { supportEmail }),
        );
      }
      return sentence(() =>
        supportEmail === ''
          ? t('notifications:accountNotice.chatReadOnly')
          : t('notifications:accountNotice.chatReadOnlyAppeal', { supportEmail }),
      );
    }
    case 'way_in_added':
      return sentence(() => t('notifications:accountNotice.wayInAdded'));
    case 'way_in_requested':
      return sentence(() => t('notifications:accountNotice.wayInRequested'));
    case 'way_in_removed':
      return sentence(() => t('notifications:accountNotice.wayInRemoved'));
    case 'way_in_not_added':
      return sentence(() => t('notifications:accountNotice.wayInNotAdded'));
    // The row carries no person, so the two links sentences name none.
    case 'links_approved':
      return sentence(() => t('activity:links.approved'));
    case 'links_rejected':
      return sentence(() => t('activity:links.rejected'));
    case 'post_failed':
    default:
      // A notice this build does not know is not drawn.
      return null;
  }
}

/** What stands before the sentence and the sentence itself; null for a row this build does not draw. */
function partsOf(row: ActivityRow, t: TFunction, ctx: ActivityRowCtx): Parts | null {
  const n = row.notification;
  switch (n.type) {
    case 'follow': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor, others } = who;
      return {
        leading: who.leading,
        ...(others === 0
          ? sentence((name) => t('notifications:follow.single', { actor: name(actor) }))
          : sentence((name) =>
              t('notifications:follow.grouped', { actor: name(actor), count: others }),
            )),
      };
    }
    case 'public_declaration': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor } = who;
      const { title } = n.office;
      return {
        leading: who.leading,
        ...sentence((name) =>
          t('notifications:publicDeclaration.single', { actor: name(actor), office: name(title) }),
        ),
      };
    }
    case 'deadline_reminder': {
      const { title } = n.office;
      const leading: Leading = {
        kind: 'office',
        illustration: illustrationFor(n.office.officeTypeId),
      };
      // The row says the date it was written for, never a count of days: it is read days later.
      const date = closingDate(n.closesOn, n.timezone, ctx);
      if (filingWindowState(closingWindow(n), ctx.now).state === 'closed') {
        return {
          leading,
          ...sentence((name) =>
            t('notifications:deadlineReminder.rowClosed', { office: name(title), date }),
          ),
        };
      }
      if (n.closesTime === null) {
        return {
          leading,
          ...sentence((name) =>
            t('notifications:deadlineReminder.rowOpen', { office: name(title), date }),
          ),
        };
      }
      // The office's own time, with its zone named: never the device's.
      const time = formatLocalTime(n.closesTime, n.timezone, t);
      return {
        leading,
        ...sentence((name) =>
          t('notifications:deadlineReminder.rowOpenAt', { office: name(title), date, time }),
        ),
      };
    }
    case 'deadline_unsettled': {
      const { title } = n.office;
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...sentence((name) =>
          t('notifications:deadlineReminder.rowUnsettled', { office: name(title) }),
        ),
      };
    }
    case 'deadline_changed': {
      const { title } = n.office;
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...sentence((name) => t('notifications:deadlineChanged.body', { office: name(title) })),
      };
    }
    case 'government_ends': {
      const { title } = n.office;
      const date = formatDate(n.endsOn, ctx.locale, 'medium');
      // Ended from its last day on, by the day at the office, as every other page says it.
      const ended = daysUntil(n.endsOn, n.timezone, ctx.now) <= 0;
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...sentence((name) =>
          ended
            ? t('notifications:governmentEnds.rowEnded', { office: name(title), date })
            : t('notifications:governmentEnds.rowEnds', { office: name(title), date }),
        ),
      };
    }
    case 'report_outcome': {
      const leading: Leading = { kind: 'icon', icon: 'report' };
      switch (n.outcome) {
        case 'actioned':
          return { leading, ...sentence(() => t('notifications:reportOutcome.actioned')) };
        case 'dismissed':
          return { leading, ...sentence(() => t('notifications:reportOutcome.dismissed')) };
        default:
          // An outcome this build does not know is not drawn.
          return null;
      }
    }
    case 'account_notice': {
      const said = noticeSentence(n, t, ctx);
      return said === null ? null : { leading: { kind: 'icon', icon: 'info' }, ...said };
    }
    case 'help_offer': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor, others } = who;
      return {
        leading: who.leading,
        ...(others === 0
          ? sentence((name) => t('notifications:helpOffer.single', { actor: name(actor) }))
          : sentence((name) =>
              t('notifications:helpOffer.grouped', { actor: name(actor), count: others }),
            )),
      };
    }
    case 'new_filing': {
      const { title } = n.office;
      const person = n.person.name;
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...noted(
          sentence((name) =>
            t('notifications:newFiling.single', { person: name(person), office: name(title) }),
          ),
          [electionNote(n.electionDate, t, ctx)],
        ),
      };
    }
    case 'claim_prompt': {
      const { title } = n.office;
      return {
        // The pinned form is a notice and draws no leading element; an opened prompt keeps its tile.
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...sentence((name) => t('notifications:claimPrompt.body', { office: name(title) })),
      };
    }
    case 'claim_decision': {
      const leading: Leading = { kind: 'icon', icon: 'check' };
      const person = n.person.name;
      switch (n.decision) {
        case 'approved':
          return {
            leading,
            ...sentence((name) =>
              t('notifications:claimDecision.approved', { person: name(person) }),
            ),
          };
        case 'rejected':
          return {
            leading,
            ...sentence((name) =>
              t('notifications:claimDecision.rejected', { person: name(person) }),
            ),
          };
        case 'revoked':
          return {
            leading,
            ...sentence((name) =>
              t('notifications:claimDecision.revoked', { person: name(person) }),
            ),
          };
        default:
          // A decision this build does not know is not drawn.
          return null;
      }
    }
    case 'candidacy_changed': {
      const values = { person: n.person.name, office: n.office.title };
      if (candidacyNews(n.news, values, t) === null) {
        return null;
      }
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...noted(
          sentence(
            (name) =>
              candidacyNews(
                n.news,
                { person: name(values.person), office: name(values.office) },
                t,
              ) ?? '',
          ),
          [electionNote(n.electionDate, t, ctx)],
        ),
      };
    }
    case 'new_chat': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor } = who;
      return {
        leading: who.leading,
        ...sentence((name) => t('notifications:newChat.single', { actor: name(actor) })),
      };
    }
    case 'group_invited': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor } = who;
      return {
        leading: who.leading,
        ...sentence((name) =>
          t('notifications:groupInvited.single', { actor: name(actor), group: name(n.groupName) }),
        ),
      };
    }
    case 'discussion_added': {
      const leading: Leading = { kind: 'icon', icon: 'chats' };
      const { discussionCount: count } = n;
      if (count > 1) {
        return {
          leading,
          ...sentence(() => t('notifications:discussionAdded.grouped', { count })),
        };
      }
      const subject = roomNameOf(n.room);
      return subject === null
        ? null
        : {
            leading,
            ...sentence((name) =>
              t('notifications:discussionAdded.single', { subject: name(subject) }),
            ),
          };
    }
    case 'room_reply': {
      const who = faces(n);
      const room = roomNameOf(n.room);
      if (who === null || room === null) {
        return null;
      }
      const { actor, others } = who;
      return {
        leading: who.leading,
        ...(others === 0
          ? sentence((name) =>
              t('notifications:roomReply.single', { actor: name(actor), room: name(room) }),
            )
          : sentence((name) =>
              t('notifications:roomReply.grouped', {
                actor: name(actor),
                count: others,
                room: name(room),
              }),
            )),
      };
    }
    case 'new_registration':
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...noted(
          sentence((name) =>
            t('notifications:newRegistration.single', {
              person: name(n.person.name),
              office: name(n.office.title),
            }),
          ),
          [electionNote(n.electionDate, t, ctx)],
        ),
      };
    case 'new_vote': {
      const { vote } = n;
      if (vote === null) {
        return null;
      }
      const { voteDate, rollCallCount: votes } = n;
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...noted(
          sentence((name) => newVoteSentence({ ...vote, person: name(n.person.name) }, t)),
          [newVoteNote({ office: n.office.title, voteDate, votes }, t, ctx.locale)],
        ),
      };
    }
    case 'new_money': {
      const { totalReceiptsCents, asOf, cycle } = n;
      // An older answer does not send it.
      const before = sentOrNull(n.before);
      if (totalReceiptsCents === null) {
        return null;
      }
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...noted(
          sentence((name) =>
            newMoneySentence(
              {
                person: name(n.person.name),
                totalReceiptsCents,
                cycle,
                asOf,
              },
              t,
              ctx.locale,
            ),
          ),
          [
            // In the note, which is drawn whole: the sentence is cut after three lines.
            before === null || asOf === null ? null : moneyBeforeSentence(before, t, ctx.locale),
            alertOfficeNote(n.office.title, t),
            n.count > 1 ? t('notifications:newMoney.rowMore', { count: n.count - 1 }) : null,
          ],
        ),
      };
    }
    case 'result_certified':
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...(n.officeCount > 1
          ? noted(
              sentence(() => t('notifications:resultCertified.grouped', { count: n.officeCount })),
              [t('notifications:rowAmong', { office: n.office.title })],
            )
          : noted(
              sentence((name) =>
                t('notifications:resultCertified.row', { office: name(n.office.title) }),
              ),
              [
                n.person === null
                  ? null
                  : t('notifications:resultCertified.rowPerson', { person: n.person.name }),
                electionNote(n.electionDate, t, ctx),
              ],
            )),
      };
    case 'holder_changed': {
      const { moreCount: count, since } = n;
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...(n.officeCount > 1
          ? noted(
              sentence(() => t('notifications:holderChanged.grouped', { count: n.officeCount })),
              [t('notifications:rowAmong', { office: n.office.title })],
            )
          : noted(
              sentence((name) => {
                const person = name(n.person.name);
                return count === 0
                  ? t('notifications:holderChanged.row', { person })
                  : t('notifications:holderChanged.rowMore', { person, count });
              }),
              [
                alertOfficeNote(n.office.title, t),
                since === null
                  ? null
                  : t('notifications:holderChanged.rowSince', {
                      date: formatDate(since, ctx.locale, 'medium'),
                    }),
              ],
            )),
      };
    }
    // The notices of the feed, which left the app (D-1175).
    case 'like':
    case 'comment':
    case 'reply':
    case 'repost':
    case 'tag':
    default:
      // A kind this build does not know is not drawn.
      return null;
  }
}

/** Follow back, where the row offers it: named by the follower, and stamped once for each press. */
function followBackOf(row: ActivityRow): ActivityRowProps['followBack'] {
  const { action, notification } = row;
  const [actor] = notification.actors;
  if (action?.kind !== 'follow' || actor === undefined) {
    return null;
  }
  return {
    following: action.following,
    onToggle: action.onToggle,
    subject: actor.name ?? AT + actor.handle,
    itemKey: `user:${actor.id}`,
  };
}

/** "This is me", where the row offers it: on a claim prompt whose profile can still be claimed. */
function claimOf(row: ActivityRow): ActivityRowProps['claim'] {
  const { action } = row;
  if (action?.kind !== 'claim') {
    return null;
  }
  return { status: action.status, onPress: action.onPress };
}

/** SCR-activity: one row as C-NotificationRow draws it, with how old it is or the day it came. */
export function presentActivityRow(
  row: ActivityRow,
  t: TFunction,
  ctx: ActivityRowCtx,
): ActivityRowProps | null {
  const parts = partsOf(row, t, ctx);
  if (parts === null) {
    return null;
  }
  return {
    ...parts,
    ageLabel: rowAge(row.notification.createdAt, ctx.zone, ctx.now, ctx.locale, t),
    unread: row.fresh,
    followBack: followBackOf(row),
    claim: claimOf(row),
    href: row.href,
    onPress: row.onOpen,
  };
}
