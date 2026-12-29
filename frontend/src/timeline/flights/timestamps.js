// Real-world recording time, displayed in the viewing device's local timezone.
// Simulator clocks are separate values and must not use this conversion.
export function formatRecordedDateTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (part) => String(part).padStart(2, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const offset = `UTC${offsetMinutes >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(offsetMinutes) / 60))}:${pad(Math.abs(offsetMinutes) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())} ${offset}`;
}

const MONTH_ABBREVIATIONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// A simulator clock as written (no time-zone conversion). Without a year it
// reads "13 Dec 19:24": X-Plane has no year, so its recorded year is a guess.
export function formatSimulatorDateTime(value, { hasYear = true } = {}) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(value || '').trim());
  if (!match) return '';
  if (hasYear) return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}`;
  const month = MONTH_ABBREVIATIONS[Number(match[2]) - 1];
  return month ? `${Number(match[3])} ${month} ${match[4]}:${match[5]}` : '';
}
