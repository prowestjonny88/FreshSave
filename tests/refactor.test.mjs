import assert from 'node:assert/strict'
import test from 'node:test'
import { core } from './harness.mjs'
import { createDemoServices } from '../src/services/demo.ts'
import { collectionDeadline, sellerResponseDeadline, storeDay, storeTime } from '../src/domain/time.ts'

test('pickup deadlines end inside Malaysian shop hours and preserve the 24-hour cap', () => {
  const window = { until: '2026-05-22', from: '09:00', to: '17:00' }
  const accepted = storeTime('2026-05-18', '19:00')
  assert.equal(collectionDeadline(window, accepted), storeTime('2026-05-19', '17:00'))
  assert.equal(collectionDeadline(window, storeTime('2026-05-18', '15:00')), storeTime('2026-05-19', '15:00'))
  assert.equal(collectionDeadline({ ...window, until: '2026-05-18' }, accepted), null)
  assert.equal(storeDay(Date.parse('2026-05-18T16:15:00Z')), '2026-05-19')
})

test('seller response time pauses outside pickup hours and leaves time for collection', () => {
  const window = { until: '2026-05-20', from: '10:00', to: '21:00' }
  const response = (day, time, terms = window) => sellerResponseDeadline(terms, storeTime(day, time))
  assert.equal(response('2026-05-18', '14:00'), storeTime('2026-05-18', '16:00'))
  assert.equal(response('2026-05-18', '20:30'), storeTime('2026-05-19', '11:30'))
  assert.equal(response('2026-05-18', '23:00'), storeTime('2026-05-19', '12:00'))
  assert.equal(response('2026-05-20', '20:15'), storeTime('2026-05-20', '20:30'))
  assert.equal(response('2026-05-20', '20:31'), null)
  assert.equal(
    response('2026-05-17', '23:00', { ...window, to: '10:45' }),
    storeTime('2026-05-20', '10:15'),
  )
})

test('direct listings require a product photo and a valid pickup date', async () => {
  core.resetAll()
  core.S.session = 'u2'
  const service = createDemoServices()
  const expiry = core.getB('b7').expiry
  const draft = {
    name: 'Photo test listing', cat: 'pantry', expiry, expiryType: 'best-before',
    qty: 1, orig: 8, price: 4, pack: 'sealed', c1: true, c2: true, c3: true,
    desc: 'Sealed test pack for pickup.', instr: 'Collect at the counter.',
    pickupUntil: expiry, pickFrom: '10:00', pickTo: '21:00', photos: [], setAside: true,
  }
  const missingPhoto = await service.run('offerBatch', draft)
  assert.equal(missingPhoto.error.field, 'photos')
  const unsafeDate = await service.run('offerBatch', { ...draft, expiryType: 'use-by' })
  assert.equal(unsafeDate.error.field, 'pickupUntil')
  const result = await service.run('offerBatch', { ...draft, photos: ['/test-image.jpg'] })
  assert.equal(result.ok, true)
  assert.equal(core.getL(result.value).status, 'active')
  assert.equal(core.checkInvariants().length, 0)
})

test('expired stock is withdrawn and eliminated from batch offer capacity', async () => {
  core.resetAll()
  core.S.session = 'u2'
  const service = createDemoServices(), batch = core.getB('b5'), listing = core.getL('m4')
  const initialCapacity = core.batchListable(batch)
  assert.equal((await service.run('closeListing', { id: listing.id })).ok, true)
  assert.equal(listing.status, 'closed')
  assert.equal(listing.removedQty, 5)
  assert.equal(core.batchListable(batch), initialCapacity)
  assert.equal((await service.run('closeListing', { id: listing.id })).ok, true)
  assert.equal(listing.removedQty, 5)
})

test('linked stock returns exactly once after withdrawing a live listing', async () => {
  core.resetAll()
  core.S.session = 'u2'
  const service = createDemoServices()
  const product = {
    name: 'Sealed test oats', cat: 'pantry', expiry: core.getB('b7').expiry, expiryType: 'best-before',
  }
  core.S.inventory.push({
    ...product, owner: 'u2', id: 'test-oats', qty: 3, initial: 3, log: [], status: 'active',
  })
  const qty = async () => (await service.read({page: 'inventory'})).inventory.find(i => i.id === 'test-oats').qty
  const result = await service.run('offerBatch', {
    ...product, sourceId: 'test-oats', publishNow: true, qty: 2, orig: 8, price: 4, pack: 'sealed', c1: true, c2: true,
    desc: 'Sealed test pack for pickup.', instr: 'Collect at the counter.',
    pickupUntil: product.expiry, pickFrom: '10:00', pickTo: '21:00', photos: ['data:image/jpeg;base64,/9j/2Q=='],
  })
  assert.ok(result.ok, result.error?.message)
  assert.equal(await qty(), 1)
  const listing = core.S.listings.find(l => l.sourceId === 'test-oats')
  assert.equal(listing.status, 'active')
  for (let i = 0; i < 2; i++) {
    assert.ok((await service.run('closeListing', {id: listing.id, cancelOpen: true})).ok)
    assert.equal(await qty(), 3)
  }
})

test('language preference persists across demo service reloads', async () => {
  core.resetAll()
  core.S.session = 'u2'
  for (const language of ['ms', 'en']) {
    assert.ok((await createDemoServices().run('preferences', {language})).ok)
    assert.equal(JSON.parse(localStorage.getItem('freshsave-app-v2')).users.find(u => u.id === 'u2').prefs.language, language)
    assert.equal((await createDemoServices().read({page: 'profile'})).session.user.prefs.language, language)
  }
})
