import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { winPathSentences } from '@citizenrun/shared/win-path';

/** What it takes to win, a sentence each; [] for an office of which nothing is known. */
export function presentWin(office: OfficeDetail, t: TFunction, locale: string): string[] {
  const { result, votes } = winPathSentences(office.winPath, office, t, locale);
  return [...result, ...votes];
}
