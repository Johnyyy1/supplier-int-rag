"use client";

import { useEffect, useRef, useState } from "react";

export interface WalkthroughStep {
  id: string;
  label: string;
  title: string;
  text: string;
  tab: string;
  panel: React.ReactNode;
}

// Must match the pinned layout's media query in landing.css.
const PINNED = "(min-width: 1024px) and (min-height: 760px)";

/**
 * Native scroll drives the steps: a tall runway holds a sticky stage, and one
 * invisible marker per step crosses the viewport centre. Below the pinned
 * breakpoint, the same buttons simply switch steps.
 */
export function Walkthrough({ steps, projectName }: { steps: WalkthroughStep[]; projectName: string }) {
  const [active, setActive] = useState(0);
  const [announced, setAnnounced] = useState("");
  const runway = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const media = matchMedia(PINNED);
    let observer: IntersectionObserver | undefined;
    const sync = () => {
      observer?.disconnect();
      if (!media.matches || !runway.current) return;
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) setActive(Number((entry.target as HTMLElement).dataset.step));
          }
        },
        { rootMargin: "-50% 0px -50% 0px" },
      );
      runway.current.querySelectorAll("[data-step]").forEach((marker) => observer?.observe(marker));
    };
    sync();
    media.addEventListener("change", sync);
    return () => {
      observer?.disconnect();
      media.removeEventListener("change", sync);
    };
  }, []);

  const select = (index: number) => {
    setActive(index);
    setAnnounced(`Krok ${index + 1} ze ${steps.length}: ${steps[index].title}`);
    if (!matchMedia(PINNED).matches || !runway.current) return;
    const box = runway.current.getBoundingClientRect();
    const range = box.height - innerHeight;
    scrollTo({ top: scrollY + box.top + ((index + 0.5) / steps.length) * range });
  };

  return (
    <div ref={runway} className="si-l-runway" style={{ "--steps": steps.length } as React.CSSProperties}>
      <div className="si-l-markers" aria-hidden="true">
        {steps.map((step, index) => <span key={step.id} data-step={index} />)}
      </div>
      <div className="si-l-pin">
        <div className="si-l-wrap si-l-walk">
          <div className="si-l-walkCopy">
            <h2 className="si-l-eyebrow">Jak to funguje</h2>
            <p className="si-l-count tabular" aria-hidden="true"><b>{String(active + 1).padStart(2, "0")}</b> / {String(steps.length).padStart(2, "0")}</p>
            <div className="si-l-stack">
              {steps.map((step, index) => (
                <div key={step.id} className="si-l-stepText" data-active={index === active ? "" : undefined}>
                  <h3 className="si-l-h2">{step.title}</h3>
                  <p className="si-l-body">{step.text}</p>
                </div>
              ))}
            </div>
            <ol className="si-l-steps">
              {steps.map((step, index) => (
                <li key={step.id}>
                  <button
                    type="button"
                    onClick={() => select(index)}
                    aria-current={index === active ? "step" : undefined}
                    data-done={index < active ? "" : undefined}
                  >
                    <span className="si-l-stepNo tabular" aria-hidden="true">{index + 1}</span>
                    {step.label}
                  </button>
                </li>
              ))}
            </ol>
            <p className="sr-only" role="status">{announced}</p>
          </div>

          <div className="si-l-frame" data-ui>
            <div className="si-l-frameBar">
              <p>{projectName}</p>
              <span>Ukázková data</span>
            </div>
            <div className="si-l-frameTabs" aria-hidden="true">
              {["Dokumenty", "Položky", "Párování produktů", "Porovnání"].map((tab) => (
                <span key={tab} data-active={steps[active].tab === tab ? "" : undefined}>{tab}</span>
              ))}
            </div>
            <div className="si-l-stack si-l-frameBody">
              {steps.map((step, index) => (
                <div key={step.id} className="si-l-panel" data-active={index === active ? "" : undefined}>
                  {step.panel}
                </div>
              ))}
            </div>
            <p className="si-l-frameNote">Ilustrace nad ukázkovým nákupem. Na této stránce se nic nenahrává ani nezpracovává.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
