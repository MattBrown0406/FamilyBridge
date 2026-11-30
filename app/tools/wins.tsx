import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { canManageFamily, managesMedsFor } from '@/lib/scores';
import { Avatar, Body, Button, Card, Field, Intro, Row, Screen, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { moderate } from '@/lib/moderation';
import { withNewRow } from '@/lib/newRow';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { noteGoodMoment } from '@/lib/ratingPrompt';

export default function Wins() {
  const { t } = useTranslation('wins');
  const { state, me, member, mode, update, save } = useFamily();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);
  const wins = [...state.wins].sort((a, b) => b.at.localeCompare(a.at));

  const share = () => {
    const body = text.trim();
    if (!body || inFlight.current) return;
    if (moderate(body).level === 'block') return setErr(t('blocked'));
    inFlight.current = true;
    setSaving(true);
    setErr('');
    // A different win after a lost answer showed the first one saved: its own row, not a change to that one.
    if (state.wins.some((w) => w.id === newId.current && w.text !== body)) newId.current = null;
    const id = (newId.current ??= uid());
    void save((s) => {
      const list = withNewRow(s.wins, { id, memberId: me.id, text: body, at: new Date().toISOString(), cheers: [] }, { keep: ['at', 'cheers'], first: true });
      return list === s.wins ? s : { ...s, wins: list };
    }).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      if (refused) return setErr(friendlyError(refused));
      // A win shared: a good moment to ask for a rating (rarely, see ratingPrompt).
      void noteGoodMoment(mode === 'synced');
      newId.current = null;
      // Anything typed on top of it meanwhile stays.
      setText((now) => (now.trim() === body ? '' : now));
    });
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
        <Field value={text} onChangeText={(v) => { setText(v); setErr(''); if (!v.trim()) newId.current = null; }} placeholder={t('placeholder')} multiline />
        {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('post')} icon="sparkles" onPress={share} disabled={saving || !text.trim()} />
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
            <Pressable accessibilityRole="button" aria-selected={mine} accessibilityLabel={t('cheerA11y', { count: w.cheers.length })} onPress={() => cheer(w.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: mine ? colors.sunriseDeep : colors.sunriseSoft, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 }}>
              <Ionicons name="heart" size={15} color={mine ? '#fff' : colors.sunrise} />
              <Text style={{ fontWeight: '800', color: mine ? '#fff' : colors.sunriseDeep }}>
                {w.cheers.length} · {w.cheers.map((c) => member(c)?.name).filter(Boolean).join(', ') || t('cheer')}
              </Text>
            </Pressable>
            {/* As the server allows: that person, whoever acts for them, or a parent or partner. */}
            {managesMedsFor(state, me.id, mode === 'synced', w.memberId) || canManageFamily(me, state.members, mode === 'demo') ? (
              <ConfirmButton title={t('common:actions.delete')} message={t('deleteConfirm')} icon="trash-outline" onConfirm={() => void update((s) => ({ ...s, wins: s.wins.filter((x) => x.id !== w.id) }))} />
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}
