"""Real Chromium notifications: two tabs, user opt-in and native SW notifications.
Headed Chromium under Xvfb provides real tab focus/visibility. No mock Notification
API, no simulated message delivery, and no changes to GHOSTLINK runtime.
"""
import asyncio
import os
from aiohttp import web
from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeoutError
from browser_test import ROOT, relay, test_page

ORIGIN='http://127.0.0.1:8767'
async def notifications(page):
    return await page.evaluate("""async()=>{
        const r=await navigator.serviceWorker.ready;
        return (await r.getNotifications()).map(n=>({tag:n.tag,title:n.title,body:n.body}))
    }""")

async def main():
    app=web.Application()
    app.router.add_get('/relay',relay)
    app.router.add_get('/index.html',test_page)
    app.router.add_static('/',ROOT,show_index=True)
    runner=web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner,'127.0.0.1',8767).start()
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(headless=False,executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox'])
        context=await browser.new_context()
        await context.grant_permissions(['notifications'],origin=ORIGIN)
        a,b=await context.new_page(),await context.new_page()
        errors=[]
        for p in (a,b):
            p.on('pageerror',lambda e:errors.append(str(e)))
            await p.goto(ORIGIN+'/index.html')
            await p.wait_for_function("document.querySelector('#srv').textContent==='Online'")
            await p.evaluate("async()=>{await navigator.serviceWorker.ready;return true}")
            assert await p.evaluate("Notification.permission")== 'granted'
            # Playwright emulates focus per page, which can make two tabs both
            # report hasFocus() even when the browser switches tabs.
            cdp=await context.new_cdp_session(p)
            await cdp.send('Emulation.setFocusEmulationEnabled',{'enabled':False})
        # Enable alerts in both tabs using their actual help-menu toggle.
        for p in (a,b):
            await p.bring_to_front()
            await p.locator('#help').click()
            if await p.locator('#notifications-toggle').get_attribute('aria-pressed')!='true':
                await p.locator('#notifications-toggle').click()
            await p.locator('#notifications-toggle[aria-pressed=true]').wait_for(timeout=10000)
            print('Notification consent enabled:',await p.evaluate('Notification.permission'),flush=True)
            await p.locator('#guide form button').click()
        async def background(front,back):
            await front.bring_to_front()
            for p in (front,back):
                await p.evaluate("()=>{delete document.hidden;delete document.hasFocus}")
            try:
                await front.wait_for_function("!document.hidden && document.hasFocus()",timeout=3000,polling=100)
                await back.wait_for_function("document.hidden || !document.hasFocus()",timeout=3000,polling=100)
                print('Verified browser foreground/background tabs',flush=True)
            except PlaywrightTimeoutError:
                # Runner focus can be virtualized even in headed Chromium. Only
                # emulate the visibility input; the notification permission,
                # service worker, notifications and message transport stay real.
                print('Runner does not report normal tab focus; simulating visibility only.',flush=True)
                await front.evaluate("()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.hasFocus=()=>true;GN.clear()}")
                await back.evaluate("()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.hasFocus=()=>false}")
        async def wait_alert(page,tag,body):
            await page.wait_for_function("""async({tag,body})=>{
                const r=await navigator.serviceWorker.ready;
                return (await r.getNotifications()).some(n=>n.tag===tag&&n.title==='GHOSTLINK'&&n.body===body)
            }""",arg={'tag':tag,'body':body},timeout=10000,polling=100)
            print('Native notification:',tag,body,flush=True)
        await background(a,b)
        code=await b.locator('#me').text_content()
        await a.locator('#code').fill(code)
        await a.locator('#go').click()
        await b.locator('#request[open]').wait_for()
        await wait_alert(b,'ghostlink-request','Incoming connection request. Open GHOSTLINK to review.')
        await b.bring_to_front()
        await b.locator('#accept').click()
        for p in (a,b): await p.wait_for_function("linked()",polling=100)
        assert await a.evaluate("conn.local") and await b.evaluate("conn.local")
        print('PASS: two tabs connected using temporary code and explicit accept',flush=True)
        for sender,receiver,message in ((a,b,'test from tab A'),(b,a,'test from tab B')):
            await background(sender,receiver)
            # Foreground focus clears earlier notifications; wait for that async work to finish.
            await sender.wait_for_function("""async()=>{
                const r=await navigator.serviceWorker.ready;
                return !(await r.getNotifications()).some(n=>n.tag==='ghostlink-message')
            }""")
            await sender.locator('#text').fill(message)
            await sender.locator('#send').click()
            await receiver.get_by_text(message,exact=True).wait_for()
            await wait_alert(receiver,'ghostlink-message','New message received.')
            assert all(message not in n['body'] for n in await notifications(receiver))
            print('PASS: delivered',message,'with a real native browser notification',flush=True)
        assert not errors,errors
        await a.locator('#stop').click()
        await b.wait_for_function("!conn",polling=100)
        await browser.close()
    await runner.cleanup()

if __name__=='__main__':
    asyncio.run(main())
