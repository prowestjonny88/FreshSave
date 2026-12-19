import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { session } from "./e2e-lib.mjs";

for (const width of [390, 1440]) {
  const b = await session({ width, height: 900 });
  const categories = async (selector) =>
    assert.deepEqual(
      await b.eval(
        `return Array.from(document.querySelector('${selector}').options,o=>o.value).filter(Boolean).sort()`,
      ),
      ["bakery", "drinks", "pantry"],
    );
  try {
    await b.login("pakdin@freshsave.my");
    await b.eval(
      `const key='freshsave-app-v2', s=JSON.parse(localStorage.getItem(key)); s.sellers.pakdin.pin=[3.11,101.66];localStorage.setItem(key,JSON.stringify(s))`,
    );
    await b.reload();
    await b.hash("#/sell");
    assert.ok(await b.has("#bc-code"));
    for (const code of ["2603210543169", "2603210543163"]) {
      await b.type("#bc-code", code);
      await b.eval("document.querySelector('#f-bc').requestSubmit()");
      await b.sleep(350);
      assert.doesNotMatch(await b.text("#main"), /Edit barcode/i);
      if (code.endsWith("9")) await categories("#bcnew-cat");
      else {
        assert.match(await b.text("#main"), /check digit/);
        assert.equal(await b.text('#f-bc a[href*="entry=manual"]'), "Continue without barcode");
        await b.click('#f-bc a[href*="entry=manual"]');
        await categories("#wz-cat");
        assert.equal(await b.eval("return document.querySelector('#wz-name').value"), "");
        assert.doesNotMatch(await b.text("#main"), /Food type and storage/);
      }
    }
    console.log("PASS", width, "both PDF codes, manual fallback and category lists");
    await b.hash("#/item/l6");
    assert.ok(await b.has('.pickup-panel a[href="#/sell/l6"]'));
    assert.ok(!(await b.has("[data-act=reserve]")));
    assert.ok(
      await b.eval(`const detail=document.querySelector('.product-detail')
      return ['product-heading','product-gallery','product-description','pickup-panel','product-support'].every((name,i)=>detail.children[i].classList.contains(name))`),
    );
    assert.match(await b.text(".pickup-facts"), /Quantity/);
    assert.doesNotMatch(await b.text(".pickup-facts"), /Kedai Runcit Pak Din/);
    await b.hash("#/listings?tab=live");
    assert.ok(
      await b.eval(`const cell=document.querySelector('.act-c'), menu=cell.querySelector('.more')
      return cell.getBoundingClientRect().right-menu.getBoundingClientRect().right<24 && !cell.querySelector('.acts-cell > a[href^="#/sell/"]')`),
    );
    console.log("PASS", width, "offer order, seller management and right-aligned listing menu");
    await b.hash("#/market");
    assert.equal(
      await b.eval("return document.querySelector('#hdr-dist').options[0].value"),
      "all",
    );
    await b.eval(
      "navigator.geolocation.getCurrentPosition=ok=>ok({coords:{latitude:3.17,longitude:101.651}})",
    );
    await b.act("loc");
    await b.act("use-location");
    await b.type("#hdr-dist", "2");
    const nearby = await b.text("#results");
    assert.match(nearby, /Kiara Pantry Mart/);
    assert.doesNotMatch(nearby, /Telawi Fresh Mart/);
    await b.hash("#/market?cat=bakery&q=doesnotexist");
    assert.equal((await b.text("#results .empty")).trim(), "No listings match right now.");
    console.log("PASS", width, "GPS-centred radius, default distance and empty category");
    await b.eval(`
      const key='freshsave-app-v2',s=JSON.parse(localStorage.getItem(key))
      const fixture={...s.inventory[0],id:'sulam-test',owner:s.session,cat:'pantry',name:'Sample sealed oats',qty:3,initial:3,barcode:undefined,expiry:'2026-05-28',expiryType:'best-before',status:'active',log:[]}
      s.inventory=[fixture,{...fixture,id:'past',expiry:'2026-05-01'},{...fixture,id:'chilled',cat:'dairy'},{...fixture,id:'used',status:'consumed',qty:0}]
      localStorage.setItem(key,JSON.stringify(s))`);
    await b.reload();
    await b.hash("#/inventory");
    assert.equal(await b.eval("return document.querySelectorAll('.sell-stock').length"), 1);
    await b.click("[data-food-id=sulam-test] .sell-stock");
    assert.ok(await b.has("#bc-code"));
    await b.type("#bc-code", "2603210543169");
    await b.eval("document.querySelector('#f-bc').requestSubmit()");
    await b.sleep(350);
    assert.equal(
      await b.eval("return document.querySelector('#wz-name').value"),
      "Sample sealed oats",
    );
    await b.type("#wz-desc", "Oat");
    for (const id of ["c1", "c2"]) await b.check('[data-b="wz.' + id + '"]');
    if (process.env.FRESHSAVE_TEST_HEIC) {
      const bytes = readFileSync(process.env.FRESHSAVE_TEST_HEIC).toString("base64");
      await b.eval(`const input=document.querySelector('#wz-photos'),files=new DataTransfer()
        files.items.add(new File([Uint8Array.from(atob('${bytes}'),c=>c.charCodeAt(0))],'camera.heic',{type:'image/heic'}))
        input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))`);
      for (let i = 0; i < 100 && !(await b.has(".upl .slot img")); i++) await b.sleep(200);
      assert.ok(await b.has(".upl .slot img"), "HEIC preview");
    } else await b.attachTestPhoto("#wz-photos");
    const next = async () => {
      await b.eval("document.querySelector('#f-wz').requestSubmit()");
      await b.sleep(350);
    };
    await next();
    await b.type("#wz-qty", "2");
    await b.type("#wz-orig", "9");
    await b.type("#wz-price", "5");
    await next();
    assert.equal(await b.eval("return document.querySelector('#wz-expiry').value"), "2026-05-28");
    assert.equal(
      await b.eval("return document.querySelector('#f-wz input[type=radio]:checked').value"),
      "best-before",
    );
    assert.ok(!(await b.has("#f-wz input[type=checkbox]")));
    await next();
    assert.match(await b.text("#main"), /Review listing/);
    assert.ok(!(await b.has("#f-wz input[type=checkbox]")));
    await next();
    await b.reload();
    const state = await b.state();
    assert.equal(state.inventory.find((i) => i.id === "sulam-test").qty, 1);
    const published = state.listings.find((l) => l.sourceId === "sulam-test");
    assert.ok(published.photos[0].startsWith("data:image/jpeg"));
    assert.equal(published.total, 2);
    assert.equal(published.barcode,"2603210543169");
    assert.equal(state.inventory.find(i=>i.id==="sulam-test").barcode,"2603210543169");
    console.log(
      "PASS",
      width,
      "eligibility, date autofill, declarations, photo and direct publication after reload",
    );
    await b.hash("#/listings?tab=live");
    const remove = '[data-act=lremove][data-id="' + published.id + '"]';
    await b.click("details:has(" + remove + ") > summary");
    await b.click(remove);
    await b.act("mok");
    await b.reload();
    assert.equal((await b.state()).inventory.find((i) => i.id === "sulam-test").qty, 3);
    console.log("PASS", width, "unsold units returned after withdrawal");
    await b.hash("#/listings?tab=done");
    const deleteListing = '[data-act=deletelisting][data-id="' + published.id + '"]';
    await b.click('details:has(' + deleteListing + ') > summary');
    await b.click(deleteListing);
    await b.act("mok");
    assert.ok(!(await b.state()).listings.some(l=>l.id===published.id));
    assert.equal((await b.state()).inventory.find(i=>i.id==="sulam-test").qty,3);
    console.log("PASS",width,"permanent closed listing deletion preserves returned stock");

    await b.hash("#/profile");
    for (const lang of ["ms", "en"]) {
      await b.type("#language", lang);
      await b.sleep(450);
      await b.ready();
      await b.hash("#/inventory");
      await b.reload();
      assert.equal(await b.eval("return document.documentElement.lang"), lang);
      assert.equal(await b.text("#main h1"), lang === "ms" ? "Makanan saya" : "My food");
      assert.ok((await b.text("#main")).includes("Sample sealed oats"));
      await b.hash("#/profile");
    }
    console.log("PASS", width, "language preference survives reload and preserves product names");
    assert.equal(b.errors.length, 0);
  } finally {
    await b.close();
  }
}
