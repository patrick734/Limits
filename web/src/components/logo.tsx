import { SITE } from "@/config/site";

/** The Limits mark: a price line (sky) rising to meet a dashed limit (orange), with the fill point. Drawn on a 64 grid. */
export const CHART = "M8 50l12-12 10 6 12-22 14-8";
export const LIMIT = "M8 22h48";

export function LogoMark({ size = 32, glow = false }: { size?: number; glow?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" style={glow ? { filter: "drop-shadow(0 0 10px rgba(56,189,248,0.45))" } : undefined}>
      <path d={LIMIT} stroke="#FB923C" strokeWidth="4" strokeLinecap="round" strokeDasharray="6 6" />
      <path d={CHART} stroke="#38BDF8" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="42" cy="22" r="5" fill="#FB923C" />
    </svg>
  );
}

/** The brand name as a logo, in sky. */
export function Wordmark({ className = "" }: { className?: string }) {
  return <span className={`font-semibold tracking-tight text-gold ${className}`}>{SITE.brand.name}</span>;
}
