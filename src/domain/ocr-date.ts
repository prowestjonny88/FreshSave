import type { DateType } from "./time.ts";
import {
  BB, MFG, UB, expiryMonth, findDates as printedDates, repairZeros, validDate,
} from "../../supabase/functions/_shared/printed-dates.ts";

/** Result of reading a printed date from OCR text. The user must always confirm it. */
export interface OcrDate {
  date: string; // YYYY-MM-DD, or "" if none found
  month?: string; // YYYY-MM when the label gave only a month and year
  type: DateType | null;
  detection: "success" | "uncertain" | "failed";
  raw: string;
}

/** Find candidate dates in a chunk of text (Malaysian day-first convention). */
export function findDates(text: string): string[] {
  return printedDates(repairZeros(text));
}

const LABEL = new RegExp([BB.source, UB.source, MFG.source].join("|"), "gi");
const DATE_NOTE = /^(?:(?:as\s+)?(?:see|shown|printed)\b.*\b(?:pack(?:age|aging)?|label)\b|(?:y{2,4}|d{2})[./ -]m{2}[./ -](?:y{2,4}|d{2}))/i;

function dateNote(line: string) {
  return !/\d/.test(line) && !MFG.test(line) && !BB.test(line) && !UB.test(line) &&
    DATE_NOTE.test(line.replace(/^[\s(:/-]+/, ""));
}

function joinedDate(text: string) {
  // OCR sometimes reads `31 12 2027` as `3112 2027`. Suggest it only on a date-only line.
  const part = /^\s*[:=-]?\s*(\d{2})(\d{2})[ \t]+(20\d{2})\s*$/.exec(text);
  return part ? validDate(+part[3], +part[2], +part[1]) : "";
}

/** Prefer an explicit label and never infer a missing day. */
export function parseOcrDate(text: string): OcrDate {
  const raw = text.trim();
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const candidates: { date: string; type: DateType }[] = [];
  const months = new Set<string>();
  const unlabelled: string[] = [];
  const joined = new Set<string>();
  const linkedLines = new Set<number>();
  let sawExpiry = false;
  for (const [index, line] of lines.entries()) {
    const labels = [...line.matchAll(LABEL)];
    if (!labels.length) {
      if (!linkedLines.has(index)) {
        unlabelled.push(...findDates(line));
        const reading = joinedDate(line);
        if (reading) joined.add(reading);
      }
      continue;
    }
    for (const [position, match] of labels.entries()) {
      const nextLabel = labels[position + 1];
      const segment = line.slice(match.index + match[0].length, nextLabel?.index);
      let next = index + 1;
      if (!nextLabel) {
        while (next <= index + 2 && lines[next] && dateNote(lines[next])) next++;
        if (lines[next] && ![BB, UB, MFG].some((label) => label.test(lines[next])))
          linkedLines.add(next);
      }
      if (MFG.test(match[0])) continue;
      sawExpiry = true;
      const type = BB.test(match[0]) ? "best-before" : "use-by";
      const nearby = findDates(segment);
      const canReadFollowing = !nextLabel && linkedLines.has(next) &&
        (!segment.replace(/[\s:=-]/g, "") || dateNote(segment));
      const following = canReadFollowing ? lines[next] : "";
      const dates = nearby.length ? nearby : findDates(following);
      for (const date of dates) candidates.push({ date, type });
      if (!dates.length) {
        const reading = joinedDate(segment) || joinedDate(following);
        if (reading) joined.add(reading);
        const month = [segment, following]
          .map((text) => expiryMonth(repairZeros(text.trim().replace(/^[:.=\s-]+/, ""))))
          .find(Boolean);
        if (month) months.add(month);
      }
    }
  }
  const first = candidates[0];
  if (first && candidates.every(({ date, type }) => date === first.date && type === first.type))
    return { ...first, detection: "success", raw };
  if (candidates.length) return { date: "", type: null, detection: "uncertain", raw };
  if (months.size > 1) return { date: "", type: null, detection: "uncertain", raw };
  const date = (!sawExpiry && unlabelled.sort().at(-1)) || (joined.size === 1 ? [...joined][0] : "");
  if (!date && months.size === 1)
    return { date: "", month: [...months][0], type: null, detection: "uncertain", raw };
  return { date, type: null, detection: date ? "uncertain" : "failed", raw };
}
