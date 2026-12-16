/** In-page jump links; native fragments also work inside the shell's scrolling main region. */
export function SectionNav({ label, links }: { label: string; links: [string, string][] }) {
  return (
    <nav aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
      {links.map(([id, name]) => (
        <a key={id} href={`#${id}`} className="press shrink-0 rounded-full px-3 py-1.5 text-table font-medium whitespace-nowrap text-muted-foreground transition-colors duration-(--dur-hover) hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:py-2.5">
          {name}
        </a>
      ))}
    </nav>
  );
}
