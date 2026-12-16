import { ArrowRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export function PlaceholderScreen({
  icon: Icon,
  title,
  description,
  upcoming,
  cta,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  upcoming: string[];
  cta: { href: string; label: string };
}) {
  return (
    <div className="mx-auto max-w-[1600px] space-y-6 px-4 pt-3 pb-6 md:px-6">
      <div>
        <h1 className="text-2xl leading-tight font-semibold tracking-[-0.025em]">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      <section className="max-w-2xl card p-5">
        <div className="flex items-center gap-2.5">
          <Icon className="size-4 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          <h2 className="text-[15px] font-semibold">Tato část ještě není součástí ukázky</h2>
        </div>
        <p className="mt-3 text-table text-muted-foreground">Připravujeme:</p>
        <ul className="mt-1.5 list-disc space-y-1 ps-5 text-sm marker:text-muted-foreground">
          {upcoming.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <Button asChild variant="outline" className="mt-5">
          <Link href={cta.href}>
            {cta.label}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </section>
    </div>
  );
}
