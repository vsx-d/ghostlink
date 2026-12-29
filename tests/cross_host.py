"""Two independent CI hosts, real PeerJS, test-only deterministic signing keys.
Never use these public-run-derived keys outside this isolated integration test.
"""
import asyncio, base64, hashlib, os, socket, time
from pathlib import Path
from aiohttp import web
from cryptography.hazmat.primitives.asymmetric import ec
from playwright.async_api import async_playwright

ROOT=Path(__file__).resolve().parents[1]
ROLE=os.environ["GL_TEST_ROLE"]
RUN=os.environ["GL_TEST_RUN"]
OTHER="receiver" if ROLE=="sender" else "sender"
ORDER=0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
def b64(b): return base64.urlsafe_b64encode(b).decode().rstrip("=")
def fixture(role):
    d=int.from_bytes(hashlib.sha256(("GHOSTLINK-CI-TEST-ONLY:"+RUN+":"+role).encode()).digest(),"big")%(ORDER-1)+1
    k=ec.derive_private_key(d,ec.SECP256R1())
    n=k.public_key().public_numbers()
    x,y=n.x.to_bytes(32,"big"),n.y.to_bytes(32,"big")
    public={"kty":"EC","crv":"P-256","x":b64(x),"y":b64(y)}
    private={**public,"d":b64(d.to_bytes(32,"big"))}
    raw=b"\x04"+x+y
    return {"private":private,"public":public,"pub":b64(raw),"id":"gl2-"+hashlib.sha256(raw).hexdigest()}

async def main():
    app=web.Application();app.router.add_static("/",ROOT)
    runner=web.AppRunner(app);await runner.setup()
    await web.TCPSite(runner,"127.0.0.1",8766).start()
    own,other=fixture(ROLE),fixture(OTHER)
    print("CI host:",socket.gethostname(),"role:",ROLE,flush=True)
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(args=["--no-sandbox"])
        ctx=await browser.new_context()
        page=await ctx.new_page()
        errors=[]
        def error(e):
            errors.append(str(e));print("Browser error:",e,flush=True)
        page.on("pageerror",error)
        await page.goto("http://127.0.0.1:8766/index.html")
        # Use normal application startup and signaling; only seed ephemeral test credentials.
        await page.evaluate("""async ({own,other})=>{
            const algo={name:'ECDSA',namedCurve:'P-256'};
            const privateKey=await crypto.subtle.importKey('jwk',own.private,algo,false,['sign']);
            const publicKey=await crypto.subtle.importKey('jwk',own.public,algo,true,['verify']);
            await new Promise((resolve,reject)=>{
                const r=indexedDB.open('ghostlink-identity-v1',1);
                r.onupgradeneeded=()=>r.result.createObjectStore('identity');
                r.onerror=()=>reject(r.error);
                r.onsuccess=()=>{
                    const db=r.result,tx=db.transaction('identity','readwrite');
                    tx.objectStore('identity').put({privateKey,publicKey},'keys');
                    tx.oncomplete=()=>{db.close();resolve()};
                    tx.onabort=()=>{db.close();reject(tx.error)};
                };
            });
            localStorage.setItem('ghostlink.mode.v1','permanent');
            localStorage.setItem('ghostlink.contacts.v1',JSON.stringify([{name:'CI counterpart',pub:other.pub,id:other.id}]));
        }""",{"own":own,"other":other})
        await page.reload()
        await page.wait_for_function("document.querySelector('#srv').textContent==='Online' && document.querySelector('#permanent-mode').getAttribute('aria-pressed')==='true'",timeout=30000)
        assert await page.evaluate("async()=> (await GLIdentity.identity()).id")==own["id"]
        print("Registered test identity with public PeerJS",flush=True)
        if ROLE=="receiver":
            await page.locator("#accept").click(timeout=200000)
        else:
            deadline=time.monotonic()+190
            while time.monotonic()<deadline:
                if await page.locator("#status").text_content()=="Linked": break
                if await page.locator("#status").text_content()=="Standby":
                    await page.locator(".contact-connect").click()
                await asyncio.sleep(3)
            else: raise RuntimeError("Cross-host receiver did not accept a link")
        await page.wait_for_function("document.querySelector('#status').textContent==='Linked'",timeout=25000)
        assert "verified key" in await page.locator("#log").inner_text()
        async def send(text):
            await page.locator("#text").fill(text);await page.locator("#send").click()
        if ROLE=="sender":
            await send("cross-host hello "+RUN)
            await page.get_by_text("cross-host ack "+RUN,exact=True).wait_for(timeout=30000)
            await send("cross-host done "+RUN)
        else:
            await page.get_by_text("cross-host hello "+RUN,exact=True).wait_for(timeout=30000)
            await send("cross-host ack "+RUN)
            await page.get_by_text("cross-host done "+RUN,exact=True).wait_for(timeout=30000)
        await asyncio.sleep(2)
        assert not errors,errors
        print("PASS: authenticated bidirectional WebRTC messages across independent CI hosts; route:",await page.locator("#route").inner_text(),flush=True)
        await browser.close()
    await runner.cleanup()

asyncio.run(main())
