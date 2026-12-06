import type { ReactNode } from 'react';

export interface DataColumn<Row> {
  key: string;
  headerAr: string;
  render: (row: Row) => ReactNode;
  numeric?: boolean;
}

interface DataTableOrCardsProps<Row> {
  rows: readonly Row[];
  columns: readonly DataColumn<Row>[];
  getRowKey: (row: Row) => string;
  cardTitle: (row: Row) => ReactNode;
  cardBadge?: (row: Row) => ReactNode;
  emptyMessageAr?: string;
}

// DESIGN.md §10.4: a real table on ≥768px (header #f8fafc, 2px bottom
// border, row dividers, hover wash); below 768px every record becomes a
// stacked white card with a 2-column metadata grid — never a squished table.
export default function DataTableOrCards<Row>({
  rows,
  columns,
  getRowKey,
  cardTitle,
  cardBadge,
  emptyMessageAr = 'لا توجد بيانات لعرضها',
}: DataTableOrCardsProps<Row>) {
  if (rows.length === 0) {
    return (
      <div className="card" style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>
        {emptyMessageAr}
      </div>
    );
  }

  return (
    <>
      <div className="card data-table-wrap" style={{ padding: 0, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: 'var(--color-surface-muted)' }}>
              {columns.map((column) => (
                <th
                  key={column.key}
                  style={{
                    textAlign: 'start',
                    padding: '12px 16px',
                    fontSize: '13px',
                    fontWeight: 700,
                    color: '#04143b',
                    borderBottom: '2px solid var(--color-border)',
                  }}
                >
                  {column.headerAr}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={getRowKey(row)} className="data-table-row">
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={column.numeric === true ? 'tnum' : undefined}
                    style={{
                      padding: '12px 16px',
                      fontSize: '15px',
                      borderBottom: '1px solid var(--color-border)',
                      color: 'var(--color-text-body)',
                    }}
                  >
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="data-cards-wrap">
        {rows.map((row) => (
          <div key={getRowKey(row)} className="card" style={{ marginBottom: '12px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: '10px',
                marginBottom: '10px',
              }}
            >
              <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', minWidth: 0 }}>
                {cardTitle(row)}
              </div>
              {cardBadge?.(row)}
            </div>
            <dl
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '8px 14px',
                margin: 0,
              }}
            >
              {columns.map((column) => (
                <div key={column.key} style={{ minWidth: 0 }}>
                  <dt
                    style={{
                      fontSize: '12px',
                      fontWeight: 600,
                      color: 'var(--color-text-muted)',
                    }}
                  >
                    {column.headerAr}
                  </dt>
                  <dd
                    className={column.numeric === true ? 'tnum' : undefined}
                    style={{ margin: 0, fontSize: '14px', fontWeight: 500 }}
                  >
                    {column.render(row)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>

    </>
  );
}
