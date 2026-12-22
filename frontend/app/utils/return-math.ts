export function calcReturnRatio(
  current: number | null | undefined,
  base: number | null | undefined,
): number | null {
  if (
    current === null ||
    current === undefined ||
    base === null ||
    base === undefined ||
    !Number.isFinite(current) ||
    !Number.isFinite(base) ||
    base === 0
  ) {
    return null;
  }
  return (current - base) / base;
}

export function calcReturnPercent(
  current: number | null | undefined,
  base: number | null | undefined,
): number | null {
  const ratio = calcReturnRatio(current, base);
  return ratio === null ? null : ratio * 100;
}
