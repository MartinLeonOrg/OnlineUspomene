from playwright.sync_api import sync_playwright, expect
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from pathlib import Path
import os, zipfile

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
multipart=False
media=[dict(id=i,kind=k,mime=m,bytes=3,url='https://mock-r2.invalid/photo.jpg',guest='Gost '+str(i),originalName='uspomena-'+str(i),hidden=False,uploaded='2030-10-10') for i,k,m in [(1,'photo','image/jpeg'),(2,'audio','audio/webm'),(3,'video','video/mp4')]]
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
        if path.startswith('events/42/gallery?'):
            kind=path.split('kind=')[-1].split('&')[0]
            data={'items':[x for x in media if kind=='all' or x['kind']==kind],'next':None}
        elif path=='events/42/gallery':
            payload=request.post_data_json
            for item in media[:]:
                if item['id'] in payload['ids']:
                    if payload['action']=='delete': media.remove(item)
                    else: item['hidden']=payload['action']=='hide'
            event['totalMedia']=len(media)
            event['totalPhotos']=sum(not x['hidden'] for x in media)
            data={'ok':True}
        elif path.startswith('events/42/archive?'):
            assert 'includeHidden=1' in path
            data={'items':[dict(id=x['id'],mime=x['mime'],bytes=80000000 if multipart else x['bytes']) for x in media]}
        elif path.startswith('events/42/archive/'):
            return route.fulfill(body=b'abc',headers={'Access-Control-Allow-Origin':'*'})
        elif path.startswith('events'):
            event=dict(id=42,slug='test',isActive=True,totalPhotos=3,guestCount=8,usedBytes=1572864,available=True,expiresAt="2030-11-09T00:00:00Z",storageLimitBytes=5368709120,retentionDays=30,**request.post_data_json)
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
    page.on('dialog',lambda dialog:dialog.accept())
    page.route('https://mock-r2.invalid/**',lambda r:r.fulfill(status=200,body=b'abc',content_type='image/jpeg'))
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
    expect(page.get_by_role('button',name='Kreiraj samostalno')).to_have_count(0)
    approved=True
    click('Provjeri status')
    click('Kreiraj samostalno')
    page.locator('[name=name]').fill('Ana i Ivan')
    page.locator('[name=date]').fill('2030-10-10')
    fits()
    page.locator('summary').click()
    click('Vjenčanje')
    expect(page.locator('textarea')).to_have_value('Hvala što ste s nama! Pokažite nam kako je naš dan izgledao kroz vaše oči.')
    click('Rođendan')
    click('Vrati prethodni izgled')
    expect(page.locator('textarea')).to_have_value('')
    page.locator('textarea').fill('Naša poruka')
    click('Krštenje')
    expect(page.locator('textarea')).to_have_value('Naša poruka')
    fits()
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
    click('QR i pozivnice')
    expect(page.get_by_text('Otvori stranicu za goste')).to_have_attribute('href','https://onlineuspomene.netlify.app/e/test')
    assert event['options']['color']=='#883f55'
    assert event['options']['cover'].startswith('data:image/jpeg;base64,')
    expect(page.get_by_alt_text('QR kod za goste')).to_be_visible()
    with page.expect_download() as invitation:
        click('Preuzmi pozivnice (PDF)')
    assert Path(invitation.value.path()).read_bytes().startswith(b'%PDF-1.4')
    fits()
    page.reload(wait_until='domcontentloaded')
    click('Uredi događaj')
    page.locator('[name=name]').fill('Ana & Ivan')
    page.get_by_text('Knjiga dojmova',exact=True).click()
    click('Spremi promjene')
    expect(page.locator('h1')).to_have_text('Ana & Ivan')
    assert event['options']['book']
    expect(page.get_by_text('1,5 MB od 5 GB')).to_be_visible()
    fits()
    click('Uspomene ·')
    with page.expect_download() as result:
        click('Preuzmi sve (ZIP)')
    with zipfile.ZipFile(result.value.path()) as archive:
        assert archive.namelist()==['uspomena-1.jpg','uspomena-2.webm','uspomena-3.mp4']
        assert archive.testzip() is None
    multipart=True
    click('Preuzmi sve (ZIP)')
    expect(page.get_by_role('button',name='ZIP 3 / 3')).to_be_visible()
    fits()
    multipart=False
    expect(page.locator('.gallery-grid article')).to_have_count(3)
    fits()
    page.get_by_role('button',name='Videozapisi',exact=True).click()
    expect(page.locator('.gallery-grid article')).to_have_count(1)
    page.locator('.gallery-grid input').check()
    with page.expect_download() as result:
        click('ZIP odabranih')
    with zipfile.ZipFile(result.value.path()) as archive:
        assert archive.namelist()==['uspomena-3.mp4']
        assert archive.read('uspomena-3.mp4')==b'abc'
    click('Sakrij')
    expect(page.locator('.hidden-media')).to_have_text('Skriveno')
    page.locator('.gallery-grid input').check()
    page.get_by_role('button',name='Prikaži',exact=True).click()
    expect(page.locator('.hidden-media')).to_have_count(0)
    with page.expect_download() as single:
        click('Preuzmi uspomenu 3')
    assert Path(single.value.path()).read_bytes()==b'abc'
    page.locator('.gallery-grid input').check()
    page.get_by_role('button',name='Obriši',exact=True).click()
    expect(page.locator('.gallery-grid article')).to_have_count(0)
    assert len(media)==2
    event['available']=False
    click('Pregled')
    click('Osvježi ↻')
    expect(page.get_by_text('Galerija je istekla',exact=False)).to_be_visible()
    expect(page.get_by_role('button',name='Preuzmi sve (ZIP)')).to_have_count(0)
    click('Odjava')
    expect(page.locator('[name=email]')).to_be_visible()
    print('PASS account flow, ZIP (all/selected), gallery filters, hide/show, original download, deletion and logout')
    browser.close()
server.shutdown()
