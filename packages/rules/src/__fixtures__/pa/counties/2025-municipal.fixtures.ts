// The Department of State's 2025 calendar: Philadelphia's district attorney and one county office of
// each other type, on the May 20 municipal primary and the November 4 municipal election.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2025, DAYS_2025, PAPERS_2025, PETITIONS_2025, municipalYear } from './calendars.ts';
import { BERKS_CONTROLLER, BERKS_SHERIFF, BERKS_TREASURER, PHILADELPHIA_DISTRICT_ATTORNEY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'PA',
  source: CALENDAR_2025,
  contests: [
    {
      id: 'pa-2025-municipal-philadelphia-district-attorney-contests',
      office: PHILADELPHIA_DISTRICT_ATTORNEY,
      year: 2025,
      expect: municipalYear('2025-05-20', '2025-11-04'),
      quote: DAYS_2025,
    },
  ],
  cases: [
    {
      id: 'pa-2025-municipal-philadelphia-district-attorney-party-primary',
      office: PHILADELPHIA_DISTRICT_ATTORNEY,
      contest: { date: '2025-05-20', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-02-18',
          petitionOpens: '2025-02-18',
          closesOn: '2025-03-11',
          petitionDue: '2025-03-11',
          closesTime: null,
          withdrawalDeadline: '2025-03-26',
        },
      ],
      quote: PETITIONS_2025,
    },
    {
      id: 'pa-2025-municipal-philadelphia-district-attorney-independent',
      office: PHILADELPHIA_DISTRICT_ATTORNEY,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2025-03-12',
          petitionOpens: '2025-03-12',
          closesOn: '2025-08-01',
          petitionDue: '2025-08-01',
          closesTime: null,
        },
      ],
      quote: PAPERS_2025,
    },
    {
      id: 'pa-2025-municipal-berks-sheriff-party-primary',
      office: BERKS_SHERIFF,
      contest: { date: '2025-05-20', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-02-18',
          petitionOpens: '2025-02-18',
          closesOn: '2025-03-11',
          petitionDue: '2025-03-11',
          closesTime: null,
          withdrawalDeadline: '2025-03-26',
        },
      ],
      quote: PETITIONS_2025,
    },
    {
      id: 'pa-2025-municipal-berks-sheriff-independent',
      office: BERKS_SHERIFF,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2025-03-12',
          petitionOpens: '2025-03-12',
          closesOn: '2025-08-01',
          petitionDue: '2025-08-01',
          closesTime: null,
        },
      ],
      quote: PAPERS_2025,
    },
    {
      id: 'pa-2025-municipal-berks-treasurer-party-primary',
      office: BERKS_TREASURER,
      contest: { date: '2025-05-20', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-02-18',
          petitionOpens: '2025-02-18',
          closesOn: '2025-03-11',
          petitionDue: '2025-03-11',
          closesTime: null,
          withdrawalDeadline: '2025-03-26',
        },
      ],
      quote: PETITIONS_2025,
    },
    {
      id: 'pa-2025-municipal-berks-treasurer-independent',
      office: BERKS_TREASURER,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2025-03-12',
          petitionOpens: '2025-03-12',
          closesOn: '2025-08-01',
          petitionDue: '2025-08-01',
          closesTime: null,
        },
      ],
      quote: PAPERS_2025,
    },
    {
      id: 'pa-2025-municipal-berks-controller-party-primary',
      office: BERKS_CONTROLLER,
      contest: { date: '2025-05-20', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-02-18',
          petitionOpens: '2025-02-18',
          closesOn: '2025-03-11',
          petitionDue: '2025-03-11',
          closesTime: null,
          withdrawalDeadline: '2025-03-26',
        },
      ],
      quote: PETITIONS_2025,
    },
    {
      id: 'pa-2025-municipal-berks-controller-independent',
      office: BERKS_CONTROLLER,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2025-03-12',
          petitionOpens: '2025-03-12',
          closesOn: '2025-08-01',
          petitionDue: '2025-08-01',
          closesTime: null,
        },
      ],
      quote: PAPERS_2025,
    },
  ],
};
