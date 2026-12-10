import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseReadinessDocx } from '../src/seed/parse-readiness-docx.js';

// R2-003 regression: the source DOCX nests the "SECTION 5 - DATA &
// INTEGRATION READINESS" heading inside the last table of section 4, so a
// heading-only walk stamped DI-01…DI-07 as section 4. The parser now derives
// the section from the canonical storage sub-table code and asserts the
// verified 153-item partition.
const DOCX_PATH = fileURLToPath(
  new URL(
    '../../reference-data/specs-and-checklists/digital-readiness-checklist-v2.docx',
    import.meta.url,
  ),
);

const EXPECTED_DISTRIBUTION: Record<number, number> = {
  1: 35,
  2: 63,
  3: 8,
  4: 18,
  5: 7,
  6: 22,
};

describe('readiness DOCX parser section mapping (R2-003)', () => {
  it('maps every item to the section encoded by its sub-table and reproduces the 35/63/8/18/7/22 partition', async () => {
    const result = await parseReadinessDocx(DOCX_PATH);

    expect(result.items).toHaveLength(153);
    expect(result.warnings).toEqual([]);

    const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
    for (const item of result.items) {
      expect(item.sectionNumber).toBe(Number(item.subTableCode[0]));
      distribution[item.sectionNumber] += 1;
    }
    expect(distribution).toEqual(EXPECTED_DISTRIBUTION);

    const diItems = result.items.filter((item) => item.code.startsWith('DI-'));
    expect(diItems).toHaveLength(7);
    for (const item of diItems) {
      expect(item.sectionNumber).toBe(5);
      expect(item.sectionTitleEn).toBe('DATA & INTEGRATION READINESS');
      expect(item.subTableCode.startsWith('5.')).toBe(true);
    }
  });
});
