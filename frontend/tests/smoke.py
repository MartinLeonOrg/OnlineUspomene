from playwright.sync_api import sync_playwright, expect
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from pathlib import Path
import base64, json, os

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
png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp1sAAAAASUVORK5CYII=')
events=[dict(id=1,slug='test-event',name='Ana & Marko',eventDate='2027-02-28',isActive=True,totalPhotos=1,pendingPhotos=1,guestCount=0,createdAt='2026-12-27')]
photos=[dict(id=1,key='events/1/photos/test.png',url='https://mock-r2.test/photo.png',guestName='Test gost',message='Pozdrav',status='pending',uploaded='2026-12-27',eventId=1,eventName='Ana & Marko',eventSlug='test-event')]
guests=[]
notes=[]
presigns=0
uploads=0
fail_first=True
def fulfill(route,obj,status=200,content_type='application/json'):
    route.fulfill(status=status,content_type=content_type,headers={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,DELETE,PUT,OPTIONS','access-control-allow-headers':'*'},body=json.dumps(obj) if content_type=='application/json' else obj)
def api(route):
    global presigns,uploads,fail_first,approved
    from urllib.parse import urlparse
    p=urlparse(route.request.url).path; m=route.request.method
    if m=='OPTIONS':return fulfill(route,{})
    if p=='/account/admin-nonce':return fulfill(route,{'nonce':'abc'})
    if p=='/account/admin-google':return fulfill(route,{'token':'test-token'})
    if p.startswith('/admin/') and route.request.headers.get('authorization')!='Bearer test-token':
        return fulfill(route,{'error':'Neautoriziran pristup.'},401)
    if p=='/events/new-test':
        return fulfill(route,dict(events[1],active=True))
    if p=='/events/new-test/book':
        if m=='POST':
            data=route.request.post_data_json
            notes.append(dict(id=1,guest=data['guest'],message=data['message']))
            return fulfill(route,{'ok':True})
        return fulfill(route,notes)
    if p.startswith('/events/new-test/heart/'):return fulfill(route,dict(hearts=1))
    if p.startswith('/events/new-test/original/'):return fulfill(route,png,content_type='application/octet-stream')
    if p=='/admin/logout':return fulfill(route,{})
    if p=='/admin/organizers':return fulfill(route,[dict(id=1,email='test@example.org',state='approved' if approved else 'waiting')])
    if p=='/admin/organizers/1/events' and m=='POST':
        assert approved
        data=route.request.post_data_json
        events.append(dict(options=data.get('options'),id=2,slug='new-test',name=data['name'],eventDate=data.get('eventDate'),isActive=True,totalPhotos=0,pendingPhotos=0,guestCount=0,createdAt='2026-12-27'))
        approved=False
        return fulfill(route,events[-1],201)
    if p.startswith('/admin/organizers/1/'):
        approved=p.endswith('/approve')
        return fulfill(route,{})
    if p=='/admin/dashboard':
        return fulfill(route,{'stats':dict(totalEvents=len(events),activeEvents=sum(x['isActive'] for x in events),totalPhotos=len(photos),pendingPhotos=len(photos),approvedPhotos=0,rejectedPhotos=0,storage=dict(usedGB=0.1,totalGB=100)),'recentPhotos':[dict(id=x['id'],guest=x['guestName'],event=x['eventName'],eventSlug=x['eventSlug'],status=x['status'],time=x['uploaded'],url=x['url']) for x in photos]})
    if p=='/admin/events':
        if m=='GET':return fulfill(route,events)
        data=route.request.post_data_json;events.append(dict(options=data.get('options'),id=2,slug='new-test',name=data['name'],eventDate=data.get('eventDate'),isActive=True,totalPhotos=0,pendingPhotos=0,guestCount=0,createdAt='2026-12-27'))
        return fulfill(route,events[-1],201)
    if p=='/admin/events/1/deactivate':
        events[0]['isActive']=False;return fulfill(route,{'id':1,'isActive':False})
    if p=='/admin/events/1/activate':
        events[0]['isActive']=True;return fulfill(route,{'id':1,'isActive':True})
    if p=='/admin/events/1/regenerate-slug':
        events[0]['slug']='new-code';return fulfill(route,{'id':1,'slug':'new-code','isActive':True})
    if p=='/admin/events/1' and m=='POST':
        events[0].update(route.request.post_data_json);return fulfill(route,events[0])
    if p=='/admin/photos':return fulfill(route,photos)
    if p=='/admin/events/1/guests':
        if m=='GET':return fulfill(route,guests)
        data=route.request.post_data_json;guests.append(dict(id=1,eventId=1,invited=True,createdAt='2026-12-27',**data))
        return fulfill(route,guests[-1],201)
    if p=='/admin/guests/1' and m=='DELETE':guests.clear();return fulfill(route,{'ok':True})
    if p in ('/events/test-event','/events/demo'):return fulfill(route,{'id':1,'slug':'test-event','name':'Ana & Marko','eventDate':'2027-02-28','active':True})
    if p=='/events/inactive':return fulfill(route,{'id':2,'slug':'inactive','name':'Neaktivan','eventDate':None,'active':False})
    if p.startswith('/events/') and p.endswith('/upload'):
        presigns+=1
        assert route.request.headers.get('x-upload-id')
        assert route.request.headers.get('x-upload-batch')
        if fail_first:
            fail_first=False;return fulfill(route,{'error':'Test failure'},500)
        uploads+=1;return fulfill(route,{'id':uploads+1,'key':'events/1/photos/test.png'},201)
    if p.startswith('/events/') and (p.endswith('/photos') or p.endswith('/media')) and m=='GET':
        return fulfill(route,photos)
    return fulfill(route,{'error':'Nije pronađeno'},404)
def r2(route):
    global fail_first
    if route.request.method=='OPTIONS':return fulfill(route,{})
    if route.request.method=='PUT':
        if fail_first:
            fail_first=False;return fulfill(route,{},500)
        return fulfill(route,{})
    fixture_dir = Path(__file__).resolve().parents[2] / 'backend/tests/fixtures'
    if route.request.url.endswith('video.mp4'):
        return fulfill(route,(fixture_dir/'video.mp4').read_bytes(),content_type='video/mp4')
    if route.request.url.endswith('voice.webm'):
        return fulfill(route,(fixture_dir/'voice.webm').read_bytes(),content_type='audio/webm')
    return fulfill(route,png,content_type='image/png')

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    page=browser.new_page(viewport={'width':1366,'height':900})
    page.context.grant_permissions(['camera','microphone'], origin=base)
    page.set_default_timeout(6000)
    expect.set_options(timeout=6000)
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    page.on('dialog',lambda d:d.accept())
    page.route('https://online-uspomene-api.mciko-wedding.workers.dev/**',api)
    page.route('https://mock-r2.test/**',r2)
    page.route('https://fonts.googleapis.com/**',lambda r:r.fulfill(status=200,body='',content_type='text/css'))
    approved=False
    page.route('https://accounts.google.com/gsi/client',lambda r:r.fulfill(content_type='application/javascript',body='''window.google={accounts:{id:{initialize(o){this.opts=o},renderButton(el){let b=document.createElement("button");b.textContent="Test Google";b.onclick=()=>this.opts.callback({credential:"mock"});el.append(b)}}}}'''))
    page.goto(base)
    expect(page.get_by_text('Uspomena koja',exact=False)).to_be_visible()
    page.get_by_role('button',name='Pošalji upit').click()
    expect(page.get_by_text('Kontakt forma još nije povezana',exact=False)).to_be_visible()
    page.goto(base+'/demo')
    page.get_by_placeholder('Vaše ime ili nadimak').fill('Test gost')
    page.get_by_role('button',name='Nastavi').click()
    expect(page.get_by_text('Ana & Marko',exact=True)).to_be_visible()
    page.get_by_role('button',name='Galerija uspomena').click()
    expect(page.get_by_alt_text('Fotografija s događaja')).to_be_visible()
    page.get_by_alt_text('Fotografija s događaja').click()
    expect(page.locator('.viewer .credit')).to_contain_text('Test gost')
    expect(page.locator('.viewer .credit')).to_contain_text('2026')
    expect(page.locator('.viewer')).not_to_contain_text('test.png')
    page.keyboard.press('Escape')
    expect(page.locator('.viewer')).not_to_be_visible()
    page.goto(base+'/e/test-event')
    page.get_by_placeholder('Vaše ime ili nadimak').fill('Test gost')
    page.get_by_role('button',name='Nastavi').click()
    expect(page.get_by_text('Ana & Marko',exact=True)).to_be_visible()
    page.set_viewport_size({'width':390,'height':844})
    page.get_by_role('button',name='Dodaj fotografije',exact=True).click()
    page.locator('input[type=file]').set_input_files([{'name':'one.png','mimeType':'image/png','buffer':png},{'name':'two.png','mimeType':'image/png','buffer':png}])
    page.get_by_placeholder('Želimo vam sve najbolje...').fill('Čestitamo!')
    page.get_by_role('button',name='Pošalji fotografije').click()
    expect(page.get_by_role('alert')).to_contain_text('1 od 2')
    page.get_by_role('button',name='Pokušaj ponovno').click()
    expect(page.get_by_text('Vaše uspomene uspješno su dodane',exact=False)).to_be_visible()
    assert uploads==2 and presigns==3,(uploads,presigns)
    # Browser media upload, recording preview, and mixed gallery.
    fixtures = Path(__file__).resolve().parents[2] / 'backend/tests/fixtures'
    # CDP can omit the body of disk-backed File uploads. Record the actual
    # Blob passed to XMLHttpRequest.send in the test browser instead.
    page.evaluate('''() => {
        const send = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.send = function(body) {
            if (body instanceof Blob) window.__testUploadBlob = body;
            return send.call(this, body);
        };
    }''')
    def last_blob():
        return base64.b64decode(page.evaluate('''async () => {
            const bytes = new Uint8Array(await window.__testUploadBlob.arrayBuffer());
            let text = '';
            for (let i=0; i<bytes.length; i+=32768)
                text += String.fromCharCode(...bytes.subarray(i,i+32768));
            return btoa(text);
        }'''))
    page.get_by_role('button',name='← Povratak').click()
    page.get_by_role('button',name='Dodaj video',exact=True).click()
    page.locator('input[type=file]').evaluate('''el => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(90*1024*1024+1)],'large.mp4',{type:'video/mp4'}));
        el.files = dt.files;
        el.dispatchEvent(new Event('change'));
    }''')
    expect(page.get_by_text('Video prelazi 90 MB',exact=False)).to_be_visible()
    expect(page.get_by_role('button',name='Pošalji video')).to_be_disabled()
    expect(page.get_by_text('Spremi original')).to_be_visible()
    page.locator('input[type=file]').set_input_files([dict(name=f'v{i}.m4v',mimeType='video/x-m4v',buffer=(fixtures/'video.mp4').read_bytes()) for i in range(30)])
    expect(page.locator('app-video-editor')).to_have_count(30)
    expect(page.get_by_role('button',name='Pošalji video')).to_be_enabled()
    page.get_by_role('button',name='Pregled',exact=True).first.click()
    expect(page.locator('.upload-preview video')).to_be_visible()
    page.get_by_role('button',name='Ukloni datoteku 1',exact=True).click()
    expect(page.locator('app-video-editor')).to_have_count(29)
    page.locator('input[type=file]').set_input_files(str(fixtures/'video.mp4'))
    with page.expect_request(lambda r:r.method=='POST' and r.url.endswith('/media/upload')) as video_request:
        page.get_by_role('button',name='Pošalji video').click()
    assert video_request.value.headers['content-type']=='video/mp4'
    assert last_blob() == (fixtures/'video.mp4').read_bytes()
    expect(page.get_by_text('Vaše uspomene uspješno su dodane',exact=False)).to_be_visible()
    page.get_by_role('button',name='← Povratak').click()
    expect(page.get_by_role('button',name='Snimi glasovnu poruku')).to_have_count(0)
    # Live camera uses the actual stream dimensions and leaves the guest in
    # control of uploading. The fake device is only for local browser testing.
    page.get_by_role('button',name='Dodaj fotografije',exact=True).click()
    page.get_by_role('button',name='Fotografiraj kamerom').click()
    page.wait_for_function("document.querySelector('.viewfinder')?.videoWidth > 0")
    page.get_by_role('button',name='Postavke kamere').click()
    page.get_by_role('button', name='Isključena',exact=True).click()
    expect(page.locator('.gridlines')).to_be_visible()
    page.get_by_role('button',name='1:1',exact=True).click()
    page.get_by_role('button',name='Crno-bijelo',exact=True).click()
    page.get_by_role('button', name='3 s',exact=True).click()
    page.get_by_role('button',name='Snimi fotografiju',exact=True).click()
    expect(page.locator('.frame strong')).to_be_visible()
    expect(page.locator('.counter')).to_have_text('1 / 30',timeout=15000)
    page.evaluate("window.firstTrack=document.querySelector('.viewfinder').srcObject.getVideoTracks()[0]")
    page.get_by_role('button',name='Pregled zadnje fotografije').click()
    expect(page.locator('.review img')).to_be_visible()
    page.wait_for_function("document.querySelector('.review img')?.naturalWidth > 0")
    assert page.locator('.review img').evaluate('''img=>{
        const c=document.createElement('canvas'), ctx=c.getContext('2d');
        ctx.drawImage(img,0,0,10,10);
        const data=ctx.getImageData(0,0,10,10).data;
        return img.naturalWidth===img.naturalHeight && data.every((v,i)=> i%4!==0 || Math.abs(v-data[i+1])+Math.abs(v-data[i+2])<6);
    }''')
    first=page.locator('.review img').get_attribute('src')
    page.get_by_role('button',name='Nastavi fotografirati').click()
    page.get_by_role('button',name='Postavke kamere').click()
    page.get_by_role('button',name='Bez',exact=True).click()
    page.get_by_role('button',name='Postavke kamere').click()
    expect(page.get_by_role('button',name='Svjetlo kamere')).to_be_visible()
    page.get_by_role('button',name='2×',exact=True).click()
    expect(page.get_by_role('button',name='2×',exact=True)).to_have_attribute('aria-pressed','true')
    page.get_by_role('button',name='Snimi fotografiju',exact=True).click()
    expect(page.locator('.counter')).to_have_text('2 / 30',timeout=15000)
    assert page.locator('.viewfinder').evaluate('v=>v.srcObject.getVideoTracks()[0]===window.firstTrack && window.firstTrack.readyState==="live"')
    page.get_by_role('button',name='Gotovo',exact=True).click()
    assert page.locator('.viewfinder').evaluate('v => v.srcObject === null && window.firstTrack.readyState==="ended"')
    expect(page.locator('.thumb')).to_have_count(2,timeout=15000)
    assert page.locator('.thumb').first.get_attribute('src')==first
    page.locator('input[type=file]').set_input_files([dict(name='extra.png',mimeType='image/png',buffer=png)])
    expect(page.locator('.thumb')).to_have_count(3)
    page.get_by_role('button',name='Ukloni datoteku 3',exact=True).click()
    expect(page.locator('.thumb')).to_have_count(2)
    before=uploads
    with page.expect_request(lambda r:r.method=='POST' and r.url.endswith('/upload') and not r.url.endswith('/media/upload')) as photo_request:
        page.get_by_role('button',name='Pošalji fotografije').click()
    expect(page.get_by_text('Vaše uspomene uspješno su dodane',exact=False)).to_be_visible()
    assert uploads==before+2
    assert photo_request.value.headers['content-type'].startswith('image/')
    photo_bytes = last_blob()
    assert len(photo_bytes) > 100
    if os.environ.get('CAMERA_TEST_PHOTO'):
        Path(os.environ['CAMERA_TEST_PHOTO']).write_bytes(photo_bytes)
    expect(page.get_by_text('Vaše uspomene uspješno su dodane',exact=False)).to_be_visible()
    page.get_by_role('button',name='← Povratak').click()
    page.get_by_role('button',name='Dodaj video',exact=True).click()
    page.get_by_role('button',name='Snimi video kamerom').click()
    page.wait_for_function("document.querySelector('.viewfinder')?.videoWidth > 0")
    page.evaluate("window.testCamera = document.querySelector('.viewfinder')")
    page.get_by_role('button',name='Postavke kamere').click()
    assert page.locator('.viewfinder').evaluate('v => v.clientHeight >= innerHeight-1 && v.clientWidth >= innerWidth-1 && getComputedStyle(v).objectFit==="cover"')
    # A fake camera may advertise any range; never claim an unsupported mode.
    fourk=page.get_by_role('button',name='4K',exact=True)
    if fourk.is_enabled():
        fourk.click()
        page.wait_for_function("""()=>{const b=[...document.querySelectorAll('.options button')].find(x=>x.textContent.trim()==='4K');return b&&(b.getAttribute('aria-pressed')==='true'||(b.disabled&&document.querySelector('.camera-error')?.textContent.includes('nije dostupno')))}""")
        if fourk.get_attribute('aria-pressed')=='true':
            assert page.locator('.viewfinder').evaluate('v=>{const s=v.srcObject.getVideoTracks()[0].getSettings();return Math.max(s.width,s.height)>=3840 && Math.min(s.width,s.height)>=2160}')
        else:
            expect(page.locator('.camera-error')).to_contain_text('nije dostupno')
    if page.get_by_role('button',name='720p').is_enabled():
        page.get_by_role('button',name='720p').click()
    page.get_by_role('button',name='12',exact=True).click()
    expect(page.locator('.dock')).to_contain_text('12 Mb/s')
    page.get_by_role('button',name='Postavke kamere').click()
    page.get_by_role('button',name='2×',exact=True).click()
    page.get_by_role('button',name='Započni snimanje videa').click()
    expect(page.get_by_role('status').filter(has_text='Snimanje')).to_be_visible()
    expect(page.locator('dialog[open]')).to_be_visible()
    expect(page.locator('.rec')).to_contain_text('MB')
    page.wait_for_timeout(1000)
    page.get_by_role('button',name='Pauza',exact=True).click()
    expect(page.locator('.rec')).to_contain_text('Pauza')
    page.get_by_role('button',name='Nastavi',exact=True).click()
    page.wait_for_timeout(1000)
    page.get_by_role('button',name='Zaustavi snimanje').click()
    expect(page.locator('.upload-preview video[controls]')).to_be_visible(timeout=15000)
    page.wait_for_function("document.querySelector('.upload-preview video')?.readyState >= 2")
    assert page.evaluate("window.testCamera.srcObject === null")
    page.locator('.upload-preview video').evaluate('v => v.play()')
    page.wait_for_function("document.querySelector('.upload-preview video')?.currentTime > 0.1")
    page.locator('.upload-preview video').evaluate('v => v.pause()')
    original = page.locator('.upload-preview video').get_attribute('src')
    page.get_by_role('button',name='Uredi video').click()
    expect(page.locator('app-video-editor input').last).to_be_visible(timeout=12000)
    expect(page.get_by_role('button',name='Pošalji video')).to_be_disabled()
    page.locator('app-video-editor input').last.fill('0.8')
    page.get_by_role('button',name='Skrati i smanji').click()
    expect(page.get_by_role('button',name='Vrati original')).to_be_visible(timeout=20000)
    assert original != page.locator('.upload-preview video').get_attribute('src')
    page.wait_for_function("document.querySelector('.upload-preview video')?.readyState >= 2")
    assert page.locator('.upload-preview video').evaluate('v => v.duration > 0 && v.duration < 1.1')
    expect(page.get_by_text('Spremi original')).to_be_visible()
    with page.expect_request(lambda r:r.method=='POST' and r.url.endswith('/media/upload')) as camera_video_request:
        page.get_by_role('button',name='Pošalji video').click()
    assert camera_video_request.value.headers['content-type'] in ('video/mp4','video/webm')
    camera_video_bytes = last_blob()
    assert len(camera_video_bytes) > 100
    if os.environ.get('CAMERA_TEST_VIDEO'):
        Path(os.environ['CAMERA_TEST_VIDEO']).write_bytes(camera_video_bytes)
    expect(page.get_by_text('Vaše uspomene uspješno su dodane',exact=False)).to_be_visible()
    photos.extend([
        dict(photos[0],id=5,guestName='Ivana',uploaded='2026-12-29 13:15:00'),
        dict(photos[0],id=3,key='events/1/videos/test.mp4',url='https://mock-r2.test/video.mp4',mediaType='video'),
        dict(photos[0],id=4,key='events/1/audio/test.webm',url='https://mock-r2.test/voice.webm',mediaType='audio')
    ])
    page.get_by_role('button',name='Otvori galeriju').click()
    page.get_by_role('button',name='Video',exact=True).click()
    expect(page.locator('.guest-photo')).to_have_count(1)
    page.locator('.guest-photo').click()
    expect(page.locator('video[controls]')).to_be_visible()
    page.get_by_role('button',name='Zatvori pregled uspomene').click()
    expect(page.get_by_role('button',name='Glasovne poruke',exact=True)).to_have_count(0)
    page.get_by_role('button',name='Sve',exact=True).click()
    expect(page.locator('.guest-photo')).to_have_count(3)
    page.get_by_role('button',name='Fotografije',exact=True).click()
    page.locator('.guest-photo').first.click()
    expect(page.locator('.credit')).to_contain_text('Ivana')
    page.keyboard.press('ArrowRight')
    expect(page.locator('.credit')).to_contain_text('Test gost')
    page.get_by_role('button',name='Prethodna uspomena').click()
    expect(page.locator('.credit')).to_contain_text('Ivana')
    page.locator('.stage').evaluate('''el => {
        const t=x=>new Touch({identifier:1,target:el,clientX:x,clientY:120});
        el.dispatchEvent(new TouchEvent('touchstart',{touches:[t(260)]}));
        el.dispatchEvent(new TouchEvent('touchend',{changedTouches:[t(80)]}));
    }''')
    expect(page.locator('.credit')).to_contain_text('Test gost')
    expect(page.locator('.counter')).to_contain_text('2 / 2')
    page.keyboard.press('Escape')
    expect(page.locator('audio[controls]')).to_have_count(0)
    print('original video, live photo/video camera, guest audio hidden passed',flush=True)
    page.goto(base+'/e/inactive')
    expect(page.get_by_text('Ova stranica trenutno nije aktivna',exact=False)).to_be_visible()
    page.goto(base+'/e/unknown')
    expect(page.get_by_text('Stranica nije pronađena')).to_be_visible()
    page.set_viewport_size({'width':1366,'height':900})
    page.goto(base+'/admin')
    page.get_by_text('Test Google').click()
    page.get_by_role('button',name='Korisnici').click()
    page.get_by_role('button',name='Odobri događaj').click()
    page.get_by_role('button',name='Povuci odobrenje').click()
    expect(page.get_by_role('button',name='Odobri događaj')).to_be_visible()
    page.get_by_role('button',name='Dashboard').click()
    expect(page.get_by_role('heading',name='Dashboard')).to_be_visible()
    expect(page.get_by_text('Ana & Marko',exact=True).first).to_be_visible()
    print('admin dashboard passed',flush=True)
    page.get_by_role('button',name='Korisnici').click()
    page.get_by_role('button',name='Odobri događaj').click()
    page.get_by_role('button',name='Kreiraj za korisnika').click()
    page.get_by_label('Naziv',exact=True).fill('Novi događaj')
    page.get_by_label('Dodavanje videa').uncheck()
    page.get_by_label('Foto izazovi',exact=True).check()
    expect(page.get_by_role('button',name='Spremi',exact=True)).to_be_disabled()
    page.get_by_role('button',name='+ Fotografiraj mladence').click()
    page.get_by_label('Vlastiti izazov').fill('Prvi ples')
    page.get_by_role('button',name='Dodaj izazov').click()
    for feature in ['Knjiga dojmova','Fotokabina s tri fotografije','Reakcije srcem','Filtriranje po gostu','Projekcija fotografija uživo']:
        page.get_by_label(feature,exact=True).check()
    page.get_by_role('button',name='Spremi',exact=True).click()
    expect(page.get_by_text('Novi događaj',exact=True).last).to_be_visible()
    assert events[1]['options']['challenges']==['Fotografiraj mladence','Prvi ples']
    print('create passed',flush=True)
    page.locator('.sidebar-item').filter(has_text='Događaji').click()
    page.get_by_role('row').filter(has_text='Ana & Marko').get_by_role('button',name='Uredi').click()
    page.get_by_label('Naziv događaja').fill('Ana & Marko 2027')
    page.get_by_role('button',name='Spremi promjene').click()
    expect(page.get_by_text('Ana & Marko 2027',exact=True)).to_be_visible()
    print('edit passed',flush=True)
    page.get_by_role('row').filter(has_text='Ana & Marko 2027').get_by_role('button',name='Pozivnice').click()
    expect(page.get_by_alt_text('QR kod za Ana & Marko 2027')).to_be_visible()
    page.get_by_role('button',name='Deaktiviraj').click()
    expect(page.get_by_text('Događaj je deaktiviran',exact=True)).to_be_visible()
    page.get_by_role('button',name='Aktiviraj').click()
    page.get_by_role('button',name='Regeneriraj QR (rotira link)').click()
    expect(page.get_by_text('https://onlineuspomene.netlify.app/e/new-code')).to_be_visible()
    print('QR passed',flush=True)
    page.locator('.modal-close').click()
    page.get_by_role('row').filter(has_text='Ana & Marko 2027').get_by_role('button',name='Uspomene').click()
    expect(page.get_by_text('Test gost',exact=True).first).to_be_visible()
    expect(page.locator('.gallery-large-card video[controls]')).to_be_visible()
    expect(page.locator('.gallery-large-card audio[controls]')).to_be_visible()
    print('photo folders passed',flush=True)
    page.locator('.sidebar-item').filter(has_text='Gosti').click()
    page.locator('select').select_option('1')
    page.get_by_placeholder('Ime gosta').fill('Gost 1')
    page.get_by_role('button',name='Dodaj gosta').click()
    expect(page.get_by_text('Gost 1',exact=True)).to_be_visible()
    page.get_by_role('button',name='Odjava').click()
    expect(page.get_by_text('Test Google')).to_be_visible()
    assert not errors,errors
    page.goto(base+'/e/new-test')
    page.get_by_placeholder('Vaše ime ili nadimak').fill('Nina')
    page.get_by_role('button',name='Nastavi').click()
    expect(page.get_by_role('button',name='Dodaj video')).to_have_count(0)
    page.get_by_role('button',name='Knjiga dojmova').click()
    page.get_by_label('Čestitka').fill('Sretno!')
    page.get_by_role('button',name='Objavi kao Nina').click()
    expect(page.locator('.book article')).to_contain_text('Sretno!')
    page.get_by_role('button',name='← Natrag').click()
    page.get_by_role('button',name='Prvi ples').click()
    expect(page.locator('.challenge')).to_contain_text('Prvi ples')
    page.get_by_role('button',name='Fotografiraj kamerom').click()
    page.get_by_role('button',name='Fotokabina',exact=True).click()
    page.get_by_role('button',name='Snimi fotografiju',exact=True).click()
    expect(page.locator('.counter')).to_have_text('1 / 30',timeout=45000)
    page.get_by_role('button',name='Gotovo',exact=True).click()
    page.wait_for_function("document.querySelector('.upload-preview img')?.naturalWidth===1080")
    with page.expect_request(lambda r:r.method=='POST' and r.url.endswith('/upload')) as task:
        page.get_by_role('button',name='Pošalji fotografije').click()
    assert task.value.headers['x-challenge']=='Prvi%20ples'
    page.get_by_role('button',name='Otvori galeriju').click()
    page.get_by_label('Gost',exact=True).select_option('Test gost')
    page.get_by_role('button',name='Fotografije',exact=True).click()
    page.locator('.guest-photo').first.click()
    page.locator('.heart').click()
    expect(page.locator('.heart')).to_contain_text('♥ 1')
    page.keyboard.press('Escape')
    page.get_by_role('button',name='Pokreni projekciju').click()
    expect(page.locator('dialog.showing')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.get_by_role('button',name='ZIP ·')).to_have_count(0)
    assert not errors,errors
    print('PASS: custom challenges, booth, book, hearts, guest filter, slideshow and no guest ZIP')
    print('PASS: home, demo, guest event, gallery/lightbox, partial upload retry, inactive/missing event, admin auth, create/edit, QR, rotate link, photos, guests, logout.')
    browser.close()
server.shutdown()
