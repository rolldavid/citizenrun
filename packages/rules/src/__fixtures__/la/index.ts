import type { RulesFixture } from '../../types.ts';
import { fixture as la2023General } from './2023-general.fixtures.ts';
import { fixture as la2023GubernatorialParishCalendar } from './2023-gubernatorial-parish-calendar.fixtures.ts';
import { fixture as la2024GeneralParishFeeSchedule } from './2024-general-parish-fee-schedule.fixtures.ts';
import { fixture as la2024General } from './2024-general.fixtures.ts';
import { fixture as la2026GeneralParishCandidateList } from './2026-general-parish-candidate-list.fixtures.ts';
import { fixture as la2026GeneralParishFeeSchedule } from './2026-general-parish-fee-schedule.fixtures.ts';
import { fixture as la2026GeneralParishQualifying } from './2026-general-parish-qualifying.fixtures.ts';
import { fixture as la2026GeneralUsHouse } from './2026-general-us-house.fixtures.ts';
import { fixture as la2026General } from './2026-general.fixtures.ts';
import { fixture as la2026Spring } from './2026-spring.fixtures.ts';
import { fixture as la2027ElectionsCalendar } from './2027-elections-calendar.fixtures.ts';
import { fixture as la2027General } from './2027-general.fixtures.ts';

export const LA_FIXTURES: readonly RulesFixture[] = [
  la2023General,
  la2023GubernatorialParishCalendar,
  la2024GeneralParishFeeSchedule,
  la2024General,
  la2026GeneralParishCandidateList,
  la2026GeneralParishFeeSchedule,
  la2026GeneralParishQualifying,
  la2026GeneralUsHouse,
  la2026General,
  la2026Spring,
  la2027ElectionsCalendar,
  la2027General,
];
