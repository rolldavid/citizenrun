import type { IssueId, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { IssueIcon } from '../art/issue-icon.tsx';
import { camelKey } from '../model/keys.ts';

// A topic of Explore as the server writes it into a page: the app's own tile and short name.

/** The short name of an issue ("Rent"), as the app's chips and canvases have it. */
export function issueShortLabel(id: IssueId, t: TFunction): string {
  return t(`common:issueShort.${camelKey(id)}`);
}

/** An issue's tile: its icon, `icon` points wide, in the middle of a tinted square of `side` points. */
export function renderIssueTile(
  id: IssueId,
  colors: { icon: string; tint: string },
  { side, corner, icon }: { side: number; corner: number; icon: number },
): string {
  const at = (side - icon) / 2;
  const [length, round] = [String(side), String(corner)];
  return (
    `<svg width="${length}" height="${length}" viewBox="0 0 ${length} ${length}" aria-hidden="true" focusable="false">` +
    `<rect width="${length}" height="${length}" rx="${round}" fill="${colors.tint}"/>` +
    `${renderToStaticMarkup(createElement(IssueIcon, { id, x: at, y: at, size: icon, fill: colors.icon }))}</svg>`
  );
}
