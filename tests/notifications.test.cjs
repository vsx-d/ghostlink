const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('js/notifications.js','utf8');

function harness({enabled=true,hidden=true,permission='granted',worker=false}={}){
 const calls=[],storage=new Map(enabled?[['ghostlink.notifications.v1','1']]:[]);
 const els={'notifications-toggle':{setAttribute(k,v){this[k]=v}},'notifications-status':{}};
 class Notification {
  static permission=permission;
  static async requestPermission(){return this.permission='granted'}
  constructor(title,opts){calls.push({title,...opts,via:'window'})}
  close(){}
 }
 const registration={active:{},async showNotification(title,opts){calls.push({title,...opts,via:'worker'})},async getNotifications(){return []}};
 const env=vm.createContext({Notification,URL,Date,location:{href:'https://example.test/ghostlink/'},
   localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
   navigator:worker?{serviceWorker:{getRegistration:async()=>registration}}:{},
   window:{isSecureContext:true,addEventListener(){},focus(){}},
   document:{hidden,hasFocus:()=>!env.document.hidden,addEventListener(){}},$:k=>els[k]});
 vm.runInContext(source+'\nGN.init();',env);
 return {env,calls,els,storage,run:src=>vm.runInContext(src,env)};
}
test('notifications respect opt-in, permission and visible foreground',async()=>{
 const h=harness({enabled:false,permission:'default'});
 await h.run('GN.alert("request")');assert.equal(h.calls.length,0);
 await h.els['notifications-toggle'].onclick();
 assert.equal(h.storage.get('ghostlink.notifications.v1'),'1');
 await h.run('GN.alert("request")');assert.equal(h.calls.length,1);
 h.env.document.hidden=false;
 await h.run('GN.alert("reconnected")');assert.equal(h.calls.length,1);
 h.env.document.hidden=true;h.env.Notification.permission='denied';
 await h.run('GN.alert("reconnected")');assert.equal(h.calls.length,1);
 h.env.Notification.permission='granted';
 await h.els['notifications-toggle'].onclick();
 assert.equal(h.storage.get('ghostlink.notifications.v1'),'0');
 await h.run('GN.alert("reconnected")');assert.equal(h.calls.length,1);
});
for(const worker of [false,true])test('all file completion and reconnect alerts are private, deduplicated, via '+(worker?'SW':'window'),async()=>{
 const h=harness({worker});
 h.env.file={id:'a',phase:'incoming',direction:'in',name:'secret.txt'};
 await h.run('GN.transfer(file)');await h.run('GN.transfer(file)');
 h.env.file.phase='receiving';await h.run('GN.transfer(file)');
 h.env.file.phase='complete';await h.run('GN.transfer(file)');await h.run('GN.transfer(file)');
 h.env.file={id:'b',phase:'complete',direction:'out',name:'private.pdf'};
 await h.run('GN.transfer(file)');await h.run('GN.transfer(file)');
 await h.run('GN.alert("reconnected")');await h.run('GN.alert("message")');await h.run('GN.alert("message")');
 assert.deepEqual(h.calls.map(n=>n.tag),['ghostlink-file','ghostlink-received','ghostlink-delivered','ghostlink-reconnected','ghostlink-message']);
 assert.ok(h.calls.every(n=>n.via===(worker?'worker':'window')&&!/secret|private\.pdf/.test(n.body)));
 h.env.file={id:'c',phase:'incoming',direction:'in'};
 await h.run('GN.transfer(file)');assert.equal(h.calls.at(-1).tag,'ghostlink-file');
});
test('foreground or disabled transfer never generates a stale notification when re-rendered',async()=>{
 const h=harness({hidden:false});
 h.env.file={id:'a',phase:'incoming',direction:'in'};
 await h.run('GN.transfer(file)');h.env.document.hidden=true;
 await h.run('GN.transfer(file)');assert.equal(h.calls.length,0);
 h.env.file={id:'b',phase:'failed',direction:'out'};
 await h.run('GN.transfer(file)');assert.equal(h.calls.length,0);
});
