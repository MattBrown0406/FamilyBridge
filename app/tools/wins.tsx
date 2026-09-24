import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Avatar, Body, Button, Card, Field, Intro, Row, Screen, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { uid } from '@/lib/id';
import { moderate } from '@/lib/moderation';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function Wins() {
  const { state, me, member, update } = useFamily();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const wins = [...state.wins].sort((a, b) => b.at.localeCompare(a.at));

  const share = () => {
    const t = text.trim();
    if (!t) return;
    if (moderate(t).level === 'block') return setErr('Let\'s keep the wins wall kind — try rewording that.');
    update((s) => ({ ...s, wins: [{ id: uid(), memberId: me.id, text: t, at: new Date().toISOString(), cheers: [] }, ...s.wins] }));
    setText('');
    setErr('');
  };
  const cheer = (id: string) =>
    update((s) => ({ ...s, wins: s.wins.map((w) => (w.id === id ? { ...w, cheers: w.cheers.includes(me.id) ? w.cheers.filter((c) => c !== me.id) : [...w.cheers, me.id] } : w)) }));

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Wins Wall' }} />
      <Intro icon="trophy" color={colors.sunrise}>
        Addiction trains families to only notice what's going wrong. Catch each other doing something right — every person, every size of win.
      </Intro>
      <Card style={{ gap: space(2) }}>
        <Field value={text} onChangeText={(t) => { setText(t); setErr(''); }} placeholder="Share a win — yours or someone else's" multiline />
        {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
        <Button title="Post win" icon="sparkles" onPress={share} disabled={!text.trim()} />
      </Card>
      {wins.map((w) => {
        const p = member(w.memberId);
        const mine = w.cheers.includes(me.id);
        return (
          <Card key={w.id} style={{ gap: space(2) }}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Avatar member={p} />
              <View style={{ flex: 1, gap: 2 }}>
                <Body>{w.text}</Body>
                <Small>
                  {p?.name} · {relTime(w.at)}
                </Small>
              </View>
            </Row>
            <Pressable onPress={() => cheer(w.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: mine ? colors.sunrise : colors.sunriseSoft, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 }}>
              <Ionicons name="heart" size={15} color={mine ? '#fff' : colors.sunrise} />
              <Text style={{ fontWeight: '800', color: mine ? '#fff' : colors.sunrise }}>
                {w.cheers.length} · {w.cheers.map((c) => member(c)?.name).filter(Boolean).join(', ') || 'Cheer'}
              </Text>
            </Pressable>
          </Card>
        );
      })}
    </Screen>
  );
}
