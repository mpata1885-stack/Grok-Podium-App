import React, { useEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';
import { moveItemById } from '../utils/reorder';

const INTERACTIVE_SELECTOR = 'input, textarea, select, button, a, label, option';
const DRAG_THRESHOLD_PX = 6;

interface SortableLineItemsProps<T extends { id: string }> {
  items: T[];
  onReorder: (items: T[]) => void;
  renderItem: (item: T) => React.ReactNode;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(INTERACTIVE_SELECTOR));
}

function indexFromPointer<T extends { id: string }>(
  items: T[],
  itemNodes: Map<string, HTMLDivElement>,
  clientY: number
): number {
  for (let index = 0; index < items.length; index += 1) {
    const node = itemNodes.get(items[index].id);
    if (!node) continue;
    const rect = node.getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) return index;
  }
  return Math.max(0, items.length - 1);
}

export function SortableLineItems<T extends { id: string }>({
  items,
  onReorder,
  renderItem,
}: SortableLineItemsProps<T>) {
  const itemNodes = useRef(new Map<string, HTMLDivElement>());
  const itemsRef = useRef(items);
  const onReorderRef = useRef(onReorder);
  const dragRef = useRef<{
    pointerId: number;
    itemId: string;
    startY: number;
    active: boolean;
  } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  itemsRef.current = items;
  onReorderRef.current = onReorder;

  useEffect(() => {
    const finishDrag = (pointerId: number) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== pointerId) return;
      dragRef.current = null;
      setDraggingId(null);
    };

    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!drag.active) {
        if (Math.abs(event.clientY - drag.startY) < DRAG_THRESHOLD_PX) return;
        drag.active = true;
        setDraggingId(drag.itemId);
      }
      event.preventDefault();
      const currentItems = itemsRef.current;
      const nextIndex = indexFromPointer(currentItems, itemNodes.current, event.clientY);
      const nextItems = moveItemById(currentItems, drag.itemId, nextIndex, (item) => item.id);
      if (nextItems !== currentItems) onReorderRef.current(nextItems);
    };

    const onPointerUp = (event: PointerEvent) => finishDrag(event.pointerId);

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, []);

  useEffect(() => {
    if (!draggingId) return;
    const previous = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.userSelect = previous;
    };
  }, [draggingId]);

  const startDrag = (event: React.PointerEvent<HTMLElement>, itemId: string, fromHandle: boolean) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!fromHandle && isInteractiveTarget(event.target)) return;
    dragRef.current = {
      pointerId: event.pointerId,
      itemId,
      startY: event.clientY,
      active: fromHandle,
    };
    if (fromHandle) {
      event.preventDefault();
      setDraggingId(itemId);
    }
  };

  return (
    <div className="space-y-2">
      {items.map((item) => {
        const dragging = draggingId === item.id;
        return (
          <div
            key={item.id}
            ref={(node) => {
              if (node) itemNodes.current.set(item.id, node);
              else itemNodes.current.delete(item.id);
            }}
            data-line-id={item.id}
            onPointerDown={(event) => startDrag(event, item.id, false)}
            className={`sortable-line-card rounded-md border p-2 space-y-1.5 bg-white ${
              dragging
                ? 'border-logo-sky shadow-md ring-2 ring-logo-sky/30 cursor-grabbing'
                : 'border-blue-200 cursor-grab'
            }`}
          >
            <div className="flex items-start gap-1.5">
              <button
                type="button"
                aria-label="Drag to reorder line item"
                title="Drag to reorder"
                onPointerDown={(event) => {
                  event.stopPropagation();
                  startDrag(event, item.id, true);
                }}
                className="mt-0.5 shrink-0 rounded p-1 text-logo-sky hover:bg-blue-50 cursor-grab active:cursor-grabbing touch-none"
              >
                <GripVertical className="w-3.5 h-3.5" />
              </button>
              <div className="min-w-0 flex-1">{renderItem(item)}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
