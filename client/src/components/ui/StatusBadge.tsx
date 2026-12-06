import type { StatusBadgeSpec } from 'shared';

// Renders strictly from the shared DESIGN.md §9 matrices — no ad-hoc colours
// or labels at call sites.
export default function StatusBadge({ spec }: { spec: StatusBadgeSpec }) {
  const { colors } = spec;
  return (
    <span
      data-tone={spec.tone}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        height: '26px',
        paddingInline: '10px',
        borderRadius: '9999px',
        fontSize: '12px',
        fontWeight: 700,
        whiteSpace: 'nowrap',
        background: colors.background,
        color: colors.text,
        border: `1px ${spec.dashedBorder === true ? 'dashed' : 'solid'} ${colors.border}`,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: '6px',
          height: '6px',
          borderRadius: '9999px',
          background: colors.dot,
          flexShrink: 0,
        }}
      />
      {spec.labelAr}
    </span>
  );
}
