"""Exercise the published site using two fresh, disposable browser profiles."""
import asyncio
from playwright.async_api import async_playwright

SITE = "https://vsx-d.github.io/ghostlink/"


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch()
        async def create(mobile):
            context = await browser.new_context(
                viewport={"width": 390, "height": 844} if mobile else {"width": 1280, "height": 720},
                is_mobile=mobile, has_touch=mobile)
            page = await context.new_page()
            page.on("pageerror", lambda err: print("Page error:", err.name))
            response = await page.goto(SITE)
            assert response.ok, response.status
            await page.locator("#permanent-mode").click()
            await page.wait_for_function("""() => document.querySelector('#srv').textContent==='Online'
                && document.querySelector('#permanent-mode').getAttribute('aria-pressed')==='true'""", timeout=25000)
            return page
        a, b = await asyncio.gather(create(False), create(True))
        print("Both permanent identities online on Pages.")
        try:
            key = await b.evaluate("async()=> (await GLIdentity.identity()).pub")
            await a.locator("#add-contact").click()
            await a.locator("#contact-key").fill(key)
            await a.locator("#contact-name").fill("Temporary CI test")
            await a.locator("#save-contact").click()
            await a.locator(".contact-connect").click()
            await b.locator("#accept").click(timeout=32000)
            await a.wait_for_function("document.querySelector('#status').textContent==='Linked'", timeout=10000)
            await a.locator("#text").fill("Pages smoke test")
            await a.locator("#send").click()
            await b.get_by_text("Pages smoke test", exact=True).wait_for(timeout=5000)
            print("PASS: production Pages permanent link, mobile Accept and text received")
            await a.locator("#permanent-stop").click()
        finally:
            for p in (a,b):
                print("UI state:",await p.evaluate("""()=>['srv','status','route','notice'].map(k=>document.getElementById(k).textContent)"""))
            await browser.close()


asyncio.run(main())
