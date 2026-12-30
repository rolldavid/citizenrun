import { officeFilingStanding } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';

// What the office's hook reads of the answer itself. The rest of the page's data is built with the
// page, which loads on demand (office.build.ts), so no first load carries it.

/** The office as it stands at `now`: an answer kept past the closing minute reads as closed. */
export function officeAt(office: OfficeDetail, now: Date): OfficeDetail {
  return office.filingStatus !== 'closed' && officeFilingStanding(office, now).state === 'closed'
    ? { ...office, filingStatus: 'closed' }
    : office;
}
