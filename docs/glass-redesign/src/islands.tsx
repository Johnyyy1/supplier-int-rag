// React islands: the reference's PillBeam (components/ui/beam.tsx, pillCss/focusCss verbatim),
// the bot-avatars face and a voice-glow driven by tool activity (never a microphone).
import { createRoot } from "react-dom/client";
import { useLayoutEffect, useRef, useState } from "react";
import { BorderBeam } from "border-beam";
import { BotAvatar } from "bot-avatars";
import { VoiceBeam } from "voice-glow";

const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
// The library's light preset is tuned for a near-invisible glow; on white glass it reads as a smudge.
// These multipliers feed the opacity calc() of the stroke, inner glow and bloom layers.
const lightBoost = { "--beam-stroke-opacity": 5, "--beam-inner-opacity": 2.5, "--beam-bloom-opacity": 2.5 } as any;
// In dark mode the pill's slim segments need a little more presence than the card preset.
const darkBoost = { "--beam-stroke-opacity": 2.4, "--beam-inner-opacity": 2.4, "--beam-bloom-opacity": 2.6 } as any;

/** Calm pace along the border. */
const SPEED = 150; // px/s
/** The beam is a chain of short segments (head first) so it can be long and still bend around the ends. */
const SEGMENTS = 7;
/** Beam length, capped to a third of the border on small pills. */
const LENGTH = 300; // px

/** Head (warm) → tail (cool); the focus ring uses the same colours. */
const palette = ["255, 120, 40", "255, 50, 100", "240, 50, 180", "180, 40, 240", "100, 70, 255", "40, 140, 255", "30, 185, 170"];

type Size = { w: number; h: number };

/**
 * The library spins one conic mask around the element's centre at a constant angle per second.
 * On a wide pill that crosses each rounded end in a few degrees (the beam "jumps" top → bottom),
 * and its colour spots, placed for a card, leave whole edges uncoloured.
 *
 * Here each segment is a short conic whose centre slides along the pill's spine and only turns at
 * the ends, so every border point is h/2 away from it: a segment keeps its size and moves at
 * constant speed (keyframes are timed by arc length). Segments share the path, each a fixed
 * distance behind the previous one, so the whole beam bends around the ends without stretching.
 */
function pillCss({ w, h }: Size, dark: boolean) {
  const r = h / 2;
  const straight = Math.max(0, w - h);
  const total = 2 * straight + 2 * Math.PI * r;
  const duration = total / SPEED;
  const gap = Math.min(LENGTH, total / 3) / (SEGMENTS - 1);
  const at = (len: number) => `${((len / total) * 100).toFixed(3)}%`;
  // Stops are given in degrees from a segment's heading (50% of its conic).
  const deg = (d: number) => `${(50 + d / 3.6).toFixed(2)}%`;
  const seg = Array.from({ length: SEGMENTS }, (_, i) => {
    const fade = (1 - i / SEGMENTS) ** 0.9; // the tail fades out
    const from = `from var(--pa${i}-{id}) at var(--px${i}-{id}) 50%`;
    const cone = (rgb: string, a: number) =>
      `conic-gradient(${from}, rgba(${rgb}, 0) ${deg(-60)}, rgba(${rgb}, ${a.toFixed(3)}) ${deg(-30)}, rgba(${rgb}, ${a.toFixed(3)}) ${deg(30)}, rgba(${rgb}, 0) ${deg(60)})`;
    return {
      fade,
      cone,
      color: palette[Math.round((i * (palette.length - 1)) / (SEGMENTS - 1))],
      // Head first; the others started earlier by their distance behind it.
      animation: `pill-${i}-{id} ${duration.toFixed(2)}s linear ${(-(SEGMENTS - 1 - i) * gap / SPEED).toFixed(3)}s infinite`,
      css: `
@property --pa${i}-{id} { syntax: "<angle>"; inherits: true; initial-value: 0deg; }
@property --px${i}-{id} { syntax: "<length>"; inherits: true; initial-value: 0px; }
@keyframes pill-${i}-{id} {
  0% { --pa${i}-{id}: -180deg; --px${i}-{id}: ${r}px; }
  ${at(straight)} { --pa${i}-{id}: -180deg; --px${i}-{id}: ${w - r}px; }
  ${at(straight + Math.PI * r)} { --pa${i}-{id}: 0deg; --px${i}-{id}: ${w - r}px; }
  ${at(2 * straight + Math.PI * r)} { --pa${i}-{id}: 0deg; --px${i}-{id}: ${r}px; }
  100% { --pa${i}-{id}: 180deg; --px${i}-{id}: ${r}px; }
}`,
    };
  });
  const c = dark ? "255, 255, 255" : "0, 0, 0";
  const anims = seg.map((s) => s.animation).join(", ");
  const ring = "linear-gradient(#fff 0 0), linear-gradient(#fff 0 0), linear-gradient(#fff 0 0)";
  // ::before (inner glow) keeps an inset shadow instead of a filled background: filled, a conic shows as a spotlight cone.
  return `${seg.map((s) => s.css).join("")}
[data-beam="{id}"][data-active] { animation: ${anims}, beam-fade-in-{id} 0.6s ease forwards; }
[data-beam="{id}"][data-fading] { animation: ${anims}, beam-fade-out-{id} 0.5s ease forwards; }
[data-beam="{id}"][data-active]::after, [data-beam="{id}"][data-fading]::after {
  padding: 1.5px;
  background: ${seg.slice(0, 3).map((s) => s.cone(c, (dark ? 0.55 : 0.3) * s.fade)).join(", ")}, ${seg.map((s) => s.cone(s.color, s.fade)).join(", ")};
  -webkit-mask-image: ${ring};
  mask-image: ${ring};
}
[data-beam="{id}"][data-active]::before, [data-beam="{id}"][data-fading]::before {
  background: none;
  box-shadow: inset 0 0 ${dark ? "18px 3px" : "12px 1px"} rgba(140, 80, 255, ${dark ? 1 : 0.35});
  -webkit-mask-image: ${seg.map((s) => s.cone("255, 255, 255", s.fade)).join(", ")};
  mask-image: ${seg.map((s) => s.cone("255, 255, 255", s.fade)).join(", ")};
}
[data-beam="{id}"] [data-beam-bloom] { background: ${seg.map((s) => s.cone(c, (dark ? 0.7 : 0.5) * s.fade)).join(", ")}; }`;
}

/** Focus feedback: a calm palette ring with a soft halo, faded in while the pill is focused.
 * The halo is an outer box-shadow, which is never painted under the element, so the frosted glass stays untinted. */
const focusCss = (dark: boolean) => `
[data-beam="{id}"] > [data-pill-ring], [data-beam="{id}"] > [data-pill-halo] {
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
  opacity: 0;
  transition: opacity 320ms ease-out;
}
[data-beam="{id}"] > [data-pill-ring] {
  z-index: 2;
  background: linear-gradient(90deg, ${[...palette].reverse().map((rgb) => `rgb(${rgb})`).join(", ")});
  padding: 1.5px;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
}
[data-beam="{id}"] > [data-pill-halo] {
  box-shadow: -14px 0 26px -6px rgba(${palette[6]}, ${dark ? 0.6 : 0.4}), 14px 0 26px -6px rgba(${palette[0]}, ${dark ? 0.6 : 0.4}), 0 0 20px -4px rgba(${palette[3]}, ${dark ? 0.6 : 0.4});
}
[data-beam="{id}"] > [data-pill-ring][data-on] { opacity: ${dark ? 0.85 : 0.7}; }
[data-beam="{id}"] > [data-pill-halo][data-on] { opacity: 1; }
@media (prefers-reduced-motion: reduce) {
  [data-beam="{id}"] > [data-pill-ring], [data-beam="{id}"] > [data-pill-halo] { transition: none; }
}`;


function PillBeam({ dark, focused, children }: any) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      setSize((s) => (s?.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return (
    <BorderBeam ref={ref} size="md" colorVariant="colorful" strength={0.7} theme={dark ? "dark" : "light"}
      borderRadius={size ? size.h / 2 : undefined}
      css={'[data-beam="{id}"] { overflow: visible; }' + focusCss(dark) + (size ? pillCss(size, dark) : "")}
      style={dark ? darkBoost : lightBoost}
      active={!focused && !reduce && size !== null}>
      {children}
      <span aria-hidden data-pill-halo="" data-on={focused ? "" : undefined} />
      <span aria-hidden data-pill-ring="" data-on={focused ? "" : undefined} />
    </BorderBeam>
  );
}

function Composer({ dark, placeholder }: any) {
  const [focused, setFocused] = useState(false);
  return (
    <PillBeam dark={dark} focused={focused}>
      <form className="composer glass" onSubmit={(e) => e.preventDefault()}
        onFocus={() => setFocused(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}>
        <label className="sr-only" htmlFor="ask">Dotaz pro Copilota</label>
        <input id="ask" placeholder={placeholder} autoComplete="off" />
        <button type="submit" className="send ink press" aria-label="Odeslat" dangerouslySetInnerHTML={{ __html: (window as any).__arrowUp }} />
      </form>
    </PillBeam>
  );
}

export function mountIslands(root: HTMLElement, dark: boolean) {
  const roots: any[] = [];
  const mount = (el: Element, node: any) => { const r = createRoot(el); r.render(node); roots.push(r); };
  root.querySelectorAll<HTMLElement>("[data-avatar]").forEach((el) => {
    mount(el, <BotAvatar type="square" size={Number(el.dataset.size || 28)} state={el.dataset.avatar} theme={dark ? "dark" : "light"} paused={reduce} />);
  });
  root.querySelectorAll<HTMLElement>("[data-composer]").forEach((el) => {
    mount(el, <Composer dark={dark} placeholder={el.dataset.composer} />);
  });
  root.querySelectorAll<HTMLElement>("[data-voiceglow]").forEach((el) => {
    const html = el.innerHTML;
    // Level follows the running tool: a soft pulse per evidence lookup, no audio involved.
    const t0 = performance.now();
    const level = () => (reduce ? 0.25 : 0.32 + 0.22 * Math.sin((performance.now() - t0) / 420) ** 2);
    mount(el,
      <VoiceBeam type="pill" level={level} theme={dark ? "dark" : "light"} colorVariant="ocean" idle={0.2}>
        <div className="voice-host" dangerouslySetInnerHTML={{ __html: html }} />
      </VoiceBeam>,
    );
  });
  return roots;
}
