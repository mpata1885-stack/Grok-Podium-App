import React, { useRef, useState } from 'react';
import { GripVertical, Trash2 } from 'lucide-react';
import type { EstimateLineItem } from '../types/estimates';
import {
  DISCOUNT_PRESET_CUSTOM,
  DISCOUNT_PRESET_UNSET,
  MASS_SAVE_INSTANT_REBATE_NAME,
  discountNameSelectValue,
  nameAfterDiscountPreset,
} from '../utils/estimateDiscounts';
import { insertionIndexFromPointer, moveItemById } from '../utils/reorderLineItems';

interface SortableEstimateLineItemsProps {
  items: EstimateLineItem[];
  onChange: (items: EstimateLineItem[]) => void;
  onPatch: (lineId: string, updates: Partial<EstimateLineItem>) => void;
}

const INTERACTIVE_SELECTOR = 'input, textarea, select, button, a, label';

function canStartDrag(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[data-drag-handle]')) return true;
  return !target.closest(INTERACTIVE_SELECTOR);
}

export const SortableEstimateLineItems: React.FC<SortableEstimateLineItemsProps> = ({
  items,
  onChange,
  onPatch,
}) => {
  const listRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const nameInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const dragRef = useRef<{
    id: string;
    pointerId: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const cardMetrics = () => {
    const root = listRef.current;
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>('[data-line-id]')).map((card) => {
      const rect = card.getBoundingClientRect();
      return { id: card.dataset.lineId || '', top: rect.top, height: rect.height };
    });
  };

  const reorderToPointer = (dragging: string, clientY: number) => {
    const current = itemsRef.current;
    const nextIndex = insertionIndexFromPointer(cardMetrics(), dragging, clientY);
    const next = moveItemById(current, dragging, nextIndex);
    if (next !== current) onChange(next);
  };

  const endDrag = (pointerId: number) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    dragRef.current = null;
    setDraggingId(null);
  };

  return (
    <div ref={listRef} className={`space-y-2 ${draggingId ? 'select-none' : ''}`}>
      {items.map((item) => {
        const dragging = draggingId === item.id;
        const isDiscount = item.kind === 'discount';
        return (
          <div
            key={item.id}
            data-line-id={item.id}
            onPointerDown={(event) => {
              if (event.button !== 0 && event.pointerType === 'mouse') return;
              if (!canStartDrag(event.target)) return;
              dragRef.current = {
                id: item.id,
                pointerId: event.pointerId,
                startY: event.clientY,
                active: false,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.pointerId !== event.pointerId || drag.id !== item.id) return;
              if (!drag.active) {
                if (Math.abs(event.clientY - drag.startY) < 6) return;
                drag.active = true;
                setDraggingId(item.id);
              }
              event.preventDefault();
              reorderToPointer(item.id, event.clientY);
            }}
            onPointerUp={(event) => endDrag(event.pointerId)}
            onPointerCancel={(event) => endDrag(event.pointerId)}
            onLostPointerCapture={(event) => endDrag(event.pointerId)}
            className={`rounded-md border p-2 space-y-1.5 ${
              dragging
                ? 'border-logo-sky bg-blue-50 shadow-md ring-2 ring-logo-sky/30'
                : isDiscount
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : 'border-blue-200 bg-white'
            }`}
            style={{ touchAction: draggingId ? 'none' : 'manipulation' }}
          >
            <div className="flex items-center gap-2">
              <span
                data-drag-handle
                role="button"
                tabIndex={0}
                aria-label={`Drag to reorder ${item.name || 'line item'}`}
                title="Drag to reorder"
                className="shrink-0 p-1 -ml-1 text-logo-sky hover:text-blue-800 cursor-grab active:cursor-grabbing touch-none"
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                  event.preventDefault();
                  const index = items.findIndex((line) => line.id === item.id);
                  const nextIndex = event.key === 'ArrowUp' ? index - 1 : index + 1;
                  onChange(moveItemById(items, item.id, nextIndex));
                }}
              >
                <GripVertical className="w-3.5 h-3.5" />
              </span>
              <input
                ref={(node) => {
                  nameInputRefs.current[item.id] = node;
                }}
                value={item.name}
                onChange={(e) => onPatch(item.id, { name: e.target.value })}
                placeholder={isDiscount ? 'Type a rebate or discount name' : 'Line item'}
                aria-label={isDiscount ? 'Rebate or discount name' : 'Line item name'}
                className="flex-1 text-xs border border-slate-300 rounded-md px-2 py-1 bg-white"
              />
              <button
                type="button"
                onClick={() => onChange(items.filter((line) => line.id !== item.id))}
                className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                aria-label="Remove line item"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            {isDiscount ? (
              <label className="block">
                <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                  Rebate preset
                </span>
                <select
                  value={discountNameSelectValue(item.name)}
                  onChange={(event) => {
                    const preset = event.target.value;
                    onPatch(item.id, { name: nameAfterDiscountPreset(item.name, preset) });
                    if (preset === DISCOUNT_PRESET_CUSTOM || preset === DISCOUNT_PRESET_UNSET) {
                      window.requestAnimationFrame(() => nameInputRefs.current[item.id]?.focus());
                    }
                  }}
                  aria-label="Rebate preset"
                  className="w-full text-xs border border-emerald-200 rounded-md px-2 py-1 bg-white"
                >
                  <option value={DISCOUNT_PRESET_UNSET}>Choose a rebate…</option>
                  <option value={MASS_SAVE_INSTANT_REBATE_NAME}>{MASS_SAVE_INSTANT_REBATE_NAME}</option>
                  <option value={DISCOUNT_PRESET_CUSTOM}>Custom…</option>
                </select>
              </label>
            ) : null}
            <input
              value={item.description}
              onChange={(e) => onPatch(item.id, { description: e.target.value })}
              placeholder="Description"
              className="w-full text-[11px] border border-slate-300 rounded-md px-2 py-1"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                value={item.quantity}
                onChange={(e) => onPatch(item.id, { quantity: Number(e.target.value) })}
                className="text-xs border border-slate-300 rounded-md px-2 py-1"
                aria-label="Quantity"
              />
              <input
                type="number"
                value={item.unitPrice}
                onChange={(e) => onPatch(item.id, { unitPrice: Number(e.target.value) })}
                className="text-xs border border-slate-300 rounded-md px-2 py-1"
                aria-label="Unit price"
              />
              <select
                value={item.kind}
                onChange={(e) => onPatch(item.id, { kind: e.target.value as EstimateLineItem['kind'] })}
                className="col-span-2 text-xs border border-slate-300 rounded-md px-2 py-1 bg-white"
                aria-label="Line item kind"
              >
                <option value="item">Item</option>
                <option value="addon">Add-on</option>
                <option value="discount">Discount</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-[11px] text-slate-600">
              <input
                type="checkbox"
                checked={item.optional}
                onChange={(e) => onPatch(item.id, { optional: e.target.checked })}
              />
              Optional
              {item.optional ? (
                <>
                  <input
                    type="checkbox"
                    checked={item.selected}
                    onChange={(e) => onPatch(item.id, { selected: e.target.checked })}
                  />
                  Included
                </>
              ) : null}
            </label>
          </div>
        );
      })}
    </div>
  );
};
