/** Native fragment links also work inside the shell's scrolling main region. */
export function SectionNav({ label, links }: { label: string; links: [string, string][] }) {
  return (
    <nav aria-label={label} className="section-nav flex flex-wrap gap-1">
      {links.map(([id, name]) => (
        <a key={id} href={`#${id}`} className="rounded-md px-3 py-2 text-table font-medium hover:bg-accent">
          {name}
        </a>
      ))}
    </nav>
  );
}
