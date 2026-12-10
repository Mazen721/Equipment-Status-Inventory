import {
  AlarmClock,
  Building2,
  CalendarClock,
  Check,
  ClipboardCheck,
  Users,
  X,
} from 'lucide-react';
import { Suspense, lazy, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { ROOM_ATTRIBUTES, type DashboardAlertItem, type DashboardOverview } from 'shared';
// Recharts (~98 KB gz) loads lazily: the dashboard KPIs/matrix render from
// the overview response without waiting for the chart library.
const DashboardCharts = lazy(() => import('../components/dashboard/DashboardCharts.js'));
import ProgressMatrix from '../components/dashboard/ProgressMatrix.js';
import KpiCard from '../components/ui/KpiCard.js';
import { apiGet } from '../lib/api-client.js';

const dateFormatter = new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium' });

function arabicDayWord(count: number): string {
  if (count === 1) return 'يوم';
  if (count === 2) return 'يومان';
  if (count >= 3 && count <= 10) return 'أيام';
  return 'يوم';
}

function daysRemainingLabel(daysRemaining: number): string {
  if (daysRemaining < 0) return `متجاوز منذ ${-daysRemaining} ${arabicDayWord(-daysRemaining)}`;
  if (daysRemaining === 0) return 'يستحق اليوم';
  return `متبقي ${daysRemaining} ${arabicDayWord(daysRemaining)}`;
}

function alertChipColors(daysRemaining: number): { background: string; text: string } {
  if (daysRemaining < 0) return { background: '#fee2e2', text: '#7f1d1d' };
  if (daysRemaining <= 7) return { background: '#fef3c7', text: '#78350f' };
  return { background: '#f1f5f9', text: '#334155' };
}

function DashboardSkeleton() {
  return (
    <div aria-label="جارٍ تحميل لوحة التحكم">
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
          gap: '16px',
          marginTop: '20px',
        }}
      >
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="skeleton-block" style={{ height: '104px' }} />
        ))}
      </div>
      <div className="skeleton-block" style={{ height: '340px', marginTop: '16px' }} />
      <div className="skeleton-block" style={{ height: '220px', marginTop: '16px' }} />
    </div>
  );
}

function AlertsCard({ alerts }: { alerts: DashboardAlertItem[] }) {
  return (
    <div className="card">
      <h3 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 8px' }}>
        تنبيهات التراخيص والمواعيد (30 يوم)
      </h3>
      {alerts.length === 0 && (
        <p style={{ color: 'var(--color-text-muted)', margin: '8px 0 0' }}>
          لا توجد تنبيهات مستحقة خلال الثلاثين يوماً القادمة
        </p>
      )}
      {alerts.map((alert, index) => {
        const chip = alertChipColors(alert.daysRemaining);
        return (
          <div
            key={`${alert.kind}-${alert.relatedEntityId ?? index}`}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '12px 0',
              borderTop: index === 0 ? 'none' : '1px solid var(--color-border)',
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{alert.labelAr}</div>
              <div style={{ fontSize: '13px', color: 'var(--color-text-secondary)', marginTop: '2px' }}>
                {alert.detailAr}
              </div>
              <div className="tnum" style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginTop: '2px' }}>
                {dateFormatter.format(new Date(alert.dueDate))}
              </div>
            </div>
            <span
              style={{
                flexShrink: 0,
                background: chip.background,
                color: chip.text,
                fontSize: '12px',
                fontWeight: 700,
                borderRadius: '9999px',
                padding: '4px 10px',
                whiteSpace: 'nowrap',
              }}
            >
              {daysRemainingLabel(alert.daysRemaining)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function RoomSummaryCard({ overview }: { overview: DashboardOverview }) {
  const totals = overview.roomTotals;
  const topGaps = [...overview.roomReadinessSummary]
    .filter((gap) => gap.missingCount > 0 || gap.inactiveCount > 0)
    .sort((a, b) => b.missingCount + b.inactiveCount - (a.missingCount + a.inactiveCount))
    .slice(0, 6);
  const stats: { labelAr: string; value: number }[] = [
    { labelAr: 'قاعات ذكية (شاشة تفاعلية تعمل)', value: totals.smartClassroomsCount },
    { labelAr: 'قاعات بأبواب إلكترونية غير مفعلة', value: totals.roomsWithInactiveElectronicDoors },
    { labelAr: 'قاعات بلا تغطية واي فاي', value: totals.roomsLackingWifi },
    { labelAr: 'أجهزة كمبيوتر المعامل', value: totals.labPcTotal },
    { labelAr: 'أجهزة كمبيوتر المكاتب', value: totals.officePcTotal },
    { labelAr: 'أجهزة صفري / عميل رقيق', value: totals.zeroThinClientTotal },
  ];
  return (
    <div className="card">
      <h3 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '0 0 12px' }}>
        ملخص جاهزية القاعات الذكية
      </h3>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))',
          gap: '10px 20px',
        }}
      >
        {stats.map((stat) => (
          <div
            key={stat.labelAr}
            style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', padding: '8px 0', borderBottom: '1px solid var(--color-border)' }}
          >
            <span style={{ color: 'var(--color-text-secondary)', fontSize: '14px' }}>{stat.labelAr}</span>
            <span className="tnum" style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
              {stat.value}
            </span>
          </div>
        ))}
      </div>
      {topGaps.length > 0 && (
        <>
          <h4 style={{ color: 'var(--color-text-primary)', margin: '18px 0 8px', fontSize: '15px' }}>
            أكبر فجوات التجهيز
          </h4>
          {topGaps.map((gap) => (
            <div
              key={gap.attributeKey}
              style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', padding: '6px 0', fontSize: '14px' }}
            >
              <span style={{ color: 'var(--color-text-secondary)' }}>
                {ROOM_ATTRIBUTES.find((attribute) => attribute.key === gap.attributeKey)?.labelAr ?? gap.attributeKey}
              </span>
              <span className="tnum" style={{ color: 'var(--color-text-primary)' }}>
                غير متوفر {gap.missingCount} · غير مفعّل {gap.inactiveCount}
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

// Executive Dashboard (FR-022): KPI cards without colour strips (DESIGN.md
// §10.1), the Building × System Progress Matrix (§10.2), RTL Recharts
// analytics (§10.10), room smart-readiness summary, and 30-day alerts — all
// from the single GET /api/dashboard/overview payload.
export default function DashboardPage() {
  const navigate = useNavigate();
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const payload = await apiGet<DashboardOverview>('/dashboard/overview');
        if (!cancelled) {
          setOverview(payload);
          setLoadFailed(false);
        }
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  if (loadFailed) {
    return (
      <div className="card" style={{ marginTop: '20px', textAlign: 'center' }}>
        <h1 className="type-h1" style={{ color: 'var(--color-text-primary)' }}>لوحة التحكم التنفيذية</h1>
        <p style={{ color: 'var(--color-danger-fg)' }}>تعذر تحميل بيانات لوحة التحكم</p>
        <button type="button" className="btn btn-primary" onClick={() => setReloadKey((key) => key + 1)}>
          إعادة المحاولة
        </button>
      </div>
    );
  }
  if (overview == null) return <DashboardSkeleton />;

  const { kpis } = overview;
  return (
    <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <h1 className="type-h1" style={{ color: 'var(--color-text-primary)', margin: 0 }}>
        لوحة التحكم التنفيذية
      </h1>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
          gap: '16px',
        }}
      >
        <KpiCard
          labelAr="إجمالي نقاط الاستلام"
          value={kpis.totalPoints}
          subLineAr={
            kpis.overallCompletionPercentage == null
              ? 'لا توجد نقاط مسجلة بعد'
              : `نسبة الإنجاز العامة ${kpis.overallCompletionPercentage}٪`
          }
          icon={ClipboardCheck}
        />
        <KpiCard
          labelAr="نقاط ناجحة"
          value={kpis.passedPoints}
          subLineAr={`معوق ${kpis.blockedPoints} · لم يُفحص ${kpis.pendingPoints} · غير قابل للفحص ${kpis.notTestablePoints}`}
          icon={Check}
        />
        <KpiCard
          labelAr="معوقات مفتوحة"
          value={kpis.openObstaclesCount}
          subLineAr={`بانتظار إعادة الفحص ${kpis.awaitingRetestObstaclesCount} · قيد مراجعة التعارض ${kpis.conflictReviewObstaclesCount}`}
          icon={X}
          iconWell="gold"
        />
        <KpiCard
          labelAr="معوقات متجاوزة للموعد"
          value={kpis.overdueObstaclesCount}
          subLineAr="تتطلب متابعة فورية مع المقاول المسؤول"
          icon={AlarmClock}
        />
        <KpiCard
          labelAr="الفراغات المسحية"
          value={kpis.spacesCount}
          subLineAr={`في ${kpis.buildingsCount} مبانٍ جامعية`}
          icon={Building2}
        />
        <KpiCard
          labelAr="تراخيص تنتهي خلال 30 يوم"
          value={kpis.licensesExpiringWithin30DaysCount}
          subLineAr={`من أصل ${kpis.equipmentCount} صنف أجهزة وتراخيص`}
          icon={CalendarClock}
          iconWell="gold"
        />
      </div>

      <section aria-label="مصفوفة تقدم الاستلام">
        <h2 className="type-h2" style={{ color: 'var(--color-text-primary)', margin: '4px 0 12px' }}>
          مصفوفة التقدم — المباني × الأنظمة
        </h2>
        <ProgressMatrix
          buildings={overview.matrixBuildings}
          systems={overview.matrixSystems}
          cells={overview.buildingSystemMatrix}
          onCellSelect={(buildingId, systemId) =>
            navigate(`/handover?buildingId=${buildingId}&systemId=${systemId}`)
          }
        />
      </section>

      <Suspense fallback={null}>
        <DashboardCharts overview={overview} />
      </Suspense>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))',
          gap: '16px',
          alignItems: 'start',
        }}
      >
        <RoomSummaryCard overview={overview} />
        <AlertsCard alerts={overview.alerts} />
      </div>

      <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span
            aria-hidden="true"
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              background: '#d1defc',
              color: '#04143b',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Users size={22} />
          </span>
          <div>
            <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>المقاولون وفريق العمل</div>
            <div style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>
              دليل المقاولين والموردين وإدارة حسابات فريق العمل الداخلي
            </div>
          </div>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => navigate('/vendors')}>
          فتح الدليل
        </button>
      </div>
    </div>
  );
}
