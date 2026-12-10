import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ReadinessPromptDisclosure, {
  READINESS_DISCLOSURE_STYLE,
} from '../src/components/readiness/ReadinessPromptDisclosure.js';

// R2-011 regression: the per-item English disclosure is the most repeated
// control on the readiness screen (153 instances), so its style contract must
// keep a >=44x44px tappable box even though the label stays 12px. jsdom does
// not lay out elements, so the inline style contract is asserted directly and
// the Playwright mobile suite verifies the same control when seeded.
describe('ReadinessPromptDisclosure (R2-011)', () => {
  it('renders a >=44px inline-flex touch target', () => {
    render(<ReadinessPromptDisclosure open={false} onToggle={() => {}} />);

    const button = screen.getByRole('button', { name: 'عرض النص الإنجليزي والمرجع' });
    expect(READINESS_DISCLOSURE_STYLE.minHeight).toBe('44px');
    expect(READINESS_DISCLOSURE_STYLE.minWidth).toBe('44px');
    expect(READINESS_DISCLOSURE_STYLE.display).toBe('inline-flex');
    expect(READINESS_DISCLOSURE_STYLE.alignItems).toBe('center');
    expect(button.style.minHeight).toBe('44px');
    expect(button.style.minWidth).toBe('44px');
    expect(button.style.display).toBe('inline-flex');
  });

  it('keeps the 12px label and only reveals the English block when open', () => {
    const { rerender } = render(
      <ReadinessPromptDisclosure open={false} onToggle={() => {}}>
        <p>English prompt</p>
      </ReadinessPromptDisclosure>,
    );

    const closed = screen.getByRole('button', { name: 'عرض النص الإنجليزي والمرجع' });
    expect(closed.style.fontSize).toBe('12px');
    expect(closed.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('English prompt')).toBeNull();

    rerender(
      <ReadinessPromptDisclosure open onToggle={() => {}}>
        <p>English prompt</p>
      </ReadinessPromptDisclosure>,
    );

    const opened = screen.getByRole('button', { name: 'إخفاء النص الإنجليزي والمرجع' });
    expect(opened.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('English prompt')).toBeTruthy();
  });
});
