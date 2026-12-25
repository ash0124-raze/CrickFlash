import { Icon } from '@iconify/react';
import { SOLAR_ICONS, SolarIconName } from './solarIcons';

interface SolarIconProps {
  name: SolarIconName;
  size?: number;
  className?: string;
}

export function SolarIcon({ name, size = 16, className }: SolarIconProps) {
  return (
    <Icon
      icon={SOLAR_ICONS[name]}
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
    />
  );
}
