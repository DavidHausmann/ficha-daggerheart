"""Ajudante de testes da mesa (projeto mesa-teste, contas fictícias *@teste.mesa.local).

  python -I tools/testes/admin_teste.py senha <papel> <email>   gera e guarda uma senha em local/contas-teste.json
  python -I tools/testes/admin_teste.py confirmar <email>        confirma o e-mail (o SMTP padrão não entrega para domínios de teste)
  python -I tools/testes/admin_teste.py apagar <email>           remove a conta de teste
  python -I tools/testes/admin_teste.py salas                    lista salas e membros (verificação)
"""
import json, os, secrets, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rls_etapa1 import call, SERVICE, CONTAS  # noqa: E402  (rls_etapa1 só roda os testes em __main__)

def find(email):
    st, listing = call('GET', '/auth/v1/admin/users?per_page=200', key=SERVICE)
    return next((u for u in listing.get('users', []) if u['email'] == email), None)

cmd = sys.argv[1]
if cmd == 'senha':
    role, email = sys.argv[2], sys.argv[3]
    assert email.endswith('@teste.mesa.local')
    saved = json.load(open(CONTAS)) if os.path.exists(CONTAS) else {}
    saved[role] = {'email': email, 'senha': saved.get(role, {}).get('senha') or secrets.token_urlsafe(18)}
    json.dump(saved, open(CONTAS, 'w'), indent=2)
    print('senha guardada para', role)
elif cmd == 'confirmar':
    u = find(sys.argv[2]); assert u, 'conta não encontrada'
    st, _ = call('PUT', f"/auth/v1/admin/users/{u['id']}", key=SERVICE, body={'email_confirm': True})
    print('confirmado' if st < 300 else f'erro {st}')
elif cmd == 'apagar':
    u = find(sys.argv[2])
    if u: print(call('DELETE', f"/auth/v1/admin/users/{u['id']}", key=SERVICE)[0])
elif cmd == 'salas':
    import subprocess
    sql = ("select r.name, p.display_name, m.role from public.rooms r join public.room_members m on m.room_id = r.id "
           "join public.profiles p on p.id = m.user_id order by r.created_at, m.joined_at")
    out = subprocess.run(['npx', '-y', 'supabase@3.5.0', 'db', 'query', '--remote=bvosmpsohqtseqznswvx', '--yes', sql],
                         capture_output=True, text=True, shell=(os.name == 'nt'))
    print(out.stdout or out.stderr)
