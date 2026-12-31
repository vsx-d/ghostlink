"""Real Trystero 0.27 + WebRTC integration, with a local test-only Nostr relay.
The relay implements REQ/EOSE/EVENT/CLOSE; no production relay is needed.
"""
import asyncio, json, os
from pathlib import Path
from aiohttp import web
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[1]
SUBS={}
EVENTS={}
def matches(event, filters):
    return any((not f.get('kinds') or event['kind'] in f['kinds']) and
               event['created_at']>=f.get('since',0) and
               (not f.get('#x') or any(t[0]=='x' and t[1] in f['#x'] for t in event['tags']))
               for f in filters)
async def nostr(req):
    ws=web.WebSocketResponse(max_msg_size=2**20)
    await ws.prepare(req);SUBS[ws]={}
    try:
        async for msg in ws:
            arr=json.loads(msg.data);kind=arr[0]
            if kind=='REQ':
                sid=arr[1];filters=arr[2:];SUBS[ws][sid]=filters
                for evt in list(EVENTS.values()):
                    # NIP-01 ephemeral kinds (20000–29999) are never replayed.
                    # Replaying old SDP/ICE events on a new subscription poisons recovery.
                    if not 20000<=evt['kind']<30000 and matches(evt,filters): await ws.send_json(['EVENT',sid,evt])
                await ws.send_json(['EOSE',sid])
            elif kind=='CLOSE': SUBS[ws].pop(arr[1],None)
            elif kind=='EVENT':
                evt=arr[1]
                await ws.send_json(['OK',evt['id'],True,''])
                if evt['id'] in EVENTS: continue
                EVENTS[evt['id']]=evt
                for w,subs in list(SUBS.items()):
                    if w.closed:continue
                    for sid,filters in list(subs.items()):
                        if matches(evt,filters):
                            try:await w.send_json(['EVENT',sid,evt])
                            except ConnectionResetError:pass
    finally:SUBS.pop(ws,None)
    return ws
async def page(req):
    html=(ROOT/'index.html').read_text().replace('<script src="./vendor/trystero.js"></script>', '<script>window.__pcs=[];const NativeRTC=RTCPeerConnection;window.RTCPeerConnection=class extends NativeRTC{constructor(...a){super(...a);window.__pcs.push(this)}};</script><script src="./vendor/trystero.js"></script>').replace(
        '<script src="./vendor/trystero.js"></script>',
        '<script src="./vendor/trystero.js"></script><script>const originalJoin=GLTrystero.joinRoom;window.GLTrystero={getRelaySockets:GLTrystero.getRelaySockets,joinRoom:(c,r)=>originalJoin({...c,rtcConfig:{iceServers:[]},relayConfig:{urls:["ws://"+location.host+"/nostr"],warnOnRelayFailure:false}},r)};window.Peer=undefined;</script>')
    return web.Response(text=html,content_type='text/html')
async def main():
    app=web.Application();app.router.add_get('/nostr',nostr);app.router.add_get('/index.html',page);app.router.add_static('/',ROOT)
    runner=web.AppRunner(app);await runner.setup();await web.TCPSite(runner,'127.0.0.1',8766).start()
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-features=WebRtcHideLocalIpsWithMdns'])
        errors=[]
        async def new():
            context=await browser.new_context(service_workers='block')
            p=await context.new_page()
            p.on('pageerror',lambda e:errors.append(str(e)))
            p.on('console',lambda m:print('BROWSER',m.type,m.text,flush=True) if m.type in ['error','warning'] else None)
            await p.goto('http://127.0.0.1:8766/index.html')
            await p.wait_for_function("peer?.open && peer.primaryReady",timeout=20000)
            return p
        a=await new();b=await new()
        async def accept():
            await b.locator('#accept').click(timeout=18000)
            for p in [a,b]:await p.wait_for_function("linked() && conn.transport==='trystero'",timeout=20000)
        try:
            await a.locator('#code').fill(await b.locator('#me').inner_text())
            await a.locator('#go').click();await accept()
            await a.locator('#text').fill('trystero temporary');await a.locator('#send').click()
            await b.get_by_text('trystero temporary',exact=True).wait_for()
            print('PASS: Trystero temporary chat, PeerJS unavailable',flush=True)
            await a.wait_for_function("terminalFiles.view().protocol==='binary' && !document.querySelector('#attach').disabled")
            data=bytes(range(256))*4096
            await a.locator('#file-input').set_input_files({'name':'trystero.bin','mimeType':'application/octet-stream','buffer':data})
            await b.locator('#file-accept').click(timeout=12000)
            await b.locator('#file-download').wait_for(timeout=30000)
            async with b.expect_download() as event:await b.locator('#file-download').click()
            assert (await (await event.value).path()).read_bytes()==data
            print('PASS: byte-exact binary transfer',flush=True)
            await a.locator('#stop').click()
            await b.wait_for_function("!conn && !recovery")
            for p in [a,b]:
                await p.locator('#permanent-mode').click()
                await p.wait_for_function("mode==='permanent' && peer?.open && peer.primaryReady",timeout=20000)
            pub=await b.evaluate("identity.pub")
            await a.locator('#add-contact').click()
            await a.locator('#contact-name').fill('Remote contact')
            await a.locator('#contact-key').fill(pub);await a.locator('#save-contact').click()
            await a.wait_for_function("contacts.length===1")
            await a.evaluate("()=>{document.querySelector('#contact-details').open=true;GLPresence.setExpanded(true);GLPresence.refresh()}")
            await a.wait_for_function("GLPresence.state(contacts[0].id)==='online'",timeout=40000)
            assert await a.evaluate("!conn && !recovery") and await b.evaluate("!conn && !recovery")
            assert not await b.locator('#request').is_visible()
            print('PASS: signed Trystero presence without auto-chat',flush=True)
            await a.locator('.contact-connect').click();await accept()
            for p in [a,b]:assert await p.evaluate("conn.verified===true")
            await b.locator('#text').fill('verified permanent');await b.locator('#send').click()
            await a.get_by_text('verified permanent',exact=True).wait_for()
            print('PASS: permanent contact verification, consent, and messaging',flush=True)
            for p in [a,b]:await p.wait_for_function("!!conn?.resumeKey")
            await a.evaluate("()=>lost(conn,'Test interrupted transport')")
            for p in [a,b]:await p.wait_for_function("linked() && conn.resuming && conn.verified",timeout=60000)
            print('PASS: authenticated permanent session recovery',flush=True)
            # Receiver stays registered but is offline from the application's
            # perspective. No recovery chat is allowed until it proves presence.
            await a.evaluate('''()=>{window.__recoveryDials=[];const orig=peer.connect.bind(peer);peer.connect=(id,opts)=>{__recoveryDials.push(opts?.label);return orig(id,opts)}}''')
            await b.evaluate("()=>Object.defineProperty(navigator,'onLine',{configurable:true,value:false})")
            await b.evaluate("()=>lost(conn,'Test receiver offline')")
            await a.wait_for_function("!!recovery && !conn")
            await a.wait_for_function("__recoveryDials.includes(RESUME_PRESENCE_LABEL)",timeout=20000)
            await asyncio.sleep(2)
            assert await a.evaluate("!conn && !__recoveryDials.includes(RESUME_LABEL)")
            assert not await b.locator('#request').is_visible()
            await b.evaluate("()=>{delete navigator.onLine;window.dispatchEvent(new Event('online'))}")
            for p in [a,b]:await p.wait_for_function("linked() && conn.resuming && conn.verified",timeout=60000)
            print('PASS: offline peer cannot be redialed as a chat until mutually authenticated',flush=True)
            await a.locator('#permanent-stop').click()
            await b.wait_for_function("!conn && !recovery")
            await asyncio.sleep(2)
            assert await a.evaluate("!conn && !recovery") and await b.evaluate("!conn && !recovery")
            print('PASS: intentional disconnect does not reconnect an online saved contact',flush=True)
            assert not errors,errors
        except:
            for p in [a,b]:
                print('DEBUG:',await p.evaluate("""()=>({srv:document.querySelector('#srv').textContent,log:document.querySelector('#log').innerText,notice:document.querySelector('#notice').textContent,mode,status:document.querySelector('#status').textContent,transport:conn?.transport,primary:peer?.primaryReady,host:peer?.host?.room.getPeers()&&Object.keys(peer.host.room.getPeers()),links:peer&&[...peer.links].map(l=>({transport:l.transport,open:l.open,closed:l.closed})),presence:contacts.map(c=>GLPresence.state(c.id)),pcs:__pcs.map(pc=>({ice:pc.iceConnectionState,state:pc.connectionState,local:!!pc.localDescription,remote:!!pc.remoteDescription,gather:pc.iceGatheringState}))})"""),flush=True)
            print('ERRORS',errors,'relay events',len(EVENTS),'subscriptions',sum(len(x) for x in SUBS.values()),flush=True);raise
        finally:await browser.close()
    await runner.cleanup()
if __name__=='__main__':asyncio.run(main())
