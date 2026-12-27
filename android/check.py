"""Run from repo root with Python Playwright, Chromium and built app. No external API."""
import faulthandler,sys, time, threading, secrets, http.client, shutil, runpy
from playwright.sync_api import sync_playwright
sys.path.insert(0,'android/felo.pyz')
import shared
import phone
auth=(secrets.token_hex(32),secrets.token_hex(32))
calls=[]
flags=dict.fromkeys(shared.DANGEROUS_PERMS,False)
flags.update(enableReading=True, ipRestrict=True)
def mock(path, headers):
    path=path.split('?')[0]
    calls.append(path)
    if path=='/api/v3/time':
        assert not headers
        return dict(serverTime=int(time.time()*1000))
    assert headers=={'X-MBX-APIKEY':auth[0]}
    if path==shared.CHECK:
        return flags
    if path==shared.ACCOUNT:
        return dict(accountType='SPOT',balances=[dict(asset='BTC',free='0.012345',locked='0.001')])
    assert path in (shared.ORDERS,shared.TRADES)
    return []
phone.fetch=mock
for field in shared.DANGEROUS_PERMS | {'unexpected'}:
    flags[field]=True
    calls.clear()
    try:
        phone.snapshot(*auth)
        raise AssertionError
    except phone.Stop:
        assert calls==['/api/v3/time',shared.CHECK]
    flags.pop(field)
    if field!='unexpected':
        flags[field]=False
print('permissions pass')
def rejected(*args):
    raise phone.Stop('451')
phone.fetch=rejected
try:
    phone.run()
    raise AssertionError
except phone.Stop as exc:
    assert str(exc)=='451'
phone.fetch=mock
print('preflight pass')
with phone.create(auth,phone.snapshot(*auth),'android/felo.pyz') as s:
    def loop():
        while time.monotonic()<s.deadline:
            s.handle_request()
    thread=threading.Thread(target=loop,daemon=True)
    thread.start()
    def probe(path,headers,method='GET'):
        c=http.client.HTTPConnection(s.host,timeout=3)
        c.request(method,path,headers=headers)
        r=c.getresponse()
        c.close()
        return r.status
    headers={'X-Felo':'1','Sec-Fetch-Site':'same-origin'}
    pair='/api/binance/session'
    pin=s.code
    assert probe('/api/binance/portfolio',headers)==401
    assert probe('/phone.py',{})==404
    assert probe('/',{'Host':'other'})==403
    assert probe(pair,dict(headers,Origin='https://example.com'),'POST')==403
    assert probe(pair,headers,'POST')==401
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
        p=browser.new_page(viewport={'width':390,'height':844},is_mobile=True)
        p.route('**/*',lambda route:route.continue_() if route.request.url.startswith(s.origin+'/') else route.abort())
        p.route_web_socket('**/*',lambda sock:None)
        p.set_default_timeout(6000)
        p.goto(s.origin+'/#settings')
        p.locator('[name=code]').fill(pin)
        p.locator('#link-binance button').click()
        p.get_by_text('متصل للقراءة فقط',exact=True).first.wait_for()
        assert probe(pair,{**headers,'X-Pair-Code':pin},'POST')==403
        p.goto(s.origin+'/#portfolio')
        p.get_by_text('0.012345',exact=False).first.wait_for()
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert all(x not in p.content() for x in auth)
        p.goto(s.origin+'/#settings')
        p.locator('#link-binance button').click()
        thread.join(3)
        assert not thread.is_alive()
        browser.close()
print('private routes, session, mobile UI, Spot balances and disconnect pass')
