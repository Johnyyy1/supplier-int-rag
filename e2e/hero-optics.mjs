import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch({headless:true});
const page = await browser.newPage({viewport:{width:1440,height:1000}});
await page.goto(process.env.BASE_URL || 'http://localhost:3000');
await page.locator('.si-hero-navPill[data-ready]').waitFor();
for (const [i,name] of ['Optical Mist','Luminous Glass','Iridescent Light'].entries()) {
 await page.getByLabel(new RegExp(name)).check();
 assert.equal(await page.locator('.si-hero-artwork').getAttribute('data-variant'),String(i));
}
await page.getByLabel(/Luminous Glass/).check();
for(const id of ['produkt','jak-to-funguje','prehled']) {
 await page.locator(`.si-hero-navPill a[href="#${id}"]`).click();
 await page.waitForTimeout(1300);
 assert.equal(await page.locator('.si-hero-navPill a[aria-current]').getAttribute('href'),`#${id}`);
 const delta=await page.evaluate(()=>{
  const a=document.querySelector('.si-hero-navPill a[aria-current]').getBoundingClientRect();
  const b=document.querySelector('.si-hero-navBubble').getBoundingClientRect();
  return Math.max(Math.abs(a.x-b.x),Math.abs(a.width-b.width));
 });
 assert.ok(delta<2,`indicator aligned: ${delta}`);
}
await page.setViewportSize({width:390,height:844});
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
await page.emulateMedia({reducedMotion:'reduce'});
for(const selector of ['.si-hero-artworkBase','.si-hero-artworkReflections'])
 assert.equal(await page.locator(selector).evaluate(el=>getComputedStyle(el).animationName),'none');
assert.equal(await page.locator('.si-hero-navBubble').evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
console.log('PASS: variants, section navigation + indicator geometry, 390px overflow, reduced motion');
await browser.close();
