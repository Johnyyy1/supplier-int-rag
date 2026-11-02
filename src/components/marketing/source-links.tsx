"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Draws one thread from each highlighted document row to its normalized result.
 * Only this overlay is client-side: the documents themselves are server-rendered.
 */
export function SourceLinks({ suppliers }: { suppliers: readonly string[] }) {
  const svg = useRef<SVGSVGElement>(null);
  const [paths, setPaths] = useState<{ id: string; d: string }[]>([]);

  useEffect(() => {
    const stage = svg.current?.parentElement;
    if (!stage) return;

    const measure = () => {
      const frame = stage.getBoundingClientRect();
      setPaths(
        suppliers.flatMap((id) => {
          const from = stage.querySelector(`[data-link-from="${id}"]`)?.getBoundingClientRect();
          const to = stage.querySelector(`[data-link-to="${id}"]`)?.getBoundingClientRect();
          // Stacked layouts hide the overlay and leave nothing to connect.
          if (!from?.width || !to?.width || to.left < from.right) return [];
          const x1 = from.right - frame.left;
          const y1 = from.top + from.height / 2 - frame.top;
          const x2 = to.left - frame.left;
          const y2 = to.top + to.height / 2 - frame.top;
          const bend = Math.max(32, (x2 - x1) * 0.55);
          return [{ id, d: `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` }];
        }),
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(stage);

    // The explanation plays once, the first time the stage is actually in view.
    const rect = stage.getBoundingClientRect();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || rect.top < innerHeight * 0.7) {
      return () => resize.disconnect();
    }
    stage.dataset.reveal = "armed";
    const reveal = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        stage.dataset.reveal = "played";
        reveal.disconnect();
      },
      { rootMargin: "0px 0px -30% 0px" },
    );
    reveal.observe(stage);
    return () => {
      resize.disconnect();
      reveal.disconnect();
    };
  }, [suppliers]);

  return (
    <svg ref={svg} className="si-l-links" aria-hidden="true">
      {paths.map((path, index) => (
        <path key={path.id} d={path.d} pathLength={1} data-link={path.id} style={{ "--i": index } as React.CSSProperties} />
      ))}
    </svg>
  );
}
