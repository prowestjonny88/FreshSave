import assert from "node:assert/strict";
import { session } from "./e2e-lib.mjs";

for (const width of [320,390,1440]) {
  const b = await session({width,height:844});
  try {
    await b.login("aisyah@freshsave.my");
    await b.hash("#/sell?pickup=1");
    assert.ok(!(await b.has(".leaflet-container,input[type=search]")));
    assert.doesNotMatch(await b.text("#main"),/Use map centre|Find a place/);
    await b.eval(`const native=window.fetch;window.lookupCount=0;window.geocodingFails=true;
      window.fetch=(url,...rest)=>{
        if(!String(url).startsWith('https://api.geoapify.com/'))return native(url,...rest);
        window.lookupCount++;
        return Promise.resolve(Response.json({results:window.geocodingFails?[]:[{lat:3.13,lon:101.66,rank:{confidence:0.9},result_type:'building'}]}))
      }`);
    await b.type("#seller-name","Test shop");
    await b.type("#seller-address","Bangsar Station, Kuala Lumpur");
    const submit=()=>b.eval("document.querySelector('#seller-pickup').requestSubmit()");
    await submit();
    await b.sleep(500);
    assert.match(await b.text("#main"),/couldn’t find this address/i);
    assert.equal(await b.eval("return document.querySelector('#seller-pickup button[type=submit]').disabled"),false);
    await b.eval("window.geocodingFails=false");
    await submit();
    await b.sleep(500);
    const saved=(await b.state()).sellers[(await b.state()).users.find(u=>u.id==='u1').sellerId];
    assert.deepEqual(saved.pin,[3.13,101.66]);
    assert.equal(saved.area,"Bangsar Station, Kuala Lumpur");
    assert.equal(await b.eval("return window.lookupCount"),2);
    await b.reload();
    await b.hash("#/sell?pickup=1");
    assert.equal(await b.eval("return document.querySelector('#seller-address').value"),"Bangsar Station, Kuala Lumpur");
    assert.equal(await b.overflow(),0);
    console.log("PASS",width,"address-only pickup, no-result retry, geocoded pin saved and restored");
  } finally {await b.close()}
}
