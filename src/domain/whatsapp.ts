export function normalizeWhatsAppNumber(input: string): string | null {
  const value = input.trim();
  if (!/^\+?[0-9][0-9 ()-]*$/.test(value)) return null;

  const digits = value.replace(/\D/g, "");
  if (!value.startsWith("+") && /^0[1-9]\d{7,9}$/.test(digits))
    return "60" + digits.slice(1);

  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

export function pickupWhatsAppUrl(number: string, reference: string, language: "en" | "ms") {
  if (!/^[1-9]\d{7,14}$/.test(number)) return null;
  const message = language === "ms"
    ? `Hai! Saya nak ambil tempahan FreshSave saya (${reference}). Di mana saya boleh jumpa anda?`
    : `Hi! I’m picking up my FreshSave order (${reference}). Where should I meet you?`;
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
