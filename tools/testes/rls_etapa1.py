"""Testes das regras de acesso da Etapa 1 no Supabase `mesa-teste` (contas fictícias).

Uso: python -I tools/testes/rls_etapa1.py
Cria/atualiza as contas de teste (mestre, jogador, intruso) pela API de administração, guarda as senhas em
local/contas-teste.json (ignorado pelo git) e roda as verificações como cada usuário.
"""
import json, os, secrets, subprocess, sys, urllib.request, urllib.error

REF = os.environ.get('MESA_REF', 'bvosmpsohqtseqznswvx')
URL = f'https://{REF}.supabase.co'
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
CONTAS = os.environ.get('MESA_CONTAS') or os.path.join(ROOT, 'local', 'contas-teste.json')
USERS = {'mestre': 'mestre@teste.mesa.local', 'jogador': 'jogador1@teste.mesa.local', 'intruso': 'intruso@teste.mesa.local'}

def keys():
    raw = subprocess.run(['npx', '-y', 'supabase@3.5.0', 'projects', 'api-keys', '--project-ref', REF, '-o', 'json'],
                         capture_output=True, text=True, shell=(os.name == 'nt')).stdout
    data = json.loads(raw[raw.index('['):])
    get = lambda name: next(k['api_key'] for k in data if k['name'] == name and k['type'] == 'legacy')
    return get('anon'), get('service_role')

ANON, SERVICE = keys()

def call(method, path, token=None, body=None, key=ANON, extra=None):
    headers = {'apikey': key, 'Authorization': 'Bearer ' + (token or key), 'Content-Type': 'application/json'}
    headers.update(extra or {})
    r = urllib.request.Request(URL + path, data=None if body is None else json.dumps(body).encode(), method=method, headers=headers)
    try:
        with urllib.request.urlopen(r, timeout=30) as res:
            out = res.read(); return res.status, (json.loads(out) if out else None)
    except urllib.error.HTTPError as e:
        txt = e.read().decode(errors='replace')
        try: return e.code, json.loads(txt)
        except ValueError: return e.code, txt[:200]

def ensure_users():
    os.makedirs(os.path.dirname(CONTAS), exist_ok=True)
    saved = json.load(open(CONTAS)) if os.path.exists(CONTAS) else {}
    st, listing = call('GET', '/auth/v1/admin/users?per_page=200', key=SERVICE)
    existing = {u['email']: u['id'] for u in listing.get('users', [])}
    for role, email in USERS.items():
        pw = saved.get(role, {}).get('senha') or secrets.token_urlsafe(18)
        body = {'email': email, 'password': pw, 'email_confirm': True, 'user_metadata': {'display_name': role.capitalize() + ' (teste)'}}
        if email in existing:
            call('PUT', f'/auth/v1/admin/users/{existing[email]}', key=SERVICE, body={'password': pw})
        else:
            st, out = call('POST', '/auth/v1/admin/users', key=SERVICE, body=body)
            assert st < 300, out
        saved[role] = {'email': email, 'senha': pw}
    json.dump(saved, open(CONTAS, 'w'), indent=2)
    return saved

def login(conta):
    st, out = call('POST', '/auth/v1/token?grant_type=password', body={'email': conta['email'], 'password': conta['senha']})
    assert st == 200, out
    return out['access_token'], out['user']['id']

results = []
def check(cond, msg):
    results.append(bool(cond)); print(('PASSOU ' if cond else 'FALHOU ') + msg)

def main():
    contas = ensure_users()
    tok = {r: login(contas[r]) for r in USERS}
    M, J, X = tok['mestre'][0], tok['jogador'][0], tok['intruso'][0]
    uid = {r: tok[r][1] for r in USERS}

    st, room = call('POST', '/rest/v1/rpc/create_room', M, {'room_name': 'Sala de Teste RLS'})
    check(st == 200 and room, 'mestre cria sala pela RPC')
    st, rows = call('GET', f'/rest/v1/rooms?id=eq.{room}&select=id,name,owner', M)
    check(st == 200 and len(rows) == 1, 'mestre vê a própria sala')
    st, _ = call('GET', f'/rest/v1/rooms?id=eq.{room}&select=invite_code', M)
    check(st >= 400, f'coluna invite_code não pode ser lida direto, nem pelo mestre ({st})')
    st, code = call('POST', '/rest/v1/rpc/room_invite', M, {'r': room})
    check(st == 200 and isinstance(code, str) and len(code) == 10, 'mestre obtém o convite pela RPC')
    st, mem = call('GET', f'/rest/v1/room_members?room_id=eq.{room}&select=user_id,role', M)
    check(st == 200 and mem == [{'user_id': uid['mestre'], 'role': 'gm'}], 'criador entrou como mestre')

    st, rows = call('GET', f'/rest/v1/rooms?id=eq.{room}&select=id', J)
    check(st == 200 and rows == [], 'jogador não vê a sala antes de entrar')
    st, _ = call('POST', '/rest/v1/rpc/room_invite', J, {'r': room})
    check(st >= 400, 'jogador não obtém o convite')
    st, _ = call('POST', '/rest/v1/rpc/join_room', J, {'code': 'ERRADO1234'})
    check(st >= 400, 'convite inválido é recusado')
    st, joined = call('POST', '/rest/v1/rpc/join_room', J, {'code': code.lower()})
    check(st == 200 and joined == room, 'jogador entra com o convite (sem diferenciar maiúsculas)')
    st, mem = call('GET', f'/rest/v1/room_members?room_id=eq.{room}&select=user_id,role&order=role', J)
    check(st == 200 and {(m['user_id'], m['role']) for m in mem} == {(uid['mestre'], 'gm'), (uid['jogador'], 'player')}, 'jogador vê os membros com os papéis certos')
    st, profs = call('GET', f'/rest/v1/profiles?select=id,display_name', J)
    check(st == 200 and {p['id'] for p in profs} == {uid['mestre'], uid['jogador']}, 'jogador vê só perfis de quem divide sala')

    st, rows = call('PATCH', f'/rest/v1/rooms?id=eq.{room}&select=id,name', J, {'name': 'hackeada'}, extra={'Prefer': 'return=representation'})
    check(st >= 400 or rows == [], 'jogador não renomeia a sala')
    st, rows = call('DELETE', f'/rest/v1/rooms?id=eq.{room}', J, extra={'Prefer': 'return=representation'})
    check(st >= 400 or rows == [], 'jogador não apaga a sala')
    st, rows = call('DELETE', f'/rest/v1/room_members?room_id=eq.{room}&user_id=eq.{uid["mestre"]}', J, extra={'Prefer': 'return=representation'})
    check(st >= 400 or rows == [], 'jogador não remove o mestre')
    st, _ = call('POST', '/rest/v1/rpc/set_member_role', J, {'r': room, 'member': uid['jogador'], 'new_role': 'gm'})
    check(st >= 400, 'jogador não se promove a mestre')
    st, _ = call('POST', '/rest/v1/rpc/regenerate_invite', J, {'r': room})
    check(st >= 400, 'jogador não troca o convite')
    st, _ = call('POST', '/rest/v1/room_members', J, {'room_id': room, 'user_id': uid['intruso'], 'role': 'gm'})
    check(st >= 400, 'ninguém insere membros direto na tabela')

    for path in (f'/rest/v1/rooms?id=eq.{room}&select=id', f'/rest/v1/room_members?room_id=eq.{room}&select=user_id', '/rest/v1/profiles?select=id'):
        st, rows = call('GET', path, X)
        check(st == 200 and (rows == [] or rows == [{'id': uid['intruso']}]), f'intruso não vê dados alheios ({path.split("?")[0]})')
    for path in ('/rest/v1/rooms?select=id', '/rest/v1/room_members?select=user_id', '/rest/v1/profiles?select=id'):
        st, _ = call('GET', path)
        check(st >= 400, f'visitante sem login é recusado ({path.split("?")[0]}, {st})')

    st, rows = call('PATCH', f'/rest/v1/rooms?id=eq.{room}&select=id,name', M, {'name': 'Sala de Teste'}, extra={'Prefer': 'return=representation'})
    check(st == 200 and rows and rows[0]['name'] == 'Sala de Teste', 'mestre renomeia a sala')
    st, _ = call('POST', '/rest/v1/rpc/set_member_role', M, {'r': room, 'member': uid['mestre'], 'new_role': 'player'})
    check(st >= 400, 'dono não pode deixar de ser mestre')
    st, rows = call('DELETE', f'/rest/v1/room_members?room_id=eq.{room}&user_id=eq.{uid["mestre"]}', M, extra={'Prefer': 'return=representation'})
    check(st >= 400 or rows == [], 'dono não sai da própria sala')
    st, new_code = call('POST', '/rest/v1/rpc/regenerate_invite', M, {'r': room})
    st2, _ = call('POST', '/rest/v1/rpc/join_room', X, {'code': code})
    check(st == 200 and new_code != code and st2 >= 400, 'convite antigo deixa de valer após troca')
    st, rows = call('DELETE', f'/rest/v1/room_members?room_id=eq.{room}&user_id=eq.{uid["jogador"]}', J, extra={'Prefer': 'return=representation'})
    st2, vis = call('GET', f'/rest/v1/rooms?id=eq.{room}&select=id', J)
    check(st == 200 and rows and vis == [], 'jogador sai da sala e deixa de vê-la')

    st, _ = call('DELETE', f'/rest/v1/rooms?id=eq.{room}', M)
    check(st < 300, 'limpeza: mestre apaga a sala de teste')
    print(f'\nEtapa 1 / RLS: {sum(results)}/{len(results)} verificações passaram')
    sys.exit(0 if all(results) else 1)

if __name__ == '__main__':
    main()
