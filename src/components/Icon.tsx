import type { ColorValue } from 'react-native';
import Svg, { Path } from 'react-native-svg';

const paths = {
  paw: `M4.6 10.5a1.35 1.7 0 1 0-2.7 0 1.35 1.7 0 1 0 2.7 0Z
    M8.75 6.3a1.35 1.7 0 1 0-2.7 0 1.35 1.7 0 1 0 2.7 0Z
    M13.35 4.6a1.35 1.7 0 1 0-2.7 0 1.35 1.7 0 1 0 2.7 0Z
    M17.95 6.3a1.35 1.7 0 1 0-2.7 0 1.35 1.7 0 1 0 2.7 0Z
    M22.1 10.5a1.35 1.7 0 1 0-2.7 0 1.35 1.7 0 1 0 2.7 0Z
    M12 11c-2 0-3 3-5 4.5C3.5 18 6 22 9.5 20c1.5-.8 3.5-.8 5 0 3.5 2 6-2 2.5-4.5C15 14 14 11 12 11Z`,
  dumbbell: 'M2 10v4m20-4v4M2 12h2m4 0h8m4 0h2M4 8a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Zm12 0a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1Z',
  library: 'M3 4h4v16H3Zm4 0h4v16H7Zm6 1 4-1 4 15-4 1Z',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v1',
  check: 'm5 12 4 4L19 6',
  circle: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  trophy: 'M7 3h10v6a5 5 0 0 1-10 0ZM7 5H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 3v5m-5 2h10m-8 0v-2h6v2',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  x: 'm6 6 12 12M18 6 6 18',
  save: 'M4 3h13l4 4v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM7 3v5h9V3M7 21v-8h10v8',
  link: 'M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1.5 1.5M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1.5-1.5',
  edit: 'm5 15 10-10a2.8 2.8 0 0 1 4 4L9 19l-5 1Zm8-8 4 4',
  play: 'm8 4 12 8-12 8Z',
  repeat: 'm16 3 4 4-4 4m4-4H8a4 4 0 0 0-4 4m4 10-4-4 4-4m-4 4h12a4 4 0 0 0 4-4',
  cloud: 'M7 18a4 4 0 1 1 .7-7.9 5.2 5.2 0 0 1 10.1 1.3 3.3 3.3 0 0 1 0 6.6Z',
};

export type IconName = keyof typeof paths;

export function Icon({ name, color, size = 24 }: { name: IconName; color: ColorValue; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false} aria-hidden>
      <Path d={paths[name]} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
