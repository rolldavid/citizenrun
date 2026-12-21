// The Edward Farrar Utility District's warning of its May 2026 annual meeting, as the district's
// annual report for 2025 prints it: two commissioners for one year and one for three years.
import type { RulesFixture } from '../../../types.ts';
import { efudMeetingContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title:
      'Town of Waterbury: Edward Farrar Utility District annual report for 2025 (warning of the May 13, 2026 annual meeting)',
    url: 'https://www.waterburyvt.com/fileadmin/files/Elected_Boards/Water_Sewer_Commiss/General/EFUD_annual_reports/EFUD_report_2026_FINAL.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'a2e200b7debf5073142d2e756022144472cbadd5d42780ab9b6967085e56be0a',
  },
  contests: efudMeetingContests(
    2026,
    '2026-05-13',
    'WARNING OF THE ANNUAL MEETING OF THE EDWARD FARRAR UTILITY DISTRICT May 13, 2026',
  ),
  cases: [],
};
