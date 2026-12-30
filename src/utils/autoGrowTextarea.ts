export function nextAutoGrowHeight(scrollHeight: number, minHeight: number): number {
  const safeMin = Number.isFinite(minHeight) && minHeight > 0 ? minHeight : 0;
  if (!Number.isFinite(scrollHeight) || scrollHeight <= 0) return safeMin;
  return Math.max(safeMin, Math.ceil(scrollHeight));
}

export function resizeTextareaToContent(
  el: {
    style: { height: string };
    scrollHeight: number;
    offsetHeight?: number;
    clientHeight?: number;
  } | null,
  minHeight: number
): number {
  if (!el) return minHeight;
  el.style.height = 'auto';
  const border = Math.max(0, (el.offsetHeight || 0) - (el.clientHeight || 0));
  const next = nextAutoGrowHeight(el.scrollHeight + border, minHeight);
  el.style.height = `${next}px`;
  return next;
}
