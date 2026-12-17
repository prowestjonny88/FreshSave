import assert from 'node:assert/strict'
import test from 'node:test'
import { capturePack } from '../src/services/vision.ts'

test('the guide maps to source pixels on landscape and portrait camera feeds', (t) => {
  const draws = []
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({ drawImage: (_video, ...region) => draws.push(region) }),
      toDataURL: (type) => type,
    }),
  }
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'document', original)
    else delete globalThis.document
  })

  const guide = { getBoundingClientRect: () => ({ left: 52, right: 308, top: 150, bottom: 250 }) }
  for (const [width, height, expected] of [
    [640, 400, [64, 100, 512, 200]],
    [640, 800, [64, 300, 512, 200]],
    [960, 400, [224, 100, 512, 200]],
  ]) {
    draws.length = 0
    const video = {
      videoWidth: width,
      videoHeight: height,
      readyState: 2,
      HAVE_CURRENT_DATA: 2,
      getBoundingClientRect: () => ({ left: 20, top: 100, width: 320, height: 200 }),
    }
    assert.deepEqual(capturePack(video, guide), { photo: 'image/jpeg', dateImage: 'image/png' })
    assert.deepEqual(draws[0].slice(0, 4), [0, 0, width, height])
    assert.deepEqual(draws[1].slice(0, 4), expected)
  }
})
