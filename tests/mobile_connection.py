"""Mobile Connection disclosure regression using two real Chromium tabs."""
import asyncio
import os
from pathlib import Path
from aiohttp import web
from playwright.async_api import async_playwright
from browser_test import ROOT, relay, test_page

async def main():
    app=web.Application()
    app.router.add_get('/relay',relay)
    app.router.add_get('/index.html',test_page)
    app.router.add_static('/',ROOT,show_index=True)
    runner=web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner,'127.0.0.1',8768).start()
    try:
        async with async_playwright() as pw:
            browser=await pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox'])
            mobile=await browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
            desktop=await browser.new_context(viewport={'width':1280,'height':720})
            a,b=await mobile.new_page(),await desktop.new_page()
            errors=[]
            for p in (a,b):
                p.on('pageerror',lambda e:errors.append(str(e)))
                await p.goto('http://127.0.0.1:8768/index.html')
                await p.wait_for_function("document.querySelector('#srv').textContent==='Online'")
            assert not await b.locator('#connection-toggle').is_visible()
            assert await b.locator('#mode-switch').is_visible()
            toggle=a.locator('#connection-toggle')
            assert await toggle.is_visible()
            assert await toggle.get_attribute('aria-expanded')=='true'
            await b.locator('#code').fill(await a.locator('#me').text_content())
            await b.locator('#go').click()
            await a.locator('#accept').click(timeout=15000)
            for p in (a,b):await p.wait_for_function("linked()",polling=100)
            before=await a.locator('#log').bounding_box()
            await toggle.click()
            assert await toggle.get_attribute('aria-expanded')=='false'
            assert await a.locator('#conn > h2').is_visible()
            for selector in ('#mode-switch','#join','#diag','#contacts'):
                assert not await a.locator(selector).is_visible(),selector
            assert await a.locator('#entry').is_visible()
            after=await a.locator('#log').bounding_box()
            assert after['height']>before['height']+40,(before,after)
            assert await a.evaluate("linked()")
            await b.locator('#text').fill('Still connected while minimized')
            await b.locator('#send').click()
            await a.get_by_text('Still connected while minimized',exact=True).wait_for()
            await a.locator('#text').fill('Reply while minimized')
            await a.locator('#send').click()
            await b.get_by_text('Reply while minimized',exact=True).wait_for()
            print('PASS: mobile heading retained, controls minimized, chat enlarged, messages exchanged',flush=True)
            preview_dir=Path(os.environ['GL_MOBILE_PREVIEW_DIR']) if os.getenv('GL_MOBILE_PREVIEW_DIR') else None
            if preview_dir:
                preview_dir.mkdir(parents=True,exist_ok=True)
                await a.screenshot(path=preview_dir/'ghostlink-mobile-minimized.png',animations='disabled')
            await toggle.press('Enter')
            assert await toggle.get_attribute('aria-expanded')=='true'
            assert await a.locator('#stop').is_visible()
            assert await a.evaluate("linked()")
            if preview_dir:
                await a.screenshot(path=preview_dir/'ghostlink-mobile-expanded.png',animations='disabled')
            await toggle.click()
            await a.set_viewport_size({'width':844,'height':390})
            await a.wait_for_function("matchMedia('(pointer:coarse)').matches && document.querySelector('#conn').dataset.collapsed==='true'")
            assert await toggle.is_visible()
            assert await a.locator('#conn > h2').is_visible()
            assert not await a.locator('#join').is_visible()
            conn_box=await a.locator('#conn').bounding_box();main_box=await a.locator('#main').bounding_box()
            assert abs(conn_box['width']-main_box['width'])<3 and main_box['y']>=conn_box['y']+conn_box['height'],(conn_box,main_box)
            print('PASS: phone landscape minimized layout reclaims the side column',flush=True)
            await a.set_viewport_size({'width':1280,'height':720})
            await a.wait_for_function("document.querySelector('#conn').dataset.collapsed==='false'")
            assert not await toggle.is_visible()
            assert await a.locator('#mode-switch').is_visible()
            assert await a.locator('#stop').is_visible()
            assert await a.evaluate("linked()")
            await a.set_viewport_size({'width':390,'height':844})
            await a.wait_for_function("document.querySelector('#conn').dataset.collapsed==='true'")
            await toggle.click()
            await a.locator('#stop').click()
            await b.wait_for_function("!conn",polling=100)
            print('PASS: desktop expansion, return to mobile, explicit disconnect preserved',flush=True)
            assert not errors,errors
            await browser.close()
    finally:
        await runner.cleanup()

if __name__=='__main__':
    asyncio.run(main())
