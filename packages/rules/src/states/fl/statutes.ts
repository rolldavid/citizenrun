// Online Sunshine publishes the current Florida Statutes at these section links.
// Keep the verified page for each section, including its chapter directory.
const sections = {
  '99.021': '0000-0099/0099/Sections/0099.021.html',
  '99.061': '0000-0099/0099/Sections/0099.061.html',
  '99.092': '0000-0099/0099/Sections/0099.092.html',
  '99.095': '0000-0099/0099/Sections/0099.095.html',
  '99.0955': '0000-0099/0099/Sections/0099.0955.html',
  '100.031': '0100-0199/0100/Sections/0100.031.html',
  '100.041': '0100-0199/0100/Sections/0100.041.html',
  '100.061': '0100-0199/0100/Sections/0100.061.html',
  '103.091': '0100-0199/0103/Sections/0103.091.html',
  '191.005': '0100-0199/0191/Sections/0191.005.html',
  '388.101': '0300-0399/0388/Sections/0388.101.html',
  '582.19': '0500-0599/0582/Sections/0582.19.html',
};

export type FloridaSection = keyof typeof sections;

export function statute(section: FloridaSection): string {
  return (
    'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=' +
    sections[section]
  );
}
