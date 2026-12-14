export function toFiniteNumber(value, fallback = null) {
  if (value == null || (typeof value === 'string' && value.trim() === '')) return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}
