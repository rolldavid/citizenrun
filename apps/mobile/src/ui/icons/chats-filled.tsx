import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ChatsFilledIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M12 4.500c4.800 0 8.500 3.200 8.500 7.250S16.800 19 12 19c-1.200 0-2.350-.200-3.400-.570L4 19.800l1.300-3.900c-1.150-1.150-1.800-2.600-1.800-4.150 0-4.050 3.700-7.250 8.500-7.250zM7.700 8.350h8.600v3.500H7.700zM7.700 12.050h5.800v3.500H7.700z',
      filled: true,
    },
    props,
  );
