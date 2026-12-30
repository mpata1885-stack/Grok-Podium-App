export function moveItemById<T extends { id: string }>(items: T[], fromId: string, toIndex: number): T[] {
  const fromIndex = items.findIndex((item) => item.id === fromId);
  if (fromIndex < 0) return items;
  const boundedIndex = Math.max(0, Math.min(items.length - 1, toIndex));
  if (fromIndex === boundedIndex) return items;
  const next = items.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(boundedIndex, 0, moved);
  return next;
}

export function insertionIndexFromPointer(
  cards: Array<{ id: string; top: number; height: number }>,
  draggingId: string,
  clientY: number
): number {
  const others = cards.filter((card) => card.id !== draggingId);
  for (let index = 0; index < others.length; index += 1) {
    const midpoint = others[index].top + others[index].height / 2;
    if (clientY < midpoint) return index;
  }
  return others.length;
}
