// Test-only: one family's rules part run alone, as its family test runs it (D-951).
import { composeStateRules } from '../compose.ts';
import type { StateHolidays, StateRulesPart } from '../compose.ts';
import { federalHolidays } from '../dates.ts';
import type { StateRules } from '../types.ts';

/** The federal legal public holidays (`federalHolidays`) as the state's holiday calendar. */
export function federalHolidayCalendar(state: string): StateHolidays {
  return (year) => ({ state, year, holidays: federalHolidays(year) });
}

/**
 * The part composed alone with `holidays`, or with the federal list when none are given (a family
 * other than the statewide one gives none, unless its state's registered module has holidays).
 */
export function partRulesForTest(
  state: string,
  part: StateRulesPart,
  holidays?: StateHolidays,
): StateRules {
  return composeStateRules({
    state,
    holidays: holidays ?? federalHolidayCalendar(state),
    parts: [part],
  });
}
