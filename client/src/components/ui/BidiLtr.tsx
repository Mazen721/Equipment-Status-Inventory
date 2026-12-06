import type { ReactNode } from 'react';

// Latin codes, model numbers, IPs and dates stay LTR inside Arabic text
// (DESIGN.md §3 / theme.css .bidi-ltr).
export default function BidiLtr({ children }: { children: ReactNode }) {
  return <span className="bidi-ltr tnum">{children}</span>;
}
