"""Local browser smoke/integration test. Requires Python playwright and chromium.
Uses a test-only Peer adapter with real WebRTC transport and a local signaling
relay, not the public PeerJS server. No changes to production signaling.
"""
import asyncio, json, os
from pathlib import Path
from aiohttp import web
from playwright.async_api import async_playwright

ROOT=Path(__file__).resolve().parents[1]
PEERS={}
async def relay(req):
    ws=web.WebSocketResponse()
    await ws.prepare(req)
    ident=req.query['id']
    if ident in PEERS:
        await ws.send_json({'kind':'taken'})
        await ws.close()
        return ws
    PEERS[ident]=ws
    await ws.send_json({'kind':'registered'})
    try:
        async for msg in ws:
            data=json.loads(msg.data)
            target=PEERS.get(data['to'])
            if target: await target.send_json({**data,'from':ident})
            else: await ws.send_json({'kind':'unavailable'})
    finally:
        if PEERS.get(ident)==ws: del PEERS[ident]
    return ws

ADAPTER=r"""
class E { constructor(){this.e={}} on(k,f){(this.e[k]??=[]).push(f);return this} once(k,f){let g=(...a)=>{this.e[k]=this.e[k].filter(x=>x!==g);f(...a)};return this.on(k,g)} emit(k,...a){for(const f of this.e[k]||[])f(...a)} }
class Raw extends E {
 constructor(owner,remote){super();this.owner=owner;this.peer=remote;this.peerConnection=new RTCPeerConnection();this.peerConnection.onicecandidate=e=>{if(e.candidate)owner.signal(remote,'ice',e.candidate.toJSON())};this.ice=[];this.peerConnection.ondatachannel=e=>this.channel(e.channel)}
 channel(ch){this.ch=ch;ch.onopen=()=>this.emit('open');ch.onmessage=e=>this.emit('data',JSON.parse(e.data));ch.onclose=()=>this.emit('close')}
 send(d){this.ch.send(JSON.stringify(d))}
 close(){this.ch?.close();this.peerConnection.close()}
 async remote(desc){await this.peerConnection.setRemoteDescription(desc);for(const i of this.ice)await this.peerConnection.addIceCandidate(i);this.ice=[]}
 async iceAdd(i){if(this.peerConnection.remoteDescription)await this.peerConnection.addIceCandidate(i);else this.ice.push(i)}
}
window.Peer=class extends E {
 constructor(id){super();this.id=id;this.raw={};this.open=false;this.disconnected=false;this.ws=new WebSocket('ws://'+location.host+'/relay?id='+id);
 this.ws.onmessage=async e=>{let m=JSON.parse(e.data);if(m.kind==='registered'){this.open=true;return this.emit('open')}
 if(m.kind==='taken')return this.emit('error',{type:'unavailable-id'});
 if(m.kind==='unavailable')return this.emit('error',{type:'peer-unavailable'});
 let r=this.raw[m.from];
 if(m.kind==='offer'){r=this.raw[m.from]=new Raw(this,m.from);this.emit('connection',r);await r.remote(m.data);await r.peerConnection.setLocalDescription(await r.peerConnection.createAnswer());this.signal(m.from,'answer',r.peerConnection.localDescription.toJSON())}
 else if(m.kind==='answer')await r.remote(m.data);
 else if(m.kind==='ice'&&r)await r.iceAdd(m.data);
 };
 }
 signal(to,kind,data){this.ws.send(JSON.stringify({to,kind,data}))}
 connect(to){let r=this.raw[to]=new Raw(this,to);r.channel(r.peerConnection.createDataChannel('chat'));(async()=>{await r.peerConnection.setLocalDescription(await r.peerConnection.createOffer());this.signal(to,'offer',r.peerConnection.localDescription.toJSON())})();return r}
 destroy(){this.disconnected=true;this.open=false;this.ws.close();for(let r of Object.values(this.raw))r.close()}
}
"""
async def main():
    app=web.Application()
    app.router.add_get('/relay',relay)
    app.router.add_static('/',ROOT,show_index=True)
    runner=web.AppRunner(app);await runner.setup()
    await web.TCPSite(runner,'127.0.0.1',8765).start()
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
        async def page():
            context=await browser.new_context()
            p=await context.new_page()
            errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
            async def replace(route):
                html=(ROOT/'index.html').read_text();html=html.replace('<script src="./vendor/qr.js">','<script>'+ADAPTER+'</script><script src="./vendor/qr.js">')
                await route.fulfill(body=html,content_type='text/html')
            await p.route('**/index.html*',replace)
            await p.goto('http://127.0.0.1:8765/index.html')
            await p.wait_for_function("document.querySelector('#srv').textContent==='Online'")
            return p,errors
        a,ae=await page();b,be=await page()
        # Temporary codes still support cross-context messaging.
        code=await b.locator('#me').inner_text()
        await a.locator('#code').fill(code);await a.locator('#go').click()
        await b.locator('#accept').click(timeout=15000)
        await a.wait_for_function("document.querySelector('#status').textContent==='Linked'")
        await a.locator('#text').fill('temporary test');await a.locator('#send').click()
        await b.get_by_text('temporary test',exact=True).wait_for()
        await a.locator('#stop').click()
        await b.wait_for_function("document.querySelector('#status').textContent==='Standby'")
        # Permanent identities: share link, save, reconnect, verify, message.
        for p in [a,b]:
            await p.locator('#permanent-mode').click()
            await p.wait_for_function("document.querySelector('#srv').textContent==='Online' && document.querySelector('#permanent-mode').getAttribute('aria-pressed')==='true'")
        key=await b.evaluate("async()=> (await GLIdentity.identity()).pub")
        await b.locator('#my-qr').click()
        assert await b.locator('#identity-qr').evaluate('(c)=>c.width>100')
        await b.locator('#identity-dialog form button').click()
        # QR deep link opens add-contact.
        await a.evaluate("(pub)=>location.hash='contact='+pub",key)
        await a.locator('#contact-name').fill('Bob');await a.locator('#save-contact').click()
        await a.get_by_text('Bob',exact=True).wait_for()
        await a.reload()
        await a.wait_for_function("document.querySelector('#srv').textContent==='Online'")
        await a.get_by_text('Bob',exact=True).wait_for()
        await b.reload()
        await b.wait_for_function("document.querySelector('#srv').textContent==='Online'")
        assert key==await b.evaluate("async()=> (await GLIdentity.identity()).pub")
        await a.locator('.contact-connect').click()
        await b.locator('#accept').click(timeout=16000)
        await a.wait_for_function("document.querySelector('#status').textContent==='Linked'")
        assert 'verified key' in await a.locator('#log').inner_text()
        await a.locator('#text').fill('persistent test');await a.locator('#send').click()
        await b.get_by_text('persistent test',exact=True).wait_for()
        await a.locator('#permanent-stop').click()
        await b.wait_for_function("document.querySelector('#status').textContent==='Standby'")
        # Responsive: contacts accessible with telemetry hidden.
        await a.set_viewport_size({'width':390,'height':844})
        assert not await a.locator('#tele').is_visible()
        await a.locator('#contact-details summary').click()
        await a.get_by_text('Bob',exact=True).wait_for()
        assert not ae+be, ae+be
        print('PASS: temporary chat, QR rendering/deep link, local contacts, key persistence, authenticated WebRTC messaging, mobile layout')
        await browser.close()
    await runner.cleanup()
asyncio.run(main())
