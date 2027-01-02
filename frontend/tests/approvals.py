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
events=[dict(id=1,slug='test-event',name='Ana & Marko',eventDate='2027-02-28',isActive=True,totalPhotos=1,pendingPhotos=0,guestCount=0,createdAt='2026-12-27')]
photos=[dict(id=1,key='events/1/photos/test.png',url='https://mock-r2.test/photo.png',guestName='Test gost',message='Pozdrav',status='approved',uploaded='2026-12-27',eventId=1,eventName='Ana & Marko',eventSlug='test-event')]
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
    if p=='/account/google':
        assert route.request.post_data_json['dashboard']
        return fulfill(route,dict(role='admin',token='test-token'))
    if p=='/admin/organizers/1/package':
        data=route.request.post_data_json
        assert data['priceCents']==1399 and data['days']==60 and data['gb']==10 and data['paid']
        customer.update(data,paidAt=100,revision='a')
        return fulfill(route,dict(ok=True))
    if p=='/admin/organizers/1/events':
        assert approved and route.request.post_data_json['name']=='Rođendan'
        customer.update(eventId=42,eventName='Rođendan')
        return fulfill(route,dict(id=42))
    if p=='/admin/organizers':return fulfill(route,[dict(id=1,email='test@example.org',**customer,state='active' if customer['eventId'] else 'approved' if approved else 'waiting')])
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
    customer=dict(plan='custom',priceCents=None,paidAt=None,days=30,gb=5,note='',revision='',eventId=None,extraDays=0,usedBytes=0)
    page.route('https://accounts.google.com/gsi/client',lambda r:r.fulfill(content_type='application/javascript',body='''window.google={accounts:{id:{initialize(o){this.opts=o},renderButton(el){let b=document.createElement("button");b.textContent="Test Google";b.onclick=()=>this.opts.callback({credential:"mock"});el.append(b)}}}}'''))
    page.goto(base+'/admin')
    page.get_by_text('Test Google').click()
    expect(page.get_by_text('Ana & Marko',exact=True)).to_be_visible()
    page.get_by_role('button',name='Odobri',exact=True).click()
    expect(page.get_by_text('Nema računa bez odobrenja.')).to_be_visible()
    page.get_by_role('button',name='Svi bez odobrenja',exact=False).click()
    expect(page.get_by_label('Status korisnika')).to_have_value('waiting')
    page.get_by_label('Status korisnika').select_option('approved')
    page.get_by_label('Pretraži korisnike').fill('nema')
    expect(page.get_by_text('Nema korisnika za ovaj prikaz.')).to_be_visible()
    page.get_by_label('Pretraži korisnike').fill('test@')
    page.get_by_role('button',name='Povuci odobrenje').click()
    expect(page.get_by_text('Nema korisnika za ovaj prikaz.')).to_be_visible()
    page.get_by_role('button',name='Korisnici').click()
    page.get_by_role('button',name='Odobri događaj').click()
    page.get_by_role('button',name='Povuci odobrenje').click()
    expect(page.get_by_role('button',name='Odobri događaj')).to_be_visible()
    page.get_by_role('button',name='Dashboard').click()
    expect(page.get_by_role('heading',name='Dashboard')).to_be_visible()
    page.get_by_role('button',name='Odjava').click()
    expect(page.get_by_text('Test Google')).to_be_visible()
    page.goto(base+'/dashboard')
    page.get_by_text('Test Google').click()
    expect(page).to_have_url(base+'/admin')
    page.get_by_role('button',name='Korisnici').click()
    page.set_viewport_size(dict(width=375,height=800))
    page.get_by_role('button',name='Paket',exact=True).click()
    page.locator('[name=plan]').select_option('standard')
    page.locator('[name=days]').select_option(label='60 dana')
    page.locator('[name=paid]').select_option(label='Plaćeno')
    page.locator('[name=note]').fill('Interno')
    assert page.evaluate('document.querySelector("dialog").scrollWidth<=document.querySelector("dialog").clientWidth')
    page.get_by_role('button',name='Spremi paket').click()
    expect(page.get_by_text('Paket je spremljen',exact=False)).to_be_visible()
    page.get_by_role('button',name='Odobri događaj').click()
    page.get_by_role('button',name='Kreiraj za korisnika').click()
    page.get_by_label('Naziv',exact=True).fill('Rođendan')
    page.get_by_role('button',name='Spremi',exact=True).click()
    expect(page.get_by_text('Događaj je kreiran',exact=False)).to_be_visible()
    assert not errors,errors
    print('PASS Google mock + approve + revoke + logout')
    browser.close()
server.shutdown()
