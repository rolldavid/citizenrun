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
  relativeAge,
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
import { sourceDomain } from '@/ui/present/present-sources';

import type { ActivityRow } from '../view-models/activity.types';

import type { ClaimActionButtonProps } from './claim-action-button';
import { RichSentence, markName, splitMarked } from './rich-sentence';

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
 * strong face, and once with them plain, for the accessible name. Words quoted `under` it stand on
 * a line of their own after it, and follow it in the name.
 */
function sentence(
  say: (name: (value: string) => string) => string,
  under: string | null = null,
): Sentence {
  const quoted = under === null || under === '' ? null : under;
  return {
    text: createElement(RichSentence, { parts: splitMarked(say(markName)), under: quoted }),
    accessibleText: quoted === null ? say(plain) : `${say(plain)} ${quoted}`,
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

/** "Source: clerk.house.gov"; null where the row has no official page to name. */
function sourceNote(sourceUrl: string | null, t: TFunction): string | null {
  const host = sourceDomain(sourceUrl);
  return host === null ? null : t('notifications:rowSource', { host });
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
        case 'user':
        case 'export':
        case 'person':
        case 'room':
          return null;
        default:
          return null;
      }
    case 'post_failed':
      return sentence(() => t('notifications:accountNotice.postFailed'));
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
    // The row carries no person, so the two links sentences name none.
    case 'links_approved':
      return sentence(() => t('activity:links.approved'));
    case 'links_rejected':
      return sentence(() => t('activity:links.rejected'));
    default:
      // A notice this build does not know is not drawn.
      return null;
  }
}

/** What stands before the sentence and the sentence itself; null for a row this build does not draw. */
function partsOf(row: ActivityRow, t: TFunction, ctx: ActivityRowCtx): Parts | null {
  const n = row.notification;
  switch (n.type) {
    case 'like': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor, others } = who;
      return {
        leading: who.leading,
        ...(others === 0
          ? sentence((name) => t('notifications:like.single', { actor: name(actor) }))
          : sentence((name) =>
              t('notifications:like.grouped', { actor: name(actor), count: others }),
            )),
      };
    }
    case 'comment': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor, others } = who;
      const { excerpt } = n.comment;
      return {
        leading: who.leading,
        ...(others === 0
          ? sentence((name) => t('notifications:comment.single', { actor: name(actor) }), excerpt)
          : sentence(
              (name) => t('notifications:comment.grouped', { actor: name(actor), count: others }),
              excerpt,
            )),
      };
    }
    case 'reply': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor, others } = who;
      const { excerpt } = n.comment;
      return {
        leading: who.leading,
        ...(others === 0
          ? sentence((name) => t('notifications:reply.single', { actor: name(actor) }), excerpt)
          : sentence(
              (name) => t('notifications:reply.grouped', { actor: name(actor), count: others }),
              excerpt,
            )),
      };
    }
    case 'repost': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor, others } = who;
      return {
        leading: who.leading,
        ...(others === 0
          ? sentence((name) => t('notifications:repost.single', { actor: name(actor) }))
          : sentence((name) =>
              t('notifications:repost.grouped', { actor: name(actor), count: others }),
            )),
      };
    }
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
    case 'tag': {
      const who = faces(n);
      if (who === null) {
        return null;
      }
      const { actor, others } = who;
      return {
        leading: who.leading,
        ...(others === 0
          ? sentence((name) => t('notifications:tag.single', { actor: name(actor) }))
          : sentence((name) =>
              t('notifications:tag.grouped', { actor: name(actor), count: others }),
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
        ...noted(
          sentence((name) =>
            ended
              ? t('notifications:governmentEnds.rowEnded', { office: name(title), date })
              : t('notifications:governmentEnds.rowEnds', { office: name(title), date }),
          ),
          [sourceNote(n.sourceUrl, t)],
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
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...sentence((name) => t('notifications:newFiling.single', { office: name(title) })),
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
    case 'new_registration':
      return {
        leading: { kind: 'office', illustration: illustrationFor(n.office.officeTypeId) },
        ...noted(
          sentence((name) =>
            t('notifications:newRegistration.row', { person: name(n.person.name) }),
          ),
          [alertOfficeNote(n.office.title, t)],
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
          [
            newVoteNote({ office: n.office.title, voteDate, votes }, t, ctx.locale),
            sourceNote(vote.itemUrl, t),
          ],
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
            sourceNote(n.sourceUrl, t),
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
                t('notifications:resultCertified.rowDay', {
                  date: formatDate(n.electionDate, ctx.locale, 'medium'),
                }),
                sourceNote(n.sourceUrl, t),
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
                sourceNote(n.sourceUrl, t),
              ],
            )),
      };
    }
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

/** The picture of the post a row is about; null where the post has none, or the row is about none. */
function thumbOf(n: NotificationView): NonNullable<ActivityRowProps['thumb']> | null {
  if (!('post' in n) || n.post.thumb === null) {
    return null;
  }
  return { key: n.post.thumb.key, url: n.post.thumb.url };
}

/** "This is me", where the row offers it: on a claim prompt whose profile can still be claimed. */
function claimOf(row: ActivityRow): ActivityRowProps['claim'] {
  const { action } = row;
  if (action?.kind !== 'claim') {
    return null;
  }
  return { status: action.status, onPress: action.onPress };
}

/**
 * SCR-activity: one row as C-NotificationRow draws it. `place` is the list the row arrived in:
 * 'pinned' for a row of the pinned list, 'day' for a row under a day heading. The pinned form
 * follows the place, never the stored flag.
 */
export function presentActivityRow(
  row: ActivityRow,
  t: TFunction,
  ctx: ActivityRowCtx,
  place: 'pinned' | 'day',
): ActivityRowProps | null {
  const parts = partsOf(row, t, ctx);
  if (parts === null) {
    return null;
  }
  return {
    ...parts,
    // How long ago, on no zone's clock (L-relative-age).
    ageLabel: relativeAge(row.notification.createdAt, ctx.now, ctx.locale, t),
    unread: !row.notification.read,
    pinned: place === 'pinned',
    thumb: thumbOf(row.notification),
    followBack: followBackOf(row),
    claim: claimOf(row),
    href: row.href,
    onPress: row.onOpen,
  };
}
