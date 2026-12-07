import type { DashboardOverview } from 'shared';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const AXIS_TICK = { fontFamily: 'Cairo', fontSize: 12 } as const;
const TOOLTIP_STYLE = { fontFamily: 'Cairo', fontSize: 13 } as const;

// DESIGN.md §9.2 severity tokens (solid chips) rendered as chart fills;
// medium shares the warning hue at reduced intensity, low is neutral.
const SEVERITY_CHART: { key: string; labelAr: string; fill: string; fillOpacity?: number }[] = [
  { key: 'critical', labelAr: 'حرجة', fill: '#b91c1c' },
  { key: 'high', labelAr: 'عالية', fill: '#b45309' },
  { key: 'medium', labelAr: 'متوسطة', fill: '#b45309', fillOpacity: 0.55 },
  { key: 'low', labelAr: 'منخفضة', fill: '#64748b' },
];

function ChartCard({ titleAr, children }: { titleAr: string; children: React.ReactNode }) {
  return (
    <div className="card">
      <h3 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 12px' }}>
        {titleAr}
      </h3>
      <div dir="ltr">{children}</div>
    </div>
  );
}

function ChartFrame({ children }: { children: React.ReactElement }) {
  return (
    <ResponsiveContainer width="100%" height={230}>
      {children}
    </ResponsiveContainer>
  );
}

function EmptyChartNote() {
  return (
    <p style={{ color: 'var(--color-text-muted)', textAlign: 'center', margin: '24px 0' }}>
      لا توجد بيانات بعد
    </p>
  );
}

// RTL Recharts analytics (DESIGN.md §10.10): Y-axis on the right, Cairo on
// every axis/tooltip, dashed #e2e8f0 gridlines, §9 semantic fills for status
// distributions and the §10.10 series palette for the rest.
export default function DashboardCharts({ overview }: { overview: DashboardOverview }) {
  const severityData = SEVERITY_CHART.map((row) => ({
    name: row.labelAr,
    count: overview.obstaclesBySeverity[row.key as keyof typeof overview.obstaclesBySeverity] ?? 0,
    fill: row.fill,
    fillOpacity: row.fillOpacity ?? 1,
  }));
  const hasActiveObstacles = severityData.some((row) => row.count > 0);
  const readinessData = overview.readinessSectionScores.map((section) => ({
    name: `القسم ${section.sectionNumber}`,
    score: section.scorePercentage ?? 0,
  }));
  const vendorData = overview.obstaclesByVendor
    .filter((row) => row.openCount > 0 || row.closedCount > 0)
    .map((row) => ({ name: row.vendorName, open: row.openCount }));

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))',
        gap: '16px',
      }}
    >
      <ChartCard titleAr="المعوقات النشطة حسب الشدة">
        {hasActiveObstacles ? (
          <ChartFrame>
          <BarChart data={severityData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="name" tick={AXIS_TICK} />
            <YAxis orientation="right" allowDecimals={false} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value) => [value, 'معوق']} />
            <Bar dataKey="count" radius={[6, 6, 0, 0]}>
              {severityData.map((row) => (
                <Cell key={row.name} fill={row.fill} fillOpacity={row.fillOpacity} />
              ))}
            </Bar>
          </BarChart>
          </ChartFrame>
        ) : (
          <EmptyChartNote />
        )}
      </ChartCard>

      <ChartCard titleAr="نسب التزام أقسام جاهزية التحول الرقمي">
        {readinessData.length > 0 ? (
          <ChartFrame>
          <BarChart data={readinessData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="name" tick={AXIS_TICK} />
            <YAxis orientation="right" domain={[0, 100]} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value) => [`${value}٪`, 'الالتزام']} />
            <Bar dataKey="score" fill="#04143b" radius={[6, 6, 0, 0]} />
          </BarChart>
          </ChartFrame>
        ) : (
          <EmptyChartNote />
        )}
      </ChartCard>

      <ChartCard titleAr="المعوقات المفتوحة حسب المقاول">
        {vendorData.length > 0 ? (
          <ChartFrame>
          <BarChart data={vendorData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="name" tick={AXIS_TICK} />
            <YAxis orientation="right" allowDecimals={false} tick={AXIS_TICK} />
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value) => [value, 'معوق مفتوح']} />
            <Bar dataKey="open" fill="#d4af37" radius={[6, 6, 0, 0]} />
          </BarChart>
          </ChartFrame>
        ) : (
          <EmptyChartNote />
        )}
      </ChartCard>
    </div>
  );
}
