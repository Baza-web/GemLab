"use client";

import { useRef } from "react";
import type { Design, DesignElement, StyleExample } from "../../../../lib/certificateStyleApi";
import type { LaidOutStyle } from "../../../../lib/types";
import { StylePages } from "../../../dashboard/certificates/preview/StylePages";

export const PX_PER_MM = 96 / 25.4;

const round = (value: number) => Math.round(value * 10) / 10;
const limit = (value: number, min: number, max: number) => Math.min(Math.max(min, max), Math.max(min, value));

/** One page of the design as it will print, with a frame around each element
 * that can be moved (mouse, finger or arrow keys) and resized. */
export function DesignCanvas({
  design,
  pageIndex,
  example,
  selectedId,
  zoom,
  overlay,
  readOnly,
  minQrMm,
  problemIds,
  labelOf,
  onSelect,
  onMoveStart,
  onMove,
}: {
  design: Design;
  pageIndex: number;
  /** The last drawing from the server; moved elements follow at once. */
  example: StyleExample | null;
  selectedId: string | null;
  zoom: number;
  overlay: { url: string; opacity: number } | null;
  readOnly: boolean;
  minQrMm: number;
  problemIds: Set<string>;
  labelOf: (element: DesignElement) => string;
  onSelect: (id: string | null) => void;
  /** Called once before the first change of a drag, for "undo". */
  onMoveStart: () => void;
  onMove: (id: string, box: { x: number; y: number; w: number; h: number }) => void;
}) {
  const page = design.pages[pageIndex];
  const drag = useRef<{
    id: string;
    resize: boolean;
    startX: number;
    startY: number;
    box: { x: number; y: number; w: number; h: number };
    moved: boolean;
  } | null>(null);
  if (!page) return null;

  const { widthMm, heightMm } = design;
  const drawn = example?.layout.pages[pageIndex];
  const layout: LaidOutStyle = {
    widthMm,
    heightMm,
    problems: [],
    pages: [
      {
        background: page.backgroundFileId ? `file:${page.backgroundFileId}` : null,
        // The server's drawing, at the place the element has now.
        items: (drawn?.items ?? []).flatMap((item) => {
          const element = page.elements.find((entry) => entry.id === item.id);
          return element ? [{ ...item, x: element.x, y: element.y, w: element.w, h: element.h }] : [];
        }),
      },
    ],
  };

  function start(e: React.PointerEvent, element: DesignElement, resize: boolean) {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelect(element.id);
    if (readOnly) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id: element.id,
      resize,
      startX: e.clientX,
      startY: e.clientY,
      box: { x: element.x, y: element.y, w: element.w, h: element.h },
      moved: false,
    };
  }

  function move(e: React.PointerEvent, element: DesignElement) {
    const current = drag.current;
    if (!current || current.id !== element.id) return;
    const dx = (e.clientX - current.startX) / (PX_PER_MM * zoom);
    const dy = (e.clientY - current.startY) / (PX_PER_MM * zoom);
    if (!current.moved) {
      if (Math.abs(dx) + Math.abs(dy) < 0.4) return;
      current.moved = true;
      onMoveStart();
    }
    const { x, y, w, h } = current.box;
    if (!current.resize) {
      onMove(element.id, { x: round(limit(x + dx, 0, widthMm - w)), y: round(limit(y + dy, 0, heightMm - h)), w, h });
    } else if (element.type === "qr") {
      const size = round(limit(Math.max(w + dx, h + dy), minQrMm, Math.min(widthMm - x, heightMm - y)));
      onMove(element.id, { x, y, w: size, h: size });
    } else {
      onMove(element.id, { x, y, w: round(limit(w + dx, 1, widthMm - x)), h: round(limit(h + dy, 1, heightMm - y)) });
    }
  }

  function key(e: React.KeyboardEvent, element: DesignElement) {
    const step = e.shiftKey ? 5 : e.altKey ? 0.1 : 0.5;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!by || readOnly) return;
    e.preventDefault();
    if (!e.repeat) onMoveStart();
    onMove(element.id, {
      x: round(limit(element.x + by[0], 0, widthMm - element.w)),
      y: round(limit(element.y + by[1], 0, heightMm - element.h)),
      w: element.w,
      h: element.h,
    });
  }

  const px = (mm: number) => mm * PX_PER_MM * zoom;
  const selected = page.elements.find((element) => element.id === selectedId);
  // Big enough for a finger, whatever the zoom.
  const handle = 32;

  return (
    <div className="pf-desk" onPointerDown={() => onSelect(null)}>
      <div className="pf-sheet" style={{ width: px(widthMm), height: px(heightMm) }}>
        <div style={{ zoom }}>
          <StylePages layout={layout} pictures={example?.pictures ?? {}} qrValue={null} placeholders />
        </div>
        {overlay && (
          // eslint-disable-next-line @next/next/no-img-element -- private signed address
          <img className="pf-overlay" src={overlay.url} alt="" style={{ opacity: overlay.opacity }} />
        )}
        {page.elements.map((element) => (
          <button
            key={element.id}
            type="button"
            className={`pf-box${problemIds.has(element.id) ? " is-problem" : ""}`}
            aria-label={labelOf(element)}
            aria-pressed={element.id === selectedId}
            style={{ left: px(element.x), top: px(element.y), width: px(element.w), height: px(element.h) }}
            onPointerDown={(e) => start(e, element, false)}
            onPointerMove={(e) => move(e, element)}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onFocus={() => onSelect(element.id)}
            onKeyDown={(e) => key(e, element)}
          />
        ))}
        {selected && !readOnly && (
          <div
            className="pf-handle"
            style={{
              left: px(selected.x + selected.w) - handle / 2,
              top: px(selected.y + selected.h) - handle / 2,
              width: handle,
              height: handle,
            }}
            onPointerDown={(e) => start(e, selected, true)}
            onPointerMove={(e) => move(e, selected)}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          />
        )}
      </div>
    </div>
  );
}
