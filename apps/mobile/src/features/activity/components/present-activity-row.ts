import { illustrationFor } from '@citizenrun/cards';
import {
  daysUntil,
  formatDate,
  formatInstant,
  formatLocalTime,
  localDateTimeIn,
} from '@citizenrun/shared';
import type { ErrorCode, TFunction, UserSummary } from '@citizenrun/shared';
import { createElement } from 'react';

import type { NotificationRowProps } from '@/ui/components/notification-row';

import type { ActivityRow } from '../view-models/activity.types';

import { RichSentence, markName, splitMarked } from './rich-sentence';

export type ActivityRowCtx = { locale: string; now: Date; zone: string };

type Leading = NotificationRowProps['leading'];
type Sentence = Pick<NotificationRowProps, 'text' | 'accessibleText'>;

const YEAR_LENGTH = 4;
/** How many people a row's leading element draws. */
const MOST_FACES = 2;

/** The sentence of an error code; the one code whose sentence holds a date this screen does not have reads the generic sentence. */
export function errorSentence(code: ErrorCode, t: TFunction): string {
  return code === 'handle_change_too_soon' ? t('errors:generic') : t(`errors:${code}`);
}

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

/** A filing date as a sentence writes it: "Fri, Nov 27", with the year when it is not this year there. */
function closingDate(date: string, zone: string | null, ctx: ActivityRowCtx): string {
  const thisYear = localDateTimeIn(zone, ctx.now).date.slice(0, YEAR_LENGTH);
  return formatDate(
    date,
    ctx.locale,
    date.slice(0, YEAR_LENGTH) === thisYear ? 'weekdayShort' : 'medium',
  );
}

/** What stands before the sentence and the sentence itself; null for a row this build does not draw. */
function partsOf(
  row: ActivityRow,
  t: TFunction,
  ctx: ActivityRowCtx,
): (Sentence & { leading: Leading }) | null {
  const n = row.notification;
  switch (n.type) {
    case 'public_declaration': {
      const [first] = n.actors;
      if (first === undefined) {
        return null;
      }
      const actor = `@${first.handle}`;
      const { title } = n.office;
      const [, second] = n.actors;
      return {
        leading:
          n.actorCount >= MOST_FACES && second !== undefined
            ? { kind: 'avatars', people: [face(first), face(second)] }
            : face(first),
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
      if (daysUntil(n.closesOn, n.timezone, ctx.now) < 0) {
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
    case 'account_notice':
      if (n.notice !== 'export_ready') {
        return null;
      }
      return {
        leading: { kind: 'icon', icon: 'info' },
        ...sentence(() => t('notifications:accountNotice.exportReady')),
      };
    case 'like':
    case 'comment':
    case 'reply':
    case 'repost':
    case 'follow':
    case 'tag':
    case 'help_offer':
    case 'new_filing':
    case 'claim_prompt':
    case 'claim_decision':
    case 'report_outcome':
      return null;
    default:
      // A kind this build does not know is not drawn.
      return null;
  }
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
): Omit<NotificationRowProps, 'testID'> | null {
  const parts = partsOf(row, t, ctx);
  if (parts === null) {
    return null;
  }
  return {
    ...parts,
    // The one time of the row in the device's zone. A pinned row stands above the days, so it says its day too.
    ageLabel: formatInstant(
      row.notification.createdAt,
      ctx.zone,
      ctx.locale,
      place === 'pinned' ? 'dateTime' : 'time',
    ),
    unread: !row.notification.read,
    pinned: place === 'pinned',
    action: null,
    href: row.href,
    onPress: row.onOpen,
  };
}
