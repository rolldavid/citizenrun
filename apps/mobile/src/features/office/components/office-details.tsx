import type { OfficePartHead } from '@citizenrun/shared/pages/office-parts';
import {
  officePartHeads,
  presentBoard,
  presentBudget,
  presentControls,
  presentOfficialLinks,
  presentPay,
  presentVotes,
  presentWin,
} from '@citizenrun/shared/pages/office-parts';
import type { JSX, RefObject } from 'react';
import type { ViewInstance } from 'react-native';

import type { OfficeBlockProps } from './office-block';
import { OfficeBoard } from './office-board';
import { OfficeContactPoints } from './office-contact';
import { OfficeControls } from './office-controls';
import { OfficeElectoral } from './office-electoral';
import { OfficeLean } from './office-lean';
import { OfficePastHolders } from './office-past-holders';
import { OfficePay } from './office-pay';
import { OfficeResults } from './office-results';
import { OfficeVotes } from './office-votes';
import { OfficeWhere } from './office-where';
import { OfficeWin } from './office-win';
import { presentContact } from './present-office-contact';
import { presentLean } from './present-office-scores';

/** One part of the page behind a section link: its closed head, and how it is drawn once it is open. */
export type OfficePart = OfficePartHead & {
  draw: (opener: RefObject<ViewInstance | null>) => JSX.Element | null;
};

type Drawing = (
  block: OfficeBlockProps,
  opener: RefObject<ViewInstance | null>,
) => JSX.Element | null;

/** What each part draws. A part is asked for only where its head stands. */
const DRAWN: Readonly<Record<OfficePartHead['id'], Drawing>> = {
  votes: ({ data, t, ctx }) => <OfficeVotes rows={presentVotes(data.office, t, ctx)?.rows ?? []} />,
  electoral: (block) => <OfficeElectoral {...block} />,
  win: ({ data, t, ctx }) => (
    <OfficeWin sentences={presentWin(data.office, t, ctx.locale)?.sentences ?? []} />
  ),
  results: (block) => <OfficeResults {...block} />,
  pay: (block, opener) => (
    <OfficePay
      {...block}
      rows={presentPay(block.data.office, block.t, block.ctx, block.data.depth)}
      opener={opener}
    />
  ),
  controls: ({ data, t, ctx }) => (
    <OfficeControls
      powers={presentControls(data.office, t)}
      budget={presentBudget(data.office, t, ctx, data.depth)}
    />
  ),
  board: ({ data, t }) => <OfficeBoard rows={presentBoard(data.office, t, data.depth) ?? []} />,
  lean: ({ data, t }) => {
    const lean = presentLean(data.office, t);
    return lean === null ? null : <OfficeLean lean={lean} t={t} />;
  },
  past: (block, opener) => <OfficePastHolders {...block} opener={opener} />,
  where: ({ data, t }) => <OfficeWhere data={data} t={t} />,
  contact: ({ data, t }) => (
    <OfficeContactPoints
      data={data}
      block={presentContact(data, t)}
      links={presentOfficialLinks(data.office, t, data.contact !== null)}
      t={t}
    />
  ),
};

/**
 * The parts of the office's page behind their links. `mapped`: the map stands beside the page
 * already, so it is no part of its own.
 */
export function officeParts(block: OfficeBlockProps, mapped: boolean): OfficePart[] {
  const { data, t, ctx } = block;
  return officePartHeads(data.office, data.depth, t, ctx, data.pastHolders.total)
    .filter(({ id }) => id !== 'where' || !mapped)
    .map((head) => ({ ...head, draw: (opener) => DRAWN[head.id](block, opener) }));
}
