"""PoC da Etapa 0: entrega protegida do mapa em tiles (projeto Supabase mesa-teste).

Uso:  python -I tools/poc/tiles_poc.py gerar | enviar | testar
- gerar:  cria um mapa de teste 1024x768 com uma área SECRETA em vermelho puro (255,0,0) fora da região revelada,
          fatia em tiles 256x256 e gera duas versões: gm/ (original) e jogador/ (névoa já aplicada, pixels ocultos em preto).
- enviar: cria o bucket PRIVADO 'mapas-teste' e envia tiles + revelado.json (usa a chave service_role, obtida pelo CLI
          e nunca impressa).
- testar: roda o teste de segurança T-S1 como se fosse um jogador (só chave anon).
"""
import json, os, struct, subprocess, sys, time, urllib.request, urllib.error, zlib

REF = 'bvosmpsohqtseqznswvx'
URL = f'https://{REF}.supabase.co'
BUCKET = 'mapas-teste'
MAP_ID = 'mapa-poc'
W, H, T = 1024, 768, 256
REVEALED = [{'x': 0, 'y': 0, 'w': 600, 'h': 500}]           # região liberada ao jogador (px)
SECRET = [(800, 550, 950, 700), (620, 60, 660, 240)]          # retângulos secretos (o 2º fica no tile de borda)
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'local', 'tiles-poc')

def keys():
    raw = subprocess.run(['npx', '-y', 'supabase@3.5.0', 'projects', 'api-keys', '--project-ref', REF, '-o', 'json'],
                         capture_output=True, text=True, shell=(os.name == 'nt')).stdout
    data = json.loads(raw[raw.index('['):])
    get = lambda name: next(k['api_key'] for k in data if k['name'] == name and k['type'] == 'legacy')
    return get('anon'), get('service_role')

def png(pixels, w, h):
    rows = b''.join(b'\x00' + bytes(pixels[y * w * 3:(y + 1) * w * 3]) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b'')

def unpng(data):
    """Decodifica só PNGs RGB 8 bits sem filtro (os que este script gera)."""
    pos, idat, w, h = 8, b'', 0, 0
    while pos < len(data):
        n = struct.unpack('>I', data[pos:pos + 4])[0]; t = data[pos + 4:pos + 8]; d = data[pos + 8:pos + 8 + n]
        if t == b'IHDR': w, h = struct.unpack('>II', d[:8])
        if t == b'IDAT': idat += d
        pos += 12 + n
    raw = zlib.decompress(idat)
    return w, h, b''.join(raw[y * (w * 3 + 1) + 1:(y + 1) * (w * 3 + 1)] for y in range(h))

def revealed(x, y):
    return any(r['x'] <= x < r['x'] + r['w'] and r['y'] <= y < r['y'] + r['h'] for r in REVEALED)

def gerar():
    px = bytearray(W * H * 3)
    for y in range(H):
        for x in range(W):
            c = (110, 92, 62) if ((x // 64) + (y // 64)) % 2 else (125, 105, 72)      # “chão” quadriculado
            if any(a <= x < c2 and b <= y < d for a, b, c2, d in SECRET): c = (255, 0, 0)  # SEGREDO
            px[(y * W + x) * 3:(y * W + x) * 3 + 3] = bytes(c)
    for kind in ('gm', 'jogador'):
        os.makedirs(os.path.join(OUT, kind), exist_ok=True)
    for ty in range(H // T):
        for tx in range(W // T):
            gm, pl = bytearray(), bytearray()
            for y in range(ty * T, ty * T + T):
                for x in range(tx * T, tx * T + T):
                    p = px[(y * W + x) * 3:(y * W + x) * 3 + 3]
                    gm += p
                    pl += p if revealed(x, y) else b'\x00\x00\x00'   # névoa “assada” no tile do jogador
            open(os.path.join(OUT, 'gm', f'{tx}_{ty}.png'), 'wb').write(png(gm, T, T))
            open(os.path.join(OUT, 'jogador', f'{tx}_{ty}.png'), 'wb').write(png(pl, T, T))
    json.dump({'mapId': MAP_ID, 'width': W, 'height': H, 'tile': T, 'revealed': REVEALED},
              open(os.path.join(OUT, 'revelado.json'), 'w'))
    print(f'gerado: {(W // T) * (H // T)} tiles x 2 versões em local/tiles-poc')

def req(method, path, key, body=None, ctype='application/json', raw=False):
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    r = urllib.request.Request(URL + path, data=data, method=method,
                               headers={'apikey': key, 'Authorization': 'Bearer ' + key, 'Content-Type': ctype, 'x-upsert': 'true'})
    try:
        with urllib.request.urlopen(r, timeout=30) as res:
            out = res.read(); return res.status, (out if raw else (json.loads(out) if out else None))
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors='replace')[:200]

def enviar():
    _, service = keys()
    st, out = req('POST', '/storage/v1/bucket', service, {'id': BUCKET, 'name': BUCKET, 'public': False})
    print('bucket:', st, out if st >= 300 else 'criado (privado)')
    n = 0
    for kind in ('gm', 'jogador'):
        for f in sorted(os.listdir(os.path.join(OUT, kind))):
            st, _ = req('POST', f'/storage/v1/object/{BUCKET}/{MAP_ID}/{kind}/{f}', service,
                        open(os.path.join(OUT, kind, f), 'rb').read(), 'image/png')
            n += st < 300
    st, _ = req('POST', f'/storage/v1/object/{BUCKET}/{MAP_ID}/revelado.json', service,
                open(os.path.join(OUT, 'revelado.json'), 'rb').read())
    print(f'enviados: {n} tiles, revelado.json {st}')

def has_secret(png_bytes):
    _, _, px = unpng(png_bytes)
    return any(px[i:i + 3] == b'\xff\x00\x00' for i in range(0, len(px), 3))

def testar():
    anon, _ = keys()
    ok = lambda cond, msg: print(('PASSOU ' if cond else 'FALHOU ') + msg) or cond
    res = []
    every = [[x, y] for y in range(H // T) for x in range(W // T)]
    st, out = req('POST', '/functions/v1/map-tiles', anon, {'mapId': MAP_ID, 'tiles': every})
    res.append(ok(st == 200, f'função respondeu ({st})'))
    if st != 200:
        print(out); return
    granted = out['granted']
    res.append(ok(len(granted) < len(every), f'pedido de todos os {len(every)} tiles devolveu só {len(granted)} liberados; negados: {[d["tile"] for d in out["denied"]]}'))
    secret_found = False
    for g in granted:
        with urllib.request.urlopen(g['url'], timeout=30) as r:
            secret_found |= has_secret(r.read())
    res.append(ok(not secret_found, 'nenhum pixel da área secreta nos tiles liberados (inclusive o de borda)'))
    st, _ = req('GET', f'/storage/v1/object/{BUCKET}/{MAP_ID}/gm/3_2.png', anon, raw=True)
    res.append(ok(st >= 400, f'download direto do tile original com chave anon recusado ({st})'))
    st, _ = req('GET', f'/storage/v1/object/public/{BUCKET}/{MAP_ID}/gm/3_2.png', anon, raw=True)
    res.append(ok(st >= 400, f'URL pública do bucket recusada ({st})'))
    st, out = req('POST', f'/storage/v1/object/list/{BUCKET}', anon, {'prefix': MAP_ID + '/gm', 'limit': 100})
    res.append(ok(st >= 400 or out == [], f'listagem do bucket com chave anon não revela arquivos ({st}, {out if st >= 400 else len(out)} itens)'))
    st, out = req('POST', '/functions/v1/map-tiles', anon, {'mapId': MAP_ID, 'tiles': [[3, 2]], 'versao': 'gm'})
    res.append(ok(st == 200 and not out['granted'], 'pedir a versão do mestre pela função não libera nada'))
    print(f'aguardando a URL assinada expirar ({out.get("ttl", 30) if isinstance(out, dict) else 30}s)...')
    time.sleep(35)
    try:
        urllib.request.urlopen(granted[0]['url'], timeout=30); expired = False
    except urllib.error.HTTPError:
        expired = True
    res.append(ok(expired, 'URL assinada expirada é recusada'))
    print(f'\nT-S1: {sum(res)}/{len(res)} verificações passaram')

if __name__ == '__main__':
    {'gerar': gerar, 'enviar': enviar, 'testar': testar}[sys.argv[1]]()
