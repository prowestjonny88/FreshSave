import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { BASE_URL, launch } from './cdp.mjs'

const apiUrl = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:55421'
const apiKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
assert.ok(apiKey, 'Set VITE_SUPABASE_PUBLISHABLE_KEY from the local Supabase CLI.')
const password = 'demo1234'
const buyerEmail = 'buyer@freshsave.test', sellerEmail = 'retailer@freshsave.test'
const secondEmail = 'second-buyer@freshsave.test'

async function api(email) {
  const client = createClient(apiUrl, apiKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error } = await client.auth.signInWithPassword({ email, password })
  assert.equal(error, null, error?.message)
  return client
}
function call(client, action, input) {
  return client.rpc('freshsave_command', { action, input })
}
async function read(client, id) {
  const { data, error } = await client.rpc('freshsave_view', { page: 'reservation', options: { id } })
  assert.equal(error, null, error?.message)
  return data.reservations[0]
}
async function until(b, text, timeout = 12_000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if ((await b.text('#main'))?.includes(text)) return
    await b.sleep(200)
  }
  const error = await b.text('#modal [role=alert]') || await b.text('main [role=alert]')
  throw new Error(`Did not find “${text}” in ${await b.eval('return location.hash')}. ${error || ''}`)
}
async function signIn(b, email, destination) {
  await b.goto(new URL('#/login', BASE_URL).href)
  await b.type('#a-email', email)
  await b.type('#a-pw', password)
  await b.eval("document.querySelector('#f-login').requestSubmit()")
  await until(b, destination)
}
async function waitForControl(b, selector) {
  const start = Date.now()
  while (Date.now() - start < 12_000) {
    if (await b.has(selector)) return
    await b.sleep(150)
  }
  throw new Error(`${selector} unavailable at ${await b.eval('return location.hash')}`)
}

const buyerApi = await api(buyerEmail), sellerApi = await api(sellerEmail), secondApi = await api(secondEmail)
const singleUnit = '03000000-0000-4000-8000-000000000001'
const tries = [
  { client: buyerApi, input: { id: singleUnit, qty: 1, requestId: crypto.randomUUID() } },
  { client: secondApi, input: { id: singleUnit, qty: 1, requestId: crypto.randomUUID() } },
]
const outcomes = await Promise.all(tries.map(tryIt => call(tryIt.client, 'reserveListing', tryIt.input)))
assert.equal(outcomes.filter(result => !result.error).length, 1, JSON.stringify(outcomes.map(x => x.error?.message)))
const winner = outcomes.findIndex(result => !result.error), won = outcomes[winner].data
const winnerClient = tries[winner].client, loserClient = tries[1 - winner].client
try {
  assert.equal(outcomes[1 - winner].error.code, 'FS004')
  assert.equal((await call(winnerClient, 'reserveListing', tries[winner].input)).data, won)
  assert.equal(await read(loserClient, won), undefined, 'An unrelated account must not read the reservation.')
  assert.equal((await call(loserClient, 'cancelReservation', { id: won })).error.code, 'FS002')
} finally {
  for (let i = 0; i < 2; i++) assert.equal((await call(winnerClient, 'cancelReservation', { id: won })).error, null)
}
const cancelled = await read(winnerClient, won)
assert.equal(cancelled.events.filter(event => event.type === 'cancelled').length, 1)
console.log('PASS one last-unit winner, request replay, unrelated-account denial, and duplicate cancel')

const width = Number(process.env.E2E_WIDTH) || 1440
const trackedName = "Barcode fixture milk " + width + " " + Date.now()
const viewport = { width, height: width < 700 ? 844 : 900, realClock: true }
const seller = await launch(viewport), buyer = await launch(viewport)
let published
try {
  await signIn(seller, sellerEmail, 'Find food')
  await signIn(buyer, buyerEmail, 'Find food')
  await seller.hash('#/sell?pickup=1')
  await waitForControl(seller, '#seller-whatsapp')
  await seller.type('#seller-whatsapp', '012 345 6789')
  await seller.eval("document.querySelector('#seller-pickup').requestSubmit()")
  await waitForControl(seller, '#main[data-page="listings"]')
  assert.equal((await sellerApi.rpc('freshsave_pickup_whatsapp')).data, '60123456789')
  await buyer.hash('#/barcode')
  await buyer.type('#bc-code', '9556041610018')
  await buyer.eval("document.querySelector('#f-bc').requestSubmit()")
  await until(buyer, 'Dutch Lady Full Cream Milk 1L')
  await buyer.click('[data-act=bcuse]')
  await waitForControl(buyer, '#res-expiry')
  assert.equal(await buyer.eval("return document.querySelector('#res-expiry').value"), '')
  const expectedDate = await buyer.eval("return new Date(Date.now() + 10 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })")
  await buyer.type('#res-name', trackedName)
  await buyer.type('[data-b="res.expiryType"]', 'use-by')
  await buyer.type('#res-expiry', expectedDate)
  assert.ok(!(await buyer.has('[data-b="res.ok"], #res-date')))
  await buyer.eval("document.querySelector('#f-res').requestSubmit()")
  await until(buyer, trackedName)
  const tracked = await buyerApi.from('inventory').select('expiry,date_type,details').eq('details->>name', trackedName).single()
  assert.equal(tracked.error, null, tracked.error?.message)
  assert.equal(tracked.data.expiry, expectedDate)
  assert.equal(tracked.data.date_type, 'use-by')
  assert.equal(tracked.data.details.barcode, '9556041610018')
  console.log('PASS shared barcode lookup and manual printed-date confirmation')

  await seller.hash('#/sell?entry=manual')
  await waitForControl(seller, '#wz-name')
  await seller.type('#wz-name', 'Test Sealed Crackers')
  await seller.type('#wz-cat', 'pantry')
  await seller.type('#wz-desc', 'Sealed test crackers for pickup.')

  for (const declaration of ['c1', 'c2']) await seller.check('[data-b="wz.' + declaration + '"]')
  const nextStep = () => seller.eval("document.querySelector('#f-wz').requestSubmit()")
  await nextStep()
  await until(seller, 'Add at least one product photo.')
  await seller.attachTestPhoto('#wz-photos')
  await nextStep()
  await waitForControl(seller, '#wz-qty')
  await seller.type('#wz-qty', '2')
  await seller.type('#wz-orig', '8')
  await seller.type('#wz-price', '4')
  await nextStep()
  await waitForControl(seller, '#wz-expiry')
  await seller.check('[data-b="wz.expiryType"][value="best-before"]')
  await seller.type('#wz-expiry', expectedDate)

  await seller.click('#f-wz details summary')
  await seller.type('#wz-pickFrom', '00:00')
  await seller.type('#wz-pickTo', '23:59')
  await nextStep()
  await until(seller,'Review listing')

  await nextStep()
  await waitForControl(seller, '#main[data-page="listings"]')
  await until(seller, 'Test Sealed Crackers')
  const listing = await sellerApi.from('listings').select('id,status').eq('product_name','Test Sealed Crackers').eq('status','active').single()
  assert.equal(listing.error, null, listing.error?.message)
  published = listing.data.id

  await seller.hash('#/dashboard')
  await until(seller, 'Needs you today')
  assert.doesNotMatch(await seller.text('#main'), /request to accept or decline/)

  await buyer.hash('#/item/' + published)
  await until(buyer, 'Test Sealed Crackers')
  await buyer.click('[data-act=reserve]')
  await waitForControl(buyer,'[data-act=mok]');await buyer.click('[data-act=mok]')
  await until(buyer, 'Waiting for the seller')
  const id = (await buyer.eval('return location.hash')).split('/').pop()
  assert.ok(!(await buyer.has('.pickup-whatsapp')))
  assert.equal((await read(buyerApi, id)).pin, undefined)
  assert.equal(await seller.eval('return document.visibilityState'), 'visible')
  await until(seller, '1 request to accept or decline', 38_000)
  assert.equal(await seller.eval('return location.hash'), '#/dashboard')
  console.log('PASS the seller’s Today page updates after a buyer reserves in another browser')
  await seller.hash('#/reservation/' + id)
  await until(seller, 'Waiting for the seller')
  await seller.click('[data-act=raccept]')
  await waitForControl(seller,'[data-act=mok]');await seller.click('[data-act=mok]')
  await until(seller, 'Ready for pickup')
  await buyer.reload()
  await until(buyer, 'Ready for pickup')
  const code = await buyer.text('.code')
  assert.match(code, /^\d{4}$/)
  const chat = new URL(await buyer.eval("return document.querySelector('.pickup-whatsapp').href"))
  const confirmDetails = await read(buyerApi, id)
  assert.equal(chat.pathname, '/60123456789')
  assert.ok(chat.searchParams.get('text').includes(confirmDetails.ref))
  assert.ok(!chat.searchParams.get('text').includes(code))
  assert.equal((await secondApi.rpc('freshsave_pickup_whatsapp', {reservation_id: id})).data, null)
  assert.equal((await read(sellerApi, id)).pin, undefined)
  const before = await read(buyerApi, id)
  await seller.hash('#/sell/' + published)
  await until(seller, 'Product information')
  await seller.eval("document.querySelector('#f-wz').requestSubmit()")
  await seller.type('#wz-price', '5')
  for (let n = 0; n < 3; n++) {
    await seller.eval("document.querySelector('#f-wz').requestSubmit()")
    await seller.sleep(350)
  }
  await waitForControl(seller, '#main[data-page="listings"]')
  assert.deepEqual((await read(buyerApi, id)).terms, before.terms)
  await seller.hash('#/reservation/' + id)
  await until(seller, 'Ready for pickup')
  await seller.click('[data-act=rhandover]')
  await waitForControl(seller, '#ho-code')
  await seller.type('#ho-code', code)
  await seller.check('#ho-item')
  await seller.check('#ho-pay')
  await seller.eval("document.querySelector('#f-handover').requestSubmit()")
  await until(seller, 'Handover recorded')
  await buyer.reload()
  await until(buyer, 'Handover recorded')
  assert.ok(!(await buyer.has('.pickup-whatsapp')))
  const after = await read(buyerApi, id)
  assert.equal(after.status, 'completed')
  assert.equal(after.handover.method, 'code')
  assert.equal(after.terms.price, 4)
  await buyer.click('[data-act=addfrom]')
  await buyer.eval("document.querySelector('#f-man').requestSubmit()")
  await waitForControl(buyer, '#main[data-page="inventory"] tbody tr.hl')
  const itemId = new URLSearchParams((await buyer.eval('return location.hash')).split('?')[1]).get('item')
  assert.ok(itemId)
  await buyer.hash('#/reservation/' + id)
  await until(buyer, 'View in My food')
  const {data: saved, error: savedError} = await buyerApi.from('inventory').select('id,quantity').eq('details->>reservationId', id).single()
  assert.equal(savedError, null)
  assert.deepEqual(saved, {id: itemId, quantity: 1})
  const payload = { input: { reservationId: id } }
  const replay = await buyerApi.rpc('freshsave_save_collected_food', payload)
  assert.equal(replay.data, itemId)
  assert.equal((await secondApi.rpc('freshsave_save_collected_food', payload)).error.code, 'FS002')
  console.log('PASS the collected item is linked to its reservation, replay is idempotent, and unrelated buyers are denied')
  await buyer.hash('#/inventory?item=' + itemId)
  await waitForControl(buyer, '[data-act=invdone][data-s="consumed"]')
  await buyer.click('[data-act=invdone][data-s="consumed"]')
  await buyer.hash('#/inventory?st=history')
  await waitForControl(buyer, '[data-act=deletefood][data-id="'+itemId+'"]')
  await buyer.click('[data-act=deletefood][data-id="'+itemId+'"]')
  await buyer.click('[data-act=mok]')
  await buyer.sleep(300)
  assert.equal((await buyerApi.from('inventory').select('id').eq('id',itemId)).data.length,0)
  await sellerApi.rpc('freshsave_seller_command',{action:'closeListing',input:{id:published}})
  await seller.hash('#/listings?tab=done')
  const listingDelete='[data-act=deletelisting][data-id="'+published+'"]'
  await waitForControl(seller, 'details:has('+listingDelete+') > summary')
  await seller.click('details:has('+listingDelete+') > summary')
  await seller.click(listingDelete)
  await seller.click('[data-act=mok]')
  await seller.sleep(400)
  assert.equal((await sellerApi.from('listings').select('id').eq('id',published)).data.length,0)
  await buyer.hash('#/reservation/'+id)
  await until(buyer,'Handover recorded')
  assert.deepEqual((await read(buyerApi,id)).terms,after.terms)
  published=undefined
  console.log('PASS permanent food and listing deletion through the UI, buyer reservation retained')
  await buyer.hash('#/notifications')
  await waitForControl(buyer, '.nlist li')
  await buyer.click('[data-act=readall]')
  await waitForControl(buyer, '#main [data-act=clearread]')
  assert.equal(await buyer.text('#main [data-act=clearread]'), 'Clear read notifications')
  assert.ok(!(await buyer.has('#main [data-act=readall]')))
  await buyer.click('[data-act=clearread]')
  await until(buyer, 'Nothing in this view')
  await buyer.reload()
  await until(buyer, 'Nothing in this view')
  assert.ok(!(await buyer.has('.nlist li, #main [data-act=readall], #main [data-act=clearread]')))
  console.log('PASS cleared shared notifications stay dismissed after reload')
  assert.deepEqual(seller.errors, [])
  assert.deepEqual(buyer.errors, [])
  console.log('PASS independent browsers publish, reserve, accept, preserve booked terms, and complete pickup')
} finally {
  await Promise.all([seller.close(), buyer.close()])
  if (published) await sellerApi.rpc('freshsave_seller_command', { action: 'closeListing', input: { id: published, cancelOpen: true } })
}
