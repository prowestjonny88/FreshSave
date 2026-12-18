import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import ms from "./ms.json";
const key = "freshsave.language";
export type Language = "en" | "ms";
export const language: Language =
  typeof localStorage !== "undefined" && localStorage.getItem(key) === "ms" ? "ms" : "en";
void i18n
  .use(initReactI18next)
  .init({
    lng: language,
    resources: { ms: { translation: ms }, en: { translation: {} } },
    initAsync: false,
    fallbackLng: "en",
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
  });
if (typeof document !== "undefined") document.documentElement.lang = language;
export function tr(text: string): string {
  if (language === "en" || !text) return text;
  const message = i18n.t(text, { defaultValue: text });
  if (message !== text) return message;
  return text
    .replace(/^(\d+)-day date reminder$/, "Peringatan $1 hari sebelum tarikh")
    .replace(/^Total: (\d+) items?$/, "Jumlah: $1 barang")
    .replace(/^(\d+) requests? to accept or decline$/, "$1 permintaan untuk disemak")
    .replace(/^Respond by /, "Jawab sebelum ")
    .replace(/^(\d+) pickup waiting for handover$/, "$1 pengambilan menunggu serahan")
    .replace(/^(\d+) listing ended with units left$/, "$1 penyenaraian tamat dengan baki")
    .replace(/^(\d+) listing not visible yet$/, "$1 penyenaraian belum dipaparkan")
    .replace(/^(\d+) request waiting for a seller$/, "$1 permintaan menunggu jawapan penjual")
    .replace(/^Only (\d+) left in My food\.$/, "Hanya $1 berbaki dalam Makanan saya.")
    .replace(/^At least (\d+) units are already accounted for\.$/, "Sekurang-kurangnya $1 unit telah diperuntukkan.")
    .replace(/^At most (\d+) units can be offered from this batch\.$/, "Maksimum $1 unit boleh ditawarkan daripada kelompok ini.")
    .replace(/^New reservation request from /, "Permintaan tempahan baharu daripada ")
    .replace(/^Handover recorded – /, "Serahan direkodkan – ")
    .replace(/ \(sample\)$/, " (contoh)")
    .replace(/check the response deadline$/, "semak had masa untuk menjawab")
    .replace(/sample record$/, "rekod contoh")
    .replace(/: past its best-before date$/, ": melepasi tarikh baik sebelum")
    .replace(/^Collect (.+)$/, "Ambil $1")
    .replace(/^Pickup deadline: /, "Ambil sebelum: ")
    .replace(/^(\d+) items? past the printed date$/, "$1 barang melepasi tarikh pada pek")
    .replace(/^(\d+) items? to use within (\d+) days$/, "$1 barang perlu digunakan dalam $2 hari")
    .replace(/: past its use-by date$/, ": melepasi tarikh guna sebelum")
    .replace(/^Use by (\d)/, "Guna sebelum $1")
    .replace(/^Best before (\d)/, "Baik sebelum $1");
}
export function selectLanguage(next: Language) {
  if (next === language) return;
  localStorage.setItem(key, next);
  // Reload to update route titles, static option lists and the router together.
  location.reload();
}
