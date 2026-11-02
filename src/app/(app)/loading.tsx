import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div role="status" aria-label="Načítám" className="max-w-[1280px] space-y-6 p-4 md:p-6">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-[106px] rounded-xl lg:h-[90px]" />
      <div className="space-y-3 rounded-xl border bg-card p-4">
        {[0, 1, 2, 3].map((key) => (
          <Skeleton key={key} className="h-10" />
        ))}
      </div>
    </div>
  );
}
