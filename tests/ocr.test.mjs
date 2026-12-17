// OCR expiry-date parser tests (Module A). Run: node --test tests/
import test from 'node:test'
import assert from 'node:assert/strict'
import { findDates, parseOcrDate } from '../src/domain/ocr-date.ts'

test('labelled expiry dates are found with their type', () => {
  assert.deepEqual(
    [parseOcrDate('MFG 01/06/2026\nEXP 12/01/2027').date, parseOcrDate('MFG 01/06/2026\nEXP 12/01/2027').type],
    ['2027-01-12', 'use-by'],
  )
  const bb = parseOcrDate('BEST BEFORE\n15 MAR 2027')
  assert.equal(bb.date, '2027-03-15')
  assert.equal(bb.type, 'best-before')
  assert.equal(bb.detection, 'success')
  assert.equal(parseOcrDate('Baik Sebelum: 03.02.27').type, 'best-before')
  assert.equal(parseOcrDate('Tarikh Luput 2027-04-30').date, '2027-04-30')
})

test('common printed formats parse day-first', () => {
  assert.deepEqual(findDates('12.01.27'), ['2027-01-12'])
  assert.deepEqual(findDates('05JAN2027'), ['2027-01-05'])
  assert.deepEqual(findDates('31 DIS 2026'), ['2026-12-31'])
  assert.deepEqual(findDates('JUN 2027'), [])
  assert.deepEqual(findDates('31/02/2027'), [])
})

test('unlabelled dates are uncertain and pick the latest; no date fails', () => {
  const r = parseOcrDate('01/06/2026 12/01/2027 L2345')
  assert.equal(r.detection, 'uncertain')
  assert.equal(r.date, '2027-01-12')
  assert.equal(r.type, null)
  assert.equal(parseOcrDate('NET WT 500g').detection, 'failed')
})

test('OCR letter O misread as zero is tolerated', () => {
  assert.equal(parseOcrDate('EXP 1O/O3/2027').date, '2027-03-10')
})

test('expiry and manufacturing dates stay attached to their own labels', () => {
  assert.equal(parseOcrDate('EXP 12/01/2027\nMFG 01/06/2026').date, '2027-01-12')
  assert.equal(parseOcrDate('EXP 12/01/2027 MFG 01/06/2026').date, '2027-01-12')
  assert.equal(parseOcrDate('EXP\nMFG 01/06/2026').detection, 'failed')
  assert.equal(parseOcrDate('MFG\n01/06/2026').detection, 'failed')
})

test('partial or conflicting expiry dates are left for manual entry', () => {
  assert.equal(parseOcrDate('BEST BEFORE JUN 2027').date, '')
  assert.equal(parseOcrDate('EXP 31/02/2027\n01/06/2026').date, '')
  const ambiguous = parseOcrDate('EXP 12/01/2027\nBB 01/06/2027')
  assert.equal(ambiguous.detection, 'uncertain')
  assert.equal(ambiguous.date, '')
})

test('a best-before instruction can sit between the label and the date', () => {
  const result = parseOcrDate('BEST BEFORE / BAIK SEBELUM\nAs shown on the pack (YYYY.MM.DD)\n31   12  2027\nNET WT. 20 G')
  assert.equal(result.date, '2027-12-31')
  assert.equal(result.type, 'best-before')
  assert.equal(result.detection, 'success')
  assert.equal(parseOcrDate('BEST BEFORE\nSee pack (DD.MM.YYYY)\nMFG 07 09 26').date, '')
  assert.equal(parseOcrDate('MFG\nSee date on the pack\n07 09 26').date, '')
  assert.equal(parseOcrDate('BEST BEFORE\nSee date packed on the label\n07 09 26').date, '')
})

test('a joined day and month is a suggestion, with no inferred date type', () => {
  const result = parseOcrDate('BEST BEFORE\n3112 2027')
  assert.equal(result.date, '2027-12-31')
  assert.equal(result.type, null)
  assert.equal(result.detection, 'uncertain')
  assert.equal(parseOcrDate('MFG 3112 2027').date, '')
  assert.equal(parseOcrDate('LOT 3112 2027').date, '')
  assert.equal(parseOcrDate('3112 2027\n3011 2027').date, '')
})

test('the printed date formats from the carton and bread tag parse as transcribed', () => {
  const carton = parseOcrDate('K88T\nEXP 05 09 31\nMFG 07 09 26')
  assert.equal(carton.date, '2031-09-05')
  const bread = parseOcrDate('23DEC26')
  assert.equal(bread.date, '2026-12-23')
  assert.equal(bread.type, null)
})

test('a labelled expiry month stays separate from the manufacturing month and batch code', () => {
  const result = parseOcrDate('MFG 03/25\nEXP 03/27\n5069TK23')
  assert.equal(result.month, '2027-03')
  assert.equal(result.date, '')
  assert.equal(result.type, null)
  assert.equal(result.detection, 'uncertain')
  assert.equal(parseOcrDate('MFG 03/25\nEXP 03/27 a\n5069TK23').month, '2027-03')
  assert.equal(parseOcrDate('BEST BEFORE\nJUN 2027').month, '2027-06')
  assert.equal(parseOcrDate('MFG 03/25').month, undefined)
  assert.equal(parseOcrDate('EXP 03/04').month, undefined)
  assert.equal(parseOcrDate('EXP 13/27').month, undefined)
  assert.equal(parseOcrDate('EXP 31/02/2027').month, undefined)
  assert.equal(parseOcrDate('EXP 03/27 12').month, undefined)
  assert.equal(parseOcrDate('EXP 03/27\nEXP 04/27').month, undefined)
})
