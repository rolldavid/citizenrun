import { describe, expect, it } from 'vitest';
import { civicplusCalendarFeedUrl, parseCivicPlusCalendarRss } from './civicplus-meetings.ts';

describe('civicplus-meetings', () => {
  it('builds the canonical RSSFeed.aspx URL and parses governing-body meetings only', () => {
    expect(civicplusCalendarFeedUrl('www.geneva.il.us')).toBe(
      'https://www.geneva.il.us/RSSFeed.aspx?ModID=58&CID=All-calendar.xml',
    );

    const rss = `<?xml version="1.0" encoding="utf-8"?>
      <rss version="2.0" xmlns:calendarEvent="http://www.civicplus.com/calendar">
        <channel>
          <item>
            <title>City Council Regular Meeting</title>
            <link>https://www.geneva.il.us/Calendar.aspx?EID=101</link>
            <calendarEvent:EventDates>January 19, 2027</calendarEvent:EventDates>
            <calendarEvent:EventTimes>7:00 PM - 9:00 PM</calendarEvent:EventTimes>
            <calendarEvent:Location>City Hall Council Chambers</calendarEvent:Location>
          </item>
          <item>
            <title>Planning and Zoning Commission Meeting</title>
            <link>https://www.geneva.il.us/Calendar.aspx?EID=102</link>
            <calendarEvent:EventDates>January 21, 2027</calendarEvent:EventDates>
            <calendarEvent:EventTimes>7:00 PM</calendarEvent:EventTimes>
            <calendarEvent:Location>City Hall</calendarEvent:Location>
          </item>
          <item>
            <title>City Council Special Meeting - Cancelled</title>
            <link>https://www.geneva.il.us/Calendar.aspx?EID=103</link>
            <calendarEvent:EventDates>January 26, 2027</calendarEvent:EventDates>
            <calendarEvent:EventTimes>6:00 PM</calendarEvent:EventTimes>
            <calendarEvent:Location>City Hall</calendarEvent:Location>
          </item>
        </channel>
      </rss>`;

    const events = parseCivicPlusCalendarRss(rss, { bodyName: 'City Council' });
    expect(events).toEqual([
      {
        title: 'City Council Regular Meeting',
        eventDates: 'January 19, 2027',
        isoDate: '2027-01-19',
        eventTimes: '7:00 PM - 9:00 PM',
        location: 'City Hall Council Chambers',
        link: 'https://www.geneva.il.us/Calendar.aspx?EID=101',
        cancelled: false,
      },
    ]);
  });
});
