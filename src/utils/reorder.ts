export function moveItem<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return items;
  }
  const next = items.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function moveItemById<T>(items: T[], itemId: string, toIndex: number, getId: (item: T) => string): T[] {
  const fromIndex = items.findIndex((item) => getId(item) === itemId);
  if (fromIndex < 0) return items;
  return moveItem(items, fromIndex, toIndex);
}
