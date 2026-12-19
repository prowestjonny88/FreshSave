export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const STORE_ZONE = "Asia/Kuala_Lumpur";
export const POLICY = { respondH: 2, holdH: 24, leadMin: 30, useByBufferDays: 1, soonDays: 3 };

export type DateType = "best-before" | "use-by";
export interface PickupWindow {
  from: string;
  to: string;
  until: string;
}

export function formatDeadline(value: number) {
  return new Date(value).toLocaleString(typeof document!=="undefined" && document.documentElement.lang==="ms"?"ms-MY":"en-MY", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: STORE_ZONE,
  });
}

export function storeDay(now: number): string {
  // Malaysia observes UTC+08:00 year-round.
  return new Date(now + 8 * HOUR).toISOString().slice(0, 10);
}

export function shiftDay(date: string, count: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + count * DAY).toISOString().slice(0, 10);
}

export function storeTime(date: string, clock: string): number {
  return Date.parse(date + "T" + clock + ":00+08:00");
}

export function bookingDeadline(window: PickupWindow): number {
  const cap = storeTime(window.until, window.to) - POLICY.leadMin * 60_000;
  if (!Number.isFinite(cap)) return NaN;
  const day = storeDay(cap);
  return cap < storeTime(day, window.from)
    ? storeTime(shiftDay(day, -1), window.to)
    : Math.min(cap, storeTime(day, window.to));
}

export function sellerResponseDeadline(window: PickupWindow, requestedAt: number): number | null {
  const day = storeDay(requestedAt);
  const opens = storeTime(day, window.from);
  const closes = storeTime(day, window.to);
  const latest = bookingDeadline(window);
  const dailyTime = closes - opens;
  if (!Number.isFinite(latest + dailyTime) || dailyTime <= 0) return null;
  const first = requestedAt >= closes ? opens + DAY : Math.max(opens, requestedAt);
  if (first > latest) return null;

  const firstClose = first >= closes ? closes + DAY : closes;
  const remaining = POLICY.respondH * HOUR - (firstClose - first);
  if (remaining <= 0) return Math.min(latest, first + POLICY.respondH * HOUR);

  const fullDays = Math.ceil(remaining / dailyTime) - 1;
  const nextOpening = firstClose - dailyTime + DAY;
  return Math.min(latest, nextOpening + fullDays * DAY + remaining - fullDays * dailyTime);
}

// Keep the minute shown in confirmation when it still matches the server's response window.
export function agreedResponseDeadline(actual: number, shown: number, now: number): number | null {
  if (!Number.isFinite(shown) || shown % 60_000 !== 0 || shown <= now ||
      shown > actual || actual - shown >= 120_000) return null;
  return shown;
}

export function daysUntil(date: string, now: number): number {
  return (Date.parse(date) - Date.parse(storeDay(now))) / DAY;
}

export function lastCollectionDay(expiry: string, type: DateType): string {
  return type === "use-by" ? shiftDay(expiry, -POLICY.useByBufferDays) : expiry;
}

export function pastCollectionDate(expiry: string, type: DateType, now: number): boolean {
  return storeDay(now) > lastCollectionDay(expiry, type);
}

export function collectionDeadline(window: PickupWindow, acceptedAt: number): number | null {
  const cap = Math.min(acceptedAt + POLICY.holdH * HOUR, storeTime(window.until, window.to));
  if (!Number.isFinite(cap) || cap <= acceptedAt) return null;
  const finalDay = storeDay(cap);
  for (const day of [finalDay, shiftDay(finalDay, -1)]) {
    const from = Math.max(acceptedAt, storeTime(day, window.from));
    const until = Math.min(cap, storeTime(day, window.to));
    if (until > from) return until;
  }
  return null;
}
