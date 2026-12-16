import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div role="status" aria-label="Načítám" className="mx-auto max-w-[1600px] space-y-5 px-4 pt-3 pb-6 md:px-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56 rounded-lg" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <Skeleton className="h-[122px] rounded-2xl lg:h-[106px]" />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="card space-y-3 p-5">
          <Skeleton className="h-4 w-40" />
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} className="h-10" />
          ))}
        </div>
        <div className="card hidden space-y-3 p-5 xl:block">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-24" />
        </div>
      </div>
    </div>
  );
}
