import { cn } from "@townhawll/ui";
import type { ReactNode } from "react";

export interface SectionBlockProps {
  action?: ReactNode;
  children: ReactNode;
  className?: string | undefined;
  description?: string | undefined;
  heading: string;
  headingId?: string | undefined;
}

export function SectionBlock({
  action,
  children,
  className,
  description,
  heading,
  headingId,
}: SectionBlockProps) {
  return (
    <section
      aria-labelledby={headingId}
      className={cn("min-w-0 space-y-3", className)}
    >
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2
            className="text-lg font-semibold tracking-tight text-foreground sm:text-[19px]"
            id={headingId}
          >
            {heading}
          </h2>
          {description ? (
            <p className="mt-0.5 text-xs text-foreground-muted sm:text-sm">
              {description}
            </p>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}
