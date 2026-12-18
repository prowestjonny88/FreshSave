import assert from 'node:assert/strict'
import {launch} from './cdp.mjs'
const b=await launch({width:390,height:844})
try {
 await b.login('pakdin@freshsave.my')
 await b.hash('#/sell?entry=manual')
 await b.eval(`
  const canvas=document.createElement('canvas')
  canvas.width=4032;canvas.height=3024
  const files=new DataTransfer()
  for (const type of ['image/jpeg','invalid','image/png']) {
    const blob=type==='invalid'?new Blob(['bad']):await new Promise(resolve=>canvas.toBlob(resolve,type))
    files.items.add(new File([blob],type==='image/png'?'photo.png':'photo.jpg',{type:type==='invalid'?'image/jpeg':type}))
  }
  const input=document.querySelector('#wz-photos')
  input.files=files.files
  input.dispatchEvent(new Event('change',{bubbles:true}))
 `)
 for(let i=0;i<80 && !await b.has('.upl .slot:nth-child(2)');i++) await b.sleep(200)
 assert.equal(await b.eval("return document.querySelectorAll('.upl .slot').length"),2)
 assert.match(await b.text('#main'),/Some photos/)
 assert.ok(await b.eval("return [...document.querySelectorAll('.upl .slot img')].every(img=>img.naturalWidth>0&&img.naturalWidth<=1280)"))
 await b.attachTestPhoto('#wz-photos')
 await b.attachTestPhoto('#wz-photos')
 assert.equal(await b.eval("return document.querySelectorAll('.upl .slot').length"),4)
 assert.equal(await b.has('#wz-photos'),false)
 assert.equal(await b.eval('return document.body.scrollWidth'),390)
 console.log('PASS large JPEG and PNG, corrupt file, retry and four-photo limit')
}finally{await b.close()}
