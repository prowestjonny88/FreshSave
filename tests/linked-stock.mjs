import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { BASE_URL, launch } from "./cdp.mjs";

const apiUrl = process.env.VITE_SUPABASE_URL || "http://127.0.0.1:55421";
const apiKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
assert.ok(apiKey, "Set VITE_SUPABASE_PUBLISHABLE_KEY from the local Supabase CLI.");
const password = "demo1234";
const buyerEmail = "buyer@freshsave.test",
  sellerEmail = "retailer@freshsave.test";
const secondEmail = "second-buyer@freshsave.test";

async function api(email) {
  const client = createClient(apiUrl, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  assert.equal(error, null, error?.message);
  return client;
}
function call(client, action, input) {
  return client.rpc("freshsave_command", { action, input });
}
async function read(client, id) {
  const { data, error } = await client.rpc("freshsave_view", {
    page: "reservation",
    options: { id },
  });
  assert.equal(error, null, error?.message);
  return data.reservations[0];
}
async function until(b, text, timeout = 12_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if ((await b.text("#main"))?.includes(text)) return;
    await b.sleep(200);
  }
  const error = (await b.text("#modal [role=alert]")) || (await b.text("main [role=alert]"));
  throw new Error(
    `Did not find “${text}” in ${await b.eval("return location.hash")}. ${error || ""}`,
  );
}
async function signIn(b, email, destination) {
  await b.goto(new URL("#/login", BASE_URL).href);
  await b.type("#a-email", email);
  await b.type("#a-pw", password);
  await b.eval("document.querySelector('#f-login').requestSubmit()");
  await until(b, destination);
}
async function waitForControl(b, selector) {
  const start = Date.now();
  while (Date.now() - start < 12_000) {
    if (await b.has(selector)) return;
    await b.sleep(150);
  }
  throw new Error(`${selector} unavailable at ${await b.eval("return location.hash")}`);
}

const sellerApi = await api(sellerEmail),
  buyerApi = await api(buyerEmail);
const name = "Pickup test " + Date.now();
const date = (days) =>
  new Date(Date.now() + 86400000 * days).toLocaleDateString("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
  });
const initial = await call(sellerApi, "saveFood", {
  name,
  confirmed: true,
  qty: 5,
  date: date(0),
  expiry: date(10),
  expiryType: "best-before",
  cat: "pantry",
});
assert.equal(initial.error, null, initial.error?.message);
const source = initial.data;
async function checkQty(qty) {
  const { data, error } = await sellerApi
    .from("inventory")
    .select("quantity")
    .eq("id", source)
    .single();
  assert.equal(error, null, error?.message);
  assert.equal(data.quantity, qty);
}
const viewport = { width: 390, height: 844, realClock: true };
const seller = await launch(viewport),
  buyer = await launch(viewport);
let published;
try {
  await signIn(seller, sellerEmail, "Find food");
  await signIn(buyer, buyerEmail, "Find food");
  await seller.hash("#/inventory?q=" + encodeURIComponent(name));
  const link = '[data-food-id="' + source + '"] .sell-stock';
  await waitForControl(seller, link);
  await seller.click(link);
  await waitForControl(seller, "#bc-code");
  await seller.type("#bc-code", "2603210543169");
  await seller.eval("document.querySelector('#f-bc').requestSubmit()");
  await waitForControl(seller, "#wz-name");
  assert.equal(await seller.eval("return document.querySelector('#wz-name').value"), name);
  await seller.type("#wz-desc", "Sealed test crackers for pickup.");

  for (const declaration of ["c1", "c2"]) await seller.check('[data-b="wz.' + declaration + '"]');
  const nextStep = () => seller.eval("document.querySelector('#f-wz').requestSubmit()");
  await nextStep();
  await until(seller, "Add at least one product photo.");
  await seller.attachTestPhoto("#wz-photos");
  await nextStep();
  await waitForControl(seller, "#wz-qty");
  await seller.type("#wz-qty", "3");
  await seller.type("#wz-orig", "8");
  await seller.type("#wz-price", "4");
  await nextStep();
  await waitForControl(seller, "#wz-expiry");
  assert.equal(await seller.eval("return document.querySelector('#wz-expiry').value"), date(10));

  await seller.click("#f-wz details summary");
  await seller.type("#wz-pickFrom", "00:00");
  await seller.type("#wz-pickTo", "23:59");
  await nextStep();
  await until(seller, "Review listing");

  await nextStep();
  await waitForControl(seller, '#main[data-page="listings"]');
  await until(seller, name);
  const listing = await sellerApi
    .from("listings")
    .select("id,status")
    .eq("product_name", name)
    .eq("status", "active")
    .single();
  assert.equal(listing.error, null, listing.error?.message);
  published = listing.data.id;

  await seller.hash("#/dashboard");
  await waitForControl(seller, "#main[data-page=dashboard]");
  await checkQty(2);

  await buyer.hash("#/item/" + published);
  await until(buyer, name);
  await buyer.click("[data-act=reserve]");
  await waitForControl(buyer, "[data-act=mok]");
  await buyer.click("[data-act=mok]");
  await until(buyer, "Waiting for the seller");
  const id = (await buyer.eval("return location.hash")).split("/").pop();
  assert.equal((await read(buyerApi, id)).pin, undefined);
  assert.equal(await seller.eval("return document.visibilityState"), "visible");
  await until(seller, "request to accept or decline", 38_000);
  assert.equal(await seller.eval("return location.hash"), "#/dashboard");
  console.log("PASS the seller’s Today page updates after a buyer reserves in another browser");
  await seller.hash("#/reservation/" + id);
  await until(seller, "Waiting for the seller");
  await seller.click("[data-act=raccept]");
  await waitForControl(seller, "[data-act=mok]");
  await seller.click("[data-act=mok]");
  await until(seller, "Ready for pickup");
  await buyer.reload();
  await until(buyer, "Ready for pickup");
  const code = await buyer.text(".code");
  assert.match(code, /^\d{4}$/);
  assert.equal((await read(sellerApi, id)).pin, undefined);
  const before = await read(buyerApi, id);
  await seller.hash("#/sell/" + published);
  await until(seller, "Product information");
  await seller.eval("document.querySelector('#f-wz').requestSubmit()");
  await seller.type("#wz-price", "5");
  for (let n = 0; n < 3; n++) {
    await seller.eval("document.querySelector('#f-wz').requestSubmit()");
    await seller.sleep(350);
  }
  await waitForControl(seller, '#main[data-page="listings"]');
  assert.deepEqual((await read(buyerApi, id)).terms, before.terms);
  await seller.hash("#/reservation/" + id);
  await until(seller, "Ready for pickup");
  await seller.click("[data-act=rhandover]");
  await waitForControl(seller, "#ho-code");
  await seller.type("#ho-code", code);
  await seller.check("#ho-item");
  await seller.check("#ho-pay");
  await seller.eval("document.querySelector('#f-handover').requestSubmit()");
  await until(seller, "Handover recorded");
  await buyer.reload();
  await until(buyer, "Handover recorded");
  const after = await read(buyerApi, id);
  assert.equal(after.status, "completed");
  assert.equal(after.handover.method, "code");
  assert.equal(after.terms.price, 4);

  await checkQty(2);
  const close = await sellerApi.rpc("freshsave_seller_command", {
    action: "closeListing",
    input: { id: published },
  });
  assert.equal(close.error, null, close.error?.message);
  await checkQty(4);
  await sellerApi.rpc("freshsave_seller_command", {
    action: "closeListing",
    input: { id: published },
  });
  await checkQty(4);
  console.log("PASS 5 tracked, 3 listed, 1 collected, 2 returned once, 4 left");
} finally {
  await Promise.all([seller.close(), buyer.close()]);
}
