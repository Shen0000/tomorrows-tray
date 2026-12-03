import { cn } from "@/lib/utils";

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 whitespace-nowrap text-forest", className)}>
      <span className="brand-mark block w-9 shrink-0" aria-hidden="true" />
      <span className="text-[0.9rem] font-bold tracking-[-0.025em] sm:text-base">Tomorrow&rsquo;s Tray</span>
    </span>
  );
}
