"""Local browser smoke/integration test. Requires Python playwright and chromium.
Uses a test-only Peer adapter with real WebRTC transport and a local signaling
relay, not the public PeerJS server. No changes to production signaling.
"""
import asyncio, json, os
from pathlib import Path
from aiohttp import web
from playwright.async_api import async_playwright

ROOT=Path(__file__).resolve().parents[1]
LIVE=os.getenv('GHOSTLINK_LIVE_PEERJS')=='1'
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
            else: await ws.send_json({'kind':'unavailable','peer':data['to']})
    finally:
        if PEERS.get(ident)==ws: del PEERS[ident]
    return ws

ADAPTER=r"""
class E { constructor(){this.e={}} on(k,f){(this.e[k]??=[]).push(f);return this} once(k,f){let g=(...a)=>{this.e[k]=this.e[k].filter(x=>x!==g);f(...a)};return this.on(k,g)} emit(k,...a){for(const f of this.e[k]||[])f(...a)} }
class Raw extends E {
 constructor(owner,remote,label=''){super();this.owner=owner;this.peer=remote;this.label=label;this.peerConnection=new RTCPeerConnection();this.peerConnection.onicecandidate=e=>{if(e.candidate)owner.signal(remote,'ice',e.candidate.toJSON())};this.ice=[];this.peerConnection.ondatachannel=e=>this.channel(e.channel)}
 channel(ch){this.ch=ch;ch.onopen=()=>this.emit('open');ch.onmessage=e=>this.emit('data',JSON.parse(e.data));ch.onclose=()=>this.emit('close')}
 send(d){this.ch.send(JSON.stringify(d))}
 close(){this.ch?.close();this.peerConnection.close()}
 async remote(desc){try{if(this.peerConnection.signalingState==='closed')return;await this.peerConnection.setRemoteDescription(desc);for(const i of this.ice){if(this.peerConnection.signalingState==='closed')return;await this.peerConnection.addIceCandidate(i)}this.ice=[]}catch(e){if(this.peerConnection.signalingState!=='closed')throw e}}
 async iceAdd(i){try{if(this.peerConnection.signalingState==='closed')return;if(this.peerConnection.remoteDescription)await this.peerConnection.addIceCandidate(i);else this.ice.push(i)}catch(e){if(this.peerConnection.signalingState!=='closed')throw e}}
}
window.Peer=class extends E {
 constructor(id){super();this.id=id;this.raw={};this.open=false;this.disconnected=false;this.ws=new WebSocket('ws://'+location.host+'/relay?id='+id);
 this.ws.onmessage=async e=>{let m=JSON.parse(e.data);if(m.kind==='registered'){this.open=true;return this.emit('open')}
 if(m.kind==='taken')return this.emit('error',{type:'unavailable-id'});
 if(m.kind==='unavailable')return this.emit('error',{type:'peer-unavailable',peer:m.peer});
 let r=this.raw[m.from];
 if(m.kind==='offer'){r=this.raw[m.from]=new Raw(this,m.from,m.data.label);this.emit('connection',r);await r.remote(m.data.description);try{if(r.peerConnection.signalingState==='closed')return;await r.peerConnection.setLocalDescription(await r.peerConnection.createAnswer());if(r.peerConnection.signalingState!=='closed')this.signal(m.from,'answer',r.peerConnection.localDescription.toJSON())}catch(e){if(r.peerConnection.signalingState!=='closed')throw e}}
 else if(m.kind==='answer'&&r)await r.remote(m.data);
 else if(m.kind==='ice'&&r)await r.iceAdd(m.data);
 };
 }
 signal(to,kind,data){if(this.ws.readyState===WebSocket.OPEN)this.ws.send(JSON.stringify({to,kind,data}))}
 connect(to,opts={}){let r=this.raw[to]=new Raw(this,to,opts.label||'');r.channel(r.peerConnection.createDataChannel('chat'));(async()=>{try{await r.peerConnection.setLocalDescription(await r.peerConnection.createOffer());if(r.peerConnection.signalingState!=='closed')this.signal(to,'offer',{description:r.peerConnection.localDescription.toJSON(),label:r.label})}catch(e){if(r.peerConnection.signalingState!=='closed')throw e}})();return r}
 destroy(){this.disconnected=true;this.open=false;this.ws.close();for(let r of Object.values(this.raw))r.close()}
}
"""
async def test_page(req):
    html=(ROOT/'index.html').read_text().replace('<script src="./vendor/trystero.js"></script>','<script>window.GL_DISABLE_TRYSTERO=true</script>')
    if not LIVE:
        html=html.replace('<script src="./vendor/peer.js"></script>','<script>'+ADAPTER+'</script>')
    # Serve the real HTTP response rather than using route.fulfill: modern
    # Chromium assigns synthetic responses an unknown network address space.
    return web.Response(text=html,content_type='text/html')
async def main():
    app=web.Application()
    app.router.add_get('/relay',relay)
    app.router.add_get('/index.html',test_page)
    app.router.add_static('/',ROOT,show_index=True)
    runner=web.AppRunner(app);await runner.setup()
    await web.TCPSite(runner,'127.0.0.1',8765).start()
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
        async def page():
            context=await browser.new_context()
            p=await context.new_page()
            errors=[]
            def onerror(e):
                errors.append(str(e))
                print('Browser exception:',e,flush=True)
            p.on('pageerror',onerror)
            p.on('console',lambda m:print('Browser console:',m.text,flush=True) if m.type=='error' else None)
            p.on('requestfailed',lambda r:print('Request failed:',r.url,r.failure,flush=True))
            p.on('response',lambda r:print('HTTP error:',r.status,r.url,flush=True) if r.status>=400 else None)
            await p.goto('http://127.0.0.1:8765/index.html')
            try:
                await p.wait_for_function("document.querySelector('#srv').textContent==='Online'",timeout=20000)
            except Exception:
                print('Startup state:',await p.evaluate("()=>({server:document.querySelector('#srv')?.textContent,status:document.querySelector('#status')?.textContent,peer:typeof Peer,identity:typeof GLIdentity,script:[...document.scripts].map(x=>x.src||'inline'),notice:document.querySelector('#notice')?.textContent,log:document.querySelector('#log')?.textContent})"),flush=True)
                raise
            return p,errors
        a,ae=await page();b,be=await page();print('PASS: two isolated browsers registered with '+('public PeerJS' if LIVE else 'local test signaling'),flush=True)
        async def enable_alert_capture(p):
            await p.evaluate("""()=>{
              window.__notificationCalls=[];
              window.Notification=class {
                static permission='granted';
                static async requestPermission(){return 'granted'}
                constructor(title,opts){window.__notificationCalls.push({title,...opts})}
                close(){}
              };
              Object.defineProperty(document,'hidden',{configurable:true,value:true});
              Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:undefined});
            }""")
            await p.locator('#help').click()
            if await p.locator('#notifications-toggle').get_attribute('aria-pressed')!='true':
                await p.locator('#notifications-toggle').click()
            await p.locator('#guide form button').click()
        async def stop_alert_capture(p):
            await p.locator('#help').click()
            await p.locator('#notifications-toggle').click()
            await p.locator('#guide form button').click()
            await p.evaluate("()=>{delete document.hidden;delete navigator.serviceWorker}")
        async def transfer(sender, receiver, size=200001):
            for p in (sender,receiver): await enable_alert_capture(p)
            await sender.locator('#attach:enabled').wait_for()
            assert await sender.evaluate("()=>terminalFiles.view().protocol==='binary'")
            assert await receiver.evaluate("()=>terminalFiles.view().protocol==='binary'")
            data=(bytes((i*31)%256 for i in range(256)) * (size//256+1))[:size]
            await sender.locator('#file-input').set_input_files({'name':'test.bin','mimeType':'application/octet-stream','buffer':data})
            await receiver.locator('#file-accept').wait_for()
            await receiver.wait_for_function("()=>__notificationCalls.filter(n=>n.tag==='ghostlink-file').length===1")
            assert await receiver.evaluate("()=>document.querySelector('#file-request').parentElement.id==='main' && document.querySelector('#file-request').getBoundingClientRect().bottom<=document.querySelector('#entry').getBoundingClientRect().top")
            # On desktop consent is in chat, but transfer status stays below Peer RTT.
            if (receiver.viewport_size['width']>780):
                assert await receiver.evaluate("()=>document.querySelector('#transfer').parentElement.id==='tele' && document.querySelector('#transfer').previousElementSibling.classList.contains('chart')")
            await receiver.locator('#file-decline').click()
            await sender.wait_for_function("document.querySelector('#transfer-status').textContent==='Peer declined file.'")
            await sender.locator('#file-input').set_input_files({'name':'test.bin','mimeType':'application/octet-stream','buffer':data})
            import time
            start=time.monotonic()
            await receiver.locator('#file-accept').wait_for()
            await receiver.wait_for_function("()=>__notificationCalls.filter(n=>n.tag==='ghostlink-file').length===2")
            await receiver.locator('#file-accept').click()
            await receiver.locator('#file-download').wait_for(timeout=90000)
            seconds=time.monotonic()-start
            print(f'Binary WebRTC benchmark: {len(data)/1e6:.2f} MB in {seconds:.2f}s; {len(data)/1e6/max(seconds,0.001):.2f} MB/s',flush=True)
            await sender.wait_for_function("document.querySelector('#transfer-status').textContent==='File delivered.'")
            await sender.wait_for_function("()=>__notificationCalls.filter(n=>n.tag==='ghostlink-delivered').length===1")
            await receiver.wait_for_function("()=>__notificationCalls.filter(n=>n.tag==='ghostlink-received').length===1")
            assert await receiver.evaluate("()=>__notificationCalls.every(n=>!n.body.includes('test.bin'))")
            for p in (sender,receiver): await stop_alert_capture(p)
            async with receiver.expect_download() as event:
                await receiver.locator('#file-download').click()
            download=await event.value
            assert download.suggested_filename=='test.bin'
            assert (await download.path()).read_bytes()==data
            await receiver.locator('#file-dismiss').click()
            await sender.locator('#file-dismiss').click()
            print('PASS: declined file, accepted chunked transfer and byte-exact download',flush=True)
        if LIVE:
            # Probe only the standard app ICE configuration. Never log addresses or credentials.
            probe=await a.evaluate("""async()=>{
                const config=peer.options.config;
                const pc=new RTCPeerConnection({...config,iceTransportPolicy:'relay'});
                const types=new Set(),errors=new Set();
                const done=new Promise(resolve=>{
                  pc.onicecandidate=({candidate})=>{
                    if(!candidate)return resolve();
                    if(candidate.type==='relay')types.add(candidate.relayProtocol||'relay');
                  };
                  pc.onicecandidateerror=e=>errors.add(e.errorCode);
                  setTimeout(resolve,12000);
                });
                try{
                  pc.createDataChannel('test');
                  await pc.setLocalDescription(await pc.createOffer());
                  await done;
                  return {relays:[...types],errors:[...errors],tcp:config.iceServers.some(s=>[].concat(s.urls).some(url=>url.endsWith('?transport=tcp')))};
                }finally{pc.close()}
            }""")
            print('TURN candidate check:',probe,flush=True)
            assert probe['tcp']
        # Verify local notification consent, privacy and foreground suppression
        # without relying on OS notifications or granting actual permission.
        await a.evaluate("""()=>{
          window.__notificationCalls=[];
          window.Notification=class {
            static permission='default';
            static async requestPermission(){this.permission='granted';return 'granted'}
            constructor(title,opts){window.__notificationCalls.push({title,...opts})}
            close(){}
          };
          Object.defineProperty(document,'hidden',{configurable:true,value:true});
          Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:undefined});
        }""")
        await a.locator('#help').click()
        await a.locator('#notifications-toggle').click()
        assert await a.locator('#notifications-toggle').get_attribute('aria-pressed')=='true'
        await a.evaluate("()=>GN.alert('message')")
        assert await a.evaluate("()=>__notificationCalls.length===1 && __notificationCalls[0].body==='New message received.'")
        await a.locator('#notifications-toggle').click()
        assert await a.locator('#notifications-toggle').get_attribute('aria-pressed')=='false'
        await a.evaluate("()=>GN.alert('request')")
        assert await a.evaluate("()=>__notificationCalls.length===1")
        await a.locator('#guide form button').click()
        await a.evaluate("()=>{delete document.hidden;delete navigator.serviceWorker}")
        print('PASS: notifications are opt-in, private, and disable correctly',flush=True)
        # Temporary codes still support cross-context messaging.
        code=await b.locator('#me').inner_text()
        await a.locator('#code').fill(code);await a.locator('#go').click()
        await b.locator('#accept').click(timeout=15000)
        await a.wait_for_function("document.querySelector('#status').textContent==='Linked'")
        assert not await a.locator('#code').is_visible()
        assert await a.evaluate("()=>Math.abs(document.querySelector('#stop').getBoundingClientRect().width-document.querySelector('#remote-fields').getBoundingClientRect().width)<2")
        await a.locator('#text').fill('temporary test');await a.locator('#send').click()
        await b.get_by_text('temporary test',exact=True).wait_for();assert await a.locator('#me').inner_text() in await b.locator('.msg.in small').inner_text();print('PASS: temporary chat',flush=True)
        # Unexpected loss restores the accepted session without another dialog.
        for p in [a,b]:
            await p.wait_for_function("!!conn?.resumeKey")
        await enable_alert_capture(a)
        await a.evaluate("()=>lost(conn,'Simulated transport interruption.')")
        assert await a.locator('#status').text_content()=='Reconnecting'
        for p in [a,b]:
            await p.wait_for_function("linked() && conn.resuming",timeout=40000)
            assert not await p.locator('#request').is_visible()
        await a.wait_for_function("()=>__notificationCalls.filter(n=>n.tag==='ghostlink-reconnected').length===1")
        await stop_alert_capture(a)
        await a.get_by_text('temporary test',exact=True).wait_for()
        await a.locator('#text').fill('after recovery');await a.locator('#send').click()
        await b.get_by_text('after recovery',exact=True).wait_for()
        print('PASS: temporary session recovery, no additional consent, retained log',flush=True)
        await transfer(a,b,20_000_000)
        if not LIVE:
            # Both sides lose their transport; cancelling locally must prevent
            # a queued redial and preserve the chat until the user reconnects.
            await a.evaluate("()=>{lost(conn,'Simulated second interruption.');intentionalStop('Reconnection cancelled.')}")
            await a.wait_for_function("!conn && !recovery")
            await b.wait_for_function("!!recovery")
            await b.locator('#stop').click()
            await asyncio.sleep(2)
            assert await a.evaluate("!conn && !recovery") and await b.evaluate("!conn && !recovery")
            await a.get_by_text('after recovery',exact=True).wait_for()
            await a.locator('#go').click()
            await b.locator('#accept').click(timeout=15000)
            await a.wait_for_function("linked()")
            print('PASS: cancellation prevents redial; a fresh call requires consent',flush=True)
        await a.locator('#stop').click()
        await b.wait_for_function("document.querySelector('#status').textContent==='Standby'")
        assert await a.locator('#code').is_visible()
        assert await a.evaluate('()=>!recovery') and await b.evaluate('()=>!recovery')
        # Permanent identities: share link, save, reconnect, verify, message.
        for p in [a,b]:
            await p.locator('#permanent-mode').click()
            await p.wait_for_function("document.querySelector('#srv').textContent==='Online' && document.querySelector('#permanent-mode').getAttribute('aria-pressed')==='true'")
        key=await b.evaluate("async()=> (await GLIdentity.identity()).pub")
        await b.locator('#my-qr').click()
        assert await b.locator('#identity-qr').evaluate('(c)=>c.width>100')
        # Decode the actual rendered canvas with an independent QR reader when installed.
        try:
            import zxingcpp, io, base64
            from PIL import Image
            png=await b.locator('#identity-qr').evaluate('(c)=>c.toDataURL()')
            result=zxingcpp.read_barcode(Image.open(io.BytesIO(base64.b64decode(png.split(',')[1]))))
            assert result and result.text.endswith('#contact='+key)
            print('PASS: rendered QR independently decoded',flush=True)
        except ImportError:
            print('QR decoder unavailable; canvas size checked only',flush=True)
        await b.locator('#identity-dialog form button').click()
        assert await b.evaluate("""()=>{
            const row=document.querySelector('#permanent-fields .row').getBoundingClientRect();
            const id=document.querySelector('#identity-label').getBoundingClientRect();
            const copy=document.querySelector('#copy-permanent').getBoundingClientRect();
            const qr=document.querySelector('#my-qr').getBoundingClientRect();
            return document.querySelector('#permanent-fields .lab').textContent==='Permanent ID' &&
              document.querySelector('#identity-label').textContent.endsWith('.....') &&
              copy.left>=id.right-1 && qr.top>=copy.bottom-1 &&
              Math.abs(qr.width-row.width)<2 && Math.abs(copy.right-row.right)<2;
        }""")
        await b.set_viewport_size({'width':390,'height':844})
        assert await b.evaluate("""()=>{
            const copy=document.querySelector('#copy-permanent').getBoundingClientRect();
            const qr=document.querySelector('#my-qr').getBoundingClientRect();
            return Math.abs(copy.top-qr.top)<2 && qr.left>=copy.right-1 &&
              document.querySelector('#permanent-actions').getBoundingClientRect().width<=document.querySelector('#permanent-mode').getBoundingClientRect().width+1;
        }""")
        await b.set_viewport_size({'width':1280,'height':720})
        await b.context.grant_permissions(['clipboard-read','clipboard-write'])
        await b.locator('#copy-permanent').click()
        assert await b.evaluate("()=>navigator.clipboard.readText()")==key
        # Reproduce local-file behavior: no async Clipboard API, but selection copy works.
        await b.evaluate("""async()=>{
            window.__testClipboard=navigator.clipboard;
            await window.__testClipboard.writeText("fallback-sentinel");
            Object.defineProperty(navigator,"clipboard",{configurable:true,value:undefined});
        }""")
        await b.locator('#copy-permanent').click()
        assert await b.evaluate("()=>window.__testClipboard.readText()")==key
        assert await b.locator('#copy-permanent span').text_content()=='Copied'
        await b.evaluate("()=>{delete navigator.clipboard;delete window.__testClipboard}")
        print('PASS: permanent public key copied with and without Clipboard API',flush=True)
        # QR link asks for consent before saving; then optional naming.
        link=await b.evaluate("(pub)=>GLIdentity.contactURL(pub)",key)
        await a.goto(link)
        await a.locator('#import-dialog[open]').wait_for()
        assert await a.locator('#contact-count').text_content()=='0'
        await a.locator('#import-cancel').click()
        assert await a.locator('#contact-count').text_content()=='0'
        await a.goto(link)
        await a.locator('#import-dialog[open]').wait_for()
        await a.locator('#import-save').click()
        await a.locator('#contact-dialog[open]').wait_for()
        assert await a.locator('#contact-dialog-title').text_content()=='Name contact'
        assert not await a.locator('#contact-key-fields').is_visible()
        saved=await a.evaluate("()=>JSON.parse(localStorage.getItem('ghostlink.contacts.v1'))")
        assert len(saved)==1 and saved[0]['pub']==key and saved[0]['name'].startswith('Unnamed ')
        await a.locator('#cancel-contact').click()
        assert await a.locator('#contact-count').text_content()=='1'
        # Reopening the same link must not duplicate the contact.
        await a.goto(link)
        await a.locator('#import-dialog[open]').wait_for()
        await a.locator('#import-save').click()
        await a.locator('#contact-dialog[open]').wait_for()
        assert await a.locator('#contact-count').text_content()=='1'
        await a.locator('#contact-name').fill('Bob')
        await a.locator('#save-contact').click()
        await a.get_by_text('Bob',exact=True).wait_for()
        # A subsequent scan preserves the saved name and still leaves one contact.
        await a.evaluate("(pub)=>location.hash='contact='+pub",key)
        await a.locator('#import-dialog[open]').wait_for()
        await a.locator('#import-save').click()
        await a.locator('#contact-dialog[open]').wait_for()
        assert await a.locator('#contact-name').input_value()=='Bob'
        await a.locator('#cancel-contact').click()
        assert await a.locator('#contact-count').text_content()=='1'
        await a.evaluate("()=>location.hash='contact=invalid'")
        await a.wait_for_function("!location.hash")
        assert await a.locator('#contact-count').text_content()=='1'
        print('PASS: QR link navigation, consensual contact saving, optional naming, deduplication and invalid-key rejection',flush=True)
        await a.reload()
        await a.wait_for_function("document.querySelector('#srv').textContent==='Online'")
        await a.get_by_text('Bob',exact=True).wait_for()
        await b.reload()
        await b.wait_for_function("document.querySelector('#srv').textContent==='Online'")
        assert key==await b.evaluate("async()=> (await GLIdentity.identity()).pub")
        print('PASS: contact and non-extractable identity persist after reload',flush=True)
        if not LIVE:
            await a.locator('#contact-details summary').click()
            await a.locator('#contact-details summary').click()
            await a.locator('.contact-presence[data-state=online]').wait_for(timeout=20000)
            assert not await b.locator('#request').is_visible()
            print('PASS: authenticated quiet presence on dropdown',flush=True)
        if not LIVE:
            # Drop the ICE candidates, then ensure both terminals leave Linking
            # without exposing an unverified Accept prompt or losing the saved contact.
            for p in (a,b):
                await p.evaluate("""()=>{
                    window.savedSignal=peer.signal;
                    peer.signal=function(to,kind,data){
                      if(kind!=='ice')return window.savedSignal.call(this,to,kind,data);
                    };
                }""")
            await a.locator('.contact-connect').click()
            await b.wait_for_function("document.querySelector('#status').textContent==='Linking'")
            for p in (a,b):
                assert not await p.locator('#request').is_visible()
                await p.wait_for_function("document.querySelector('#status').textContent==='Standby'",timeout=28000)
                assert 'No working WebRTC route' in await p.locator('#log').inner_text()
                await p.evaluate("()=>{peer.signal=window.savedSignal}")
            print('PASS: blocked ICE on both terminals times out with a route diagnostic, no premature Accept',flush=True)
        await a.locator('.contact-connect').click()
        await b.locator('#request-save').click(timeout=16000)
        await a.wait_for_function("document.querySelector('#notice').textContent.includes('Waiting for the other person')")
        await b.locator('#contact-name').fill('Alice')
        await b.locator('#save-contact').click()
        assert await b.locator('#request').is_visible()
        assert await b.locator('#status').text_content()=='Linking'
        await b.locator('#accept').click(timeout=16000)
        await a.wait_for_function("document.querySelector('#status').textContent==='Linked'")
        assert 'verified key' in await a.locator('#log').inner_text()
        await a.locator('#text').fill('persistent test');await a.locator('#send').click()
        await b.get_by_text('persistent test',exact=True).wait_for()
        assert 'Alice' in await b.locator('.msg.in small').inner_text()
        await b.locator('#text').fill('reply');await b.locator('#send').click()
        await a.get_by_text('reply',exact=True).wait_for()
        assert 'Bob' in await a.locator('.msg.in small').inner_text()
        print('PASS: saved sender names and authenticated WebRTC message',flush=True)
        await a.set_viewport_size({'width':390,'height':844})
        await a.wait_for_function("document.querySelector('#transfer').parentElement.id==='main'")
        await transfer(b,a)
        await a.set_viewport_size({'width':1280,'height':720})
        await a.wait_for_function("document.querySelector('#transfer').parentElement.id==='tele'")
        for p in [a,b]:await p.wait_for_function("!!conn?.resumeKey")
        await b.evaluate("()=>lost(conn,'Simulated receiver network loss.')")
        for p in [a,b]:
            await p.wait_for_function("linked() && conn.resuming && conn.verified",timeout=40000)
            assert not await p.locator('#request').is_visible()
        await b.locator('#text').fill('verified recovery');await b.locator('#send').click()
        await a.get_by_text('verified recovery',exact=True).wait_for()
        print('PASS: permanent session recovery repeats identity proof',flush=True)
        await a.locator('#permanent-stop').click()
        await b.wait_for_function("document.querySelector('#status').textContent==='Standby'")
        # Offline recipient: connect should fail cleanly, retaining the contact.
        await b.locator('#temporary-mode').click()
        await b.wait_for_function("document.querySelector('#srv').textContent==='Online'")
        await a.locator('.contact-connect').click()
        await a.wait_for_function("document.querySelector('#status').textContent==='Standby' && /offline|unavailable|timed out/i.test(document.querySelector('#notice').textContent)",timeout=40000)
        await a.get_by_text('Bob',exact=True).wait_for()
        await b.locator('#permanent-mode').click()
        await b.wait_for_function("document.querySelector('#srv').textContent==='Online'")
        await a.locator('.contact-connect').click()
        await b.locator('#accept').click(timeout=16000)
        await a.wait_for_function("document.querySelector('#status').textContent==='Linked'")
        await a.locator('#permanent-stop').click()
        await b.wait_for_function("document.querySelector('#status').textContent==='Standby'")
        print('PASS: offline recipient retained and reconnect works',flush=True)
        # Network and Contacts are stacked within Connection and expandable on desktop.
        assert await a.evaluate("()=>document.querySelector('#diag').nextElementSibling.id==='contacts' && document.querySelector('#contacts').parentElement.id==='conn'")
        assert await a.locator('#network-details summary').is_visible()
        assert await a.locator('#contact-details summary').is_visible()
        assert await a.locator('#srv').is_visible()
        await a.locator('#network-details summary').click()
        assert not await a.locator('#srv').is_visible()
        await a.locator('#network-details summary').click()
        assert await a.locator('#srv').is_visible()
        await a.locator('#contact-details summary').click()
        assert not await a.locator('#contact-list').is_visible()
        await a.locator('#contact-details summary').click()
        assert await a.locator('#contact-list').is_visible()
        await a.set_viewport_size({'width':390,'height':844})
        await a.wait_for_function("!document.querySelector('#network-details').open")
        assert not await a.locator('#tele').is_visible()
        assert await a.evaluate("()=>document.querySelector('#transfer').parentElement.id==='main' && document.querySelector('#attach').parentElement.classList.contains('box')")
        assert not await a.locator('#srv').is_visible()
        await a.locator('#network-details summary').click()
        assert await a.locator('#srv').is_visible()
        await a.locator('#network-details summary').click()
        assert not await a.locator('#srv').is_visible()
        styles=await a.evaluate("""()=>['#network-details summary','#contact-details summary'].map(x=>{
            const s=getComputedStyle(document.querySelector(x));
            return [s.fontFamily,s.fontSize,s.fontWeight,s.letterSpacing,s.color];
        })""")
        assert styles[0]==styles[1],styles
        await a.set_viewport_size({'width':1280,'height':720})
        await a.wait_for_function("document.querySelector('#network-details').open")
        assert await a.locator('#srv').is_visible()
        assert await a.locator('#network-details summary').is_visible()
        await a.set_viewport_size({'width':390,'height':844})
        await a.wait_for_function("!document.querySelector('#network-details').open")
        print('PASS: desktop and mobile Network/Contacts dropdowns, placement and matching typography',flush=True)
        # Responsive: contacts accessible with telemetry hidden.
        await a.locator('#contact-details summary').click()
        await a.get_by_text('Bob',exact=True).wait_for()
        await a.get_by_role('button',name='Edit',exact=True).click()
        await a.locator('#contact-name').fill('Bob renamed')
        await a.locator('#save-contact').click()
        await a.get_by_text('Bob renamed',exact=True).wait_for()
        a.once('dialog',lambda d:d.accept())
        await a.get_by_role('button',name='Remove',exact=True).click()
        await a.locator('#contact-empty').wait_for()
        print('PASS: mobile contact list, edit and remove',flush=True)
        assert not ae+be, ae+be
        print('PASS: temporary chat, QR rendering/deep link, local contacts, key persistence, authenticated WebRTC messaging, mobile layout')
        await browser.close()
    await runner.cleanup()
if __name__=='__main__':
    asyncio.run(main())
