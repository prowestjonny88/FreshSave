import assert from "node:assert/strict";
import test from "node:test";
import { normalizeWhatsAppNumber, pickupWhatsAppUrl } from "../src/domain/whatsapp.ts";

test("normalizes Malaysian numbers and international WhatsApp numbers", () => {
  assert.equal(normalizeWhatsAppNumber("012 345 6789"), "60123456789");
  assert.equal(normalizeWhatsAppNumber("011-1234 5678"), "601112345678");
  assert.equal(normalizeWhatsAppNumber("+60 (12) 345 6789"), "60123456789");
  assert.equal(normalizeWhatsAppNumber("+65 8123 4567"), "6581234567");
  for (const invalid of ["123", "", "012 ABC 6789", "+0123456789", "60123456789?text=abc"])
    assert.equal(normalizeWhatsAppNumber(invalid), null);
});

test("opens WhatsApp with a localized draft containing the booking reference", () => {
  for (const [language, opening] of [["en", "Hi!"], ["ms", "Hai!"]]) {
    const url = new URL(pickupWhatsAppUrl("60123456789", "FS-ABCD&1", language));
    assert.equal(url.origin, "https://wa.me");
    assert.equal(url.pathname, "/60123456789");
    assert.ok(url.searchParams.get("text").startsWith(opening));
    assert.ok(url.searchParams.get("text").includes("(FS-ABCD&1)"));
    assert.equal(url.searchParams.size, 1);
  }
  assert.equal(pickupWhatsAppUrl("60123456789/../", "FS-ABCD", "en"), null);
});
