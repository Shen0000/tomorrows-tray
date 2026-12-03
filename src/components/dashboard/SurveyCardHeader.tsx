import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function SurveyCardHeader({ id, title, icon: Icon, children }: {
  id: string;
  title: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunrise-tint text-accent">
          <Icon aria-hidden="true" className="size-5" />
        </span>
        <h2 id={id} className="font-display text-2xl tracking-tight text-forest">{title}</h2>
      </div>
      <p className="text-sm leading-relaxed text-ink-muted">{children}</p>
    </div>
  );
}
