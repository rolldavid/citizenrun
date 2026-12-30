import { formatNumber, sentOrNull } from '@citizenrun/shared';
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
import {
  presentBoard,
  presentBudget,
  presentControls,
  presentElectoral,
  presentOfficialLinks,
  presentPay,
  presentVotes,
} from './present-office';
import type { OfficeDetailId } from './present-office';
import { presentContact } from './present-office-contact';
import { presentLean, presentNewestResult } from './present-office-scores';
import { presentWin } from './present-office-win';

/** One part of the page behind a section link: its name, what it says at a glance, and how it is drawn. */
export type OfficePart = {
  id: OfficeDetailId;
  title: string;
  line: string | null;
  draw: (opener: RefObject<ViewInstance | null>) => JSX.Element;
};

/**
 * The parts of the office's page behind their links, in one order for every office (D-1175). Each is
 * there only where the page has something to show in it, so no link opens an empty part. `mapped`:
 * the map stands beside the page already.
 */
export function officeParts(block: OfficeBlockProps, mapped: boolean): OfficePart[] {
  const { data, t, ctx } = block;
  const { office, depth } = data;
  const ended = sentOrNull(office.endedOn) !== null;
  const parts: OfficePart[] = [];
  const add = (
    id: OfficeDetailId,
    title: string,
    line: string | null,
    draw: OfficePart['draw'],
  ): void => {
    parts.push({ id, title, line, draw });
  };

  const votes = presentVotes(office, t, ctx);
  if (votes !== null) {
    add('votes', t('office:section.votes'), votes.line, () => <OfficeVotes rows={votes.rows} />);
  }
  if (!ended && depth.electoral !== null) {
    const electoral = presentElectoral(office, t, ctx, depth);
    add(
      'electoral',
      t('office:section.electoral'),
      electoral === null ? null : electoral.number.accessibilityLabel,
      () => <OfficeElectoral {...block} />,
    );
  }
  const win = ended ? null : presentWin(office, t, ctx.locale);
  if (win !== null) {
    add('win', t('office:section.win'), win.line, () => <OfficeWin sentences={win.sentences} />);
  }
  if (office.results.length > 0) {
    add('results', t('office:section.results'), presentNewestResult(office, t), () => (
      <OfficeResults {...block} />
    ));
  }
  const pay = presentPay(office, t, ctx, depth);
  if (pay.length > 0 || (sentOrNull(office.payYears)?.length ?? 0) > 0) {
    add('pay', t('office:section.pay'), null, (opener) => (
      <OfficePay {...block} rows={pay} opener={opener} />
    ));
  }
  const powers = presentControls(office, t);
  const budget = presentBudget(office, t, ctx, depth);
  if (powers.length > 0 || budget !== null) {
    add(
      'controls',
      powers.length > 0 ? t('office:section.controls') : t('office:section.budget'),
      null,
      () => <OfficeControls powers={powers} budget={budget} />,
    );
  }
  const board = ended ? null : presentBoard(office, t, depth);
  if (board !== null && board.length > 0) {
    add('board', t('office:section.board'), board[0]?.value.text ?? null, () => (
      <OfficeBoard rows={board} />
    ));
  }
  const lean = ended || office.lean.points === null ? null : presentLean(office, t);
  if (lean !== null) {
    add('lean', t('office:section.lean'), lean.bar.text, () => <OfficeLean lean={lean} t={t} />);
  }
  if (data.pastHolders.total > 0) {
    const { total } = data.pastHolders;
    add(
      'past',
      t('office:past.title'),
      t('office:past.terms', { count: total, total: formatNumber(total, ctx.locale) }),
      (opener) => <OfficePastHolders {...block} opener={opener} />,
    );
  }
  if (!mapped) {
    add('where', t('office:section.where'), null, () => <OfficeWhere data={data} t={t} />);
  }
  const contact = presentContact(data, t);
  const links = presentOfficialLinks(office, t, data.contact !== null);
  if ((contact?.rows.length ?? 0) > 0 || links.length > 0) {
    add('contact', t('office:contact.title'), null, () => (
      <OfficeContactPoints data={data} block={contact} links={links} t={t} />
    ));
  }
  return parts;
}
