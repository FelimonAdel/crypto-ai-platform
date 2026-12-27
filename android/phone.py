"""Private FELO Android companion. Keys stay in the local process."""
import getpass, hashlib, hmac, http.client, json, mimetypes, re, secrets
import shutil, subprocess, sys, time, warnings, zipfile
mimetypes.add_type('text/javascript','.js')
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlencode
from shared import (CHECK, ACCOUNT, ORDERS, TRADES, ASSET, dec, fields,
                    evaluate_api_restrictions, compute_cost_basis_from_trades)

class Stop(Exception):
    pass

def fetch(path, headers):
    conn = http.client.HTTPSConnection('api.binance.com', timeout=7)
    try:
        conn.request('GET', path, headers=headers)
        res = conn.getresponse()
        if res.status != 200:
            raise Stop('Binance HTTP %d — stopped' % res.status)
        return json.loads(res.read(4000000))
    finally:
        conn.close()

def clock():
    t = time.time()
    stamp = fetch('/api/v3/time', {})['serverTime']
    end = time.time()
    offset = stamp - (t + end)*500
    if type(stamp) != int or abs(offset)>60000 or end-t>4:
        raise Stop('Check automatic time and network')
    return offset

def snapshot(key, secret):
    t = time.time()
    offset = clock()
    verified = False
    def read(path, **params):
        if path not in (CHECK,ACCOUNT,ORDERS,TRADES) or (path!=CHECK and not verified):
            raise Stop('Blocked')
        if not 0 <= time.time()-t < 35:
            raise Stop('Snapshot expired')
        q = urlencode(dict(params, recvWindow=5000, timestamp=round(time.time()*1000+offset)))
        sig = hmac.new(secret.encode(),q.encode(),hashlib.sha256).hexdigest()
        return fetch(path+'?'+q+'&signature='+sig,{'X-MBX-APIKEY':key})
    checks = evaluate_api_restrictions(read(CHECK))
    if not checks['read_only_safe']:
        raise Stop('STOP: unknown or unsafe permissions. Enable Reading only.')
    verified = True
    account = read(ACCOUNT,omitZeroBalances='true')
    if account.get('accountType')!='SPOT':
        raise Stop('Spot only')
    rows = []
    for item in account['balances']:
        if not ASSET.fullmatch(item['asset']):
            raise Stop('Invalid asset')
        if dec(item['free'])+dec(item['locked'])>0:
            rows.append(fields(item,'asset free locked'))
    orders = [fields(x,'symbol side type price origQty executedQty status') for x in read(ORDERS)]
    trades = []
    for b in [x for x in rows if x['asset']!='USDC'][:5]:
        try:
            fills = read(TRADES,symbol=b['asset']+'USDC',limit=1000)
        except Stop as e:
            if str(e)!='Binance HTTP 400 — stopped':
                raise
            continue
        b['basis'] = compute_cost_basis_from_trades(fills,dec(b['free'])+dec(b['locked']),b['asset'],'USDC')
        trades.extend(fields(f,'symbol id time isBuyer price qty quoteQty commission commissionAsset') for f in fills)
    trades.sort(key=lambda f:int(f['time']),reverse=True)
    if not 0 <= time.time()-t < 45:
        raise Stop('Snapshot expired')
    return dict(balances=rows,orders=orders,trades=trades[:100],extra={},permissions=checks,
                canTrade=account.get('canTrade') is True,streaming=False,synced_at=int(t),
                revision=int(trades[0]['time']) if trades else 0)

class Local(HTTPServer):
    def get_request(self):
        sock, addr = super().get_request()
        sock.settimeout(3)
        return sock, addr
    def handle_error(self,*args):
        pass

class Page(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass
    def send(self,status,data=b'',mime='application/json'):
        self.send_response(status)
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Content-Security-Policy',"frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; worker-src 'none'")
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        s = self.server
        h = self.headers
        if h.get('Host')!=s.host or h.get('Origin',s.origin)!=s.origin or time.monotonic()>=s.deadline:
            return self.send(403)
        if not self.path.startswith('/api/'):
            name = 'index.html' if self.path=='/' else self.path[1:]
            if self.command!='GET' or name not in s.assets:
                return self.send(404)
            return self.send(200,s.assets[name],mimetypes.guess_type(name)[0] or 'application/octet-stream')
        if h.get('X-Felo')!='1' or h.get('Sec-Fetch-Site')!='same-origin':
            return self.send(403)
        if self.command=='POST' and self.path=='/api/binance/session':
            if not s.code or s.tries>=5:
                return self.send(403)
            s.tries+=1
            if not hmac.compare_digest(s.code,h.get('X-Pair-Code','')):
                return self.send(401)
            s.code = ''
            s.token = secrets.token_urlsafe(32)
            s.deadline = time.monotonic()+3600
            return self.send(200,json.dumps(dict(token=s.token)).encode())
        if not s.token or not hmac.compare_digest(s.token,h.get('X-Session','')):
            return self.send(401)
        if self.command=='POST' and self.path=='/api/binance/disconnect':
            s.deadline = 0
            return self.send(204)
        if self.command!='GET' or self.path!='/api/binance/portfolio':
            return self.send(404)
        try:
            if time.time()-s.data['synced_at']>=25:
                s.data = snapshot(*s.auth)
            if time.monotonic()>=s.deadline:
                return self.send(401)
            data = json.dumps(s.data,allow_nan=False).encode()
        except Exception as e:
            s.deadline = 0
            print(str(e) if isinstance(e,Stop) else 'Sync failed. Session closed.')
            return self.send(401)
        self.send(200,data)
    do_POST = do_GET

def create(auth, data, archive):
    s = Local(('127.0.0.1',0),Page)
    s.timeout = 1
    s.host = '127.0.0.1:'+str(s.server_port)
    s.origin = 'http://'+s.host
    s.auth,s.data = auth,data
    s.code,s.tries,s.token = '%08d'%secrets.randbelow(10**8),0,''
    s.deadline = time.monotonic()+300
    with zipfile.ZipFile(archive) as z:
        s.assets = {n:z.read(n) for n in z.namelist() if n.startswith(('assets/','icons/')) or n in ('index.html','manifest.webmanifest')}
    return s

def run():
    print('FELO Spot | Checking Binance from this device...')
    clock()
    print('Public check OK. New HMAC key, Enable Reading ONLY. No chat keys.')
    if not sys.stdin.isatty():
        raise Stop('Private terminal required')
    warnings.simplefilter('error',getpass.GetPassWarning)
    auth = tuple(getpass.getpass(label+': ') for label in ('API Key','Secret Key'))
    if not all(re.fullmatch('[A-Za-z0-9]{32,128}',x) for x in auth):
        raise Stop('Invalid format')
    with create(auth,snapshot(*auth),sys.argv[0]) as s:
        url = s.origin+'/#settings'
        print('FELO PIN (5 min):',s.code,'\n',url,'\nCtrl+C to stop',flush=True)
        if shutil.which('termux-open-url'):
            subprocess.run(['termux-open-url',url],timeout=10)
        while time.monotonic()<s.deadline:
            s.handle_request()

if __name__=='__main__':
    try:
        run()
    except Stop as e:
        sys.exit(str(e))
    except (Exception,KeyboardInterrupt):
        sys.exit('FELO stopped. Check internet, system time and read-only access.')
