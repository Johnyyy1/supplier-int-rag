import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch({headless:true});
const page = await browser.newPage({viewport:{width:1440,height:1000}});
await page.goto(process.env.BASE_URL || 'http://localhost:3000');
await page.locator('.si-hero-navPill[data-ready]').waitFor();
await page.evaluate(() => document.fonts.ready);
assert.equal(await page.locator('.si-hero-artwork').getAttribute('aria-hidden'), 'true');
assert.equal(await page.locator('.si-hero-variants').count(), 0);
for (const width of [320, 390, 768, 1440]) {
 await page.setViewportSize({width, height:1000});
 const hero = await page.locator('#hero-title').evaluate(el => {
  const style = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  return {
   lines: box.height / parseFloat(style.lineHeight),
   center: box.x + box.width / 2,
   font: style.fontFamily,
   loaded: [...document.fonts].some(font => /Instrument/.test(font.family) && font.status === 'loaded'),
   background: getComputedStyle(document.querySelector('.si-hero-artwork')).backgroundImage,
   overflow: document.documentElement.scrollWidth > innerWidth,
  };
 });
 assert.ok(Math.abs(hero.lines - 2) < .05, `${width}px: two headline lines`);
 assert.ok(Math.abs(hero.center - width / 2) < 1, `${width}px: centered headline`);
 assert.match(hero.font, /Instrument/);
 assert.ok(hero.loaded, 'display font loaded');
 assert.equal(hero.overflow, false, `${width}px: no page overflow`);
 assert.ok(!/url\(|repeating-/.test(hero.background), 'no patterned artwork');
}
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
for(const selector of ['.si-hero-artwork'])
 assert.equal(await page.locator(selector).evaluate(el=>getComputedStyle(el).animationName),'none');
assert.equal(await page.locator('.si-hero-navBubble').evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
console.log('PASS: loaded display font, two centered lines at 320/390/768/1440px, atmosphere, section navigation + indicator geometry, 390px overflow, reduced motion');
await browser.close();
