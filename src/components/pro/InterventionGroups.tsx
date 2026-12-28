import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Small } from '@/components/ui';
import { readStarter } from '@/lib/starterTopics';
import { supabase } from '@/lib/supabase';
import { usePro } from '@/store/ProStore';
import { space } from '@/theme';

type Group = { id: string; reference: string; expires: string; topics: string[] };

export function InterventionGroups({ link, onAttached }: { link?: string; onAttached?: () => void }) {
  const { pro } = usePro();
  return pro && supabase ? (
    <GroupList key={[pro.org.id, pro.meId, link].join(':')} org={pro.org.id} link={link} onAttached={onAttached} />
  ) : null;
}

function GroupList({ org, link, onAttached }: { org: string; link?: string; onAttached?: () => void }) {
  const { t } = useTranslation('pro');
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [selected, select] = useState('');
  const [failed, fail] = useState(false);
  const [busy, wait] = useState(false);
  const active = useRef(false);
  const lock = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!groups) return;
    const timer = setTimeout(() => { setGroups(null); select(''); }, 60000);
    return () => clearTimeout(timer);
  }, [groups]);

  async function run(action: 'list' | 'discard' | 'attach', group?: Group) {
    if (!supabase || lock.current || (action !== 'list' && (!group || selected !== group.id))) return;
    lock.current = true;
    wait(true);
    fail(false);
    try {
      const { data, error } = await supabase.rpc('rf_groups', {
        p_org: org, p_action: action, p_group: group?.id ?? null, p_link: link ?? null,
      });
      if (!active.current) return;
      if (error || (action === 'list' ? !Array.isArray(data) : data?.ok !== true)) throw Error();
      select('');
      if (action === 'list') setGroups(data);
      else if (action === 'attach') { setGroups(null); onAttached?.(); }
      else setGroups(old => old?.filter(g => g.id !== group?.id) ?? null);
    } catch {
      if (active.current) { select(''); setGroups(null); fail(true); }
    } finally {
      lock.current = false;
      if (active.current) wait(false);
    }
  }
  return (
    <Card style={{ gap: space(2) }}>
      <Button small kind="secondary" title={groups ? t('groups.close') : t('groups.open')} disabled={busy}
        onPress={() => { if (groups) { select(''); setGroups(null); } else void run('list'); }} />
      {failed && <Small>{t('groups.error')}</Small>}
      {groups && <Small>{groups.length ? t('groups.help') : t('groups.empty')}</Small>}
      {groups?.map(g => (
        <Card key={g.id} style={{ gap: space(2) }}>
          <Small>{t('groups.ref', { ref: g.reference, date: new Date(g.expires).toLocaleDateString() })}</Small>
          {readStarter(g.topics).map(topic => <Small key={topic}>{t(`starter.tasks.${topic}`)}</Small>)}
          {selected === g.id ? <>
            <Small>{link ? t('groups.check') : t('groups.discardCheck')}</Small>
            <Button small disabled={busy} title={link ? t('groups.confirm') : t('groups.discard')}
              onPress={() => void run(link ? 'attach' : 'discard', g)} />
            <Button small kind="ghost" disabled={busy} title={t('starter.cancel')} onPress={() => select('')} />
          </> : <Button small kind="secondary" disabled={busy} title={link ? t('groups.attach') : t('groups.discard')}
              onPress={() => select(g.id)} />}
        </Card>
      ))}
    </Card>
  );
}
