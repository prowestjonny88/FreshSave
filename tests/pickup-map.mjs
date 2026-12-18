import assert from "node:assert/strict";
import { launch } from "./cdp.mjs";
const b = await launch({ width: 390, height: 844 });
try {
  await b.login("aisyah@freshsave.my");
  await b.send("Network.setBlockedURLs", { urls: ["https://maps.geoapify.com/*"] });
  await b.eval(
    `const native=window.fetch;window.fetch=(url,...rest)=>String(url).startsWith('https://api.geoapify.com/')?Promise.resolve(Response.json({results:[{lat:3.13,lon:101.66,formatted:'Bangsar Station, Kuala Lumpur'}]})):native(url,...rest)`,
  );
  await b.hash("#/sell?pickup=1");
  for (let i = 0; i < 40 && !(await b.has(".leaflet-container")); i++) await b.sleep(250);
  await b.type("#seller-pickup input[type=search]", "Bangsar");
  await b.sleep(800);
  await b.eval(
    `Array.from(document.querySelectorAll('#seller-pickup button')).find(el=>el.textContent.includes('Bangsar Station')).click()`,
  );
  await b.sleep(500);
  assert.ok(await b.has(".pickup-marker"));
  assert.equal(
    await b.eval("return document.querySelector('#seller-address').value"),
    "Bangsar Station, Kuala Lumpur",
  );
  assert.equal(await b.eval("return document.body.scrollWidth"), 390);
  await b.type("#seller-name", "Test shop");
  await b.eval("document.querySelector('#seller-pickup').requestSubmit()");
  await b.sleep(600);
  await b.reload();
  await b.hash("#/sell?pickup=1");
  await b.sleep(900);
  assert.ok(await b.has(".pickup-marker"));
  console.log(
    "PASS pickup search, marker, address and saved pin on reload with mocked place and offline tiles",
  );
} finally {
  await b.close();
}
