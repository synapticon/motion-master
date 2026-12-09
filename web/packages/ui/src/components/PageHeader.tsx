import type { ReactNode } from 'react';

interface PageHeaderProps {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  /**
   * An image left of the eyebrow and the title, such as the logo of a product. Its bottom sits on
   * the baseline of the title.
   */
  icon?: ReactNode;
}

/** Standard page heading: a red eyebrow label, a large display title, and an optional blurb. */
export function PageHeader({ eyebrow, title, description, icon }: PageHeaderProps) {
  const heading = (
    <>
      <p className="eyebrow mb-2">{eyebrow}</p>
      <h1 className="font-display text-4xl font-light">{title}</h1>
    </>
  );
  return (
    <div className="px-8 py-7 border-b border-grey-200">
      {icon ? (
        <div className="flex items-baseline-last gap-4">
          {icon}
          <div>{heading}</div>
        </div>
      ) : (
        heading
      )}
      {description && <p className="text-sm text-grey-600 mt-2">{description}</p>}
    </div>
  );
}
