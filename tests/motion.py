"""Check actual CRT motion styles, accessibility and usable terminal controls."""
import asyncio
import os
from aiohttp import web
from playwright.async_api import async_playwright
from browser_test import ROOT, relay, test_page

async def style(page, selector, prop="animationName", pseudo=None):
    return await page.evaluate(
        "([s,p,q])=>getComputedStyle(document.querySelector(s),q)[p]",
        [selector,prop,pseudo],
    )

async def main():
    app=web.Application()
    app.router.add_get('/relay',relay)
    app.router.add_get('/index.html',test_page)
    app.router.add_static('/',ROOT,show_index=True)
    runner=web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner,'127.0.0.1',8769).start()
    try:
        async with async_playwright() as pw:
            browser=await pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox'])
            context=await browser.new_context(viewport={'width':1280,'height':720},reduced_motion='no-preference')
            a,b=await context.new_page(),await context.new_page()
            errors=[]
            for p in (a,b):
                p.on('pageerror',lambda e:errors.append(str(e)))
                await p.goto('http://127.0.0.1:8769/index.html')
                await p.wait_for_function("document.querySelector('#srv').textContent==='Online'")
            assert await style(a,'#main')=='gl-panel-on'
            assert await style(a,'#go','transitionProperty')!='none'
            assert await style(a,'#status',pseudo='::before')=='none'
            await a.locator('#network-details summary').click()
            assert not await a.locator('#network-content').is_visible()
            await a.locator('#network-details summary').click()
            assert await style(a,'#network-content')=='gl-field-on'
            await a.locator('#help').click()
            assert await style(a,'#guide')=='gl-dialog-on'
            assert await style(a,'#guide',pseudo='::backdrop')=='gl-backdrop-in'
            await a.keyboard.press('Escape')
            assert not await a.locator('#guide').is_visible()
            await a.locator('#open').click()
            assert await style(a,'#credits .frame')=='gl-panel-on'
            await a.locator('#back').click()
            assert await a.locator('#app').is_visible()
            print('PASS: terminal panels, controls, disclosure, modal and profile motion',flush=True)

            # Two tabs use the real application protocol and local chat channel.
            await a.locator('#code').fill(await b.locator('#me').text_content())
            await a.locator('#go').click()
            await b.locator('#request[open]').wait_for()
            assert await style(a,'#status',pseudo='::before')=='gl-signal-wait'
            assert await style(b,'#request')=='gl-dialog-on'
            await b.locator('#accept').click()
            for p in (a,b):
                await p.wait_for_function("linked() && document.querySelector('#status').dataset.state==='linked'")
                assert await style(p,'#status',pseudo='::before')=='gl-signal-lock'
            await a.locator('#text').fill('Motion test')
            await a.locator('#send').click()
            await b.get_by_text('Motion test',exact=True).wait_for()
            assert await style(a,'#log .out:last-child')=='gl-output'
            assert await style(b,'#log .in:last-child')=='gl-output'
            await a.locator('#stop').click()
            await b.wait_for_function("!conn")
            assert await style(a,'#status',pseudo='::before')=='none'
            print('PASS: activity-driven indicator, message reveal and immediate disconnect',flush=True)

            # Mobile disclosure works without delaying state or forcing reflow.
            await a.set_viewport_size({'width':390,'height':844})
            await a.locator('#connection-toggle').click()
            assert not await a.locator('#join').is_visible()
            await a.locator('#connection-toggle').click()
            assert await a.locator('#join').is_visible()
            assert await style(a,'#join')=='gl-field-on'
            await a.locator('#permanent-mode').click()
            await a.locator('#my-qr:enabled').wait_for()
            assert await style(a,'#permanent-fields')=='gl-field-on'
            await a.locator('#my-qr').click()
            assert await style(a,'#identity-dialog')=='gl-dialog-on'
            assert await style(a,'#identity-qr')=='none'
            await a.keyboard.press('Escape')
            assert not await a.locator('#identity-dialog').is_visible()

            # Changing the preference in the running app removes all new
            # embellishments, the existing noise loop and the blinking caret.
            await a.emulate_media(reduced_motion='reduce')
            await a.wait_for_function("matchMedia('(prefers-reduced-motion: reduce)').matches")
            for selector,pseudo in [
                ('#main',None),('#noise',None),('#crt','::after'),
                ('#status','::before'),('#cur',None),('#connection-toggle','::after'),
            ]:
                assert await style(a,selector,pseudo=pseudo)=='none',(selector,pseudo)
            assert await style(a,'#send','transitionDuration')=='0s'
            await a.locator('#help').click()
            assert await style(a,'#guide')=='none'
            assert await style(a,'#guide',pseudo='::backdrop')=='none'
            await a.keyboard.press('Escape')
            assert not await a.locator('#guide').is_visible()
            print('PASS: mobile controls, unanimated QR pixels and reduced motion',flush=True)
            assert not errors,errors
            await browser.close()
    finally:
        await runner.cleanup()

if __name__=='__main__':
    asyncio.run(main())
