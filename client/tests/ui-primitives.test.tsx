import { render, screen } from '@testing-library/react';
import { INSPECTION_STATUS_BADGES, OBSTACLE_SEVERITY_BADGES } from 'shared';
import { describe, expect, it } from 'vitest';
import ProgressBar from '../src/components/ui/ProgressBar.js';
import StatusBadge from '../src/components/ui/StatusBadge.js';

describe('StatusBadge', () => {
  it('renders the Arabic label from the shared §9.1 matrix', () => {
    render(<StatusBadge spec={INSPECTION_STATUS_BADGES.passed} />);
    expect(screen.getByText('ناجح')).toBeTruthy();
  });

  it('renders the solid critical severity chip from the shared §9.2 matrix', () => {
    render(<StatusBadge spec={OBSTACLE_SEVERITY_BADGES.critical} />);
    const badge = screen.getByText('حرجة');
    expect(badge.textContent).toBe('حرجة');
    expect(badge.getAttribute('data-tone')).toBe('danger');
  });
});

describe('ProgressBar', () => {
  it('always renders the numeric percentage label', () => {
    render(<ProgressBar percentage={50} />);
    expect(screen.getByText('50٪')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
  });

  it('clamps out-of-range percentages', () => {
    render(<ProgressBar percentage={140} />);
    expect(screen.getByText('100٪')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100');
  });
});
