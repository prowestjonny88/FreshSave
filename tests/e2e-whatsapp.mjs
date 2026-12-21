import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { session } from "./e2e-lib.mjs";

const screenshots = process.env.WHATSAPP_SCREENSHOTS;
if (screenshots) mkdirSync(screenshots, { recursive: true });

for (const width of [320, 360, 390, 430, 1440]) {
  const b = await session({ width, height: width < 700 ? 760 : 900 });
  const contact = ".pickup-whatsapp";
  const phone = "#seller-whatsapp";
  const takeScreenshot = async (name) => {
    if (screenshots) await b.shot(join(screenshots, width + "-" + name + ".png"));
  };
  const savePickup = async () => {
    await b.eval("document.querySelector('#seller-pickup').requestSubmit()");
    await b.sleep(350);
  };
  const signInAs = async (email) => {
    await b.logout();
    await b.loginKeep(email);
  };
  const checkLayout = async () => {
    assert.equal(await b.overflow(), 0);
    assert.ok(await b.eval(`
      const link = document.querySelector('.pickup-whatsapp');
      const bounds = link.getBoundingClientRect();
      return bounds.height >= 44 && bounds.left >= 0 && bounds.right <= innerWidth + 1
        && link.scrollWidth <= link.clientWidth + 1;
    `), "the contact action fits within its card and has a phone-friendly touch target");
  };

  try {
    if (width < 700)
      await b.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await b.login("pakdin@freshsave.my");
    await b.hash("#/sell?pickup=1");
    assert.ok(await b.has(phone + '[type="tel"]:not([required])'));
    assert.ok(!(await b.has(".pickup-whatsapp-test")));
    await savePickup();
    assert.match(await b.eval("return location.hash"), /^#\/listings/);
    await b.hash("#/sell?pickup=1");
    await b.type(phone, "012ABC");
    await savePickup();
    assert.match(await b.text("#seller-whatsapp-error"), /valid WhatsApp number/);
    assert.equal(await b.eval("return document.activeElement.id"), "seller-whatsapp");
    assert.ok(!(await b.has(".pickup-whatsapp-test")));
    await b.type(phone, "012 345 6789");
    assert.equal(
      await b.eval("return document.querySelector('.pickup-whatsapp-test').href"),
      "https://wa.me/60123456789",
    );
    await b.eval("document.querySelector('#seller-whatsapp').scrollIntoView({block:'center'})");
    await b.sleep(200);
    assert.equal(await b.overflow(), 0);
    await takeScreenshot("seller-setup");
    await savePickup();
    await b.hash("#/sell?pickup=1");
    assert.equal(await b.eval("return document.querySelector('#seller-whatsapp').value"), "+60123456789");

    await signInAs("aisyah@freshsave.my");
    await b.hash("#/item/l6");
    assert.ok(!(await b.has('a[href*="wa.me"]')));
    await b.act("reserve");
    await b.act("mok");
    const reservationPath = await b.eval("return location.hash");
    const id = reservationPath.split("/").pop();
    const booking = (await b.state()).reservations.find((r) => r.id === id);
    assert.equal(booking.status, "pending");
    assert.ok(!(await b.has(contact)));

    await signInAs("pakdin@freshsave.my");
    await b.hash(reservationPath);
    await b.act("raccept");
    await b.act("mok");
    assert.ok(!(await b.has(contact)));

    await signInAs("aisyah@freshsave.my");
    for (const [language, label, opening] of [
      ["en", "Message seller on WhatsApp", "Hi!"],
      ["ms", "Mesej penjual di WhatsApp", "Hai!"],
    ]) {
      await b.hash("#/profile");
      await b.type("#language", language);
      await b.sleep(400);
      await b.hash(reservationPath);
      assert.equal(await b.eval("return document.documentElement.lang"), language);
      assert.equal(await b.text(contact), label);
      const href = await b.eval("return document.querySelector('.pickup-whatsapp').href");
      const url = new URL(href);
      assert.equal(url.origin, "https://wa.me");
      assert.equal(url.pathname, "/60123456789");
      const message = url.searchParams.get("text");
      assert.ok(message.startsWith(opening));
      assert.ok(message.includes(booking.ref));
      assert.ok(!message.includes(booking.pin), "message never contains the pickup code");
      await checkLayout();
      await b.eval("document.querySelector('.pickup-whatsapp').scrollIntoView({block:'center',behavior:'instant'})");
      await b.sleep(160);
      await takeScreenshot("buyer-" + language);
      if (width < 700) {
        const point = await b.eval(`
          const link = document.querySelector('.pickup-whatsapp');
          link.addEventListener('click', event => {
            event.preventDefault();
            window.testWhatsAppTap = event.isTrusted ? link.href : 'untrusted';
          }, {once:true});
          const r = link.getBoundingClientRect();
          return {x:r.x+r.width/2,y:r.y+r.height/2};
        `);
        await b.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        await b.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await b.sleep(150);
        assert.equal(await b.eval("return window.testWhatsAppTap"), href);
      }
    }
    await signInAs("pakdin@freshsave.my");
    await b.hash("#/sell?pickup=1");
    await b.type(phone, "");
    await savePickup();
    await signInAs("aisyah@freshsave.my");
    await b.hash(reservationPath);
    assert.ok(!(await b.has(contact)), "removal takes effect for an existing confirmed pickup");
    assert.equal(b.errors.length, 0);
    console.log("PASS", width, "optional setup, validation, confirmed buyer access, bilingual link, layout and number removal");
  } finally {
    await b.close();
  }
}
