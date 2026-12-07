import type { PlanMarker } from 'shared';
import { describe, expect, it } from 'vitest';
import {
  markerKey,
  markerMatchesSystemFilter,
  markerUpdateFor,
} from '../src/components/maps/FloorPlanViewer.js';

// T049 viewer logic: system chips hide only non-matching system markers,
// and a drag produces a PATCH update addressed by entity id / markerId.

const pointMarker: PlanMarker = {
  kind: 'handover_point',
  id: 'point-1',
  code: 'HP-G-CCTV-001',
  titleAr: 'نقطة كاميرا',
  status: 'blocked',
  systemId: 'sys-cctv',
  systemShortToken: 'CCTV',
  activeObstacleCount: 2,
  pageNumber: 1,
  xPercent: 10,
  yPercent: 20,
};

const equipmentMarker: PlanMarker = {
  kind: 'equipment',
  id: 'eq-1',
  itemCode: 'CAM-1',
  description: 'كاميرا',
  status: 'operating',
  systemId: 'sys-acs',
  systemShortToken: 'ACS',
  pageNumber: 1,
  xPercent: 30,
  yPercent: 40,
};

const spaceMarker: PlanMarker = {
  kind: 'space',
  id: 'space-1',
  code: 'G101',
  nameAr: 'قاعة',
  spaceType: 'lecture_hall',
  pageNumber: 1,
  xPercent: 50,
  yPercent: 60,
};

const customMarker: PlanMarker = {
  kind: 'custom',
  markerId: 'marker-1',
  labelAr: 'لوحة توزيع',
  pageNumber: 2,
  xPercent: 5,
  yPercent: 6,
};

describe('markerMatchesSystemFilter', () => {
  it.each([
    { marker: pointMarker, filter: null, expected: true },
    { marker: pointMarker, filter: 'CCTV', expected: true },
    { marker: pointMarker, filter: 'ACS', expected: false },
    { marker: equipmentMarker, filter: 'CCTV', expected: false },
    { marker: equipmentMarker, filter: 'ACS', expected: true },
    // Rooms and custom pins are spatial anchors: chips never hide them.
    { marker: spaceMarker, filter: 'CCTV', expected: true },
    { marker: customMarker, filter: 'ACS', expected: true },
  ])('kind $marker.kind with filter $filter → $expected', ({ marker, filter, expected }) => {
    expect(markerMatchesSystemFilter(marker, filter)).toBe(expected);
  });
});

describe('markerKey / markerUpdateFor', () => {
  it('keys custom markers by markerId and entities by id', () => {
    expect(markerKey(customMarker)).toBe('custom:marker-1');
    expect(markerKey(pointMarker)).toBe('handover_point:point-1');
  });

  it('builds a nudge update addressed at the custom markerId', () => {
    expect(markerUpdateFor(customMarker, { pageNumber: 2, xPercent: 7, yPercent: 8 })).toEqual({
      kind: 'custom',
      id: 'marker-1',
      pageNumber: 2,
      xPercent: 7,
      yPercent: 8,
    });
  });

  it('builds a placement update addressed at the entity id', () => {
    expect(markerUpdateFor(spaceMarker, { pageNumber: 1, xPercent: 1, yPercent: 2 })).toEqual({
      kind: 'space',
      id: 'space-1',
      pageNumber: 1,
      xPercent: 1,
      yPercent: 2,
    });
  });
});
