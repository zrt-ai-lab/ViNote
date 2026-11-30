import clsx from 'clsx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'soft' | 'ink' | 'hue' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

/** Class recipe shared by buttons and router links. */
export function btn(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', ...extra: (string | false | null | undefined)[]) {
  return clsx('btn', 'btn-' + variant, 'btn-' + size, ...extra);
}

