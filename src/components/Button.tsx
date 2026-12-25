import type { ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from './Icon';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `accent` = the main action of a panel, `rainbow` = only for Randomize. */
  look?: 'accent' | 'rainbow';
  small?: boolean;
  active?: boolean;
  icon?: IconName;
}

export function Button({ look, small, active, icon, className, children, ...rest }: Props) {
  const names = ['btn', small && 'btn-small', look && `btn-${look}`, active && 'is-active', className];
  return (
    <button type="button" {...rest} className={names.filter(Boolean).join(' ')}>
      {icon && <Icon name={icon} />}
      {icon && children ? <span className="btn-label">{children}</span> : children}
    </button>
  );
}
