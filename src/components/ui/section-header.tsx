import type { ReactNode } from "react";

/** Card header used across the workspace: 15px semibold title, muted meta line, actions on the right. */
export function SectionHeader({ id, title, children, meta, as: Heading = "h3" }: { id: string; title: ReactNode; children?: ReactNode; meta?: ReactNode; as?: "h2" | "h3" }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 pb-3 sm:px-5">
      {/* basis-56: below ~224px of room the actions wrap under the title instead of squeezing it. */}
      <div className="min-w-0 flex-1 basis-56">
        <Heading id={id} className="text-[15px] font-semibold tracking-[-0.01em]">{title}</Heading>
        {meta && <div className="mt-0.5 text-table text-muted-foreground">{meta}</div>}
      </div>
      {children}
    </div>
  );
}
