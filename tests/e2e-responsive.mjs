import { session, ok, eq, done } from './e2e-lib.mjs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const shots = mkdtempSync(join(tmpdir(), 'freshsave-shots-'))
const PAGES = {
  individual: ['#/market', '#/dashboard', '#/inventory', '#/inventory?st=history', '#/scan', '#/barcode', '#/reservations?tab=confirmed', '#/reservations?tab=completed', '#/reservation/r6', '#/reservation/r5', '#/item/l1', '#/seller/jaya', '#/notifications', '#/impact', '#/profile', '#/about', '#/market?x'],
  retailer: ['#/dashboard', '#/batches', '#/batch/b6', '#/batch/b7', '#/batch/b7/list', '#/listings', '#/listings?tab=done', '#/listings?tab=awaiting', '#/sell', '#/basket', '#/basket/l6', '#/reservations', '#/reservations?view=buyer', '#/reservation/r2', '#/reservation/r3', '#/scan', '#/barcode', '#/notifications', '#/impact', '#/profile', '#/about', '#/item/l6'],
}
const a11y = `
const out = []
const name = (e) => (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.innerText || e.textContent || e.getAttribute('title') || e.value || '').trim()
document.querySelectorAll('#main button, #main a[href], #hdr button, #hdr a[href], #bnav a').forEach((e) => { if (!name(e) && !e.querySelector('img[alt]:not([alt=""])')) out.push('unnamed control: ' + e.outerHTML.slice(0, 90)) })
document.querySelectorAll('#main input:not([type=hidden]), #main select, #main textarea').forEach((e) => { const has = e.getAttribute('aria-label') || (e.id && document.querySelector('label[for="' + e.id + '"]')) || e.closest('label'); if (!has) out.push('unlabelled field: ' + e.outerHTML.slice(0, 90)) })
document.querySelectorAll('#main img').forEach((e) => { if (!e.hasAttribute('alt')) out.push('img without alt: ' + e.src.slice(-40)) })
const ids = {}; document.querySelectorAll('[id]').forEach((e) => { ids[e.id] = (ids[e.id] || 0) + 1 }); Object.entries(ids).forEach(([k, v]) => { if (v > 1) out.push('duplicate id: ' + k) })
if (document.querySelectorAll('h1').length !== 1 && !location.hash.startsWith('#/market') && !location.hash.startsWith('#/item') && !location.hash.startsWith('#/dashboard')) out.push('h1 count ' + document.querySelectorAll('h1').length)
return out`
let issues = []
for (const role of ['individual', 'retailer']) {
  for (const w of [1440, 1024, 768, 430, 390, 320]) {
    const b = await session({ width: w, height: w === 320 ? 740 : w === 390 ? 844 : 900 })
    await b.login(role === 'individual' ? 'aisyah@freshsave.my' : 'pakdin@freshsave.my')
    if (w === 1440 || w === 390) {
      const selector = w === 1440 ? '#nav' : '#bnav'
      await b.hash('#/reservations?tab=confirmed')
      const labels = ['Today', 'My food', 'Find food', 'Reservations']
      eq(await b.eval(`return [...document.querySelectorAll('${selector} > a > span')].map(label => label.textContent)`), labels, `${role} @${w}px: navigation uses four destination labels`)
      eq(await b.eval(`return [...document.querySelectorAll('${selector} [aria-current="page"]')].map(link => link.getAttribute('href'))`), ['#/reservations'], `${role} @${w}px: Reservations is the only current destination`)
    }
    const bad = []
    for (const p of PAGES[role]) {
      await b.hash(p); await b.sleep(150)
      const defects = await b.eval(`
        const page = document.querySelector('#main')?.dataset.page
        const problems = []
        if (!!document.querySelector('#cta') !== (page === 'dashboard')) problems.push('unexpected header shortcut')
        for (const target of page === 'inventory' ? ['scan', 'sell'] : page === 'listings' ? ['sell'] : []) {
          const links = [...document.querySelectorAll('a[href="#/' + target + '"]')].filter(el => el.getClientRects().length)
          if (links.length !== 1) problems.push(target + ' links: ' + links.length)
        }
        for (const strip of document.querySelectorAll('.tabs, .cats, .mnav')) {
          if (strip.clientHeight && strip.scrollHeight > strip.clientHeight + 1)
            problems.push(strip.className + ' has vertical overflow')
        }
        return problems
      `)
      defects.forEach(issue => bad.push(p + ' ' + issue))
      const o = await b.overflow(); if (o > 1) bad.push(`${p} overflows by ${o}px`)
      if (w === 1440) { const f = await b.eval(a11y); f.forEach((x) => issues.push(`${role} ${p}: ${x}`)) }
      if ([390, 768].includes(w) && ['#/market', '#/dashboard', '#/inventory', '#/listings', '#/reservations?tab=confirmed', '#/reservations', '#/batches', '#/item/l1', '#/reservation/r6', '#/batch/b7/list', '#/basket', '#/sell'].includes(p)) await b.shot(join(shots, `${role}_${w}_${p.replace(/[^a-z0-9]+/gi, '_')}.png`))
    }
    const nav = await b.eval(`const n=document.querySelector('#bnav'); return getComputedStyle(n).display`)
    ok(bad.length === 0, `${role} @${w}px: no page overflow, vertical tab overflow or duplicate shortcuts on ${PAGES[role].length} pages` + (bad.length ? ' – ' + bad.join('; ') : ''))
    eq(nav, w <= 1024 ? 'flex' : 'none', `${role} @${w}px: bottom nav ${w <= 1024 ? 'shown' : 'hidden'}`)
    if (w === 320) {
      ok(await b.eval(`const rect = document.querySelector('button[aria-label="Account menu"]').getBoundingClientRect(); return innerWidth === 320 && rect.right <= 320 && rect.left >= 0`), `${role} @320px: account menu is wholly inside the viewport`)
      if (role === 'retailer') {
        await b.hash('#/sell?entry=manual')
        if (await b.has('#seller-pickup')) {
          for(let i=0;i<40 && !(await b.has('.leaflet-container'));i++) await b.sleep(100)
          await b.click('#seller-pickup .leaflet-container + button')
          await b.eval("document.querySelector('#seller-pickup').requestSubmit()")
          await b.sleep(400)
        }
        await b.attachTestPhoto('#wz-photos')
        ok(await b.eval(`
          const control = document.querySelector('.upl .slot button');
          const rect = control.getBoundingClientRect();
          return rect.width >= 44 && rect.height >= 44 && rect.right <= innerWidth;
        `), 'photo removal has a 44 px target at phone width')
        await b.hash('#/listings?tab=live')
        ok(await b.eval(`const rows = [...document.querySelectorAll('.work-table tbody tr')]; return rows.length > 0 && rows.every(row => { const units = row.querySelector('.units'); const cell = units.closest('td'); return units.getBoundingClientRect().right <= cell.getBoundingClientRect().right + 1 && units.scrollWidth <= units.clientWidth + 1; })`), 'phone listing unit summaries stay inside their cells')
        await b.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 480, deviceScaleFactor: 1, mobile: true })
        for (const id of ['mpop', 'npop']) {
          await b.act(id)
          ok(await b.eval(`
            const panel = document.querySelector('#${id}');
            const box = panel.getBoundingClientRect();
            const nav = document.querySelector('#bnav').getBoundingClientRect();
            panel.scrollTop = panel.scrollHeight;
            const action = panel.querySelector('.pi:last-child').getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth && box.bottom <= nav.top && action.bottom <= box.bottom;
          `), `${id} dropdown stays above the bottom navigation and exposes its last action on short phones`)
        }
      }
    }
    if (role === 'individual' && w === 390) {
      await b.hash('#/market')
      const market = await b.eval(`
        const card = document.querySelector('#results .card');
        const navTop = document.querySelector('#bnav').getBoundingClientRect().top;
        return ['.nm', '.price'].every(selector => {
          const bounds = card.querySelector(selector).getBoundingClientRect();
          return bounds.top >= 0 && bounds.bottom <= navTop;
        });`)
      ok(market, 'phone market shows the first offer name and price above the bottom navigation')
      ok(!(await b.has('#results .card .card-printed-date, #results .card .card-pickup')), 'phone cards leave the full dates and cutoff to the offer details')
      await b.eval(`document.querySelector('#q').focus()`)
      await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      ok(await b.eval(`return document.activeElement.matches('#sform button[type=submit]:focus-visible')`), 'keyboard focus moves from the search field to its button and stays visible')
      await b.hash('#/item/l1')
      ok(await b.eval(`
        const top = selector => document.querySelector(selector).getBoundingClientRect().top;
        const reserve = document.querySelector('[data-act=reserve]');
        return getComputedStyle(reserve).textAlign === 'center'
          && top('.product-heading') < top('.pickup-facts') && top('.pickup-facts') < top('[data-act=reserve]')
          && top('.product-heading') < top('.product-gallery') && top('.product-gallery') < top('.pickup-facts');`), 'phone shows title, gallery, pickup facts and Reserve in order')
    }
    if (role === 'individual' && w <= 390) {
      await b.hash('#/item/l1')
      ok(await b.eval(`const heading = document.querySelector('#pickup-heading'); heading.scrollIntoView({block:'center',behavior:'instant'}); const rect = heading.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= document.querySelector('#bnav').getBoundingClientRect().top`), `@${w}px: pickup details are unobstructed`)
      await b.eval(`const reserve = document.querySelector('[data-act=reserve]'); reserve.scrollIntoView({block:'center',behavior:'instant'});`)
      ok(await b.eval(`const reserve = document.querySelector('[data-act=reserve]'); const rect = reserve.getBoundingClientRect(); return rect.bottom < document.querySelector('#bnav').getBoundingClientRect().top && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest('button') === reserve`), `@${w}px: Reserve is reachable above the fixed bottom navigation`)
      const unread = w === 320 ? 123 : 22
      await b.eval(`
        const key = 'freshsave-app-v2';
        const state = JSON.parse(localStorage.getItem(key));
        const sample = state.notifs.find(notice => notice.user === state.session);
        for (const notice of state.notifs) notice.unread = false;
        state.notifs.push(...Array.from({length: ${unread}}, (_, index) => ({ ...sample, id: 'badge-test-' + index, unread: true })));
        localStorage.setItem(key, JSON.stringify(state));`)
      await b.reload()
      ok(await b.eval(`
        const button = document.querySelector('[data-act=npop]');
        const badge = button.querySelector('.dot');
        const count = badge.getBoundingClientRect();
        const bell = button.getBoundingClientRect();
        const account = document.querySelector('[data-act=mpop]').getBoundingClientRect();
        return count.left >= bell.left && count.right <= bell.right && count.right < account.left
          && badge.textContent.trim() === '${unread > 99 ? '99+' : unread}'
          && button.getAttribute('aria-label') === 'Notifications, ${unread} unread';`), `@${w}px: ${unread} unread notifications fit without overlapping the account button`)
      await b.hash('#/market?browse=1')
      await b.send('Emulation.setFocusEmulationEnabled', { enabled: true })
      await b.click('.filter-trigger')
      ok(await b.eval(`const drawer = document.querySelector('#filters'); return drawer.matches(':modal') && drawer.contains(document.activeElement)`), `@${w}px: opening filters moves focus into a modal`)
      ok(await b.eval(`
        const drawer = document.querySelector('#filters');
        return !drawer.querySelector('details, [name="collect"]') &&
          [...drawer.querySelectorAll('[data-f]')].length === 3 &&
          [...drawer.querySelectorAll('[data-f]')].every(field => field.checkVisibility());
      `), `@${w}px: date and price fields are visible as soon as filters open`)
      await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      ok(await b.eval(`return document.querySelector('#filters').contains(document.activeElement)`), `@${w}px: Tab stays in filters`)
      await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await b.sleep(150)
      ok(await b.eval(`return !document.querySelector('#filters').open && document.activeElement.matches('.filter-trigger')`), `@${w}px: Escape closes filters and restores focus`)
      await b.act('loc')
      ok(await b.has('#modal [data-act=setloc][data-id=cheras]') && !await b.has('#modal input'),'manual area choices are immediately available')
      await b.act('setloc', '[data-id=cheras]')
      ok(await b.eval(`return !document.querySelector('#ov').classList.contains('open') && document.activeElement.matches('.locbtn-mobile') && document.querySelector('#locName').textContent === 'Cheras'`), `@${w}px: selecting an area updates the header and restores focus`)
      await b.hash('#/reservations?tab=closed')
      ok(await b.eval(`
        const strip = document.querySelector('.tabs');
        const row = strip.getBoundingClientRect();
        const active = strip.querySelector('.tab.on').getBoundingClientRect();
        return strip.scrollWidth > strip.clientWidth && active.left >= row.left - 1 && active.right <= row.right + 1 &&
          new Set([...strip.children].map(tab => Math.round(tab.getBoundingClientRect().top))).size === 1;
      `), `@${w}px: reservation tabs stay on one line and reveal the active tab`)
    }
    ok(b.errors.length === 0, `${role} @${w}px: no JS errors` + (b.errors.length ? ' ' + b.errors[0] : ''))
    await b.close()
  }
}
const uniq = [...new Set(issues)]
console.log('Accessibility findings (1440px):', uniq.length ? '\n  ' + uniq.join('\n  ') : 'none')
ok(uniq.length === 0, 'no unnamed controls / unlabelled fields / missing alt / duplicate ids')
process.exit(done() ? 1 : 0)
