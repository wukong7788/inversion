export function formatMoneyShort(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000_000) return `$${(value / 1_000_000_000_000).toFixed(1)}T`;
  if (abs >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(0)}K`;
  return `$${value.toFixed(0)}`;
}

export function formatNumberShort(
  value: number,
  opts?: { tDigits?: number; bDigits?: number; mDigits?: number; kDigits?: number; unit?: string },
): string {
  const tDigits = opts?.tDigits ?? 2;
  const bDigits = opts?.bDigits ?? 2;
  const mDigits = opts?.mDigits ?? 2;
  const kDigits = opts?.kDigits ?? 0;
  const unit = opts?.unit ?? "";
  const abs = Math.abs(value);

  if (abs >= 1_000_000_000_000) return `${unit}${(value / 1_000_000_000_000).toFixed(tDigits)}T`;
  if (abs >= 1_000_000_000) return `${unit}${(value / 1_000_000_000).toFixed(bDigits)}B`;
  if (abs >= 1_000_000) return `${unit}${(value / 1_000_000).toFixed(mDigits)}M`;
  if (abs >= 1_000) return `${unit}${(value / 1_000).toFixed(kDigits)}K`;
  return `${unit}${value.toFixed(0)}`;
}

export function formatUnsignedMoneyShort(value: number): string {
  return formatMoneyShort(Math.abs(value));
}

export function formatSignedMoneyShort(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${formatUnsignedMoneyShort(value)}`;
}
