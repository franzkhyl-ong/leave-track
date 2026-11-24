const numberFormatter = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

export function formatDays(value: number): string {
  return `${numberFormatter.format(value)} ${Math.abs(value) === 1 ? 'day' : 'days'}`;
}

export function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return `${first}${last}`.toUpperCase();
}
