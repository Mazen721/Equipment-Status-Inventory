import type { DashboardMatrixCell, DashboardOverview } from 'shared';
import BidiLtr from '../ui/BidiLtr.js';
import ProgressBar, { type ProgressBarTone } from '../ui/ProgressBar.js';

interface ProgressMatrixProps {
  buildings: DashboardOverview['matrixBuildings'];
  systems: DashboardOverview['matrixSystems'];
  cells: DashboardOverview['buildingSystemMatrix'];
  onCellSelect: (buildingId: string, systemId: string) => void;
}

// DESIGN.md §10.2 fill rule: danger whenever blocked points exist, success
// only at a full 100%, navy for the upper half, gold for early progress.
function cellTone(cell: DashboardMatrixCell): ProgressBarTone {
  if (cell.blockedCount > 0) return 'danger';
  if (cell.completionPercentage === 100) return 'success';
  if (cell.completionPercentage != null && cell.completionPercentage >= 50) return 'navy';
  return 'gold';
}

function linePercentage(passed: number, total: number): number | null {
  if (total === 0) return null;
  return Math.round((passed / total) * 100);
}

function CellBody({ cell }: { cell: DashboardMatrixCell }) {
  return (
    <>
      <ProgressBar
        percentage={cell.completionPercentage ?? 0}
        tone={cellTone(cell)}
        size={6}
        labelAr={`نسبة إنجاز ${cell.buildingCode} ${cell.systemCode}`}
      />
      <span style={{ display: 'block', fontSize: '12px', color: 'var(--color-text-muted)', marginTop: '6px' }}>
        ناجح <span className="tnum">{cell.passedCount}</span> من <span className="tnum">{cell.totalCount}</span>
      </span>
      {cell.blockedCount > 0 && (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            fontSize: '12px',
            fontWeight: 700,
            color: 'var(--color-danger-fg)',
            marginTop: '4px',
          }}
        >
          <span aria-hidden="true" style={{ width: '7px', height: '7px', borderRadius: '9999px', background: '#dc2626' }} />
          معوق <span className="tnum">{cell.blockedCount}</span>
        </span>
      )}
    </>
  );
}

const cellButtonStyle = {
  display: 'block',
  width: '100%',
  minHeight: '44px',
  textAlign: 'start' as const,
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
  fontFamily: 'inherit',
  padding: '6px 4px',
};

// DESIGN.md §10.2: full table inside a white card on desktop; one stacked
// card per building with system rows on mobile. Cell tap drills into the
// filtered handover points for that building × system.
export default function ProgressMatrix({ buildings, systems, cells, onCellSelect }: ProgressMatrixProps) {
  const cellByKey = new Map(cells.map((cell) => [`${cell.buildingId}:${cell.systemId}`, cell]));
  const cellFor = (buildingId: string, systemId: string) => cellByKey.get(`${buildingId}:${systemId}`);

  const rowTotal = (buildingId: string) => {
    let total = 0;
    let passed = 0;
    for (const cell of cells) {
      if (cell.buildingId !== buildingId) continue;
      total += cell.totalCount;
      passed += cell.passedCount;
    }
    return { total, passed, percentage: linePercentage(passed, total) };
  };
  const columnTotal = (systemId: string) => {
    let total = 0;
    let passed = 0;
    for (const cell of cells) {
      if (cell.systemId !== systemId) continue;
      total += cell.totalCount;
      passed += cell.passedCount;
    }
    return { total, passed, percentage: linePercentage(passed, total) };
  };

  return (
    <>
      <div className="card matrix-table-wrap" style={{ padding: 0, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: 'var(--color-surface-muted)' }}>
              <th style={headerCellStyle}>المبنى</th>
              {systems.map((system) => (
                <th key={system.systemId} style={headerCellStyle}>
                  <BidiLtr>{system.systemShortToken}</BidiLtr>
                </th>
              ))}
              <th style={headerCellStyle}>إجمالي المبنى</th>
            </tr>
          </thead>
          <tbody>
            {buildings.map((building) => {
              const total = rowTotal(building.buildingId);
              return (
                <tr key={building.buildingId}>
                  <th style={rowHeaderStyle}>{building.buildingNameAr}</th>
                  {systems.map((system) => {
                    const cell = cellFor(building.buildingId, system.systemId);
                    return (
                      <td key={system.systemId} style={bodyCellStyle}>
                        {cell == null || cell.totalCount === 0 ? (
                          <span style={{ color: 'var(--color-text-muted)' }}>—</span>
                        ) : (
                          <button
                            type="button"
                            style={cellButtonStyle}
                            onClick={() => onCellSelect(building.buildingId, system.systemId)}
                            aria-label={`نقاط استلام ${building.buildingNameAr} — ${system.systemNameAr}`}
                          >
                            <CellBody cell={cell} />
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <td style={bodyCellStyle}>
                    {total.total === 0 ? (
                      <span style={{ color: 'var(--color-text-muted)' }}>—</span>
                    ) : (
                      <ProgressBar percentage={total.percentage ?? 0} tone="navy" size={6} labelAr={`إجمالي ${building.buildingNameAr}`} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr style={{ background: 'var(--color-surface-muted)' }}>
              <th style={rowHeaderStyle}>إجمالي النظام</th>
              {systems.map((system) => {
                const total = columnTotal(system.systemId);
                return (
                  <td key={system.systemId} style={bodyCellStyle}>
                    {total.total === 0 ? (
                      <span style={{ color: 'var(--color-text-muted)' }}>—</span>
                    ) : (
                      <ProgressBar percentage={total.percentage ?? 0} tone="navy" size={6} labelAr={`إجمالي ${system.systemNameAr}`} />
                    )}
                  </td>
                );
              })}
              <td style={bodyCellStyle} />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="matrix-cards-wrap">
        {buildings.map((building) => {
          const total = rowTotal(building.buildingId);
          return (
            <div key={building.buildingId} className="card" style={{ marginBottom: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  marginBottom: '12px',
                }}
              >
                <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{building.buildingNameAr}</span>
                <span className="tnum" style={{ fontSize: '13px', color: 'var(--color-text-muted)' }}>
                  {total.total === 0 ? 'لا نقاط بعد' : `${total.passed}/${total.total} ناجح`}
                </span>
              </div>
              {systems.map((system) => {
                const cell = cellFor(building.buildingId, system.systemId);
                if (cell == null || cell.totalCount === 0) {
                  return (
                    <div key={system.systemId} style={mobileRowStyle}>
                      <span style={{ fontSize: '14px', color: 'var(--color-text-secondary)' }}>{system.systemNameAr}</span>
                      <span style={{ color: 'var(--color-text-muted)' }}>—</span>
                    </div>
                  );
                }
                return (
                  <button
                    key={system.systemId}
                    type="button"
                    style={{ ...cellButtonStyle, ...mobileRowStyle, padding: '8px 0' }}
                    onClick={() => onCellSelect(building.buildingId, system.systemId)}
                    aria-label={`نقاط استلام ${building.buildingNameAr} — ${system.systemNameAr}`}
                  >
                    <span style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: '6px' }}>
                      {system.systemNameAr}
                    </span>
                    <CellBody cell={cell} />
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </>
  );
}

const headerCellStyle = {
  textAlign: 'start' as const,
  padding: '12px 14px',
  fontSize: '13px',
  fontWeight: 700,
  color: '#04143b',
  borderBottom: '2px solid var(--color-border)',
  whiteSpace: 'nowrap' as const,
};

const rowHeaderStyle = {
  textAlign: 'start' as const,
  padding: '12px 14px',
  fontSize: '14px',
  fontWeight: 700,
  color: 'var(--color-text-primary)',
  borderBottom: '1px solid var(--color-border)',
  minWidth: '150px',
};

const bodyCellStyle = {
  padding: '10px 14px',
  borderBottom: '1px solid var(--color-border)',
  minWidth: '120px',
  verticalAlign: 'top' as const,
};

const mobileRowStyle = {
  display: 'block',
  width: '100%',
  padding: '8px 0',
  borderTop: '1px solid var(--color-border)',
};
