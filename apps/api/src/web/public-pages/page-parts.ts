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

/** One part of a page while it is closed. */
type PartHead = { id: string; title: string; line: string | null };

/**
 * The parts of a page, each closed, under their heading. `group` is the test id of a part in the app
 * without its own end.
 */
export function closedParts(heading: string, heads: readonly PartHead[], group: string): string {
  if (heads.length === 0) {
    return '';
  }
  const rows = heads.map(({ id, title, line }) => {
    const said = line === null ? title : `${title}. ${line}`;
    // The space between the two is not seen; without it the words shown are not the words of the name.
    return (
      `<h3${id === 'where' ? ' class="os-page__part--where"' : ''}><button type="button" class="os-page__part" ${control(`${group}-${id}`)} aria-expanded="false" aria-label="${escapeHtml(said)}">` +
      `<span class="os-page__said"><b>${escapeHtml(title)}</b>${line === null ? '' : ` <span>${escapeHtml(line)}</span>`}</span>${serverIcon('chevronDown', size.icon.medium)}</button></h3>`
    );
  });
  // Beside a wide page the place stands on its map, so it is no part of the page there.
  const alone = heads.every(({ id }) => id === 'where') ? ' os-page__more--where' : '';
  return `<div class="os-page__more${alone}"><h2>${escapeHtml(heading)}</h2>${rows.join('')}</div>`;
}
