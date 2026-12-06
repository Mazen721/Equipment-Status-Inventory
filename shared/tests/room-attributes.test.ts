import { describe, expect, it } from 'vitest';
import {
  ROOM_ATTRIBUTES,
  countRoomsMissingAttribute,
  countRoomsWithInactiveAttribute,
  detectColumnShift,
  extractPeripheralsSummary,
  normalizeArabicText,
  parseInteractiveScreenValue,
  parseRoomAttributeValue,
} from '../src/index.js';

describe('room attribute catalogue', () => {
  it('defines exactly 22 attributes', () => {
    expect(ROOM_ATTRIBUTES).toHaveLength(22);
    expect(new Set(ROOM_ATTRIBUTES.map((attribute) => attribute.key)).size).toBe(22);
  });
});

describe('normalizeArabicText', () => {
  it('converts Arabic-Indic digits and collapses whitespace', () => {
    expect(normalizeArabicText('  عدد  ٣١ جهاز ')).toBe('عدد 31 جهاز');
  });
});

describe('parseInteractiveScreenValue (research §4.3 size-vs-count rule)', () => {
  it('treats سمارت 86 as ONE screen of 86 inches', () => {
    expect(parseInteractiveScreenValue('سمارت 86')).toEqual({
      state: 'operating',
      quantity: 1,
      sizeInches: 86,
    });
  });

  it('treats نعم 86 بوصة as ONE screen of 86 inches', () => {
    expect(parseInteractiveScreenValue('نعم 86 بوصة')).toEqual({
      state: 'operating',
      quantity: 1,
      sizeInches: 86,
    });
  });

  it('treats the simulation parenthetical as a real count of 40', () => {
    expect(parseInteractiveScreenValue('نعم (40 شاشه محاكاه)')).toEqual({
      state: 'operating',
      quantity: 40,
      specNote: 'شاشة محاكاة',
    });
  });

  it('maps plain values', () => {
    expect(parseInteractiveScreenValue('نعم')).toEqual({ state: 'operating', quantity: 1 });
    expect(parseInteractiveScreenValue('لا')).toEqual({ state: 'not_installed' });
    expect(parseInteractiveScreenValue('')).toEqual({ state: 'unknown' });
    expect(parseInteractiveScreenValue(null)).toEqual({ state: 'unknown' });
  });
});

describe('parseRoomAttributeValue (research §4.3 universal rules)', () => {
  it('maps blank cells to unknown so they stay out of negative gap rollups', () => {
    expect(parseRoomAttributeValue('wifi', '')).toEqual({ state: 'unknown' });
    expect(parseRoomAttributeValue('wifi', undefined)).toEqual({ state: 'unknown' });
  });

  it('maps the manual-only door and curtain values instead of not_installed', () => {
    expect(parseRoomAttributeValue('electronicDoors', 'لا (مقفل عادي)')).toEqual({
      state: 'manual_only',
      specNote: 'مقفل عادي',
    });
    expect(parseRoomAttributeValue('motorizedCurtains', 'لا (يدوية)')).toEqual({
      state: 'manual_only',
      specNote: 'يدوية',
    });
    expect(parseRoomAttributeValue('automatedAttendance', 'لا (يدوي)')).toEqual({
      state: 'manual_only',
      specNote: 'يدوي',
    });
  });

  it('maps unactivated electronic doors to installed_inactive', () => {
    expect(parseRoomAttributeValue('electronicDoors', 'غير مفعله')).toEqual({
      state: 'installed_inactive',
      specNote: 'غير مفعلة',
    });
  });

  it('maps the untested live-streaming value to installed_inactive', () => {
    expect(parseRoomAttributeValue('liveStreaming', 'نعم( لم يتم الإختبار)')).toEqual({
      state: 'installed_inactive',
      specNote: 'لم يتم الاختبار',
    });
  });

  it('maps the typo للا to not_installed and preserves parenthetical notes', () => {
    expect(parseRoomAttributeValue('camera', 'للا')).toEqual({ state: 'not_installed' });
    expect(parseRoomAttributeValue('electronicDoors', 'نعم (بطاقة)')).toEqual({
      state: 'operating',
      specNote: 'بطاقة',
    });
    expect(parseRoomAttributeValue('wifi', 'Orange')).toEqual({
      state: 'operating',
      specNote: 'Orange',
    });
    expect(parseRoomAttributeValue('wiredWirelessCharger', 'نعم (نظام لاسلكي')).toEqual({
      state: 'operating',
      specNote: 'نظام لاسلكي',
    });
  });
});

describe('detectColumnShift (research §4.4)', () => {
  it('flags a curtains value sitting in the sound-system column', () => {
    const findings = detectColumnShift({ soundSystem: 'لا (يدوية)' });
    expect(findings).toEqual([
      { attributeKey: 'soundSystem', ownerAttributeKey: 'motorizedCurtains', matchedValue: 'لا (يدوية)' },
    ]);
  });

  it('flags a doors value sitting in the attendance column', () => {
    const findings = detectColumnShift({ automatedAttendance: 'لا (مقفل عادي)' });
    expect(findings).toHaveLength(1);
    expect(findings[0].ownerAttributeKey).toBe('electronicDoors');
  });

  it('flags a computer value sitting in the doors column', () => {
    const findings = detectColumnShift({ electronicDoors: 'جهاز لينوفو صفري' });
    expect(findings).toHaveLength(1);
    expect(findings[0].ownerAttributeKey).toBe('lecturerLabComputers');
  });

  it('does not flag values sitting in their own column', () => {
    expect(detectColumnShift({ motorizedCurtains: 'لا (يدوية)' })).toEqual([]);
    expect(detectColumnShift({ electronicDoors: 'لا (مقفل عادي)' })).toEqual([]);
    expect(detectColumnShift({ camera: 'نعم', wifi: 'لا' })).toEqual([]);
  });
});

describe('extractPeripheralsSummary (research §4.4 grammar)', () => {
  it('counts a lab full of counted PCs into labPcCount', () => {
    const summary = extractPeripheralsSummary({
      computersText: 'عدد 31 جهاز i7',
      spaceType: 'computer_lab',
    });
    expect(summary.labPcCount).toBe(31);
    expect(summary.officePcCount).toBe(0);
  });

  it('sums a bare PC plus a counted group into officePcCount', () => {
    const summary = extractPeripheralsSummary({
      computersText: 'جهاز i5 + عدد 4 اجهزه i7',
      spaceType: 'office',
    });
    expect(summary.officePcCount).toBe(5);
    expect(summary.labPcCount).toBe(0);
  });

  it('counts a Lenovo zero client separately from PCs', () => {
    const summary = extractPeripheralsSummary({
      computersText: 'جهاز لينوفو صفري',
      spaceType: 'classroom',
    });
    expect(summary.zeroThinClientCount).toBe(1);
    expect(summary.officePcCount).toBe(0);
  });

  it('separates workstations from zero clients in a mixed lab row', () => {
    const summary = extractPeripheralsSummary({
      computersText: '43 جهاز I7 + جهاز صفري',
      spaceType: 'lab',
    });
    expect(summary.labPcCount).toBe(43);
    expect(summary.zeroThinClientCount).toBe(1);
  });

  it('extracts printers, copiers and scanners from the notes column', () => {
    const summary = extractPeripheralsSummary({
      notesText: 'يوجد 3 ماكينة تصوير اسود + 2اسكنر تصحيح الكتروني',
      spaceType: 'office',
    });
    expect(summary.copierCount).toBe(3);
    expect(summary.scannerCount).toBe(2);

    const printers = extractPeripheralsSummary({
      notesText: 'يوجد طابعة اسود + طابعة الوان',
      spaceType: 'office',
    });
    expect(printers.printerBwCount).toBe(1);
    expect(printers.printerColorCount).toBe(1);
  });
});

describe('gap rollups exclude unknown by construction', () => {
  const rooms = [
    { attributes: { wifi: { state: 'not_installed' as const } } },
    { attributes: { wifi: { state: 'unknown' as const } } },
    { attributes: { wifi: { state: 'operating' as const } } },
    { attributes: { electronicDoors: { state: 'installed_inactive' as const } } },
  ];

  it('counts only explicit not_installed rooms as missing', () => {
    expect(countRoomsMissingAttribute(rooms, 'wifi')).toBe(1);
  });

  it('counts installed_inactive rooms separately', () => {
    expect(countRoomsWithInactiveAttribute(rooms, 'electronicDoors')).toBe(1);
    expect(countRoomsWithInactiveAttribute(rooms, 'wifi')).toBe(0);
  });
});
