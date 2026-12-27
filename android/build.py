"""From repo root after npm ci in frontend. Keep the public and desktop builds untouched."""
from pathlib import Path
import tempfile, shutil, subprocess, zipfile, mimetypes
root=Path.cwd()
with tempfile.TemporaryDirectory() as tmp:
    app=Path(tmp)/'frontend'
    (Path(tmp)/'backend').symlink_to(root/'backend')
    shutil.copytree('frontend',app,ignore=shutil.ignore_patterns('node_modules','dist','.env*','.git','coverage'))
    (app/'node_modules').symlink_to(root/'frontend/node_modules')
    def patch(file, *changes):
        p=app/'src/station'/file
        s=p.read_text()
        for old,new in changes:
            assert old in s, old
            s=s.replace(old,new)
        p.write_text(s)
    patch('privateSync.ts',
        ("location.origin === 'https://127.0.0.1:8443'", "location.protocol === 'http:' && location.hostname === '127.0.0.1' && !!location.port"),
        ('async function request(', "let session = '';\nasync function request("),
        ("'X-Felo': '1'", "'X-Felo': '1', 'X-Session': session"),
        ("credentials: 'same-origin'", "credentials: 'omit'"),
        ('activate(true);',"""const body = await result.json();
      if (run !== generation.current || !/^[a-zA-Z0-9_-]{43}$/.test(body.token)) throw Error();
      session = body.token;
      activate(true);"""),
        ("report('closeFailed');\n    }","report('closeFailed');\n    } finally {session = '';}"),
        ('Math.min(30000, 5000','Math.min(120000, 30000'))
    patch('accounts.tsx',('الكمبيوتر','الموبايل'),('same computer','same phone'),
        ('[A-Za-z0-9_\\-]{32}','[0-9]{8}'),('أول ٢٠ رصيد','أول ٥ أرصدة غير USDC'),
        ('first 20 balances','first 5 non-USDC balances'),
        ('رمز ربط FELO من الموبايل','رمز FELO من Termux (٨ أرقام فقط)'),
        ('اتصال قراءة بس من نفس الموبايل.', 'جلسة مؤقتة على الموبايل. ما تحفظش دفتر يدوي هنا.'),
        ('<input required type="password" autoComplete="off" name="code"', '<input required inputMode="numeric" maxLength={8} type="password" autoComplete="off" name="code"'))
    subprocess.run(['node_modules/.bin/tsc','--noEmit'],cwd=app,check=True)
    subprocess.run(['node_modules/.bin/vite','build','--base=/'],cwd=app,check=True)
    src=Path('backend/app/binance_account.py').read_text()
    shared=src[:src.index('class BinanceReadOnlyAccount:')].replace('import httpx','').replace('import websockets','')
    with zipfile.ZipFile('android/felo.pyz','w',zipfile.ZIP_DEFLATED) as z:
        def add(name,data):
            z.writestr(zipfile.ZipInfo(name),data,compress_type=zipfile.ZIP_DEFLATED)
        add('__main__.py',Path('android/phone.py').read_bytes())
        add('shared.py',shared)
        for f in sorted((app/'dist').rglob('*')):
            if f.suffix in ('.js','.css','.woff2','.woff','.png','.html','.webmanifest') and f.name!='sw.js':
                add(f.relative_to(app/'dist').as_posix(),f.read_bytes())
