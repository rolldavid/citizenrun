import type { CampaignItem, CampaignOffice, CampaignPerson, TFunction } from '@citizenrun/shared';

/** What one row prints: the kind and the place, the name, and one line of what is known. */
export type CampaignRowWords = { kicker: string; name: string; line: string };

function officeLine(office: CampaignOffice, t: TFunction): string {
  if (office.ended) return t('campaigns:row.ended');
  if (office.holder !== null) return t('campaigns:row.holder', { name: office.holder.name });
  if (office.holders !== null) return t('campaigns:row.holders', { count: office.holders });
  if (office.vacant) return t('campaigns:row.vacant');
  return t('campaigns:row.holderUnknown');
}

function personLine({ status, office, also }: CampaignPerson, t: TFunction): string {
  if (office === null) return t('campaigns:row.officeUnknown');
  const { title } = office;
  switch (status) {
    case 'holds': {
      if (also === null) return title;
      const both = { office: title, other: also.office.title };
      return also.status === 'runs'
        ? t('campaigns:row.alsoRuns', both)
        : t('campaigns:row.alsoElected', both);
    }
    case 'elected':
      return t('campaigns:row.electedTo', { office: title });
    case 'runs':
      return t('campaigns:row.runsFor', { office: title });
    case 'held':
      return t('campaigns:row.formerly', { office: title });
    case 'ran':
      return t('campaigns:row.ranFor', { office: title });
    case null:
      return title;
  }
}

function personKicker({ status, office }: CampaignPerson, t: TFunction): string {
  if (office === null) return t('campaigns:row.personAlone');
  const at = { place: office.placeName };
  switch (status) {
    case 'holds':
      return t('campaigns:row.holds', at);
    case 'elected':
      return t('campaigns:row.elected', at);
    case 'runs':
      return t('campaigns:row.runs', at);
    case 'held':
      return t('campaigns:row.held', at);
    case 'ran':
      return t('campaigns:row.ran', at);
    case null:
      return t('campaigns:row.person', at);
  }
}

/** The words of one row, from what the list says and nothing else: what is not known is said as that. */
export function presentCampaignRow(item: CampaignItem, t: TFunction): CampaignRowWords {
  if (item.kind === 'office') {
    const { office } = item;
    return {
      kicker: t('campaigns:row.office', { place: office.placeName }),
      name: office.title,
      line: officeLine(office, t),
    };
  }
  const { person } = item;
  return { kicker: personKicker(person, t), name: person.name, line: personLine(person, t) };
}
