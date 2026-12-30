// The parts that the first screens of a person's page and of an office's share.
import { FIRST_VIEW, size } from '@citizenrun/shared';
import { keepDates } from '@citizenrun/shared/pages/keep-dates';
import { escapeHtml } from '../escape.ts';
import { serverIcon } from './explore-icons.ts';

/** The attributes of a control the app has too. */
export function control(id: string, group: string | null = null): string {
  return `${FIRST_VIEW.control}="${escapeHtml(id)}"${group === null ? '' : ` ${FIRST_VIEW.group}="${group}"`}`;
}

export type DateTile = {
  label: string;
  value: string;
  line: string | null;
  /** The days that are left, where they are counted. */
  daysLeft?: { count: string | null; words: string } | null;
};

/** The one date of a page, on its tile. */
export function dateTile({ label, value, line, daysLeft = null }: DateTile): string {
  const facts =
    `<p class="os-page__label">${serverIcon('calendar', size.icon.small)}${escapeHtml(label)}</p>` +
    `<p class="os-page__day">${escapeHtml(value)}</p>` +
    (line === null ? '' : `<p class="os-page__line">${escapeHtml(keepDates(line))}</p>`);
  return daysLeft === null
    ? `<div class="os-page__date">${facts}</div>`
    : `<div class="os-page__date os-page__split"><div>${facts}</div>` +
        `<div class="os-page__days">${daysLeft.count === null ? '' : `<b>${escapeHtml(daysLeft.count)}</b>`}${escapeHtml(daysLeft.words)}</div></div>`;
}
