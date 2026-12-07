import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, MouseEvent, PointerEvent, RefObject } from "react";

/**
 * Pointer-based drag-to-reorder for a vertical list (no HTML5 drag & drop).
 *
 * - The grabbed row follows the pointer; the other rows slide out of the way live.
 * - On release the row glides into its slot, then the new order is committed in
 *   the same render that removes the transforms, so nothing jumps.
 * - A short movement threshold keeps normal clicks working; Esc cancels.
 * - The scroll container auto-scrolls when dragging near its edges.
 */

const DRAG_THRESHOLD_PX = 4;
const SETTLE_MS = 200;
const EASING = "cubic-bezier(0.2, 0, 0, 1)";
const AUTOSCROLL_EDGE_PX = 40;
const AUTOSCROLL_MAX_SPEED = 12;

interface RowRect {
  top: number; // relative to the scroll container's content
  height: number;
}

interface DragState {
  id: string;
  from: number;
  over: number;
  dy: number;
  rects: RowRect[];
  settling: boolean;
}

interface Pending {
  id: string;
  pointerId: number;
  startY: number;
  startScroll: number;
}

export function useVerticalReorder({
  items,
  enabled,
  onReorder,
  scrollContainerRef,
}: {
  items: string[];
  enabled: boolean;
  onReorder: (next: string[]) => void;
  scrollContainerRef: RefObject<HTMLElement | null>;
}) {
  const [drag, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const pending = useRef<Pending | null>(null);
  const pointerY = useRef(0);
  const suppressClick = useRef(false);
  const rafId = useRef<number | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const itemsRef = useRef(items);
  const onReorderRef = useRef(onReorder);
  itemsRef.current = items;
  onReorderRef.current = onReorder;

  const setDrag = (next: DragState | null) => {
    dragRef.current = next;
    setDragState(next);
  };

  const measure = (): RowRect[] | null => {
    const container = scrollContainerRef.current;
    if (!container) return null;
    const base = container.getBoundingClientRect().top - container.scrollTop;
    const rects: RowRect[] = [];
    for (const id of itemsRef.current) {
      const el = elements.current.get(id);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      rects.push({ top: r.top - base, height: r.height });
    }
    return rects;
  };

  const update = () => {
    const d = dragRef.current;
    const p = pending.current;
    const container = scrollContainerRef.current;
    if (!d || !p || !container || d.settling) return;

    const r = d.rects;
    const self = r[d.from];
    const scrollDelta = container.scrollTop - p.startScroll;
    const minDy = r[0].top - self.top;
    const last = r[r.length - 1];
    const maxDy = last.top + last.height - (self.top + self.height);
    const dy = Math.min(
      maxDy,
      Math.max(minDy, pointerY.current - p.startY + scrollDelta),
    );

    const center = self.top + self.height / 2 + dy;
    let over = 0;
    for (let j = 0; j < r.length; j++) {
      if (j !== d.from && r[j].top + r[j].height / 2 < center) over++;
    }

    if (dy !== d.dy || over !== d.over) setDrag({ ...d, dy, over });
  };

  const stopAutoScroll = () => {
    if (rafId.current !== null) cancelAnimationFrame(rafId.current);
    rafId.current = null;
  };

  const autoScrollLoop = () => {
    const container = scrollContainerRef.current;
    if (container && dragRef.current && !dragRef.current.settling) {
      const rect = container.getBoundingClientRect();
      const y = pointerY.current;
      let speed = 0;
      if (y < rect.top + AUTOSCROLL_EDGE_PX) {
        speed = -AUTOSCROLL_MAX_SPEED * ((rect.top + AUTOSCROLL_EDGE_PX - y) / AUTOSCROLL_EDGE_PX);
      } else if (y > rect.bottom - AUTOSCROLL_EDGE_PX) {
        speed = AUTOSCROLL_MAX_SPEED * ((y - (rect.bottom - AUTOSCROLL_EDGE_PX)) / AUTOSCROLL_EDGE_PX);
      }
      if (speed !== 0) {
        container.scrollTop += Math.max(-AUTOSCROLL_MAX_SPEED, Math.min(AUTOSCROLL_MAX_SPEED, speed));
        update();
      }
    }
    rafId.current = requestAnimationFrame(autoScrollLoop);
  };

  const setBodyDragging = (on: boolean) => {
    document.body.style.cursor = on ? "grabbing" : "";
    document.body.style.userSelect = on ? "none" : "";
  };

  /** Animate the row into `over` (or back home on cancel), then commit. */
  const settle = (commit: boolean) => {
    const d = dragRef.current;
    stopAutoScroll();
    detach();
    setBodyDragging(false);
    pending.current = null;
    if (!d) return;

    const over = commit ? d.over : d.from;
    const self = d.rects[d.from];
    const target = d.rects[over];
    const finalTop =
      over > d.from ? target.top + target.height - self.height : target.top;
    setDrag({ ...d, over, dy: finalTop - self.top, settling: true });

    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      if (over !== d.from) {
        const next = itemsRef.current.filter((id) => id !== d.id);
        next.splice(over, 0, d.id);
        onReorderRef.current(next);
      }
      setDrag(null); // same render as the reorder → no visual jump
    }, SETTLE_MS);
  };

  const onMove = (e: globalThis.PointerEvent) => {
    const p = pending.current;
    if (!p || e.pointerId !== p.pointerId) return;
    pointerY.current = e.clientY;

    if (!dragRef.current) {
      if (Math.abs(e.clientY - p.startY) < DRAG_THRESHOLD_PX) return;
      const rects = measure();
      const from = itemsRef.current.indexOf(p.id);
      if (!rects || from === -1) {
        pending.current = null;
        detach();
        return;
      }
      setDrag({ id: p.id, from, over: from, dy: 0, rects, settling: false });
      setBodyDragging(true);
      rafId.current = requestAnimationFrame(autoScrollLoop);
    }
    update();
  };

  const onUp = (e: globalThis.PointerEvent) => {
    const p = pending.current;
    if (!p || e.pointerId !== p.pointerId) return;
    if (dragRef.current) {
      // Swallow the click that follows a drag.
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      settle(true);
    } else {
      pending.current = null;
      detach();
    }
  };

  const onCancel = () => (dragRef.current ? settle(false) : detach());

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && dragRef.current) {
      e.preventDefault();
      settle(false);
    }
  };

  // Stable listener identities so add/remove pair up.
  const listeners = useRef({ onMove, onUp, onCancel, onKey });
  listeners.current = { onMove, onUp, onCancel, onKey };
  const stable = useRef({
    move: (e: globalThis.PointerEvent) => listeners.current.onMove(e),
    up: (e: globalThis.PointerEvent) => listeners.current.onUp(e),
    cancel: () => listeners.current.onCancel(),
    key: (e: KeyboardEvent) => listeners.current.onKey(e),
  }).current;

  function attach() {
    window.addEventListener("pointermove", stable.move);
    window.addEventListener("pointerup", stable.up);
    window.addEventListener("pointercancel", stable.cancel);
    window.addEventListener("keydown", stable.key);
  }
  function detach() {
    window.removeEventListener("pointermove", stable.move);
    window.removeEventListener("pointerup", stable.up);
    window.removeEventListener("pointercancel", stable.cancel);
    window.removeEventListener("keydown", stable.key);
  }

  useEffect(
    () => () => {
      detach();
      stopAutoScroll();
      if (settleTimer.current) clearTimeout(settleTimer.current);
      setBodyDragging(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const getItemProps = useCallback(
    (id: string) => {
      const index = items.indexOf(id);
      let style: CSSProperties | undefined;

      if (drag) {
        if (id === drag.id) {
          style = {
            transform: `translateY(${drag.dy}px) scale(${drag.settling ? 1 : 1.02})`,
            // Follow the pointer exactly while dragging; glide when settling.
            transition: drag.settling
              ? `transform ${SETTLE_MS}ms ${EASING}`
              : "none",
            position: "relative",
            zIndex: 20,
          };
        } else {
          const self = drag.rects[drag.from];
          const next = drag.rects[drag.from + 1] ?? drag.rects[drag.from - 1];
          const gap = next
            ? Math.abs(next.top - self.top) - self.height
            : 0;
          const shift = self.height + Math.max(0, gap);
          let offset = 0;
          if (drag.from < drag.over && index > drag.from && index <= drag.over) {
            offset = -shift;
          } else if (drag.from > drag.over && index >= drag.over && index < drag.from) {
            offset = shift;
          }
          style = {
            transform: offset ? `translateY(${offset}px)` : undefined,
            transition: `transform ${SETTLE_MS}ms ${EASING}`,
          };
        }
      }

      return {
        ref: (el: HTMLElement | null) => {
          if (el) elements.current.set(id, el);
          else elements.current.delete(id);
        },
        style,
        onPointerDown: (e: PointerEvent<HTMLElement>) => {
          if (!enabled || e.button !== 0 || dragRef.current) return;
          const container = scrollContainerRef.current;
          pending.current = {
            id,
            pointerId: e.pointerId,
            startY: e.clientY,
            startScroll: container?.scrollTop ?? 0,
          };
          pointerY.current = e.clientY;
          attach();
        },
        onClickCapture: (e: MouseEvent<HTMLElement>) => {
          if (suppressClick.current) {
            e.preventDefault();
            e.stopPropagation();
            suppressClick.current = false;
          }
        },
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drag, items, enabled],
  );

  return {
    draggingId: drag?.id ?? null,
    isSettling: drag?.settling ?? false,
    getItemProps,
  };
}
