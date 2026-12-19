import type { ReactElement } from "react";

// Pictograms in the spirit of safety signs: a solid disc with a cut-out symbol.
// gloves, goggles and mask are no longer checked but stay so older events still show their sign.
const GLYPHS: Record<string, ReactElement> = {
  phone: (
    <>
      <rect x="17" y="9" width="14" height="28" rx="3" />
      <rect x="19.5" y="13" width="9" height="17" rx="1" fill="var(--sign-bg)" />
      <circle cx="24" cy="33.5" r="1.6" fill="var(--sign-bg)" />
      <path d="M11.5 13.6l2.1-2.1 22.9 22.9-2.1 2.1z" stroke="var(--sign-bg)" strokeWidth="2" />
    </>
  ),
  helmet: (
    <>
      <path d="M12 29a12 12 0 0 1 24 0z" />
      <rect x="22.5" y="15" width="3" height="9" rx="1.5" fill="var(--sign-bg)" />
      <rect x="9" y="29" width="30" height="4" rx="2" />
    </>
  ),
  vest: (
    <>
      <path d="M15 11h5l4 7 4-7h5l4 7v20H11V18z" />
      <rect x="11" y="27" width="26" height="3" fill="var(--sign-bg)" />
      <rect x="11" y="32" width="26" height="2" fill="var(--sign-bg)" />
    </>
  ),
  shoes: (
    <>
      <path d="M13 11h11v15l9 3.5c3 1.2 4 3 4 5.5v1H13z" />
      <rect x="13" y="37" width="24" height="3" rx="1" />
      <rect x="13" y="17" width="11" height="2" fill="var(--sign-bg)" />
    </>
  ),
  gloves: (
    <>
      <rect x="15" y="12" width="4" height="15" rx="2" />
      <rect x="20" y="9" width="4" height="17" rx="2" />
      <rect x="25" y="10" width="4" height="16" rx="2" />
      <rect x="30" y="13" width="4" height="14" rx="2" />
      <path d="M15 22h19v8c0 4-3 7-7 7h-4c-4 0-8-3-8-7z" />
      <path d="M15 25l-4-5c-1.3-1.6.7-3.6 2.3-2.4L17 21z" />
      <rect x="17" y="37" width="15" height="4" rx="1" />
    </>
  ),
  goggles: (
    <>
      <rect x="8" y="22" width="32" height="3" rx="1.5" />
      <rect x="11" y="18" width="12" height="11" rx="5" />
      <rect x="25" y="18" width="12" height="11" rx="5" />
      <rect x="21" y="21" width="6" height="3" />
    </>
  ),
  mask: (
    <>
      <path d="M13 19c5-3 17-3 22 0v9c-3 6-8 9-11 9s-8-3-11-9z" />
      <path d="M13 21c-3 0-5 2-5 4s2 4 5 4" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M35 21c3 0 5 2 5 4s-2 4-5 4" fill="none" stroke="currentColor" strokeWidth="2" />
      <rect x="17" y="24" width="14" height="1.6" fill="var(--sign-bg)" />
      <rect x="18" y="28" width="12" height="1.6" fill="var(--sign-bg)" />
    </>
  ),
};

export function PpeSign({ id, size = 48, tone = "default" }: { id: string; size?: number; tone?: "default" | "yellow" | "muted" | "ok" | "stop" }) {
  return (
    <svg className={`ppe-sign ppe-sign--${tone}`} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="23" className="ppe-sign__disc" />
      <g className="ppe-sign__glyph">{GLYPHS[id]}</g>
    </svg>
  );
}
