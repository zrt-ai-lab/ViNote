import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Spinner } from './Spinner';
import { btn, type ButtonSize, type ButtonVariant } from './btn';
import type { HueClass } from './spectrum';

const ICON_SIZE: Record<ButtonSize, number> = { sm: 14, md: 16, lg: 18 };

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  loading?: boolean;
  iconOnly?: boolean;
  hue?: HueClass;
  children?: ReactNode;
}

export function Button({ variant = 'secondary', size = 'md', icon: Icon, iconRight: IconRight, loading = false, iconOnly = false, hue, className, children, disabled, ...rest }: Props) {
  const iconSize = ICON_SIZE[size];
  return (
    <button type="button" {...rest} disabled={disabled || loading} aria-busy={loading || undefined} className={btn(variant, size, iconOnly && 'btn-icon', hue, className)}>
      {loading ? <Spinner size={iconSize} /> : Icon ? <Icon size={iconSize} strokeWidth={2.1} aria-hidden="true" /> : null}
      {children}
      {IconRight && !loading && <IconRight size={iconSize} strokeWidth={2.1} aria-hidden="true" />}
    </button>
  );
}
