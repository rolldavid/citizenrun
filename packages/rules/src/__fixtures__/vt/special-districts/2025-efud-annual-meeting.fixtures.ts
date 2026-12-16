// The minutes of the Edward Farrar Utility District's May 2025 annual meeting, as the district's
// annual report for 2025 prints them.
import type { RulesFixture } from '../../../types.ts';
import { efudMeetingContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title:
      'Town of Waterbury: Edward Farrar Utility District annual report for 2025 (minutes of the May 14, 2025 annual meeting)',
    url: 'https://www.waterburyvt.com/fileadmin/files/Elected_Boards/Water_Sewer_Commiss/General/EFUD_annual_reports/EFUD_report_2026_FINAL.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'a2e200b7debf5073142d2e756022144472cbadd5d42780ab9b6967085e56be0a',
  },
  contests: efudMeetingContests(
    2025,
    '2025-05-14',
    'MINUTES OF THE ANNUAL MEETING OF THE EDWARD FARRAR UTILITY DISTRICT Wednesday, May 14, 2025',
  ),
  cases: [],
};
