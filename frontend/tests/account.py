from playwright.sync_api import sync_playwright, expect
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from pathlib import Path
import os

root=Path(__file__).resolve().parents[1] / 'dist/online-uspomene/browser'
assert (root/'index.html').exists(), 'Prvo pokrenite npm run build.'
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(root),**kwargs)
    def do_GET(self):
        if not (root/self.path.split('?')[0].lstrip('/')).exists():self.path='/index.html'
        super().do_GET()
    def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
event=None
approved=False
def api(route):
    global event
    request=route.request
    path=request.url.split('/account/')[-1]
    if request.method=='OPTIONS':
        return route.fulfill(status=204,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'GET,POST'})
    if path=='code': data={'challenge':'test'}
    elif path=='verify': data={'token':'test-token'}
    else:
        assert request.headers.get('authorization')=='Bearer test-token'
        if path.startswith('events'):
            event=dict(id=42,slug='test',isActive=True,totalPhotos=0,guestCount=0,storageLimitBytes=5368709120,retentionDays=30,**request.post_data_json)
            data=event
        elif path=='me': data=dict(email='test@example.com',event=event,canCreate=approved)
        else:
            assert path=='logout'
            data={}
    route.fulfill(json=data,headers={'Access-Control-Allow-Origin':'*'})
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':375,'height':812})
    page.on('pageerror',lambda e: print(e))
    page.route('https://fonts.**',lambda route:route.abort())
    page.route('https://accounts.google.com/**',lambda r:r.abort())
    page.route('**/account/**',api)
    page.set_default_timeout(6000)
    page.goto(base+'/dashboard',wait_until='domcontentloaded')
    def click(text):page.get_by_role('button',name=text).click()
    def fits():assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('[name=email]').fill('test@example.com')
    fits()
    click('Pošalji kod')
    page.locator('[name=code]').fill('012345')
    click('Potvrdi i nastavi')
    expect(page.get_by_text('Čekate odobrenje')).to_be_visible()
    expect(page.get_by_role('button',name='Novi događaj')).to_have_count(0)
    approved=True
    click('Provjeri status')
    click('Novi događaj')
    page.locator('[name=name]').fill('Ana i Ivan')
    page.locator('[name=date]').fill('2030-10-10')
    fits()
    page.locator('summary').click()
    picker=page.locator('input[type=file]')
    picker.set_input_files(str(root/'pozivnica1.png'))
    expect(page.get_by_text('Promijeni fotografiju')).to_be_visible(timeout=15000)
    fits()
    click('Ukloni fotografiju')
    expect(page.get_by_text('Odaberi fotografiju')).to_be_visible()
    picker.set_input_files(str(root/'pozivnica1.png'))
    expect(page.get_by_text('Promijeni fotografiju')).to_be_visible(timeout=15000)
    page.locator('textarea').fill('Dobro došli!')
    click('Bordo')
    click('Moderna')
    expect(page.locator('.sample p')).to_have_text('Dobro došli!')
    fits()
    click('Kreiraj događaj')
    expect(page.get_by_text('Otvori stranicu za goste')).to_have_attribute('href','https://onlineuspomene.netlify.app/e/test')
    assert event['options']['color']=='#883f55'
    assert event['options']['cover'].startswith('data:image/jpeg;base64,')
    expect(page.get_by_alt_text('QR kod za goste')).to_be_visible()
    fits()
    page.reload(wait_until='domcontentloaded')
    click('Uredi događaj')
    page.locator('[name=name]').fill('Ana & Ivan')
    page.get_by_text('Knjiga dojmova',exact=True).click()
    click('Spremi promjene')
    expect(page.locator('h1')).to_have_text('Ana & Ivan')
    assert event['options']['book']
    click('Odjava')
    expect(page.locator('[name=email]')).to_be_visible()
    print('PASS account flow, QR, refresh, settings and logout')
    browser.close()
server.shutdown()
