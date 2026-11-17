"""Ordinary multi-account acceptance test. Run ONLY in a loopback-only network namespace
against an empty, autoconfirming disposable stack. FB_LOCAL_PORT, FB_LOCAL_ANON required.
Leaves randomized .invalid fixtures for browser inspection. No service-role requests.
"""
import json, os, socket, uuid
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import HTTPError
from typing import Any
assert {name for _, name in socket.if_nameindex()} == {'lo'}, 'requires isolated loopback'
port = int(os.environ['FB_LOCAL_PORT'])
key = os.environ['FB_LOCAL_ANON']
prefix = uuid.uuid4().hex[:10]
base = f'http://127.0.0.1:{port}'
opener = build_opener(ProxyHandler({}))
tokens = {}
password = 'Fixture-' + uuid.uuid4().hex

def req(who, path, method='GET', data=None) -> Any:
    headers = {'apikey': key, 'Authorization': 'Bearer ' + tokens.get(who, key), 'Content-Type': 'application/json'}
    request = Request(base + path, data=json.dumps(data).encode() if data is not None else None, headers=headers, method=method)
    try:
        with opener.open(request, timeout=10) as res:
            body = res.read()
            return json.loads(body) if body else None
    except HTTPError as e:
        raise RuntimeError(f'{who} {method} {path}: {e.code} {e.read().decode()}') from None

def rpc(who, fn, **kw):
    return req(who, '/rest/v1/rpc/' + fn, 'POST', kw)

def rows(who, table, **kw):
    return req(who, '/rest/v1/' + table + '?' + '&'.join((k + '=eq.' + v for k, v in kw.items())))

def put(who, table, **kw):
    rid = str(uuid.uuid4())
    req(who, '/rest/v1/' + table, 'POST', dict(id=rid, **kw))
    return rid

def edit(who, table, rid, **kw):
    req(who, '/rest/v1/' + table + '?id=eq.' + rid, 'PATCH', kw)

def visible(table, rid, actors, expected):
    actual = [bool(rows(a, table, id=rid)) for a in actors]
    assert actual == expected, (table, actors, actual, expected)
    print(table, dict(zip(actors, actual)), flush=True)

def audit():
    for who in ('parent', 'helper', 'recover', 'decline', 'pro', 'next', 'staff'):
        session = req(who, '/auth/v1/signup', 'POST', dict(email=f'{who}-{prefix}@example.invalid', password=password))
        tokens[who] = session['access_token']
    fid = rpc('parent', 'create_family', p_name='River ' + prefix, p_member_name='Parent', p_role='parent', p_relation='')
    family = rows('parent', 'families', id=fid)[0]
    code = family['invite_code']
    mid = rows('parent', 'family_members', family_id=fid)[0]['id']
    print('fixture', prefix, 'family', fid, flush=True)
    for a, role in [('helper', 'sibling'), ('decline', 'sibling'), ('recover', 'recovery')]:
        rpc(a, 'join_family', p_code=code, p_member_name=a, p_role=role, p_relation='')
        visible('families', fid, [a], [False])
        member = next((r for r in rows('parent', 'family_members', family_id=fid) if r['name'] == a))
        rpc('parent', 'approve_member', p_member=member['id'], p_approve=a != 'decline')
        visible('families', fid, [a], [a != 'decline'])
    org = {}
    for a in ['pro', 'next']:
        oid = rpc(a, 'create_org', p_name=a + ' ' + prefix, p_kind='therapist', p_staff_name=a, p_title='Therapist')
        org[a] = rows(a, 'organizations', id=oid)[0]
    o = org['pro']
    oid = o['id']
    staffid = rows('pro', 'org_staff', org_id=oid)[0]['id']
    rpc('staff', 'join_org', p_code=o['staff_code'], p_staff_name='Staff', p_title='Staff')
    staff = next((x for x in rows('pro', 'org_staff', org_id=oid) if x['name'] == 'Staff'))
    assert staff['status'] == 'pending'
    rpc('pro', 'approve_staff', p_staff=staff['id'], p_approve=True)
    assert rows('staff', 'org_staff', id=staff['id'])[0]['status'] == 'active'
    print('staff pending -> active', flush=True)
    scopes = {'meetings': True, 'chat': False}
    link = rpc('parent', 'connect_org', p_family=fid, p_code=o['connect_code'], p_scopes=scopes)
    print('link', link)
    chat = put('parent', 'chat_messages', family_id=fid, member_id=mid, text='Hello ' + prefix, kind='message')
    visible('chat_messages', chat, ['helper', 'pro'], [True, False])
    rpc('parent', 'update_link_scopes', p_link=link, p_scopes=dict(scopes, chat=True))
    visible('chat_messages', chat, ['pro'], [True])
    rpc('parent', 'update_link_scopes', p_link=link, p_scopes=scopes)
    visible('chat_messages', chat, ['pro'], [False])
    rpc('pro', 'log_access', p_family=fid, p_org=oid, p_action='view')
    assert rows('parent', 'access_log', org_id=oid, family_id=fid)
    actors = ['parent', 'helper', 'recover', 'pro']
    letter = put('parent', 'intervention_letters', family_id=fid, author_id=mid, body='Letter ' + prefix)
    visible('intervention_letters', letter, actors, [True, False, False, False])
    edit('parent', 'intervention_letters', letter, share_family=True)
    visible('intervention_letters', letter, actors, [True, True, False, False])
    edit('parent', 'intervention_letters', letter, share_family=False, share_pro=True)
    visible('intervention_letters', letter, actors, [True, False, False, True])
    note = put('parent', 'conversation_logs', family_id=fid, member_id=mid, summary='Talk ' + prefix)
    visible('conversation_logs', note, actors[:3], [True, True, False])
    med = put('parent', 'medications', family_id=fid, member_id=mid, name='Fixture ' + prefix, share_with_family=False, times=['08:00'])
    visible('medications', med, actors[:2], [True, False])
    edit('parent', 'medications', med, share_with_family=True)
    visible('medications', med, actors[:2], [True, True])
    rpc('pro', 'set_link_guidance', p_link=link, p_guidance='Guidance ' + prefix, p_lead=staffid, p_fields=['guidance', 'lead'])
    assert rows('helper', 'family_links', id=link)[0]['guidance'] == 'Guidance ' + prefix
    care = dict(family_id=fid, org_id=oid)
    task = put('pro', 'care_tasks', **care, title='Task ' + prefix, assigned_member_id=mid, created_by_staff_id=staffid)
    edit('parent', 'care_tasks', task, done_at='2026-11-17T11:00:00Z', done_by_member_id=mid)
    assert rows('pro', 'care_tasks', id=task)[0]['done_by_member_id'] == mid
    private = put('pro', 'pro_notes', **care, body='Private ' + prefix, author_staff_id=staffid)
    visible('pro_notes', private, ['pro', 'parent'], [True, False])
    recap = put('pro', 'care_sessions', **care, at='2026-11-17T12:00:00Z', summary='Recap ' + prefix, staff_id=staffid)
    visible('care_sessions', recap, ['parent'], [True])
    urgent = put('parent', 'care_messages', **care, sender_member_id=mid, text='Urgent ' + prefix, urgent=True)
    visible('care_messages', urgent, ['pro'], [True])
    reply = put('pro', 'care_messages', **care, sender_staff_id=staffid, text='Reply ' + prefix)
    visible('care_messages', reply, ['parent'], [True])
    for accept in [False, True]:
        hand = rpc('pro', 'create_handoff', p_family=fid, p_from_org=oid, p_to_code=org['next']['connect_code'], p_note='Transfer', p_history=True, p_notes=False, p_end=False)
        assert not rpc('next', 'pro_family', fid=fid)
        rpc('parent', 'decide_handoff', p_handoff=hand, p_accept=accept, p_scopes=scopes if accept else None)
        assert bool(rpc('next', 'pro_family', fid=fid)) == accept
    visible('pro_notes', private, ['next'], [False])
    visible('care_sessions', recap, ['next'], [True])
    rpc('parent', 'revoke_link', p_link=link)
    assert not rpc('pro', 'pro_family', fid=fid)
    print('handoffs declined/accepted; A disconnected; PASS', flush=True)
if __name__ == '__main__':
    audit()
