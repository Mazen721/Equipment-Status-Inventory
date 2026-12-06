import { describe, expect, it } from 'vitest';
import {
  ROOM_ATTRIBUTE_KEYS,
  spaceSchema,
  syncBatchSchema,
  syncOperationSchema,
  userDTOSchema,
  vendorSchema,
  readinessItemSchema,
  type RoomAttributeValue,
} from '../src/index.js';

const validOperation = {
  operationType: 'inspection' as const,
  clientOperationId: 'op-1',
  handoverPointId: 'point-1',
  result: 'passed' as const,
  baseRevision: 1,
  clientPhotoIds: [],
  capturedAt: new Date('2026-12-07T10:00:00Z'),
};

describe('syncBatchSchema (offline outbox bound)', () => {
  it('accepts a batch of exactly 50 operations', () => {
    const operations = Array.from({ length: 50 }, (_, index) => ({
      ...validOperation,
      clientOperationId: `op-${index}`,
    }));
    expect(syncBatchSchema.safeParse({ operations }).success).toBe(true);
  });

  it('rejects a batch of 51 operations', () => {
    const operations = Array.from({ length: 51 }, (_, index) => ({
      ...validOperation,
      clientOperationId: `op-${index}`,
    }));
    expect(syncBatchSchema.safeParse({ operations }).success).toBe(false);
  });

  it('rejects an empty batch and a zero baseRevision', () => {
    expect(syncBatchSchema.safeParse({ operations: [] }).success).toBe(false);
    expect(
      syncOperationSchema.safeParse({ ...validOperation, baseRevision: 0 }).success,
    ).toBe(false);
  });
});

describe('spaceSchema (complete 22-attribute room)', () => {
  const completeAttributes = Object.fromEntries(
    ROOM_ATTRIBUTE_KEYS.map((key) => [key, { state: 'unknown' } satisfies RoomAttributeValue]),
  );

  const validSpace = {
    buildingId: 'building-a',
    code: 'A101',
    nameAr: 'قاعة 101',
    spaceType: 'classroom' as const,
    attributes: completeAttributes,
    peripheralsSummary: {
      labPcCount: 0,
      officePcCount: 0,
      zeroThinClientCount: 0,
      printerBwCount: 0,
      printerColorCount: 0,
      copierCount: 0,
      scannerCount: 0,
    },
  };

  it('accepts a room carrying all 22 attributes', () => {
    expect(spaceSchema.safeParse(validSpace).success).toBe(true);
  });

  it('rejects a room missing one of the 22 attributes', () => {
    const incomplete = { ...completeAttributes };
    delete incomplete.wifi;
    expect(spaceSchema.safeParse({ ...validSpace, attributes: incomplete }).success).toBe(false);
  });
});

describe('vendorSchema', () => {
  const validVendor = {
    code: 'TELETECH',
    name: 'Teletech',
    assignedSystemCodes: ['CCTV', 'ACS'],
    contactEngineerName: 'مهندس الشركة',
    phone: '01000000000',
    email: 'contact@teletech.example',
    isActive: true,
  };

  it('rejects an invalid contact email', () => {
    const result = vendorSchema.safeParse({ ...validVendor, email: 'not-an-email' });
    expect(result.success).toBe(false);
  });

  it('accepts the seeded Teletech directory entry shape', () => {
    expect(vendorSchema.safeParse(validVendor).success).toBe(true);
  });
});

describe('userDTOSchema', () => {
  it('has no passwordHash field at all', () => {
    expect(Object.keys(userDTOSchema.shape)).not.toContain('passwordHash');
  });
});

describe('readinessItemSchema (20-sub-table storage identity)', () => {
  const validItem = {
    code: 'N-03a',
    sectionNumber: 2,
    sectionTitleEn: 'ICT Infrastructure',
    sectionTitleAr: 'البنية التحتية لتكنولوجيا المعلومات',
    subTableIndex: 9,
    subTableCode: '2.C_D' as const,
    sortOrder: 42,
    promptEn: 'Structured cabling',
    response: 'partially' as const,
    evidenceDocumentIds: [],
  };

  it('accepts the merged 2.C_D sub-table at index 9', () => {
    expect(readinessItemSchema.safeParse(validItem).success).toBe(true);
  });

  it('rejects subTableIndex 21 — a 21st storage sub-table can never exist', () => {
    expect(
      readinessItemSchema.safeParse({ ...validItem, subTableIndex: 21 }).success,
    ).toBe(false);
  });
});
