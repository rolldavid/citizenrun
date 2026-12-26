export const calendar = {
  events: {
    opens: 'Filing opens: {{office}}, {{place}}',
    deadline: 'Filing deadline: {{office}}, {{place}}',
    petition: 'Petitions due: {{office}}, {{place}}',
    election: 'Election day: {{office}}, {{place}}',
    report: '{{report}} due: {{office}}, {{place}}',
  },
  closesAt: 'Closes at {{time}}.',
  closingTimeNotKnown: 'Closing time not known yet.',
  expectedDay: 'This day is expected. It is not confirmed yet.',
  reportDisputed: "The agency's own calendar gives another day. Check with the agency.",
  dayCanChange: 'Election days can change. Check the source before you plan on it.',
  feedName: '{{appName}} dates',
} as const;
