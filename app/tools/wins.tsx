import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { Avatar, Body, Button, Card, Field, Intro, Row, Screen, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { uid } from '@/lib/id';
import { moderate } from '@/lib/moderation';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function Wins() {
  const { t } = useTranslation('wins');
  const { state, me, member, update } = useFamily();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const wins = [...state.wins].sort((a, b) => b.at.localeCompare(a.at));

  const share = () => {
    const body = text.trim();
    if (!body) return;
    if (moderate(body).level === 'block') return setErr(t('blocked'));
    update((s) => ({ ...s, wins: [{ id: uid(), memberId: me.id, text: body, at: new Date().toISOString(), cheers: [] }, ...s.wins] }));
    setText('');
    setErr('');
  };
  const cheer = (id: string) =>
    update((s) => ({ ...s, wins: s.wins.map((w) => (w.id === id ? { ...w, cheers: w.cheers.includes(me.id) ? w.cheers.filter((c) => c !== me.id) : [...w.cheers, me.id] } : w)) }));

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="trophy" color={colors.sunrise}>
        {t('intro')}
      </Intro>
      <Card style={{ gap: space(2) }}>
        <Field value={text} onChangeText={(v) => { setText(v); setErr(''); }} placeholder={t('placeholder')} multiline />
        {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
        <Button title={t('post')} icon="sparkles" onPress={share} disabled={!text.trim()} />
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
            <Pressable accessibilityRole="button" accessibilityState={{ selected: mine }} accessibilityLabel={t('cheerA11y', { count: w.cheers.length })} onPress={() => cheer(w.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: mine ? colors.sunrise : colors.sunriseSoft, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 }}>
              <Ionicons name="heart" size={15} color={mine ? '#fff' : colors.sunrise} />
              <Text style={{ fontWeight: '800', color: mine ? '#fff' : colors.sunrise }}>
                {w.cheers.length} · {w.cheers.map((c) => member(c)?.name).filter(Boolean).join(', ') || t('cheer')}
              </Text>
            </Pressable>
          </Card>
        );
      })}
    </Screen>
  );
}
