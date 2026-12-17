const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7,
  aug: 8, ogos: 8, ogo: 8, sep: 9, sept: 9, oct: 10, okt: 10,
  nov: 11, dec: 12, dis: 12,
};

const pad = (n: number) => String(n).padStart(2, "0");
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
export const repairZeros = (text: string) => text.replace(/[Oo](?=\d)|(?<=\d)[Oo]/g, "0");

export function validDate(y: number, m: number, d: number) {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? `${y}-${pad(m)}-${pad(d)}` : "";
}

/** Find candidate dates in a chunk of text using Malaysian day-first convention. */
export function findDates(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(20\d{2})(?:[ \t]+|[ \t]*[./-][ \t]*)(\d{1,2})(?:[ \t]+|[ \t]*[./-][ \t]*)(\d{1,2})\b/g))
    out.push(validDate(+m[1], +m[2], +m[3]));
  for (const m of text.matchAll(/\b(\d{1,2})(?:[ \t]+|[ \t]*[./-][ \t]*)(\d{1,2})(?:[ \t]+|[ \t]*[./-][ \t]*)(\d{4}|\d{2})\b/g))
    out.push(validDate(year(m[3]), +m[2], +m[1]));
  for (const m of text.matchAll(/\b(\d{1,2})\s*[./-]?\s*([A-Za-z]{3,4})\s*[./-]?\s*(\d{2}|\d{4})\b/g)) {
    const month = MONTHS[m[2].toLowerCase()];
    if (month) out.push(validDate(year(m[3]), month, +m[1]));
  }
  return [...new Set(out.filter(Boolean))];
}

export const BB = /\b(best\s*before|best\s*by|bb|bbe|bbd|baik\s*(?:sebelum|sbl)|terbaik\s*sebelum)\b/i;
export const UB = /\b(use\s*by|exp(iry|iration|\.)?|ex|luput|guna\s*(?:sebelum|sbl)|tarikh\s*luput)\b/i;
export const MFG =
  /\b(mfg|mfd|manufactured|manufacturing|packed|production|dikeluarkan|dikilang)(?:\s+on)?\b/i;

export function expiryMonth(value: string) {
  const word = /^([a-z]{3,4})\s+(20\d{2})(?:\s+[^\d]*)?$/i.exec(value);
  if (word) {
    const month = MONTHS[word[1].toLowerCase()];
    return month ? `${year(word[2])}-${pad(month)}` : "";
  }

  const numeric = /^(\d{1,2})\s*[./-]\s*(20\d{2}|\d{2})(?:\s+[^\d]*)?$/.exec(value);
  if (!numeric) return "";
  const month = Number(numeric[1]);
  const printedYear = numeric[2];
  // A short pair such as 03/04 could be a day and month with no year.
  if (month < 1 || month > 12 || (printedYear.length === 2 && Number(printedYear) <= 12)) return "";
  return `${year(printedYear)}-${pad(month)}`;
}
