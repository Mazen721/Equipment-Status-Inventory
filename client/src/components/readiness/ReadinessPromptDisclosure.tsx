import type { ReactNode } from 'react';

// R2-011: the readiness screen renders one disclosure control per item (153 in
// the full source document). The explanatory label stays 12px, but the tappable
// box must be at least 44×44px on phones (FR-025).
export const READINESS_DISCLOSURE_STYLE = {
  background: 'none',
  border: 'none',
  minHeight: '44px',
  minWidth: '44px',
  display: 'inline-flex',
  alignItems: 'center',
  padding: '10px 4px',
  fontSize: '12px',
  fontWeight: 700,
  color: 'var(--color-text-secondary)',
  cursor: 'pointer',
  fontFamily: 'inherit',
  textAlign: 'start',
} as const;

interface ReadinessPromptDisclosureProps {
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
}

export default function ReadinessPromptDisclosure({
  open,
  onToggle,
  children,
}: ReadinessPromptDisclosureProps) {
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        style={READINESS_DISCLOSURE_STYLE}
        aria-expanded={open}
      >
        {open ? 'إخفاء النص الإنجليزي والمرجع' : 'عرض النص الإنجليزي والمرجع'}
      </button>
      {open && children}
    </>
  );
}
