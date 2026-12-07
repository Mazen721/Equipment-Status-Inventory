import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import PdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { TransformComponent, TransformWrapper } from 'react-zoom-pan-pinch';
import type {
  CreateCustomMarkerRequest,
  FloorPlanDetail,
  PlanMarker,
  PlanMarkerUpdate,
} from 'shared';
import { apiDownload } from '../../lib/api-client.js';

GlobalWorkerOptions.workerSrc = PdfWorkerUrl;

// DESIGN.md §10.6 + research §6: the plan (image or high-DPI PDF canvas) and
// the marker layer live INSIDE the react-zoom-pan-pinch transformed layer,
// so pins track the drawing 1:1 during pan / wheel-zoom / pinch with zero
// drift. Marker coordinates are percentages of the current page's own
// normalized dimensions (stored server-side at upload).

export function markerKey(marker: PlanMarker): string {
  return marker.kind === 'custom' ? `custom:${marker.markerId}` : `${marker.kind}:${marker.id}`;
}

export function markerUpdateFor(
  marker: PlanMarker,
  position: { pageNumber: number; xPercent: number; yPercent: number },
): PlanMarkerUpdate {
  return {
    kind: marker.kind,
    id: marker.kind === 'custom' ? marker.markerId : marker.id,
    pageNumber: position.pageNumber,
    xPercent: position.xPercent,
    yPercent: position.yPercent,
  };
}

// System chips filter only system-bearing markers (handover points and
// equipment); rooms and custom pins are spatial anchors and stay visible.
export function markerMatchesSystemFilter(marker: PlanMarker, systemToken: string | null): boolean {
  if (systemToken == null) return true;
  if (marker.kind === 'handover_point' || marker.kind === 'equipment') {
    return marker.systemShortToken === systemToken;
  }
  return true;
}

interface DragState {
  key: string;
  xPercent: number;
  yPercent: number;
  moved: boolean;
}

interface FloorPlanViewerProps {
  plan: FloorPlanDetail;
  nudgeMode: boolean;
  /** When non-null, the next surface click places a custom marker with this label. */
  armedCustomLabel: string | null;
  onSelectMarker: (marker: PlanMarker) => void;
  onNudgeMarkers: (updates: PlanMarkerUpdate[]) => Promise<void>;
  onPlaceCustomMarker: (input: CreateCustomMarkerRequest) => Promise<void>;
}

export default function FloorPlanViewer({
  plan,
  nudgeMode,
  armedCustomLabel,
  onSelectMarker,
  onNudgeMarkers,
  onPlaceCustomMarker,
}: FloorPlanViewerProps) {
  const [pageNumber, setPageNumber] = useState(1);
  const [systemFilter, setSystemFilter] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const pdfDocumentRef = useRef<PDFDocumentProxy | null>(null);
  const pdfTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  const pageDimension = plan.pageDimensions.find((page) => page.pageNumber === pageNumber)
    ?? plan.pageDimensions[0]
    ?? { pageNumber: 1, widthPx: 1200, heightPx: 800, rotationDeg: 0 as const };

  useEffect(() => {
    setPageNumber(1);
    setSystemFilter(null);
    setDrag(null);
  }, [plan.id]);

  // Authenticated fetch of the plan file: raster/SVG render from a Blob URL
  // in a non-executing <img>; PDFs go through pdfjs onto a canvas.
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setLoadError(null);
    setImageUrl(null);
    void (async () => {
      try {
        const blob = await apiDownload(`/files/${plan.fileId}`);
        if (cancelled) return;
        if (plan.fileKind === 'pdf') {
          const buffer = await blob.arrayBuffer();
          if (cancelled) return;
          const task = getDocument({ data: buffer });
          pdfTaskRef.current = task;
          const document = await task.promise;
          if (cancelled) return;
          pdfDocumentRef.current = document;
          setImageUrl('pdf');
        } else {
          objectUrl = URL.createObjectURL(blob);
          setImageUrl(objectUrl);
        }
      } catch {
        if (!cancelled) setLoadError('تعذر تحميل ملف المخطط — حاول مرة أخرى');
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl != null) URL.revokeObjectURL(objectUrl);
      pdfDocumentRef.current = null;
      const task = pdfTaskRef.current;
      pdfTaskRef.current = null;
      if (task != null) void task.destroy().catch(() => undefined);
    };
  }, [plan.fileId, plan.fileKind]);

  const renderPdfPage = useCallback(async () => {
    const document = pdfDocumentRef.current;
    const canvas = canvasRef.current;
    if (document == null || canvas == null || plan.fileKind !== 'pdf') return;
    const page = await document.getPage(pageNumber);
    // Scale 2 renders a high-DPI canvas; the default viewport rotation is
    // the page's own, matching the server-normalized stored dimensions.
    const viewport = page.getViewport({ scale: 2 });
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
  }, [pageNumber, plan.fileKind]);

  useEffect(() => {
    if (imageUrl === 'pdf') void renderPdfPage().catch(() => undefined);
  }, [imageUrl, renderPdfPage]);

  const systemTokens = useMemo(() => {
    const tokens = new Set<string>();
    for (const marker of plan.markers) {
      if (marker.kind === 'handover_point' || marker.kind === 'equipment') {
        if (marker.systemShortToken !== '') tokens.add(marker.systemShortToken);
      }
    }
    return [...tokens].sort();
  }, [plan.markers]);

  const visibleMarkers = plan.markers.filter(
    (marker) => marker.pageNumber === pageNumber && markerMatchesSystemFilter(marker, systemFilter),
  );

  function surfacePercent(event: { clientX: number; clientY: number }): { xPercent: number; yPercent: number } | null {
    const surface = surfaceRef.current;
    if (surface == null) return null;
    const rect = surface.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      xPercent: Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
      yPercent: Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
    };
  }

  function handleMarkerPointerDown(marker: PlanMarker, event: React.PointerEvent<HTMLButtonElement>) {
    if (!nudgeMode) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ key: markerKey(marker), xPercent: marker.xPercent, yPercent: marker.yPercent, moved: false });
  }

  function handleMarkerPointerMove(marker: PlanMarker, event: React.PointerEvent<HTMLButtonElement>) {
    if (drag == null || drag.key !== markerKey(marker)) return;
    const position = surfacePercent(event);
    if (position == null) return;
    setDrag({ ...drag, ...position, moved: true });
  }

  function handleMarkerPointerUp(marker: PlanMarker, event: React.PointerEvent<HTMLButtonElement>) {
    if (drag == null || drag.key !== markerKey(marker)) return;
    const finished = drag;
    setDrag(null);
    if (finished.moved) {
      void onNudgeMarkers([
        markerUpdateFor(marker, { pageNumber, xPercent: finished.xPercent, yPercent: finished.yPercent }),
      ]);
    }
    event.stopPropagation();
  }

  function handleSurfaceClick(event: React.MouseEvent<HTMLDivElement>) {
    if (armedCustomLabel == null) return;
    const position = surfacePercent(event);
    if (position == null) return;
    void onPlaceCustomMarker({ labelAr: armedCustomLabel, pageNumber, ...position });
  }

  return (
    <div>
      {systemTokens.length > 0 && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }} role="group" aria-label="تصفية حسب النظام">
          <FilterChip labelAr="الكل" active={systemFilter == null} onClick={() => setSystemFilter(null)} />
          {systemTokens.map((token) => (
            <FilterChip
              key={token}
              labelAr={token}
              active={systemFilter === token}
              onClick={() => setSystemFilter(token)}
            />
          ))}
        </div>
      )}

      <div
        data-testid="plan-viewer-frame"
        style={{
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-md)',
          overflow: 'hidden',
          background: '#ffffff',
          cursor: armedCustomLabel != null ? 'crosshair' : undefined,
        }}
      >
        <TransformWrapper
          minScale={0.4}
          maxScale={5}
          limitToBounds={false}
          panning={{ disabled: nudgeMode || armedCustomLabel != null }}
          doubleClick={{ mode: 'toggle', step: 0.7 }}
        >
          <TransformComponent wrapperStyle={{ width: '100%' }} contentStyle={{ width: '100%' }}>
            <div
              ref={surfaceRef}
              data-testid="plan-surface"
              onClick={handleSurfaceClick}
              style={{
                position: 'relative',
                width: '100%',
                aspectRatio: `${pageDimension.widthPx} / ${pageDimension.heightPx}`,
                background: '#f8fafc',
              }}
            >
              {plan.fileKind === 'pdf' ? (
                <canvas
                  ref={canvasRef}
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
                />
              ) : imageUrl != null && imageUrl !== 'pdf' ? (
                <img
                  src={imageUrl}
                  alt={plan.titleAr}
                  draggable={false}
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill' }}
                />
              ) : null}

              {visibleMarkers.map((marker) => {
                const key = markerKey(marker);
                const isDragging = drag?.key === key;
                const xPercent = isDragging ? drag.xPercent : marker.xPercent;
                const yPercent = isDragging ? drag.yPercent : marker.yPercent;
                const isBlocked = marker.kind === 'handover_point' && marker.status === 'blocked';
                return (
                  <button
                    key={key}
                    type="button"
                    data-testid="plan-marker"
                    data-marker-kind={marker.kind}
                    aria-label={markerLabel(marker)}
                    onClick={(event) => {
                      if (!nudgeMode) {
                        event.stopPropagation();
                        onSelectMarker(marker);
                      }
                    }}
                    onPointerDown={(event) => handleMarkerPointerDown(marker, event)}
                    onPointerMove={(event) => handleMarkerPointerMove(marker, event)}
                    onPointerUp={(event) => handleMarkerPointerUp(marker, event)}
                    style={{
                      position: 'absolute',
                      left: `${xPercent}%`,
                      top: `${yPercent}%`,
                      transform: 'translate(-50%, -50%)',
                      width: '28px',
                      height: '28px',
                      minWidth: '28px',
                      borderRadius: '9999px',
                      border: '2px solid #ffffff',
                      background: '#04143b',
                      color: '#ffffff',
                      fontSize: '8px',
                      fontWeight: 700,
                      fontFamily: 'inherit',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: nudgeMode ? 'grab' : 'pointer',
                      touchAction: nudgeMode ? 'none' : undefined,
                      zIndex: isDragging ? 5 : 3,
                      boxShadow: isBlocked
                        ? '0 0 0 2px #ffffff, 0 0 0 4px var(--color-danger-solid)'
                        : '0 1px 4px rgba(4, 20, 59, 0.35)',
                      padding: 0,
                    }}
                  >
                    {markerGlyph(marker)}
                    {isBlocked && marker.kind === 'handover_point' && marker.activeObstacleCount > 0 && (
                      <span
                        style={{
                          position: 'absolute',
                          top: '-7px',
                          insetInlineEnd: '-7px',
                          minWidth: '16px',
                          height: '16px',
                          borderRadius: '9999px',
                          background: 'var(--color-danger-solid)',
                          color: '#ffffff',
                          fontSize: '10px',
                          fontWeight: 700,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          paddingInline: '3px',
                        }}
                      >
                        {marker.activeObstacleCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </TransformComponent>
        </TransformWrapper>
      </div>

      {loadError != null && (
        <p style={{ color: 'var(--color-danger-fg)', fontSize: '13px', margin: '10px 0 0' }}>{loadError}</p>
      )}

      {plan.pageCount > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px' }}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((page) => Math.max(1, page - 1))}
          >
            الصفحة السابقة
          </button>
          <span className="tnum" style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>
            صفحة {pageNumber} من {plan.pageCount}
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={pageNumber >= plan.pageCount}
            onClick={() => setPageNumber((page) => Math.min(plan.pageCount, page + 1))}
          >
            الصفحة التالية
          </button>
        </div>
      )}
    </div>
  );
}

function FilterChip({
  labelAr,
  active,
  onClick,
}: {
  labelAr: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{
        minHeight: '36px',
        paddingInline: '14px',
        borderRadius: '9999px',
        border: active ? '1px solid #04143b' : '1px solid var(--color-border-strong)',
        background: active ? '#04143b' : 'var(--color-surface)',
        color: active ? '#ffffff' : 'var(--color-text-body)',
        fontFamily: 'inherit',
        fontSize: '13px',
        fontWeight: 700,
        cursor: 'pointer',
      }}
    >
      <span className="bidi-ltr">{labelAr}</span>
    </button>
  );
}

function markerGlyph(marker: PlanMarker): string {
  switch (marker.kind) {
    case 'handover_point':
    case 'equipment':
      return marker.systemShortToken.slice(0, 4) || '•';
    case 'space':
      return '⌂';
    case 'custom':
      return '✦';
  }
}

function markerLabel(marker: PlanMarker): string {
  switch (marker.kind) {
    case 'space':
      return `فراغ ${marker.code} — ${marker.nameAr}`;
    case 'equipment':
      return `معدة ${marker.itemCode} — ${marker.description}`;
    case 'handover_point':
      return `نقطة استلام ${marker.code} — ${marker.titleAr}`;
    case 'custom':
      return `علامة مخصصة — ${marker.labelAr}`;
  }
}
