// The May 3, 2027 municipal election of the towns on the May date, as the Secretary of the State's
// published calendar gives it: the write-in registration's last day, the fourteenth day before early
// voting starts on Sunday, April 18, falls on Sunday, April 4, and moves to Monday, April 5 under
// Conn. Gen. Stat. § 9-2 (the published roll of this family's write-in rule).
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { MAY_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2027-may',
  source: {
    title: "Office of the Secretary of the State, May 3, 2027, Municipal Election Calendar (Rev. 11.25.26)",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2027/final-draft-may-2027-municipal-calendar.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'a0fdd323f8bf164cba5f02542fe22cae05a9a3e38c775de5cbf0db322c7f4ec9',
  },
  year: 2027,
  offices: MAY_OFFICES,
  primary: '2027-03-08',
  election: '2027-05-03',
  primaryPetitionDue: '2027-02-02',
  nominatingPetitionDue: '2027-02-02',
  writeInOpens: '2027-02-02',
  writeInCloses: '2027-04-05',
  datesQuote: "Primary March 8, 2027 Municipal Election Early Voting April 18, 2027- May 1, 2027 Election Day May 3, 2027",
  primaryQuote: "February 2, 2027, at 4:00 p.m. (Tuesday) Registrars Deadline for registrars to receive primary petitions.",
  generalQuote: "February 2, 2027 (Tuesday) Secretary of the State The Secretary of the State may begin receiving write-in candidate registrations. (C.G.S. Sec. 9-373a) … February 2, 2027, at 4:00 p.m. (Tuesday) Municipal Clerks Deadline for municipal clerks to receive nominating petitions. … April 5, 2027, at 4:00 p.m. (Monday) Secretary of the State Deadline for the Secretary of the State to receive write-in candidates to registration. (C.G.S. Sec. 9-373a; 9-2)",
});
