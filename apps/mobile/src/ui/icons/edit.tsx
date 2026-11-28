import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const EditIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M4.500 19.500h3.800L19 8.800 15.200 5 4.500 15.700zM13.200 7l3.800 3.800',
      filled: false,
    },
    props,
  );
