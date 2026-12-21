// Reviewed PA county notices for local 2027 filings. The original URLs and
// evidence stay here, outside the form-access report and S12 form inventory.
// A release month is a prompt to review the issuer, never a candidate deadline.
import { z } from 'zod';

type Release = 'January' | 'end of January' | 'February';
type Notice = {
  readonly county: string;
  readonly geoid: `42${string}`;
  readonly publisher: string;
  readonly url: `https://${string}`;
  readonly evidence: string;
} & (
  | { readonly stage: 'primary guidance' | 'primary petitions'; readonly release: Release }
  | { readonly stage: 'independent papers'; readonly release: 'on request' }
);

const BUCKS = {
  county: 'Bucks',
  geoid: '42017',
  publisher: 'Bucks County Board of Elections',
  url: 'https://www.buckscounty.gov/1221/Running-For-Office',
} as const;

export const PA_NOTICE_CHECK = '2026-12-21';
export const PA_2027_NOTICES: readonly Notice[] = [
  {
    county: 'Berks',
    geoid: '42011',
    publisher: 'Berks County Election Services',
    url: 'https://www.berkspa.gov/departments/election-services/running-for-office/candidate-information',
    stage: 'primary guidance',
    release: 'January',
    evidence:
      'Information on running for office for the 2027 Municipal Primary will be available in January of 2027.',
  },
  {
    ...BUCKS,
    stage: 'primary petitions',
    release: 'end of January',
    evidence:
      'Nomination Petitions will be available in the Bucks County Board of Elections Office at the end of January.',
  },
  {
    county: 'Allegheny',
    geoid: '42003',
    publisher: 'Allegheny County Elections',
    url: 'https://www.alleghenycounty.us/Government/Elections/Candidate-and-Municipality-Resources',
    stage: 'primary petitions',
    release: 'February',
    evidence:
      'Petitions and other materials needed to run in the 2027 Primary Election will be available in February, 2027.',
  },
  {
    ...BUCKS,
    stage: 'independent papers',
    release: 'on request',
    evidence:
      'Nomination Papers will be available from the Bucks County Board of Elections Office upon request.',
  },
];

// Retire the prompts after the regular filing periods in the PA DOS 2027
// election calendar. Never reuse these notices for a special or later election.
// https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2027/2027-election-calendar.pdf
function prompt(day: string, notice: Notice): string | null {
  if (notice.release === 'on request') {
    return day > '2027-08-02' ? null : 'Issuer only. No automated requests.';
  }
  if (day > '2027-03-09') return null;
  const month = notice.release === 'February' ? '2027-02' : '2027-01';
  if (day.slice(0, 7) < month) return 'Upcoming';
  if (day.slice(0, 7) > month) return 'Recheck issuer';
  return 'Review this month';
}

/** Ops guidance only. Never modifies collection schedules, counts or coverage. */
export function formWatchLines(day: string): string[] {
  if (!z.iso.date().safeParse(day).success || day < PA_NOTICE_CHECK) return [];
  const rows = PA_2027_NOTICES.flatMap((notice) => {
    const action = prompt(day, notice);
    if (!action) return [];
    return [
      `| ${notice.county} (${notice.geoid}) | ${notice.stage} | ${notice.release} | ${action} |`,
    ];
  });
  if (!rows.length) return [];
  return [
    '',
    '#### Pennsylvania local forms expected in 2027',
    '',
    `County notices checked ${PA_NOTICE_CHECK}. These estimates concern availability only. See PA_2027_NOTICES in pipeline/ops/collection/form-watch.ts for issuer pages.`,
    '',
    '| County | Material | Availability | Review |',
    '|---|---|---|---|',
    ...rows,
    '',
    'Before S12 registration, compare the revised notice with the recorded text. Preserve the official URL, dated capture and scope. Respect access and reuse limits. Verify the original blank PDF and SHA-256, election, office, exact jurisdiction, ballot line and companion documents. Review any field map again.',
  ];
}
