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
  feedName: '{{appName}} dates',
} as const;
