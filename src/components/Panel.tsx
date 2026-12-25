import type { HTMLAttributes, ReactNode } from 'react';

interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  /** Shown at the right end of the title row. */
  action?: ReactNode;
}

/** One block of a side panel. */
export function Section({ title, action, className = '', children, ...rest }: SectionProps) {
  const heading = title && <h2>{title}</h2>;
  return (
    <section {...rest} className={`panel-section ${className}`}>
      {action ? (
        <div className="section-head">
          {heading}
          {action}
        </div>
      ) : (
        heading
      )}
      {children}
    </section>
  );
}
