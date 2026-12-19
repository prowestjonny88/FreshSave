import assert from "node:assert/strict";
import { session, URL as baseUrl } from "./e2e-lib.mjs";

for (const width of [320, 390, 1440]) {
  const b = await session({ width, height: width < 700 ? 844 : 900 });
  try {
    await b.goto(baseUrl + "#/login");
    await b.type("#a-pw", "Test1234!");
    await b.click('[aria-label="Show password"]');
    assert.equal(await b.eval("return document.querySelector('#a-pw').type"), "text");
    await b.click('[aria-label="Hide password"]');
    assert.equal(await b.eval("return document.querySelector('#a-pw').value"), "Test1234!");
    await b.hash("#/register");
    for (const id of ["a-pw", "a-confirm-pw"]) {
      await b.type("#" + id, "Example123!");
      await b.click('[aria-controls="' + id + '"]');
      assert.equal(await b.eval("return document.getElementById('" + id + "').type"), "text");
      await b.click('[aria-controls="' + id + '"]');
      assert.equal(await b.eval("return document.getElementById('" + id + "').type"), "password");
    }
    await b.login("aisyah@freshsave.my");
    await b.hash("#/market?min=999&expiry=0&max=0");
    assert.ok(await b.has("#results a.card"));
    assert.ok(!(await b.has("#filters,.filter-trigger")));
    await b.act("loc");
    assert.ok(await b.eval("const r=document.querySelector('.area-close').getBoundingClientRect();return r.width>=44&&r.height>=44"));
    await b.click(".area-close");
    assert.ok(!(await b.modalOpen()));
    await b.hash("#/profile");
    assert.ok(!(await b.has("#main [data-act=logout],#main a[href='#/about']")));
    await b.hash("#/notifications");
    assert.ok(await b.eval("const tabs=[...document.querySelectorAll('.tabs .tab')];return tabs.length===4&&new Set(tabs.map(t=>Math.round(t.getBoundingClientRect().top))).size===1"));
    await b.act("ntab", '[data-t="resv"]');
    assert.ok(await b.eval("const r=document.querySelector('.tab.on').getBoundingClientRect();const p=document.querySelector('.tabs').getBoundingClientRect();return r.right<=p.right+1&&r.left>=p.left-1"));

    await b.hash("#/scan");
    await b.act("addmanual");
    assert.ok(!(await b.has('#man-date,[data-b="man.ok"]')));
    await b.type("#man-name","SULAM2 manual food");
    await b.type("#man-cat","pantry");
    await b.type('[data-b="man.expiryType"]',"best-before");
    await b.type("#man-expiry","2026-06-12");
    await b.eval("document.querySelector('#f-man').requestSubmit()");
    await b.sleep(300);
    await b.hash("#/inventory?q=SULAM2");
    const record = (await b.state()).inventory.find(i=>i.name==="SULAM2 manual food");
    assert.ok(record);
    await b.click('[data-food-id="'+record.id+'"] .sell-stock');
    assert.ok(await b.has("#bc-code"));
    assert.match(await b.text("#main"),/SULAM2 manual food/);
    await b.click("#f-bc .btn.sec.mt-3");
    // First-time pickup setup may be needed; it must retain the linked item.
    if(await b.has("#seller-pickup")){
      assert.ok(!(await b.has(".leaflet-container,.pickup-map")));
      await b.type("#seller-name","Aisyah");
      await b.type("#seller-address","Main entrance, Bangsar, Kuala Lumpur");
      await b.eval("document.querySelector('#seller-pickup').requestSubmit()");
      await b.sleep(350);
    }
    assert.equal(await b.eval("return document.querySelector('#wz-name').value"),"SULAM2 manual food");
    await b.hash("#/inventory?q=SULAM2");
    await b.act("invdone",'[data-id="'+record.id+'"][data-s="consumed"]');
    await b.hash("#/inventory?st=history&q=SULAM2");
    await b.act("deletefood",'[data-id="'+record.id+'"]');
    assert.match(await b.modal(),/permanently deletes/);
    await b.act("mclose");
    assert.ok((await b.state()).inventory.some(i=>i.id===record.id));
    await b.act("deletefood",'[data-id="'+record.id+'"]');
    await b.act("mok");
    assert.ok(!(await b.state()).inventory.some(i=>i.id===record.id));
    assert.ok(!(await b.has("#toasts .has-undo")), "deleted food no longer offers Undo");

    await b.hash("#/item/l6");
    await b.act("reserve");
    const shown = await b.eval("const labels=[...document.querySelectorAll('.reservation-summary dt')];return labels.find(e=>e.innerText==='Seller responds by').nextElementSibling.innerText");
    assert.ok(shown);
    assert.doesNotMatch(await b.modal(),/Response time counts during pickup hours|which may be earlier than the listing cutoff/);
    await b.act("mok");
    const id = (await b.eval("return location.hash")).split("/").pop();
    assert.ok((await b.text(".okbar")).includes("Seller must respond by "+shown));
    assert.ok(!(await b.text("#main")).includes("How this deadline works"));
    const request=(await b.state()).reservations.find(r=>r.id===id);
    await b.logout();
    await b.loginKeep("pakdin@freshsave.my");
    await b.hash("#/reservation/"+id);
    await b.act("raccept");
    await b.act("mok");
    assert.ok(await b.eval("const a=document.querySelector('[data-act=rcancelseller]').getBoundingClientRect(),b=document.querySelector('[data-act=rhandover]').getBoundingClientRect();return Math.abs(a.height-b.height)<=1&&a.height>=44"));
    await b.act("rhandover");
    await b.type("#ho-code",request.pin);
    await b.check("#ho-item");
    await b.check("#ho-pay");
    await b.eval("document.querySelector('#f-handover').requestSubmit()");
    await b.sleep(350);
    assert.equal((await b.state()).reservations.find(r=>r.id===id).status,"completed");
    assert.equal(await b.overflow(),0);
    assert.equal(b.errors.length,0);
    console.log("PASS",width,"auth, marketplace, area, notifications, manual add, barcode skip, food delete, exact deadline and code-checked handover");
  } finally {
    await b.close();
  }
}
