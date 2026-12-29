import type { CardContext } from '@citizenrun/cards';
import type { DeclarationView, OfficeSummary, TFunction } from '@citizenrun/shared';

import type { OfficeRowProps } from '@/ui/components/office-row';
import { presentOfficeRow } from '@/ui/present/present-office-row';

import type { RunningEntry } from '../view-models/own-profile.types';

/**
 * Who can see a run, in one line. A filed run says so whatever else is true of it; a public one
 * says whether the office's page still lists it; every other run is the runner's alone.
 */
export function runningLine(declaration: DeclarationView, t: TFunction): string {
  if (declaration.candidacyId !== null) {
    return t('profile:running.filed');
  }
  if (declaration.isPublic) {
    return declaration.publicListed
      ? t('profile:running.public')
      : t('profile:running.publicUnlisted');
  }
  return t('profile:running.private');
}

/** The office without its deadline in the win line, where the row's closing line gives the date. */
function withoutSaidDeadline(office: OfficeSummary): OfficeSummary {
  const { ballot } = office.winLine;
  return ballot === null || office.filingDeadline === null
    ? office
    : { ...office, winLine: { ...office.winLine, ballot: { ...ballot, deadline: null } } };
}

/**
 * A run as a row of the Running tab (SCR-profile): the office as every list words it, with who can
 * see the run in the place of the pay line, and the run plan as where it leads. It carries no tag
 * and no action.
 */
export function presentRunningRow(
  entry: RunningEntry,
  t: TFunction,
  ctx: CardContext,
): Omit<OfficeRowProps, 'testID'> {
  return {
    ...presentOfficeRow(withoutSaidDeadline(entry.declaration.office), t, ctx),
    line: runningLine(entry.declaration, t),
    tag: null,
    action: null,
    href: entry.href,
  };
}
