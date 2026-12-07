import { fireEvent, render, screen } from '@testing-library/react';
import type { DashboardOverview } from 'shared';
import { describe, expect, it, vi } from 'vitest';
import ProgressMatrix from '../src/components/dashboard/ProgressMatrix.js';

const buildings: DashboardOverview['matrixBuildings'] = [
  { buildingId: 'b-a', buildingCode: 'A', buildingNameAr: 'مبنى A' },
  { buildingId: 'b-g', buildingCode: 'G', buildingNameAr: 'مبنى G' },
];
const systems: DashboardOverview['matrixSystems'] = [
  { systemId: 's-cctv', systemCode: 'CCTV', systemNameAr: 'كاميرات المراقبة', systemShortToken: 'CCTV' },
  { systemId: 's-acs', systemCode: 'ACS', systemNameAr: 'التحكم في الدخول', systemShortToken: 'ACS' },
];
const cells: DashboardOverview['buildingSystemMatrix'] = [
  { buildingId: 'b-a', buildingCode: 'A', systemId: 's-cctv', systemCode: 'CCTV', totalCount: 3, passedCount: 2, blockedCount: 1, notTestableCount: 0, pendingCount: 0, completionPercentage: 67 },
  { buildingId: 'b-a', buildingCode: 'A', systemId: 's-acs', systemCode: 'ACS', totalCount: 0, passedCount: 0, blockedCount: 0, notTestableCount: 0, pendingCount: 0, completionPercentage: null },
  { buildingId: 'b-g', buildingCode: 'G', systemId: 's-cctv', systemCode: 'CCTV', totalCount: 2, passedCount: 2, blockedCount: 0, notTestableCount: 0, pendingCount: 0, completionPercentage: 100 },
  { buildingId: 'b-g', buildingCode: 'G', systemId: 's-acs', systemCode: 'ACS', totalCount: 1, passedCount: 0, blockedCount: 0, notTestableCount: 0, pendingCount: 1, completionPercentage: 0 },
];

describe('ProgressMatrix (T041)', () => {
  it('renders the numeric percentage and passed/total counts for a populated cell', () => {
    render(<ProgressMatrix buildings={buildings} systems={systems} cells={cells} onCellSelect={() => {}} />);
    expect(screen.getAllByText('67٪').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ناجح/).length).toBeGreaterThan(0);
  });

  it('flags cells that contain blocked points with a danger indicator', () => {
    render(<ProgressMatrix buildings={buildings} systems={systems} cells={cells} onCellSelect={() => {}} />);
    // Only the A×CCTV cell has a blocked point.
    const blockedLabels = screen.getAllByText(/معوق/);
    expect(blockedLabels.length).toBeGreaterThan(0);
    const blockedCellButton = screen.getAllByRole('button', {
      name: 'نقاط استلام مبنى A — كاميرات المراقبة',
    })[0];
    expect(blockedCellButton?.textContent).toContain('معوق');
    const cleanCellButton = screen.getAllByRole('button', {
      name: 'نقاط استلام مبنى G — كاميرات المراقبة',
    })[0];
    expect(cleanCellButton?.textContent).not.toContain('معوق');
  });

  it('drills into the filtered handover points when a cell is tapped', () => {
    const onCellSelect = vi.fn();
    render(<ProgressMatrix buildings={buildings} systems={systems} cells={cells} onCellSelect={onCellSelect} />);
    const button = screen.getAllByRole('button', {
      name: 'نقاط استلام مبنى G — التحكم في الدخول',
    })[0];
    fireEvent.click(button!);
    expect(onCellSelect).toHaveBeenCalledWith('b-g', 's-acs');
  });

  it('renders an inert dash instead of a button for a cell with no points', () => {
    render(<ProgressMatrix buildings={buildings} systems={systems} cells={cells} onCellSelect={() => {}} />);
    expect(
      screen.queryAllByRole('button', { name: 'نقاط استلام مبنى A — التحكم في الدخول' }),
    ).toHaveLength(0);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });
});
