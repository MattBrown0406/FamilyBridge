import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { CrisisNotice } from '@/components/safety/CrisisNotice';
import { looksLikeCrisis } from '@/lib/coach';
import { useCrisisCheck } from '@/lib/crisisCheck';
import { Avatar, Body, Button, Card, Field, H2, Intro, Label, Row, Screen, Section, Small } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { dayKey, fmtDay } from '@/lib/dates';
import { useNow } from '@/lib/useNow';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';
import { ChoicePressable } from '@/components/ChoicePressable';
import { useEasyView } from '@/components/EasyView';

const MOODS = ['😞', '😕', '😐', '🙂', '😄'];
// Stored values — saved in check-in data, so they must never change. Display labels come from the `checkin` namespace.
const SELF_CARE = ['meeting', 'exercise', 'walk', 'sleep 7h+', 'ate well', 'talked to someone', 'prayer / meditation', 'therapy', 'time outside', 'hobby'];
const SELF_CARE_KEYS: Record<string, string> = {
  meeting: 'meeting',
  exercise: 'exercise',
  walk: 'walk',
  'sleep 7h+': 'sleep',
  'ate well': 'ateWell',
  'talked to someone': 'talked',
  'prayer / meditation': 'prayer',
  therapy: 'therapy',
  'time outside': 'outside',
  hobby: 'hobby',
};

function Scale({ value, onChange, max = 10, color, label }: { value: number; onChange: (n: number) => void; max?: number; color: string; label: string }) {
  const { t } = useTranslation('checkin');
  // Easy view: bigger numbers to tap.
  const { scale: z } = useEasyView();
  const box = Math.round(32 * z);
  return (
    <Row style={{ gap: 4, flexWrap: 'wrap' }}>
      {Array.from({ length: max + 1 }, (_, n) => (
        <ChoicePressable key={n} accessibilityRole="radio" aria-checked={n === value} accessibilityLabel={t('scaleA11y', { label, value: n })} onPress={() => onChange(n)} style={{ width: box, height: box, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: n === value ? textColor(color) : colors.card, borderWidth: 1, borderColor: n === value ? textColor(color) : colors.line }}>
          <Text style={{ fontWeight: '700', fontSize: 14 * z, color: n === value ? '#fff' : colors.ink }}>{n}</Text>
        </ChoicePressable>
      ))}
    </Row>
  );
}

export default function CheckIn() {
  const { t } = useTranslation('checkin');
  const selfCareLabel = (v: string) => (SELF_CARE_KEYS[v] ? t(`selfCare.${SELF_CARE_KEYS[v]}`) : v);
  const { state, me, member, save: saveFamily, waitingToSend } = useFamily();
  const { scale: z } = useEasyView();
  useNow(); // Refresh the day even when the form stays open across midnight.
  const today = dayKey();
  const existing = state.checkIns.find((c) => c.memberId === me.id && c.day === today);
  const [mood, setMoodRaw] = useState(existing?.mood ?? 3);
  const [stress, setStressRaw] = useState(existing?.stress ?? 3);
  const [craving, setCravingRaw] = useState(existing?.craving ?? 0);
  const [care, setCareRaw] = useState<string[]>(existing?.selfCare ?? []);
  const [note, setNoteRaw] = useState(existing?.note ?? '');
  const [savedDay, setSavedDay] = useState<string | null>(null);
  const saved = !!existing && savedDay === today;
  // Saved shows once the store's save went through; a refusal (the store undoes it) keeps what was picked, with why.
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const edits = useRef(0);
  // The store starts from the demo seed and loads the real family after the first render (web refresh, cold-start
  // deep link). Until the person edits something, follow today's real entry when it appears so Save doesn't
  // overwrite its self-care and note with the defaults.
  const touched = useRef(false);
  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    touched.current = true;
    edits.current++;
    // An edit after saving: the button offers Save again.
    setSavedDay(null);
    set(v);
  };
  const setMood = touch(setMoodRaw);
  const setStress = touch(setStressRaw);
  const setCraving = touch(setCravingRaw);
  const setCare = touch(setCareRaw);
  const setNote = touch(setNoteRaw);
  useEffect(() => {
    if (touched.current) return;
    setMoodRaw(existing?.mood ?? 3);
    setStressRaw(existing?.stress ?? 3);
    setCravingRaw(existing?.craving ?? 0);
    setCareRaw(existing?.selfCare ?? []);
    setNoteRaw(existing?.note ?? '');
    // Another phone can update the same id. Only a clean form follows the new values.
  }, [existing, today, saving]);
  const inRecovery = me.role === 'recovery';
  const [crisis, setCrisis] = useState(false);
  // The model's crisis check, after the instant word check (src/lib/crisisCheck.ts).
  const aiCrisis = useCrisisCheck();

  const save = async () => {
    if (saving) return;
    // Read the day at save time: a screen left open past midnight files the check-in under the new day.
    const day = dayKey();
    const sent = edits.current;
    setSaving(true);
    setSaveErr(null);
    setSavedDay(null);
    // The person writing may be the one in danger, and no one reads this at once: help comes up right here.
    setCrisis(looksLikeCrisis(note));
    aiCrisis(note, () => setCrisis(true));
    let refused: string | null;
    try {
      refused = await saveFamily((s) => {
        const prev = s.checkIns.find((c) => c.memberId === me.id && c.day === day);
        const entry = { id: prev?.id ?? uid(), memberId: me.id, day, mood, stress, craving: inRecovery ? craving : undefined, selfCare: care, note: note.trim() || undefined };
        return { ...s, checkIns: [...s.checkIns.filter((c) => !(c.memberId === me.id && c.day === day)), entry] };
      });
    } finally {
      setSaving(false);
    }
    if (refused) return setSaveErr(friendlyError(refused));
    // Not Saved for a change made while the save was on its way.
    if (edits.current === sent) {
      touched.current = false;
      setSavedDay(day);
    }
  };

  const recent = [...state.checkIns].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 8);

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="heart" color={colors.coral}>
        {t('intro')}
      </Intro>
      <Card style={{ gap: space(4) }}>
        <View style={{ gap: 8 }}>
          <Label>{t('moodToday')}</Label>
          <Row style={{ gap: 8 }}>
            {MOODS.map((m, i) => (
              <ChoicePressable key={m} accessibilityRole="radio" aria-checked={mood === i + 1} accessibilityLabel={t(`moods.${i + 1}`)} onPress={() => setMood(i + 1)} style={{ padding: 8, borderRadius: radius.md, backgroundColor: mood === i + 1 ? colors.sunriseSoft : 'transparent', borderWidth: 1.5, borderColor: mood === i + 1 ? colors.sunrise : 'transparent' }}>
                <Text style={{ fontSize: 30 }}>{m}</Text>
              </ChoicePressable>
            ))}
          </Row>
        </View>
        <View style={{ gap: 8 }}>
          <Label>{t('stressLabel')}</Label>
          <Scale value={stress} onChange={setStress} color={colors.sunrise} label={t('stressLabel')} />
        </View>
        {inRecovery ? (
          <View style={{ gap: 8 }}>
            <Label>{t('cravingLabel')}</Label>
            <Small>{t('cravingHelp')}</Small>
            <Scale value={craving} onChange={setCraving} color={colors.coral} label={t('cravingLabel')} />
            {craving >= 7 ? <Small style={{ color: colors.coralDeep }}>{t('strongCraving')}</Small> : null}
          </View>
        ) : null}
        <View style={{ gap: 8 }}>
          <Label>{t('selfCareToday')}</Label>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            {SELF_CARE.map((c) => {
              const on = care.includes(c);
              return (
                <ChoicePressable key={c} accessibilityRole="checkbox" aria-checked={on} onPress={() => setCare(on ? care.filter((x) => x !== c) : [...care, c])} style={{ paddingHorizontal: 12, paddingVertical: z > 1 ? 11 : 7, borderRadius: 999, backgroundColor: on ? colors.sageDeep : colors.card, borderWidth: 1, borderColor: on ? colors.sageDeep : colors.line }}>
                  <Text style={{ fontWeight: '600', color: on ? '#fff' : colors.ink, fontSize: 13 * z }}>{selfCareLabel(c)}</Text>
                </ChoicePressable>
              );
            })}
          </Row>
        </View>
        <Field label={t(inRecovery ? 'noteLabel' : 'noteLabelHelper')} value={note} onChangeText={setNote} multiline />
        {/* Above the button, where the tap was: below it, it opens off screen. */}
        {crisis ? <CrisisNotice onDismiss={() => setCrisis(false)} /> : null}
        {saveErr ? <Small style={{ color: colors.coralDeep }}>{saveErr}</Small> : null}
        <Button title={saved ? (waitingToSend > 0 ? t('savedOnPhone') : t('saved')) : existing ? t('update') : t('save')} disabled={saving} onPress={save} kind={saved ? 'success' : 'primary'} />
        {/* Said plainly: the helpers' "What changed lately" is drawn from what this person shares. */}
        {inRecovery ? <Small>{t('familySummary')}</Small> : null}
      </Card>

      <Section title={t('familyCheckIns')}>
        {recent.map((c) => {
          const p = member(c.memberId);
          return (
            <Card key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
              <Avatar member={p} />
              <View style={{ flex: 1 }}>
                <H2 style={{ fontSize: 15 }}>
                  {p?.name} {MOODS[c.mood - 1]}
                </H2>
                <Small>
                  {fmtDay(c.day)} · {t('stressValue', { value: c.stress })}
                  {c.craving !== undefined ? ` · ${t('cravingValue', { value: c.craving })}` : ''}
                  {c.selfCare.length ? ` · ${c.selfCare.map(selfCareLabel).join(', ')}` : ''}
                </Small>
                {/* Shared as its label says. A helper's note may be about the person in recovery, who sees only their own. */}
                {c.note && (!inRecovery || c.memberId === me.id) ? <Small style={{ color: colors.ink, marginTop: 2 }}>{c.note}</Small> : null}
              </View>
            </Card>
          );
        })}
        {!recent.length ? <Body>{t('empty')}</Body> : null}
      </Section>
    </Screen>
  );
}
