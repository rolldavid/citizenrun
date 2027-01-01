import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { localOption } from './legistar-model.ts';
import { LocalSourceError } from './legistar.ts';
import {
  PlatformRequestError,
  chooseMainMeetingBody,
  escribeCalendarMeetings,
  escribeHost,
  escribeMeetingId,
  escribeMeetingList,
  escribeMeetingUrl,
  eventContent,
  isGoverningMeetingBody,
  isStaffOrNonVotingLabel,
  loadPlatformClients,
  meetingEvent,
  normalizeRosterHolderName,
  parseEscribeCalendarMeetings,
  parseEscribeMeeting,
  parseEscribeMeetingList,
  parsePrimegovDocument,
  parsePrimegovMeetings,
  parsePrimegovMinutesText,
  platformClientOf,
  platformClientsIn,
  platformClientsOfBody,
  platformDigits,
  primegovCompiledPdfUrl,
  primegovDocumentUrl,
  primegovHost,
  primegovMeetings,
  readEscribeMeeting,
  readPlatformRoster,
  readPlatformVotes,
  readPrimegovMeeting,
  rosterLine,
  rosterRows,
  scanUnitWebsites,
  selectNewestRosterMeeting,
} from './primegov-escribe.ts';
import type { DocumentMeeting, PlatformDocumentRead, PlatformMeeting } from './primegov-escribe.ts';

// Every fixture below is made up. Each reproduces the markup of a real portal page as read on
// 2026-12-16 (a PrimeGov meeting list, a compiled HTML agenda, minutes compiled from a document,
// an eScribe home page and minutes page), with made-up places, names, numbers and items. The
// public speakers, addresses and phone numbers are planted to prove they never reach a row.

const HTML = 'text/html; charset=utf-8';
const JSON_TYPE = 'application/json; charset=utf-8';

function harness(script: (url: URL, req: FetchRequest) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

function html(body: string): Answer {
  return { body, contentType: HTML };
}

// --- PrimeGov fixtures ---

const PRIMEGOV_LIST = [
  {
    id: 5101,
    meetingTypeId: 1,
    committeeId: 7,
    dateTime: '2025-03-04T17:00:00',
    date: 'Mar 04, 2025',
    time: '05:00 PM',
    title: 'City Council - Regular',
    location: '',
    documentList: [
      { id: 1, templateId: 40001, templateName: 'HTML Agenda', compileOutputType: 3, link: null },
      { id: 2, templateId: 40002, templateName: 'HTML Minutes', compileOutputType: 3, link: null },
      { id: 3, templateId: 40002, templateName: 'Minutes', compileOutputType: 1, link: null },
      {
        id: 4,
        templateId: 40003,
        templateName: 'Packet',
        compileOutputType: 1,
        link: 'https://fixtureville.primegov.com/Public/CompiledDocument?meetingTemplateId=40003',
      },
      {
        id: 5,
        templateId: 40004,
        templateName: 'Agenda',
        compileOutputType: 1,
        link: 'https://files.example.org/agenda.pdf',
      },
    ],
  },
  {
    id: 5102,
    committeeId: 9,
    dateTime: '2025-03-06T09:00:00',
    time: '09:00 AM',
    title: 'Parks Board Meeting',
    documentList: [
      { id: 6, templateId: 40010, templateName: 'Notice of Cancellation', compileOutputType: 1 },
    ],
  },
  { id: 5103, dateTime: null, title: 'No date', documentList: [] },
  {
    id: 5104,
    committeeId: null,
    dateTime: '2025-03-11T17:00:00',
    time: '05:00 PM',
    title: 'Call 555-201-3344 for the Council Workshop',
    documentList: [],
  },
];

const PRIMEGOV_AGENDA = `<!DOCTYPE html><html><head><title>Meeting</title></head><body>
<div class="modal fade" id="ItemSubscriptionModal"><label>Enter your email address</label><input type="email"></div>
<div id="MeetingContents" role="main"><html lang="en"><head><title>City Council Meeting  - 3/4/2025 5:00:00 PM</title></head><body>
<table><tbody>
<tr><td> </td><td><span><strong>City Council</strong></span></td></tr>
<tr><td> </td><td><span><strong><u>5:00 PM March 4, 2025</u></strong></span></td></tr>
<tr><td> </td><td><span><strong>Rowan Fairweather, Mayor</strong></span></td></tr>
<tr><td> </td><td><span><strong>Council Members:</strong></span></td></tr>
<tr><td> </td><td><span><strong>Imogen Castellanos..........Ward 1</strong></span></td></tr>
<tr><td> </td><td><span><strong>Theo Okonkwo.....................Ward 2</strong></span></td></tr>
<tr><td> </td><td><span><strong>Lee A. Whitcombe, Jr...........Ward 3</strong></span></td></tr>
<tr><td> </td><td><span><strong>Priya Ramaswamy, Vice Mayor, Ward 4</strong></span></td></tr>
<tr><td> </td><td><span><strong>Dana Holloway, City Manager</strong></span></td></tr>
<tr><td> </td><td><span><strong>Morgan Petrakis, City Clerk</strong></span></td></tr>
<tr><td colspan="2"><div><strong>100 Main Street • Council Chamber</strong></div></td></tr>
</tbody></table>
<table><tbody>
<tr class='section-row'><td class='number-cell-section'><strong>I.</strong></td><td class='section-heading'><div class='item-cell'><p><strong>Call to Order</strong></p></div></td></tr>
<tr class='section-row'><td class='number-cell-section'><strong>II.</strong></td><td class='section-heading'><div class='item-cell'><p><strong>Consent Docket</strong></p></div></td></tr>
<tr><td colspan='2'><div class='meeting-item' data-itemid='880001' data-hasattachments='True'><table class='item-table'><tr><td class='attachment-cell'><div class='pull-left attachment-icon-holder'></div></td><td class='number-cell'><span>A.</span></td><td class='item-cell'><div class='agenda-item' id='AgendaItem_880001'><p><span><u>Resolution</u> approving the fixture street tree plan.</span></p></div><div class="item_contents" id="agenda_item_area_880001"><div class="attachment-holder"><a href="/api/compilemeetingattachmenthistory/historyattachment/?historyId=11111111-2222-3333-4444-555555555555">MEMO</a></div></div></td></tr></table></div></td></tr>
<tr><td colspan='2'><div class='meeting-item' data-itemid='880002'><table class='item-table'><tr><td class='attachment-cell'></td><td class='number-cell'><span>B.</span></td><td class='item-cell'><div class='agenda-item' id='AgendaItem_880002'><p>Joint use agreement for the property at 742 Evergreen Terrace.</p></div></td></tr></table></div></td></tr>
</tbody></table>
</body></html></div>
<script>var x = 1;</script>
</body></html>`;

const vote = (rows: readonly (readonly [string, string, string])[]) =>
  `<table role="presentation"><tr><td><table role="presentation">${rows
    .map(
      ([label, count, names]) =>
        `<tr><td><p><span>${label}</span></p></td><td><p><span>${count}</span></p></td><td><p><span>${names}</span></p></td></tr>`,
    )
    .join('')}</table><p></td></tr></table>`;

const item = (id: string, number: string, file: string, title: string) =>
  `<table cellspacing="0" class="item-table-fromdocx" data-id="${id}" data-itemid="${id}" role="presentation"><tr><td class="attachmentCell" id="attachment-icon-${id}"><div></div></td><td><p><span>${number}</span></p></td><td class="agenda-item" id="AgendaItem_${id}" data-itemid="${id}"><table role="presentation"><tr><td><p><span>${file}</span></p></td><td><p><span>${title}</span></p></td></tr></table><p><div class="item_contents" id="agenda_item_area_${id}"><div class="attachment-holder"><a href="/viewer/preview?id=0">030425-staff report</a></div></div></td></tr></table>`;

const section = (id: string, title: string) =>
  `<table cellspacing="0" class="item-table-fromdocx" data-id="${id}" data-sectionid="9${id}" data-hasattachments="False" role="presentation"><tr><td class="attachmentCell"><div></div></td><td><p><span>${title}</span></p></td><td class="optionalButtonsCell"></td></tr></table>`;

const para = (text: string) =>
  `<table role="presentation"><tr><td><p><span>${text}</span></p></td></tr></table>`;

const PRIMEGOV_MINUTES = `<!DOCTYPE html><html><head><title>Meeting</title></head><body>
<div id="MeetingContents" role="main"><html><head><meta name="generator" content="Aspose.Words for .NET"><title></title></head><body><div>
<table role="presentation"><tr><td colspan="3"><p><span>CITY COUNCIL MINUTES</span></p><p><span>TUESDAY, MARCH 4, 2025</span></p><p><span>500 W. HARBOR BOULEVARD</span></p></td></tr>
<tr><td colspan="2"><p><span>Imogen Castellanos, 1st District </span></p><p><span>Theo Okonkwo, 2nd District </span></p></td>
<td><p><span>Priya Ramaswamy, Vice Mayor, 3rd District </span></p><p><span>Dr. Elias Brandt-Suarez, 4th District </span></p></td></tr>
<tr><td colspan="2"><p><span>Dana Holloway, City Manager </span></p><p><span>Morgan Petrakis, City Clerk</span></p></td><td><p><br><span>Rowan Fairweather, Mayor</span></p></td></tr></table>
${section('7001', 'CALL TO ORDER')}
${para('At 5:02 PM, Mayor Fairweather called the meeting to order.')}
<table role="presentation"><tr><td><p><span>Councilmembers Present: Castellanos, Okonkwo, Ramaswamy</span></p><p><span>Councilmembers Absent: Brandt-Suarez</span></p></td></tr></table>
${section('7002', 'CONSENT CALENDAR')}
${para('A motion was made by Councilwoman Castellanos, seconded by Vice Mayor Ramaswamy, to approve Consent Calendar Items 1 – 2. The motion carried by the following vote:')}
${vote([
  ['Yes:', '3', 'Castellanos, Okonkwo, Ramaswamy'],
  ['No:', '0', 'None'],
  ['Absent:', '1', 'Brandt-Suarez'],
])}
${item('61001', '1.', '25-0101', 'Recommendation to approve the fixture sidewalk repair contract.')}
${para('A motion was made by Councilwoman Castellanos, seconded by Vice Mayor Ramaswamy, to approve recommendation on the Consent Calendar. The motion carried by the following vote:')}
${vote([
  ['Yes:', '3', 'Castellanos, Okonkwo, Ramaswamy'],
  ['No:', '0', 'None'],
  ['Recused:', '0', 'None'],
  ['Absent:', '1', 'Brandt-Suarez'],
])}
${item('61002', '2.', '25-0102', 'Recommendation to accept the grant for the lot at 18 Cedar Lane.')}
${para('A motion was made by Councilwoman Castellanos, seconded by Vice Mayor Ramaswamy, to approve recommendation on the Consent Calendar. The motion carried by the following vote:')}
${vote([
  ['Yes:', '3', 'Castellanos, Okonkwo, Ramaswamy'],
  ['No:', '0', 'None'],
  ['Absent:', '1', 'Brandt-Suarez'],
])}
${section('7003', 'PUBLIC COMMENT')}
${para('Pat Quillfeather spoke. Jordan Example spoke; and submitted a handout (call 555-201-9876).')}
${section('7004', 'REGULAR AGENDA')}
${item('61003', '3.', '25-0103', 'Recommendation to amend the fixture parking ordinance.')}
${para('A motion was made by Councilmember Okonkwo, seconded by Councilwoman Castellanos, to approve recommendation, as amended. The motion carried by the following vote:')}
${vote([
  ['Yes:', '2', 'Castellanos and Okonkwo'],
  ['No:', '1', 'Ramaswamy'],
  ['Absent:', '1', 'Brandt-Suarez'],
])}
${para('A motion was made by Vice Mayor Ramaswamy, seconded by Councilmember Okonkwo, to refer the item to committee. The motion failed by the following vote:')}
${vote([
  ['Yes:', '1', 'Ramaswamy'],
  ['No:', '2', 'Castellanos, Okonkwo'],
  ['Absent:', '1', 'Brandt-Suarez'],
])}
${para('Avery Lindqvist spoke.')}
${item('61004', '4.', '25-0104', 'Recommendation to receive the fixture budget report.')}
${para('A motion was made by Councilmember Okonkwo, seconded by Councilwoman Castellanos, to receive and file. The motion carried by the following vote:')}
${vote([
  ['Yes:', '4', 'Castellanos, Okonkwo, Ramaswamy'],
  ['No:', '0', 'None'],
])}
${section('7005', 'ADJOURNMENT')}
</div></body></html></div></body></html>`;

const PG_MEETING: DocumentMeeting = {
  platform: 'primegov',
  client: 'fixtureville',
  id: '5101',
  date: '2025-03-04',
  bodyId: '7',
  url: null,
};

// --- eScribe fixtures ---

const ES_GUID = '0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0';
const ES_GUID_2 = '11112222-3333-4444-8555-666677778888';

const ESCRIBE_HOME = `<!DOCTYPE html><html><body><main>
<div class="upcoming-meeting-container"><div class="calendar-item"><div class="meeting-header"><div class="meeting-title"><h3 class="meeting-title-heading"><a tabIndex='0' aria-label='City Council - Regular Meeting Wednesday, March 05, 2025 @ 6:00 PM' href='/Meeting.aspx?Id=${ES_GUID}&lang=English' target='_blank' class='link'>City Council - Regular Meeting</a></h3></div>
<div class="meeting-content"><div class="date-title"><div class="meeting-date">Wednesday, March 05, 2025 @ 6:00 PM</div><div class="startLocation" data-original-title='Council Chamber<br/>100 Main Street, Fixtureville'>Council Chamber</div>
<a class="RTSAcitve link" title="Request to Speak" href='/Meeting.aspx?Id=${ES_GUID}&lang=English'>Speak</a>
<a class="DelegationRequest link" href='/DelegationRequest.aspx?PortalId=aaaa&MeetingId=${ES_GUID}&lang=English'>Delegation</a></div></div></div>
<div class="itemResources"><div class="package-list"><ul class="resource-list">
<li class="packageType"><ul class="inline-package-collection"><li><span class="packageName">Agenda</span></li>
<li class="resource-link"><a href='/Meeting.aspx?Id=${ES_GUID}&Agenda=Agenda&lang=English' class="link" aria-label='Agenda (HTML) for City Council - Regular Meeting 05 March 2025'>HTML</a></li>
<li class="resource-link"><a href='/FileStream.ashx?DocumentId=501' class="link" aria-label='Agenda (PDF) for City Council - Regular Meeting 05 March 2025'>PDF</a></li></ul></li>
<li class="packageType"><ul class="inline-package-collection"><li><span class="packageName">Minutes</span></li>
<li class="resource-link"><a href='/Meeting.aspx?Id=${ES_GUID}&Agenda=PostMinutes&lang=English' class="link" aria-label='Minutes (HTML) for City Council - Regular Meeting 05 March 2025'>HTML</a></li></ul></li>
</ul></div></div></div></div>
<div class="upcoming-meeting-container"><div class="calendar-item"><div class="meeting-header"><div class="meeting-title"><h3 class="meeting-title-heading"><span tabindex="0" aria-label="Planning Commission - Regular Meeting Tuesday, March 11, 2025 @ 5:30 PM">Planning Commission - Regular Meeting</span></h3></div>
<div class="meeting-content"><div class="date-title"><div class="meeting-date">Tuesday, March 11, 2025 @ 5:30 PM</div>
<a class="PublicCommentAcitve link" href='/Meeting.aspx?Id=${ES_GUID_2}&lang=English'>Comment</a>
<a class='link' href='/VideoStream.aspx?MeetingId=${ES_GUID_2}'>Video</a></div></div></div></div></div>
<div class="upcoming-meeting-container"><div class="calendar-item"><div class="meeting-header"><h3 class="meeting-title-heading">No date here</h3></div></div></div>
</main></body></html>`;

const motion = (opts: {
  moved: string;
  text: string;
  voters: readonly (readonly [string, string])[];
  result: string;
}) =>
  `<LI class='AgendaItemMotion'><DIV class='PreMotionText RichText'></DIV><DIV class='Number'></DIV><DIV class='MovedBy'><SPAN class='Label'>Motion made by:</SPAN><SPAN class='Value'>${opts.moved}</SPAN></DIV><DIV class='MotionText RichText'><p>${opts.text}</p></DIV><BR /><TABLE class='MotionVoters'>${opts.voters
    .map(
      ([label, names]) =>
        `<TR><TD class='VoterVote' colspan='1' headers=''>${label}</TD><TD class='VotesUsers' colspan='1' headers=''>${names}</TD></TR>`,
    )
    .join(
      '',
    )}<TR><TD class='VotesUsers' colspan='1' headers=''></TD></TR></TABLE><BR /><DIV class='MotionResult'><BR />${opts.result}</DIV><DIV class='PostMotionText RichText'></DIV></LI>`;

const esItem = (n: number, counter: string, title: string, content: string, heading = 'H2') =>
  `<DIV class='AgendaItemContainer indent'><DIV class='AgendaItem AgendaItem${String(n)}'><DIV class='AgendaItemTitleRow'><${heading} Id='AgendaItemAgendaItem${String(n)}TitleHeader'><DIV class='AgendaItemCounter'>${counter}</DIV><DIV class='AgendaItemNavigate indent'><DIV class='AgendaItemTitle'><a tabindex='0' href="javascript:SelectItem(${String(n)});">${title}</a></DIV></DIV></${heading}></DIV>${content}</DIV><DIV></DIV></DIV>`;

const ESCRIBE_MINUTES = `<!DOCTYPE html><html><body><form method="post"><main class="container body-content">
<ARTICLE class='Meeting row'><SECTION class='Agenda'><DIV><HEADER class='AgendaHeader'>
<H1 Id='AgendaHeaderTitle' class='AgendaHeaderTitle'>Fixtureville<br/>City Council</H1><P class='AgendaHeaderSubTitle'>Minutes</P>
<DIV class='AgendaHeaderDetails'><DIV class='AgendaTimeContainer'><DIV class='AgendaMeetingTime Value'><SPAN class='AgendaMeetingTimeStart'><TIME datetime='2025-03-05 18:00'><SPAN class='Date'>March 05, 2025</SPAN></TIME></SPAN></DIV></DIV>
<DIV class='AgendaMeetingLocation'><DIV class='Location'>Council Chamber</DIV><DIV class='Address1'>100 Main Street, Fixtureville</DIV></DIV></DIV>
<DIV class='AgendaHeaderAttendance'><DIV class='AgendaHeaderAttendanceTable'>
<DIV><DIV class='Label'>Present:</DIV><DIV class='Value'><UL><LI>Mayor R. Fairweather,&nbsp;</LI><LI>I. Castellanos,&nbsp;</LI><LI>T. Okonkwo,&nbsp;</LI><LI> and P. Ramaswamy&nbsp;</LI></UL></DIV></DIV>
<DIV><DIV class='Label'>Regrets:</DIV><DIV class='Value'><UL><LI>Councillor E. Brandt-Suarez</LI></UL></DIV></DIV>
<DIV><DIV class='Label'>Also Present:</DIV><DIV class='Value'><UL><LI><p>D. Holloway, M. Petrakis</p><p>The meeting is called to order at 6:01 PM.</p></LI></UL></DIV></DIV>
</DIV></DIV><HR class='AgendaHeaderSeparator' /></HEADER>
<DIV class='AgendaItems'>
${esItem(1, '1.', 'Disclosures of Pecuniary Interest', `<DIV class='AgendaItemContentRow indent'><DIV class='AgendaItemMinutes RichText'><p>None.</p></DIV></DIV>`)}
${esItem(
  2,
  '2.',
  'Fixture Transit Plan',
  `<DIV class='AgendaItemContentRow indent'><DIV class='AgendaItemDescription RichText'><p>The fixture transit plan for the east corridor.</p></DIV><UL class='AgendaItemMotions'>${motion(
    {
      moved: 'T. Okonkwo',
      text: 'That the fixture transit plan BE APPROVED.',
      voters: [
        ['Yeas: (3)', 'I. Castellanos, Mayor R. Fairweather,  and T. Okonkwo'],
        ['Nays: (1)', 'P. Ramaswamy'],
        ['Absent: (1)', 'E. Brandt-Suarez'],
      ],
      result: 'Motion Passed (3 to 1)',
    },
  )}${motion({
    moved: 'P. Ramaswamy',
    text: 'That the plan BE REFERRED back to staff.',
    voters: [
      ['Yeas: (1)', 'P. Ramaswamy'],
      ['Nays: (3)', 'I. Castellanos, Mayor R. Fairweather, and T. Okonkwo'],
    ],
    result: 'Motion Failed (1 to 3)',
  })}</UL></DIV>`,
)}
${esItem(
  3,
  '3.',
  'Confirmation of the Minutes',
  `<DIV class='AgendaItemContentRow indent'><UL class='AgendaItemMotions'>${motion({
    moved: 'I. Castellanos',
    text: 'That the minutes BE NOTED.',
    voters: [],
    result: 'Motion Passed',
  })}</UL></DIV>`,
)}
<DIV>${esItem(
  15,
  '3.1',
  'Rezoning application for 18 Cedar Lane',
  `<DIV class='AgendaItemContentRow indent'><DIV class='AgendaItemDescription RichText'><p>Owner contact: 555-201-4321.</p></DIV><UL class='AgendaItemMotions'>${motion(
    {
      moved: 'T. Okonkwo',
      text: 'That the application at 18 Cedar Lane BE REFUSED.',
      voters: [['Yeas: (4)', 'I. Castellanos, Mayor R. Fairweather, T. Okonkwo, and P. Ramaswamy']],
      result: 'Motion Passed (4 to 0)',
    },
  )}</UL></DIV>`,
  'H3',
)}</DIV>
${esItem(
  4,
  '4.',
  'Fixture Library Hours',
  `<DIV class='AgendaItemContentRow indent'><UL class='AgendaItemMotions'>${motion({
    moved: 'P. Ramaswamy',
    text: 'That the library hours BE EXTENDED.',
    voters: [['Yeas: (5)', 'I. Castellanos, T. Okonkwo, and P. Ramaswamy']],
    result: 'Motion Passed (5 to 0)',
  })}</UL></DIV>`,
)}
${esItem(5, '5.', 'Delegations', `<DIV class='AgendaItemContentRow indent'><DIV class='AgendaItemMinutes RichText'><p>Pat Quillfeather spoke about the library.</p></DIV></DIV>`)}
</DIV></DIV></SECTION></ARTICLE></main></form>
<div id="VoteContainerTemplate" style="display:none"><div><div class="VoteHeader"><span class="Vote"></span> ( <span class="count">0</span> )</div></div></div>
</body></html>`;

const ESCRIBE_UNPOSTED = `<!DOCTYPE html><html><body><form method="post"><nav class="navbar"><a href="#">Minutes</a></nav><main class="container body-content"> </main></form></body></html>`;

const ES_MEETING: DocumentMeeting = {
  platform: 'escribe',
  client: 'fixtureville',
  id: ES_GUID,
  date: '2025-03-05',
  bodyId: null,
  url: null,
};

/** Every string value anywhere in `value`. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

function expectNoPersonalData(value: unknown): void {
  for (const text of strings(value)) {
    expect(looksPersonal(text), text).toBe(false);
    expect(text).not.toMatch(/Quillfeather|Jordan Example|Avery Lindqvist|Holloway|Petrakis/);
  }
}

describe('portal hosts, URLs and ids', () => {
  it('builds each client host and refuses a client name that is not one', () => {
    expect(primegovHost('fixtureville')).toBe('fixtureville.primegov.com');
    expect(escribeHost('fixtureville')).toBe('pub-fixtureville.escribemeetings.com');
    expect(() => primegovHost('Fixture Ville')).toThrow(PlatformRequestError);
    expect(() => escribeHost('../x')).toThrow(PlatformRequestError);
    expect(primegovDocumentUrl('fixtureville', '40002')).toBe(
      'https://fixtureville.primegov.com/Portal/Meeting?meetingTemplateId=40002',
    );
    expect(() => primegovDocumentUrl('fixtureville', '4x')).toThrow(PlatformRequestError);
    expect(escribeMeetingUrl('fixtureville', ES_GUID.toUpperCase(), 'minutes')).toBe(
      `https://pub-fixtureville.escribemeetings.com/Meeting.aspx?Id=${ES_GUID}&Agenda=PostMinutes&lang=English`,
    );
    expect(() => escribeMeetingUrl('fixtureville', 'not-a-guid', 'agenda')).toThrow(
      PlatformRequestError,
    );
  });

  it('keeps digit ids and hashes others per platform', () => {
    expect(platformDigits('primegov', '5101')).toBe('5101');
    const a = platformDigits('escribe', ES_GUID);
    expect(a).toMatch(/^\d{1,15}$/);
    expect(platformDigits('escribe', ES_GUID)).toBe(a);
    expect(platformDigits('primegov', ES_GUID)).not.toBe(a);
  });

  it('tells a portal client from the vendor and other platforms', () => {
    expect(platformClientOf('https://fixtureville.primegov.com/public/portal')).toEqual({
      platform: 'primegov',
      client: 'fixtureville',
      host: 'fixtureville.primegov.com',
    });
    expect(platformClientOf('https://pub-fixtureville.escribemeetings.com/?Year=2025')).toEqual({
      platform: 'escribe',
      client: 'fixtureville',
      host: 'pub-fixtureville.escribemeetings.com',
    });
    expect(platformClientOf('https://www.primegov.com/')).toBeNull();
    expect(platformClientOf('https://www.escribemeetings.com/privacy-policy/')).toBeNull();
    expect(platformClientOf('https://fixtureville.escribemeetings.com/')).toBeNull();
    expect(platformClientOf('https://fixtureville-ok.municodemeetings.com/')).toBeNull();
    expect(platformClientOf('not a url')).toBeNull();
  });

  it('reads the meeting id of an eScribe meeting link', () => {
    expect(
      escribeMeetingId(
        `https://pub-x.escribemeetings.com/Meeting.aspx?Id=${ES_GUID.toUpperCase()}&lang=English`,
      ),
    ).toBe(ES_GUID);
    expect(escribeMeetingId('https://pub-x.escribemeetings.com/Meeting.aspx?Id=7')).toBeNull();
    expect(
      escribeMeetingId(`https://pub-x.escribemeetings.com/Sharing.aspx?Id=${ES_GUID}`),
    ).toBeNull();
  });
});

describe('PrimeGov meetings', () => {
  it('reads each dated meeting with its HTML documents, linked PDFs and cancellation', () => {
    const meetings = parsePrimegovMeetings(PRIMEGOV_LIST, 'fixtureville');
    expect(meetings.map((meeting) => meeting.id)).toEqual(['5101', '5102', '5104']);
    const [council, parks, workshop] = meetings;
    expect(council).toEqual({
      platform: 'primegov',
      client: 'fixtureville',
      id: '5101',
      eventId: '5101',
      date: '2025-03-04',
      time: '05:00 PM',
      title: 'City Council - Regular',
      bodyName: 'City Council',
      bodyId: '7',
      cancelled: false,
      documents: [
        {
          kind: 'agenda',
          name: 'HTML Agenda',
          format: 'html',
          url: 'https://fixtureville.primegov.com/Portal/Meeting?meetingTemplateId=40001',
        },
        {
          kind: 'minutes',
          name: 'HTML Minutes',
          format: 'html',
          url: 'https://fixtureville.primegov.com/Portal/Meeting?meetingTemplateId=40002',
        },
        {
          kind: 'other',
          name: 'Packet',
          format: 'pdf',
          url: 'https://fixtureville.primegov.com/Public/CompiledDocument?meetingTemplateId=40003',
        },
      ],
      url: null,
    });
    expect(parks?.cancelled).toBe(true);
    expect(parks === undefined ? null : meetingEvent(parks)).toBeNull();
    // A title with a phone number is dropped; its body then has no name and no id.
    expect(workshop?.title).toBeNull();
    expect(workshop?.bodyId).toBeNull();
    expect(council === undefined ? null : meetingEvent(council)).toEqual({
      id: '5101',
      date: '2025-03-04',
      time: '05:00 PM',
      comment: null,
      bodyName: 'City Council',
    });
  });

  it('refuses a reply that is not a list', () => {
    expect(() => parsePrimegovMeetings({ value: [] }, 'fixtureville')).toThrow(LocalSourceError);
  });

  it('reads the archive of a year through the fetcher as api class', async () => {
    const { ctx, fetcher } = harness((url) =>
      url.pathname === '/api/v2/PublicPortal/ListArchivedMeetings'
        ? { body: JSON.stringify(PRIMEGOV_LIST), contentType: JSON_TYPE }
        : undefined,
    );
    const meetings = await primegovMeetings(ctx, 'fixtureville', { year: 2025 });
    expect(meetings).toHaveLength(3);
    expect(fetcher.requests.map((r) => [r.req.url, r.req.class])).toEqual([
      [
        'https://fixtureville.primegov.com/api/v2/PublicPortal/ListArchivedMeetings?year=2025',
        'api',
      ],
    ]);
    await expect(primegovMeetings(ctx, 'fixtureville', { year: 25 })).rejects.toThrow(
      PlatformRequestError,
    );
    await expect(primegovMeetings(ctx, 'fixtureville', 'upcoming')).rejects.toThrow(
      LocalSourceError,
    );
    expect(fetcher.requests).toHaveLength(2);
  });

  it('chooses the main body by the most meetings among the bodies the rule names', () => {
    const meetings = parsePrimegovMeetings(PRIMEGOV_LIST, 'fixtureville');
    expect(chooseMainMeetingBody(meetings, /council/i)).toEqual({
      bodyId: '7',
      bodyName: 'City Council',
    });
    expect(chooseMainMeetingBody(meetings, /legislature/i)).toBeNull();
  });
});

describe('PrimeGov documents', () => {
  it('reads the members and agenda items of a compiled HTML agenda', () => {
    const read = parsePrimegovDocument(
      PRIMEGOV_AGENDA,
      PG_MEETING,
      'https://fixtureville.primegov.com/Portal/Meeting?meetingTemplateId=40001',
    );
    expect(read.title).toBe('City Council Meeting - 3/4/2025 5:00:00 PM');
    expect(read.date).toBe('2025-03-04');
    expect(read.published).toBe(true);
    expect(
      read.roster.map((entry) => [entry.name.full, entry.title, entry.role, entry.seat]),
    ).toEqual([
      ['Rowan Fairweather', 'Mayor', null, null],
      ['Imogen Castellanos', null, null, 'Ward 1'],
      ['Theo Okonkwo', null, null, 'Ward 2'],
      ['Lee A. Whitcombe, Jr', null, null, 'Ward 3'],
      ['Priya Ramaswamy', 'Vice Mayor', 'Vice Mayor', 'Ward 4'],
    ]);
    expect(read.roster[1]?.quote).toBe('Imogen Castellanos..........Ward 1');
    expect(read.agendaItems.map((entry) => [entry.number, entry.matterFile, entry.title])).toEqual([
      ['A.', null, 'Resolution approving the fixture street tree plan.'],
      // The title names an address, so it is dropped.
      ['B.', null, null],
    ]);
    expect(read.items).toEqual([]);
    expect(read.votes).toEqual([]);
    expectNoPersonalData(read);
  });

  it('reads each roll call of minutes onto the agenda item it follows, with its motion', () => {
    const read = parsePrimegovDocument(PRIMEGOV_MINUTES, PG_MEETING, 'https://x.example/m');
    expect(read.date).toBe('2025-03-04');
    expect(read.roster.map((entry) => [entry.name.full, entry.title, entry.seat])).toEqual([
      ['Imogen Castellanos', null, '1st District'],
      ['Theo Okonkwo', null, '2nd District'],
      ['Priya Ramaswamy', 'Vice Mayor', '3rd District'],
      ['Dr. Elias Brandt-Suarez', null, '4th District'],
      ['Rowan Fairweather', 'Mayor', null],
    ]);
    expect(read.agendaItems.map((entry) => entry.matterFile)).toEqual([
      '25-0101',
      '25-0102',
      '25-0103',
      '25-0104',
    ]);
    // The block vote before item 1 has no item, and item 4's count does not match its names.
    expect(read.unread).toBe(2);
    expect(
      read.items.map((entry) => [
        entry.agendaNumber,
        entry.actionName,
        entry.passed,
        entry.resultText,
      ]),
    ).toEqual([
      ['1.', 'approve recommendation on the Consent Calendar', true, 'carried'],
      ['2.', 'approve recommendation on the Consent Calendar', true, 'carried'],
      ['3.', 'approve recommendation, as amended', true, 'carried'],
      ['3.', 'refer the item to committee', false, 'failed'],
    ]);
    const [first, second, third, fourth] = read.items;
    expect(first).toMatchObject({
      eventId: '5101',
      eventDate: '2025-03-04',
      bodyId: '7',
      matterFile: '25-0101',
      matterTitle: 'Recommendation to approve the fixture sidewalk repair contract.',
      matterVersion: null,
      eventUrl: null,
    });
    expect(second?.matterTitle).toBeNull();
    expect(new Set(read.items.map((entry) => entry.itemId)).size).toBe(4);
    expect(third?.matterId).toBe(fourth?.matterId);
    expect(read.votes.filter((row) => row.itemId === third?.itemId)).toEqual([
      { itemId: third?.itemId, personId: null, personName: 'Castellanos', value: 'Yes' },
      { itemId: third?.itemId, personId: null, personName: 'Okonkwo', value: 'Yes' },
      { itemId: third?.itemId, personId: null, personName: 'Ramaswamy', value: 'No' },
      { itemId: third?.itemId, personId: null, personName: 'Brandt-Suarez', value: 'Absent' },
    ]);
    expect(read.votes.filter((row) => row.itemId === first?.itemId)).toHaveLength(4);
    for (const row of read.votes) expect(localOption(row.value), row.value).not.toBeNull();
    expect(eventContent(read)).toEqual({ items: read.items, votes: read.votes, texts: [] });
    expectNoPersonalData(read);
  });

  it('gives the same keys when the same minutes are read again', () => {
    const a = parsePrimegovDocument(PRIMEGOV_MINUTES, PG_MEETING, 'https://x.example/m');
    const b = parsePrimegovDocument(PRIMEGOV_MINUTES, PG_MEETING, 'https://x.example/m');
    expect(b.items.map((entry) => entry.itemId)).toEqual(a.items.map((entry) => entry.itemId));
  });

  it('reads a meeting from its HTML minutes before its agenda, and nothing without HTML', async () => {
    const { ctx, fetcher } = harness((url) =>
      url.searchParams.get('meetingTemplateId') === '40002' ? html(PRIMEGOV_MINUTES) : undefined,
    );
    const [council, parks] = parsePrimegovMeetings(PRIMEGOV_LIST, 'fixtureville') as [
      PlatformMeeting,
      PlatformMeeting,
    ];
    const read = await readPrimegovMeeting(ctx, council, 'OK');
    expect(read?.items).toHaveLength(4);
    expect(fetcher.requests.map((r) => [r.req.url, r.req.class, r.req.state])).toEqual([
      ['https://fixtureville.primegov.com/Portal/Meeting?meetingTemplateId=40002', 'api', 'OK'],
    ]);
    expect(await readPrimegovMeeting(ctx, parks, 'OK')).toBeNull();
    expect(fetcher.requests).toHaveLength(1);
  });
});

describe('roster lines', () => {
  it.each([
    ['Ana Lucia Ferreira.....District 3', ['Ana Lucia Ferreira', null, 'District 3']],
    [
      'Ana Ferreira, Council President, District 3',
      ['Ana Ferreira', 'Council President', 'District 3'],
    ],
    ['Ana Ferreira, At-Large', ['Ana Ferreira', null, 'At-Large']],
    ['Ana Ferreira, Councilmember', ['Ana Ferreira', 'Councilmember', null]],
  ] as const)('reads %s', (line, want) => {
    const entry = rosterLine(line, 'https://x.example/');
    expect(entry === null ? null : [entry.name.full, entry.title, entry.seat]).toEqual(want);
  });

  it.each([
    'Dana Holloway, City Manager',
    'Council Members:',
    'Ana Ferreira, District 3, ana@example.org',
    'Call 555-201-3344, Mayor',
    'At 5:02 PM, Mayor',
  ])('reads nothing from %s', (line) => {
    expect(rosterLine(line, 'https://x.example/')).toBeNull();
  });
});

describe('eScribe meetings', () => {
  it('reads the calendar entries of the home page with their documents', () => {
    const meetings = parseEscribeMeetingList(ESCRIBE_HOME, 'fixtureville');
    expect(meetings).toHaveLength(2);
    const [council, planning] = meetings;
    expect(council).toEqual({
      platform: 'escribe',
      client: 'fixtureville',
      id: ES_GUID,
      eventId: platformDigits('escribe', ES_GUID),
      date: '2025-03-05',
      time: '6:00 PM',
      title: 'City Council - Regular Meeting',
      bodyName: 'City Council',
      bodyId: platformDigits('escribe', 'body:City Council'),
      cancelled: false,
      documents: [
        {
          kind: 'agenda',
          name: 'Agenda',
          format: 'html',
          url: `https://pub-fixtureville.escribemeetings.com/Meeting.aspx?Id=${ES_GUID}&Agenda=Agenda&lang=English`,
        },
        {
          kind: 'agenda',
          name: 'Agenda (PDF)',
          format: 'pdf',
          url: 'https://pub-fixtureville.escribemeetings.com/FileStream.ashx?DocumentId=501',
        },
        {
          kind: 'minutes',
          name: 'PostMinutes',
          format: 'html',
          url: `https://pub-fixtureville.escribemeetings.com/Meeting.aspx?Id=${ES_GUID}&Agenda=PostMinutes&lang=English`,
        },
      ],
      url: `https://pub-fixtureville.escribemeetings.com/Meeting.aspx?Id=${ES_GUID}&lang=English`,
    });
    expect(planning).toMatchObject({
      id: ES_GUID_2,
      date: '2025-03-11',
      time: '5:30 PM',
      title: 'Planning Commission - Regular Meeting',
      bodyName: 'Planning Commission',
      documents: [],
    });
    expectNoPersonalData(meetings);
  });

  it('reads the attendance, items and each motion voters of a minutes page', () => {
    const read = parseEscribeMeeting(ESCRIBE_MINUTES, ES_MEETING, 'https://x.example/m');
    expect(read.date).toBe('2025-03-05');
    expect(read.title).toBe('Fixtureville City Council');
    expect(read.published).toBe(true);
    expect(read.roster.map((entry) => [entry.name.full, entry.title])).toEqual([
      ['R. Fairweather', 'Mayor'],
      ['I. Castellanos', null],
      ['T. Okonkwo', null],
      ['P. Ramaswamy', null],
      ['E. Brandt-Suarez', 'Councillor'],
    ]);
    expect(read.agendaItems.map((entry) => [entry.number, entry.title])).toEqual([
      ['1.', 'Disclosures of Pecuniary Interest'],
      ['2.', 'Fixture Transit Plan'],
      ['3.', 'Confirmation of the Minutes'],
      ['3.1', null],
      ['4.', 'Fixture Library Hours'],
      ['5.', 'Delegations'],
    ]);
    // Item 3's motion is a voice vote; item 4's count (5) does not match its three names.
    expect(read.voiceVotes).toBe(1);
    expect(read.unread).toBe(1);
    expect(read.items.map((entry) => [entry.agendaNumber, entry.actionName, entry.passed])).toEqual(
      [
        ['2.', 'That the fixture transit plan BE APPROVED.', true],
        ['2.', 'That the plan BE REFERRED back to staff.', false],
        ['3.1', null, true],
      ],
    );
    const [approve] = read.items;
    expect(approve).toMatchObject({
      eventId: platformDigits('escribe', ES_GUID),
      eventDate: '2025-03-05',
      matterFile: null,
      matterTitle: 'Fixture Transit Plan',
      resultText: 'Passed',
    });
    expect(read.votes.filter((row) => row.itemId === approve?.itemId)).toEqual([
      { itemId: approve?.itemId, personId: null, personName: 'I. Castellanos', value: 'Yeas' },
      {
        itemId: approve?.itemId,
        personId: null,
        personName: 'Mayor R. Fairweather',
        value: 'Yeas',
      },
      { itemId: approve?.itemId, personId: null, personName: 'T. Okonkwo', value: 'Yeas' },
      { itemId: approve?.itemId, personId: null, personName: 'P. Ramaswamy', value: 'Nays' },
      { itemId: approve?.itemId, personId: null, personName: 'E. Brandt-Suarez', value: 'Absent' },
    ]);
    // Item 2's description is kept; item 3.1's holds a phone number and is dropped.
    expect(read.texts).toEqual([
      {
        matterId: approve?.matterId,
        version: null,
        text: 'The fixture transit plan for the east corridor.',
        sourceUrl: 'https://x.example/m',
      },
      {
        matterId: read.items[2]?.matterId,
        version: null,
        text: null,
        sourceUrl: 'https://x.example/m',
      },
    ]);
    expectNoPersonalData(read);
  });

  it('gives nothing for a minutes page that is not posted', () => {
    const read = parseEscribeMeeting(ESCRIBE_UNPOSTED, ES_MEETING, 'https://x.example/m');
    expect(read).toMatchObject({ published: false, roster: [], agendaItems: [], items: [] });
  });

  it('reads the home page and a minutes page as crawl class in the client state', async () => {
    const { ctx, fetcher } = harness((url) => {
      if (url.pathname === '/') return html(ESCRIBE_HOME);
      if (url.searchParams.get('Agenda') === 'PostMinutes') return html(ESCRIBE_MINUTES);
      return { kind: 'error', status: 503, reason: 'http_status' };
    });
    const [council, planning] = (await escribeMeetingList(ctx, 'fixtureville', 'CA')) as [
      PlatformMeeting,
      PlatformMeeting,
    ];
    const read = await readEscribeMeeting(ctx, council, 'minutes', 'CA');
    expect(read.items).toHaveLength(3);
    await expect(readEscribeMeeting(ctx, planning, 'agenda', 'CA')).rejects.toThrow(
      LocalSourceError,
    );
    expect(fetcher.requests.map((r) => [r.req.url, r.req.class, r.req.state])).toEqual([
      ['https://pub-fixtureville.escribemeetings.com/', 'crawl', 'CA'],
      [
        `https://pub-fixtureville.escribemeetings.com/Meeting.aspx?Id=${ES_GUID}&Agenda=PostMinutes&lang=English`,
        'crawl',
        'CA',
      ],
      [
        `https://pub-fixtureville.escribemeetings.com/Meeting.aspx?Id=${ES_GUID_2}&Agenda=Agenda&lang=English`,
        'crawl',
        'CA',
      ],
    ]);
    await expect(readPrimegovMeeting(ctx, council, 'CA')).rejects.toThrow(PlatformRequestError);
  });
});

describe('members as directory rows', () => {
  it('places the mayor as the office and the others on the body, with their seats', () => {
    const read = parsePrimegovDocument(PRIMEGOV_AGENDA, PG_MEETING, 'https://x.example/a');
    const { rows, droppedContact } = rosterRows(read, {
      unit: { state: 'OK', name: 'Fixtureville', kind: 'city', county: null },
      bodyName: 'City Council',
      readOn: '2026-12-16',
    });
    expect(droppedContact).toBe(0);
    expect(
      rows.map((row) => [row.officeTitle, row.bodyName, row.seat, row.role, row.holder?.full]),
    ).toEqual([
      ['Mayor', null, null, null, 'Rowan Fairweather'],
      [null, 'City Council', 'Ward 1', null, 'Imogen Castellanos'],
      [null, 'City Council', 'Ward 2', null, 'Theo Okonkwo'],
      [null, 'City Council', 'Ward 3', null, 'Lee A. Whitcombe, Jr'],
      [null, 'City Council', 'Ward 4', 'Vice Mayor', 'Priya Ramaswamy'],
    ]);
    expect(rows[0]).toMatchObject({
      directory: 'primegov',
      sourceUrl: 'https://x.example/a',
      quote: 'Rowan Fairweather, Mayor',
      readOn: '2026-12-16',
    });
  });

  it('drops a row whose quote carries contact data', () => {
    const read: Pick<PlatformDocumentRead, 'platform' | 'roster'> = {
      platform: 'escribe',
      roster: [
        {
          name: {
            full: 'Ana Ferreira',
            first: 'Ana',
            middle: null,
            last: 'Ferreira',
            suffix: null,
            nickname: null,
          },
          title: null,
          role: null,
          seat: null,
          quote: 'Ana Ferreira, 555-201-1234',
          sourceUrl: 'https://x.example/',
        },
      ],
    };
    const out = rosterRows(read, {
      unit: { state: 'CA', name: 'Fixtureville', kind: 'city', county: null },
      bodyName: 'City Council',
      readOn: '2026-12-16',
    });
    expect(out).toEqual({ rows: [], droppedContact: 1 });
  });

  it('normalizes honorifics/credentials, rejects staff/non-voting/appointed labels, and skips non-governing bodies', () => {
    const read = parsePrimegovDocument(PRIMEGOV_MINUTES, PG_MEETING, 'https://x.example/m');
    const augmented: Pick<PlatformDocumentRead, 'platform' | 'roster'> = {
      platform: 'primegov',
      roster: [
        ...read.roster,
        {
          name: {
            full: 'Dana Holloway',
            first: 'Dana',
            middle: null,
            last: 'Holloway',
            suffix: null,
            nickname: null,
          },
          title: 'City Manager',
          role: null,
          seat: null,
          quote: 'Dana Holloway, City Manager',
          sourceUrl: 'https://x.example/m',
        },
        {
          name: {
            full: 'Samira Chen',
            first: 'Samira',
            middle: null,
            last: 'Chen',
            suffix: null,
            nickname: null,
          },
          title: 'Ex-Officio Member',
          role: 'Non-Voting',
          seat: null,
          quote: 'Samira Chen, Ex-Officio Member',
          sourceUrl: 'https://x.example/m',
        },
        {
          name: {
            full: 'Owen Miller',
            first: 'Owen',
            middle: null,
            last: 'Miller',
            suffix: null,
            nickname: null,
          },
          title: 'Appointed Alternate',
          role: null,
          seat: 'Seat 5',
          quote: 'Owen Miller, Appointed Alternate',
          sourceUrl: 'https://x.example/m',
        },
      ],
    };

    const out = rosterRows(augmented, {
      unit: { state: 'CA', name: 'Fixtureville', kind: 'city', county: null },
      bodyName: 'City Council',
      readOn: '2026-12-24',
      asOf: '2025-03-04',
    });
    expect(out.droppedContact).toBe(0);
    // Dr. Elias Brandt-Suarez is normalized to Elias Brandt-Suarez; staff/ex-officio/appointed are rejected.
    expect(out.rows.map((r) => [r.officeTitle, r.bodyName, r.holder?.full, r.asOf])).toEqual([
      ['Mayor', null, 'Rowan Fairweather', '2025-03-04'],
      [null, 'City Council', 'Imogen Castellanos', '2025-03-04'],
      [null, 'City Council', 'Theo Okonkwo', '2025-03-04'],
      [null, 'City Council', 'Priya Ramaswamy', '2025-03-04'],
      [null, 'City Council', 'Elias Brandt-Suarez', '2025-03-04'],
    ]);

    // Non-governing bodies (e.g. Code Enforcement Board, Review Board) emit zero rows.
    expect(
      rosterRows(read, {
        unit: { state: 'CA', name: 'Fixtureville', kind: 'city', county: null },
        bodyName: 'Code Enforcement Board',
        readOn: '2026-12-24',
      }),
    ).toEqual({ rows: [], droppedContact: 0 });
    expect(isGoverningMeetingBody('City Council')).toBe(true);
    expect(isGoverningMeetingBody('Code Enforcement Board')).toBe(false);
    expect(isGoverningMeetingBody('Design Review Board')).toBe(false);
    expect(isStaffOrNonVotingLabel('Non-Voting Student Member')).toBe(true);
    expect(
      normalizeRosterHolderName({
        full: 'Hon. Jordan Patel, Esq.',
        first: 'Hon.',
        middle: 'Jordan',
        last: 'Patel',
        suffix: null,
        nickname: null,
      })?.full,
    ).toBe('Jordan Patel');
  });

  it('selects the newest governing-body minutes and reads a stage-ready DirectoryRead', async () => {
    const meetings = parsePrimegovMeetings(PRIMEGOV_LIST, 'fixtureville');
    const chosen = selectNewestRosterMeeting(meetings, { readOn: '2025-06-01' });
    expect(chosen?.id).toBe('5101');
    expect(
      selectNewestRosterMeeting(meetings, { readOn: '2026-12-24', maxAgeDays: 180 }),
    ).toBeNull();

    const { ctx } = harness((url) => {
      if (url.pathname === '/api/v2/PublicPortal/ListArchivedMeetings') {
        return { body: JSON.stringify(PRIMEGOV_LIST), contentType: JSON_TYPE };
      }
      if (url.searchParams.get('meetingTemplateId') === '40002') {
        return html(PRIMEGOV_MINUTES);
      }
      return undefined;
    });

    const read = await readPlatformRoster(ctx, {
      platform: 'primegov',
      client: 'fixtureville',
      unit: { state: 'OK', name: 'Fixtureville', kind: 'city', county: null },
      year: 2025,
      maxAgeDays: 800,
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe('primegov');
      expect(read.rows).toHaveLength(5);
      expectNoPersonalData(read.rows);
    }

    const clients = await loadPlatformClients();
    expect(clients.primegov.length).toBeGreaterThanOrEqual(250);
    expect(clients.escribe.length).toBeGreaterThanOrEqual(180);
  });
});

describe('finding portal clients', () => {
  const HOME = `<html><body>
    <a href="https://fixtureville.primegov.com/public/portal">Agendas and minutes</a>
    <a href="https://FIXTUREVILLE.primegov.com/Portal/Meeting?meetingTemplateId=1">Latest agenda</a>
    <iframe src="https://pub-fixtureville.escribemeetings.com/?Year=2025"></iframe>
    <a href="https://fixtureville-ok.municodemeetings.com/">Old meetings</a>
    <a href="/contact">Contact</a>
  </body></html>`;

  it('finds each client a page links to or embeds, once', () => {
    expect(platformClientsIn(HOME, 'https://www.fixtureville.example/')).toEqual([
      {
        platform: 'primegov',
        client: 'fixtureville',
        host: 'fixtureville.primegov.com',
        foundOn: 'https://www.fixtureville.example/',
      },
      {
        platform: 'escribe',
        client: 'fixtureville',
        host: 'pub-fixtureville.escribemeetings.com',
        foundOn: 'https://www.fixtureville.example/',
      },
    ]);
  });

  it('finds the clients a governing-body registry row names', () => {
    expect(
      platformClientsOfBody({
        site: 'https://www.fixtureville.example/council',
        pages: [
          { url: 'https://pub-fixtureville.escribemeetings.com/' },
          { url: 'https://www.fixtureville.example/council/members' },
        ],
      }),
    ).toEqual([
      {
        platform: 'escribe',
        client: 'fixtureville',
        host: 'pub-fixtureville.escribemeetings.com',
        foundOn: 'https://pub-fixtureville.escribemeetings.com/',
      },
    ]);
  });

  it('scans unit websites: the home page, then its own meeting pages', async () => {
    const { ctx, fetcher } = harness((url) => {
      if (url.hostname === 'www.alpha.example' && url.pathname === '/') return html(HOME);
      if (url.hostname === 'www.beta.example' && url.pathname === '/') {
        return html(`<a href="/meetings">Agendas &amp; Minutes</a><a href="https://other.example/agendas">Elsewhere</a>
          <a href="/parks">Parks</a><a href="/council">City Council</a><a href="/minutes">Minutes</a><a href="/news">Board news</a>`);
      }
      if (url.hostname === 'www.beta.example' && url.pathname === '/meetings') {
        return html(`<iframe src="https://pub-beta.escribemeetings.com/"></iframe>`);
      }
      if (url.hostname === 'www.gamma.example')
        return { kind: 'error', status: 403, reason: 'http_status' };
      return undefined;
    });
    const scan = await scanUnitWebsites(ctx, [
      { unitKey: 'census:000001', url: 'https://www.alpha.example/', state: 'OK' },
      { unitKey: 'census:000002', url: 'https://www.beta.example/', state: 'CA' },
      { unitKey: 'census:000003', url: 'https://www.gamma.example/', state: 'TX' },
      { unitKey: 'census:000004', url: 'https://delta.primegov.com/public/portal', state: 'TX' },
    ]);
    expect(scan.found.map((found) => [found.unitKey, found.platform, found.client])).toEqual([
      ['census:000001', 'primegov', 'fixtureville'],
      ['census:000001', 'escribe', 'fixtureville'],
      ['census:000002', 'escribe', 'beta'],
      ['census:000004', 'primegov', 'delta'],
    ]);
    expect(scan.refused).toEqual(['https://www.gamma.example/']);
    expect(scan.failed).toEqual([]);
    const asked = fetcher.requests.map((r) => [r.req.url, r.req.class, r.req.state]);
    expect(asked).toEqual([
      ['https://www.alpha.example/', 'crawl', 'OK'],
      ['https://www.beta.example/', 'crawl', 'CA'],
      ['https://www.beta.example/meetings', 'crawl', 'CA'],
      ['https://www.beta.example/council', 'crawl', 'CA'],
      ['https://www.beta.example/minutes', 'crawl', 'CA'],
      ['https://www.gamma.example/', 'crawl', 'TX'],
    ]);
    expect(scan.pages).toBe(3);
  });
});

describe('member vote preservation on PrimeGov (OKC format) and eScribe', () => {
  const OKC_LIST = [
    {
      id: 9101,
      committeeId: 1,
      dateTime: '2026-11-10T08:30:00',
      time: '08:30 AM',
      title: 'City Council - Regular Meeting',
      documentList: [
        { id: 10, templateId: 77001, templateName: 'Minutes', compileOutputType: 1, link: null },
      ],
    },
    {
      id: 9102,
      committeeId: 44,
      dateTime: '2026-11-12T13:30:00',
      time: '01:30 PM',
      title: 'Planning Commission - Regular Meeting',
      documentList: [
        { id: 11, templateId: 77002, templateName: 'Minutes', compileOutputType: 1, link: null },
      ],
    },
  ];

  const OKC_MINUTES_TEXT = `
CITY COUNCIL MINUTES
November 10, 2026
Rowan Fairweather, Mayor
Imogen Castellanos, Ward 1
Theo Okonkwo, Ward 2
Priya Ramaswamy, Ward 3
Elena Novak, Representative

Item VII.A. Ordinance 26-1042 amending municipal drainage fees.
Moved by Castellanos, seconded by Okonkwo, to adopt Ordinance 26-1042. Motion carried.
Ayes (4): Mayor Rowan Fairweather, Ward 1 Imogen Castellanos, Ward 2 Theo Okonkwo, Representative Elena Novak.
Nays (1): Ward 3 Priya Ramaswamy.
Absent (0): None.

Item VII.B. Resolution 26-1043 approving transit shelter contract.
Moved by Ramaswamy, seconded by Novak, to approve Resolution 26-1043. Motion passed.
Ayes (5): Rowan Fairweather, Imogen Castellanos, Theo Okonkwo, Priya Ramaswamy, Elena Novak.
Nays (0): None.

Item VII.C. Single-name artifact should be dropped.
Ayes (1): Rowan Fairweather.
Nays (0): None.

Item VII.D. Contact poisoning check for resident@example.org 555-201-7777.
Moved by Okonkwo, to approve item with public note. Motion carried.
Ayes: Rowan Fairweather, resident@example.org, 555-201-7777, Imogen Castellanos, Theo Okonkwo.
Nays: Priya Ramaswamy.
`;

  it('synthesizes compiled PDF URL for PDF-only PrimeGov minutes and extracts every OKC member vote', () => {
    const meetings = parsePrimegovMeetings(OKC_LIST, 'okc');
    expect(meetings).toHaveLength(2);
    expect(meetings[0]?.documents).toEqual([
      {
        kind: 'minutes',
        name: 'Minutes',
        format: 'pdf',
        url: primegovCompiledPdfUrl('okc', '77001'),
      },
    ]);

    const read = parsePrimegovMinutesText(
      OKC_MINUTES_TEXT,
      {
        platform: 'primegov',
        client: 'okc',
        id: '9101',
        date: '2026-11-10',
        bodyId: '1',
        url: null,
      },
      primegovCompiledPdfUrl('okc', '77001'),
    );

    expect(read.published).toBe(true);
    expect(read.date).toBe('2026-11-10');
    expect(read.roster.map((m) => [m.name.full, m.title, m.seat])).toEqual([
      ['Rowan Fairweather', 'Mayor', null],
      ['Imogen Castellanos', null, 'Ward 1'],
      ['Theo Okonkwo', null, 'Ward 2'],
      ['Priya Ramaswamy', null, 'Ward 3'],
      ['Elena Novak', 'Representative', null],
    ]);
    // Items VII.A (5 votes), VII.B (5 votes), VII.D (4 votes); VII.C dropped for single name.
    expect(read.items).toHaveLength(3);
    expect(read.votes).toHaveLength(14);
    const [firstItem, secondItem, thirdItem] = read.items;
    expect(firstItem?.matterFile).toBe('26-1042');
    expect(firstItem?.passed).toBe(true);
    expect(read.votes.filter((v) => v.itemId === firstItem?.itemId)).toEqual([
      { itemId: firstItem?.itemId, personId: null, personName: 'Rowan Fairweather', value: 'Yes' },
      { itemId: firstItem?.itemId, personId: null, personName: 'Imogen Castellanos', value: 'Yes' },
      { itemId: firstItem?.itemId, personId: null, personName: 'Theo Okonkwo', value: 'Yes' },
      { itemId: firstItem?.itemId, personId: null, personName: 'Elena Novak', value: 'Yes' },
      { itemId: firstItem?.itemId, personId: null, personName: 'Priya Ramaswamy', value: 'No' },
    ]);
    expect(read.votes.filter((v) => v.itemId === secondItem?.itemId)).toHaveLength(5);
    // Title with personal contact info is stripped to null, and poisoned voter tokens are dropped.
    expect(thirdItem?.matterTitle).toBeNull();
    expect(
      read.votes.filter((v) => v.itemId === thirdItem?.itemId).map((v) => v.personName),
    ).toEqual(['Rowan Fairweather', 'Imogen Castellanos', 'Theo Okonkwo', 'Priya Ramaswamy']);
    expectNoPersonalData(read);
  });

  it('extracts prose roll calls from PrimeGov HTML minutes and eScribe HTML minutes', () => {
    const htmlWithProse = `<!DOCTYPE html><html><body><div id="MeetingContents">
      ${item('71001', '1.', '26-0201', 'Ordinance approving municipal fiber lease.')}
      ${para('Motion carried. Ayes (3): Castellanos, Okonkwo, Novak. Nays (1): Ramaswamy.')}
      ${item('71002', '2.', '26-0202', 'Resolution approving unanimous parks grant.')}
      ${vote([['Yes:', '3', 'Castellanos, Okonkwo, Ramaswamy']])}
    </div></body></html>`;
    const pgRead = parsePrimegovDocument(
      htmlWithProse,
      PG_MEETING,
      'https://fixtureville.primegov.com/Portal/Meeting?meetingTemplateId=99',
    );
    expect(pgRead.items).toHaveLength(2);
    expect(pgRead.votes).toHaveLength(7);
    expectNoPersonalData(pgRead);

    const escribeProseHtml = `<!DOCTYPE html><html><body><div class="AgendaItems">
      <div class="AgendaItem AgendaItem10">
        <div class="AgendaItemCounter">1.</div>
        <div class="AgendaItemTitle">Adopt water rate schedule</div>
        <div class="AgendaItemMinutes"><p>Motion carried. Ayes (3): Maya Lin, Carlos Vega, Representative Elena Novak. Nays (1): Theo Okonkwo.</p></div>
      </div>
    </div></body></html>`;
    const esRead = parseEscribeMeeting(
      escribeProseHtml,
      ES_MEETING,
      'https://pub-fixtureville.escribemeetings.com/Meeting.aspx?Id=0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0&Agenda=PostMinutes&lang=English',
    );
    expect(esRead.items).toHaveLength(1);
    expect(esRead.votes).toHaveLength(4);
    expectNoPersonalData(esRead);
  });

  it('reads eScribe GetCalendarMeetings date ranges and tracks change detection with last-good preservation', async () => {
    const calPayload = {
      d: [
        {
          ID: ES_GUID,
          MeetingName: 'City Council - Regular Meeting',
          MeetingType: 'City Council',
          StartDate: '2026/10/06 17:30',
          HasAgenda: true,
          HasMinutes: true,
          MeetingCancelled: false,
        },
        {
          ID: ES_GUID_2,
          MeetingName: 'Planning Commission',
          MeetingType: 'Planning Commission',
          StartDate: '2026/10/08 18:00',
          HasAgenda: true,
          HasMinutes: true,
          MeetingCancelled: false,
        },
      ],
    };
    const parsedCal = parseEscribeCalendarMeetings(calPayload, 'greensboro-nc');
    expect(parsedCal).toHaveLength(2);
    expect(parsedCal[0]?.date).toBe('2026-10-06');
    expect(parsedCal[0]?.documents.every((d) => d.format === 'html')).toBe(true);

    const { ctx, fetcher } = harness((url, req) => {
      if (
        url.pathname === '/MeetingsCalendarView.aspx/GetCalendarMeetings' &&
        req.method === 'POST'
      ) {
        return { body: JSON.stringify(calPayload), contentType: JSON_TYPE };
      }
      if (url.searchParams.get('Agenda') === 'PostMinutes') {
        return html(ESCRIBE_MINUTES);
      }
      return undefined;
    });

    const listed = await escribeCalendarMeetings(
      ctx,
      'greensboro-nc',
      { startDate: '2026-10-01', endDate: '2026-10-31' },
      'NC',
    );
    expect(listed).toHaveLength(2);
    expect(fetcher.requests[0]?.req.method).toBe('POST');

    const firstRun = await readPlatformVotes(ctx, {
      platform: 'escribe',
      client: 'greensboro-nc',
      state: 'NC',
      clientSlug: 'escribe-greensboro-nc',
      dateRange: { startDate: '2026-10-01', endDate: '2026-10-31' },
    });
    expect(firstRun.kind).toBe('ok');
    if (firstRun.kind !== 'ok') return;
    expect(firstRun.meetingsRead).toBe(1);
    expect(firstRun.snapshot.items).toHaveLength(3);
    expect(firstRun.snapshot.votes).toHaveLength(13);
    expect(firstRun.snapshot.sourceItems).toHaveLength(3);
    expect(firstRun.snapshot.sourceVotes).toHaveLength(13);
    expect(firstRun.snapshot.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    expectNoPersonalData(firstRun.snapshot);

    // Second run with same meetings returns unchanged with zero extra minutes fetches.
    const secondRun = await readPlatformVotes(
      ctx,
      {
        platform: 'escribe',
        client: 'greensboro-nc',
        state: 'NC',
        clientSlug: 'escribe-greensboro-nc',
        dateRange: { startDate: '2026-10-01', endDate: '2026-10-31' },
      },
      firstRun.snapshot,
    );
    expect(secondRun.kind).toBe('unchanged');
    expect(secondRun.snapshot.votes).toHaveLength(13);

    // Failing host preserves last-good snapshot intact.
    const failing = harness(() => ({ kind: 'error', status: 503, reason: 'http_status' }));
    const failedRun = await readPlatformVotes(
      failing.ctx,
      {
        platform: 'escribe',
        client: 'greensboro-nc',
        state: 'NC',
        clientSlug: 'escribe-greensboro-nc',
        dateRange: { startDate: '2026-10-01', endDate: '2026-10-31' },
      },
      firstRun.snapshot,
    );
    expect(failedRun.kind).toBe('failed');
    expect(failedRun.snapshot).toEqual(firstRun.snapshot);
  });

  it('loads net-new verified U.S. PrimeGov and eScribe clients and excludes demo and Canadian portals', async () => {
    const clients = await loadPlatformClients();
    expect(clients.primegov).toEqual(
      expect.arrayContaining([
        'epcounty',
        'grandrapidscity',
        'moorheadschools',
        'philasd',
        'redlandsusd',
        'townoffrisco',
      ]),
    );
    expect(clients.primegov).not.toContain('scdemo');
    expect(clients.escribe).toEqual(
      expect.arrayContaining([
        'beavercreekcityschools',
        'cmsd',
        'countyofmchenry',
        'horrycountyschools',
        'santacruzcoe',
      ]),
    );
    expect(clients.escribe).not.toContain('sd35');
    expect(clients.escribe).not.toContain('saskatoon');
  });
});
