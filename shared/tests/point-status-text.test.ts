import { describe, expect, it } from 'vitest';
import { parsePointStatusText } from '../src/point-status-text.js';

// The doctor's three status dimensions as they exist in production
// descriptions; parsing must be all-or-nothing so free text is never lost.
describe('parsePointStatusText', () => {
  it('parses the exact production segment and strips it', () => {
    const parsed = parsePointStatusText(
      'حالة الاستلام: استلام مبدئي | الجاهزية: جاهز | حالة التشغيل: يعمل جزئياً',
    );
    expect(parsed).toEqual({
      handoverStatus: 'preliminary_received',
      readinessStatus: 'ready',
      operationStatus: 'partially_operating',
      remainingDescriptionAr: '',
    });
  });

  it('parses the not-received variant and keeps surrounding notes', () => {
    const parsed = parsePointStatusText(
      'ملاحظة مهمة. حالة الاستلام: لم يتم الاستلام | الجاهزية: غير جاهز | حالة التشغيل: لا يعمل | بانتظار المقاول',
    );
    expect(parsed?.handoverStatus).toBe('not_received');
    expect(parsed?.readinessStatus).toBe('not_ready');
    expect(parsed?.operationStatus).toBe('not_operating');
    expect(parsed?.remainingDescriptionAr).toContain('ملاحظة مهمة');
    expect(parsed?.remainingDescriptionAr).toContain('بانتظار المقاول');
    expect(parsed?.remainingDescriptionAr).not.toContain('حالة الاستلام');
  });

  it('accepts hamza spelling variants', () => {
    const parsed = parsePointStatusText(
      'حالة الاستلام: استلام نهائي | الجاهزية: جاهز جزئيا | حالة التشغيل: يعمل بكفاءه',
    );
    expect(parsed?.handoverStatus).toBe('final_received');
    expect(parsed?.readinessStatus).toBe('partially_ready');
    expect(parsed?.operationStatus).toBe('operating_efficiently');
  });

  it('returns null when any value is unrecognized (description untouched)', () => {
    expect(
      parsePointStatusText(
        'حالة الاستلام: استلام مبدئي | الجاهزية: ممتاز | حالة التشغيل: يعمل جزئياً',
      ),
    ).toBeNull();
  });

  it('returns null for plain descriptions and empties', () => {
    expect(parsePointStatusText('نقطة فحص عادية')).toBeNull();
    expect(parsePointStatusText('')).toBeNull();
    expect(parsePointStatusText(null)).toBeNull();
    expect(parsePointStatusText(undefined)).toBeNull();
  });
});
