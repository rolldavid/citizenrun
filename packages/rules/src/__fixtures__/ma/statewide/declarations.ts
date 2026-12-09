// The roll declarations of Massachusetts's statewide rules (PIPE-rules-fixtures rule 5), one per
// track set and track the fixtures exercise: the Secretary of the Commonwealth's 2022, 2024 and 2026
// publications give three contest years for each.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const PARTISAN = 'ma_partisan';

const NEVER =
  'Every filing day is a Tuesday the statute fixes: the last Tuesday in May (25 to 31 May), the first Tuesday in June (1 to 7 June) or the last Tuesday in August (25 to 31 August), M.G.L. c. 53, ss. 10 and 48; the registrars day is the twenty-eighth day before it (s. 7), a Tuesday from 27 April to 3 May, 4 to 10 May or 28 July to 3 August. The legal holidays of c. 4, s. 7, cl. Eighteenth that can be a Tuesday (1 January, 19 June, 4 July, 11 November, 25 December and the Mondays after a Sunday) fall in none of those weeks, its other days are Mondays or a Thursday, and a Tuesday is never a Sunday: c. 4, s. 9 moves no date.';

export const MA_STATEWIDE_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ma.ma_partisan.party_primary',
    trackSet: PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER },
  },
  {
    id: 'ma.ma_partisan.independent',
    trackSet: PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER },
  },
];
