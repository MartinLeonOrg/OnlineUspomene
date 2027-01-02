from playwright.sync_api import sync_playwright, expect
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from pathlib import Path
import os

root=Path(__file__).resolve().parents[1]/'dist/online-uspomene/browser'
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(root),**kwargs)
    def do_GET(self):
        if not (root/self.path.split('?')[0].lstrip('/')).exists():self.path='/index.html'
        super().do_GET()
    def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True,is_mobile=True)
    page.context.grant_permissions(['camera','microphone'],origin=base)
    page.route('https://fonts.**',lambda r:r.abort())
    def api(r):
        if r.request.url.endswith('/events/demo'):
            r.fulfill(json={'id':1,'slug':'demo','name':'Test','active':True,'options':{'camera':True,'video':True,'gestures':False}},headers={'Access-Control-Allow-Origin':'*'})
        else:r.fulfill(json=[],headers={'Access-Control-Allow-Origin':'*'})
    page.route('https://online-uspomene-api.mciko-wedding.workers.dev/**',api)
    page.add_init_script("""(() => {
      const caps=MediaStreamTrack.prototype.getCapabilities;
      const apply=MediaStreamTrack.prototype.applyConstraints;
      const settings=MediaStreamTrack.prototype.getSettings;
      MediaStreamTrack.prototype.getCapabilities=function(){
        const c=caps.call(this);
        if(this.kind==='video'){
          delete c.focusMode; delete c.pointsOfInterest;
          c.width={min:320,max:1920}; c.height={min:240,max:1080}; c.frameRate={min:1,max:60};
        }
        return c;
      };
      MediaStreamTrack.prototype.getSettings=function(){
        const s=settings.call(this);
        if(this.kind==='video')s.frameRate=30;
        return s;
      };
      MediaStreamTrack.prototype.applyConstraints=function(c){
        // Simulate a browser that accepts the request but fails to apply 60 fps.
        if(this.kind==='video' && c.frameRate?.min>=59)return Promise.resolve();
        return apply.call(this,c);
      };
      const support=navigator.mediaDevices.getSupportedConstraints.bind(navigator.mediaDevices);
      navigator.mediaDevices.getSupportedConstraints=()=>({...support(),pointsOfInterest:false});
    })()""")
    page.goto(base+'/demo')
    page.get_by_placeholder('Vaše ime ili nadimak').fill('Gost')
    page.get_by_role('button',name='Nastavi').click()
    page.get_by_role('button',name='Dodaj fotografije',exact=True).click()
    page.get_by_role('button',name='Fotografiraj kamerom').click()
    page.wait_for_function("document.querySelector('.viewfinder')?.videoWidth>0")
    assert page.locator('.viewfinder').evaluate('v=>v.clientWidth>=innerWidth-1 && v.clientHeight>=innerHeight-1 && getComputedStyle(v).objectFit==="cover"')
    page.touchscreen.tap(195,350)
    expect(page.locator('.camera-error')).to_contain_text('ne omogućuje fokus na dodir')
    page.get_by_role('button',name='Odustani od kamere').click()
    page.get_by_role('button',name='← Povratak').click()
    page.get_by_role('button',name='Dodaj video',exact=True).click()
    page.get_by_role('button',name='Snimi video kamerom').click()
    page.wait_for_function("document.querySelector('.viewfinder')?.videoWidth>0")
    assert page.locator('.viewfinder').evaluate('v=>v.clientWidth>=innerWidth-1 && v.clientHeight>=innerHeight-1 && getComputedStyle(v).objectFit==="cover"')
    page.get_by_role('button',name='Postavke kamere').click()
    expect(page.get_by_role('button',name='4K',exact=True)).to_be_disabled()
    fps60=page.get_by_role('button',name='60',exact=True)
    fps60.click()
    expect(fps60).to_be_disabled()
    expect(fps60).to_have_attribute('aria-pressed','false')
    expect(page.get_by_role('button',name='30',exact=True)).to_have_attribute('aria-pressed','true')
    expect(page.locator('.camera-error')).to_contain_text('60 fps nije dostupno')
    page.get_by_role('button',name='Odustani od kamere').click()
    print('PASS fullscreen photo/video, tap-focus fallback, capability filtering and no fake 60 fps')
    browser.close()
server.shutdown()
