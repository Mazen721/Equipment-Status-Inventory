import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import AppErrorBoundary from '../src/components/AppErrorBoundary.js';
import NotFoundPage from '../src/pages/NotFoundPage.js';

function Crashing(): never {
  throw new Error('render boom');
}

describe('AppErrorBoundary (BUG-016)', () => {
  it('renders the Arabic recovery card instead of a blank screen', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <AppErrorBoundary>
        <Crashing />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('تعذر عرض هذه الشاشة')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة تحميل الصفحة' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'تسجيل الخروج والعودة' })).toBeTruthy();
    consoleSpy.mockRestore();
  });
});

describe('NotFoundPage (BUG-016)', () => {
  it('renders the real Arabic 404 page with a home action', () => {
    render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('404')).toBeTruthy();
    expect(screen.getByText('الصفحة غير موجودة')).toBeTruthy();
    expect(screen.getByRole('button', { name: /العودة إلى الرئيسية/ })).toBeTruthy();
  });
});
