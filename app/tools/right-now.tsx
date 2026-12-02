import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { EmergencyButtons, NaloxoneWhere, OverdoseSteps, SITUATION_ICON, type EmergencyLine } from '@/components/safety/SafetyBits';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Field, H1, H2, type IconName, Intro, Label, Row, Screen, Section, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { carryText } from '@/lib/talk';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { boundariesFor, recentMoments, scriptsFor, SITUATION_DEFS, situationsFor, type SituationLink } from '@/lib/safety';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import { SITUATIONS, type Situation } from '@/types';

const EMERGENCY: Partial<Record<Situation, EmergencyLine[]>> = {
  unresponsive: ['call911'],
  suicide: ['call911', 'call988'],
  angry: ['call911', 'dv'],
  missing: ['call911'],
  intoxicated: ['call911'],
  wantsHelp: ['samhsa'],
  // Medicines and drugs left where a child or pet could reach them.
  found: ['poison'],
};
const LINK: Record<Exclude<SituationLink, 'rehearse'>, { icon: IconName; href: Href }> = {
  crisis: { icon: 'medkit', href: '/tools/crisis' },
  naloxone: { icon: 'medkit', href: '/tools/naloxone' },
  ask: { icon: 'hand-left', href: { pathname: '/tools/ask', params: { kind: 'money' } } },
  finances: { icon: 'wallet', href: '/tools/finances' },
  treatment: { icon: 'medkit', href: '/tools/treatment-plan' },
  relapse: { icon: 'git-branch', href: '/tools/relapse-plan' },
  radar: { icon: 'radio', href: '/tools/radar' },
  care: { icon: 'call', href: '/tools/care-team' },
};

const list = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

/** "What's happening right now?" — a 60-second plan for the moments between "fine" and 911. */
export default function RightNow() {
  const { t } = useTranslation('safety');
  const { state, me, member, save: saveFamily } = useFamily();
  const { lovedName, helper, demo } = useTogether();
  const params = useLocalSearchParams<{ s?: string }>();
  const [sel, setSel] = useState<Situation | null>((SITUATIONS as readonly string[]).includes(params.s ?? '') ? (params.s as Situation) : null);
  const [note, setNote] = useState('');
  const [tell, setTell] = useState(true);
  const [saved, setSaved] = useState<{ situation: Situation; told: boolean } | null>(null);
  // The moment on its way: "told" is only said once it has saved (the notification goes out with the save).
  const [saving, setSaving] = useState<Situation | null>(null);
  // Saves that didn't land (and were undone): no one was told. Kept per situation, with why, so picking another
  // situation while one saves doesn't hide its failure.
  const [failed, setFailed] = useState<Partial<Record<Situation, { told: boolean; why: string }>>>({});
  // The situation on screen now: a save that ends after the person picked another one leaves that one's note alone.
  const shown = useRef(sel);
  const momentIds = useRef<Record<string, string>>({});
  const [removeFailed, setRemoveFailed] = useState<string | null>(null);
  shown.current = sel;
  // Other helpers who can get a notification (in the demo, everyone counts).
  const helpers = state.members.filter((m) => m.role !== 'recovery' && m.role !== 'professional' && !m.left && m.id !== me.id && (m.userId || demo));

  if (!helper) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('rightNow.title') }} />
        <Intro icon="heart" color={colors.coral}>{t('rightNow.forYou')}</Intro>
        <EmergencyButtons lines={['call911', 'call988']} />
        <Button icon="heart-circle" title={t('rightNow.reachOut')} onPress={() => router.push('/chat')} />
        <Button kind="secondary" icon="medkit" title={t('rightNow.crisisTools')} onPress={() => router.push('/tools/crisis')} />
      </Screen>
    );
  }

  // With no one added yet the name is "your loved one", at the start of the sentence.
  const label = (s: Situation) => {
    const text = t(`rightNow.situations.${s}.label`, { name: lovedName });
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  const choose = (s: Situation) => {
    setSel(s);
    setSaved(null);
    setNote('');
    setTell(true);
  };
  const save = async () => {
    if (!sel || saving) return;
    const situation = sel;
    const told = tell && helpers.length > 0;
    setSaving(situation);
    setFailed((f) => {
      const rest = { ...f };
      delete rest[situation];
      return rest;
    });
    // One id across tries: a save can land and lose its answer.
    if (state.moments.some((x) => x.id === momentIds.current[situation] && x.note !== clip(note.trim(), 500))) delete momentIds.current[situation];
    const momentId = (momentIds.current[situation] ??= uid());
    const refused = await saveFamily((s) => ({ ...s, moments: [...s.moments.filter((x) => x.id !== momentId), { id: momentId, memberId: me.id, situation, note: clip(note.trim(), 500), toldFamily: told, createdAt: new Date().toISOString() }] }));
    setSaving(null);
    if (refused) {
      setFailed((f) => ({ ...f, [situation]: { told, why: friendlyError(refused) } }));
      return;
    }
    delete momentIds.current[situation];
    setSaved({ situation, told });
    if (shown.current === situation) setNote('');
  };
  const recent = recentMoments(state, 30).slice(0, 8);
  // A mistaken tap can be taken back by whoever made it (a "using again" one keeps an overdose warning on for two weeks).
  const removeMine = async (id: string) => {
    setRemoveFailed(null);
    const refused = await saveFamily((s) => ({ ...s, moments: s.moments.filter((x) => !(x.id === id && x.memberId === me.id)) }));
    if (refused) return setRemoveFailed(friendlyError(refused));
    // The same moment saved again is a new one, with its own row.
    for (const k of Object.keys(momentIds.current)) if (momentIds.current[k] === id) delete momentIds.current[k];
    setSaved(null);
  };

  if (!sel) {
    const order = situationsFor(state.stage);
    return (
      <Screen>
        <Stack.Screen options={{ title: t('rightNow.title') }} />
        <Intro icon="flash" color={colors.coral}>{t('rightNow.intro', { name: lovedName })}</Intro>
        <Section title={t('rightNow.danger')}>
          <View style={{ gap: 8 }}>
            {order.filter((s) => SITUATION_DEFS[s].danger).map((s) => (
              <Pressable key={s} accessibilityRole="button" onPress={() => choose(s)} style={[styles.item, { borderColor: `${colors.coral}66`, backgroundColor: colors.coralSoft }]}>
                <Ionicons name={SITUATION_ICON[s]} size={22} color={colors.coral} />
                <Text style={[styles.itemText, { color: colors.coralDeep }]}>{label(s)}</Text>
                <Ionicons name="chevron-forward" size={18} color={colors.coral} />
              </Pressable>
            ))}
          </View>
        </Section>
        <Section title={t('rightNow.hard')}>
          <View style={{ gap: 8 }}>
            {order.filter((s) => !SITUATION_DEFS[s].danger).map((s) => (
              <Pressable key={s} accessibilityRole="button" onPress={() => choose(s)} style={styles.item}>
                <Ionicons name={SITUATION_ICON[s]} size={22} color={colors.bridge} />
                <Text style={styles.itemText}>{label(s)}</Text>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            ))}
          </View>
        </Section>
        {recent.length ? (
          <Section title={t('rightNow.recent')}>
            <Card style={{ gap: space(3) }}>
              {recent.map((m) => (
                <Row key={m.id} style={{ alignItems: 'flex-start' }}>
                  <Avatar member={member(m.memberId)} size={26} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Body><Text style={{ fontWeight: '700' }}>{member(m.memberId)?.name ?? ''}</Text> · {label(m.situation)}</Body>
                    {m.note ? <Small>{m.note}</Small> : null}
                    <Small>{relTime(m.createdAt)}{m.toldFamily ? ` · ${t('rightNow.toldFamilyShort')}` : ''}</Small>
                    {m.memberId === me.id ? (
                      <ConfirmButton title={t('rightNow.removeMine')} message={t('rightNow.removeMineConfirm')} confirmTitle={t('common:actions.remove')} icon="trash" onConfirm={() => removeMine(m.id)} />
                    ) : null}
                  </View>
                </Row>
              ))}
              {removeFailed ? <Small style={{ color: colors.coralDeep }}>{removeFailed}</Small> : null}
            </Card>
          </Section>
        ) : null}
      </Screen>
    );
  }

  const def = SITUATION_DEFS[sel];
  const k = `rightNow.situations.${sel}`;
  const now = list(t(`${k}.now`, { returnObjects: true, name: lovedName }));
  const say = list(t(`${k}.say`, { returnObjects: true, name: lovedName }));
  const dont = list(t(`${k}.dont`, { returnObjects: true, name: lovedName }));
  const after = list(t(`${k}.after`, { returnObjects: true, name: lovedName }));
  const agreed = boundariesFor(state, sel);
  const words = scriptsFor(state, sel);
  const plan = state.relapsePlan;
  const showPlan = sel === 'usingAgain' && (plan.steps.length > 0 || plan.whatWeWillNotDo.length > 0);

  return (
    <Screen>
      <Stack.Screen options={{ title: t('rightNow.title') }} />
      <Button small kind="ghost" icon="chevron-back" title={t('rightNow.pickAnother')} onPress={() => setSel(null)} />
      <Row style={{ alignItems: 'flex-start' }}>
        <Ionicons name={SITUATION_ICON[sel]} size={28} color={def.danger ? colors.coral : colors.bridge} />
        <View style={{ flex: 1 }}>
          <H1>{label(sel)}</H1>
        </View>
      </Row>

      {EMERGENCY[sel] ? (
        <View style={{ gap: space(2) }}>
          <Label style={{ color: colors.coralDeep }}>{t(sel === 'missing' ? 'rightNow.ifDanger' : 'rightNow.safetyFirst')}</Label>
          <EmergencyButtons lines={EMERGENCY[sel]!} />
        </View>
      ) : null}

      <Section title={t('rightNow.now')}>
        <Card style={{ gap: space(2.5) }}>
          {now.map((line, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
              <H2 style={{ color: def.danger ? colors.coralDeep : colors.bridge, fontSize: 15, width: 18 }}>{i + 1}</H2>
              <Body style={{ flex: 1 }}>{line}</Body>
            </View>
          ))}
        </Card>
      </Section>

      {sel === 'unresponsive' ? (
        <>
          <OverdoseSteps />
          <NaloxoneWhere />
        </>
      ) : null}

      {say.length || words.length ? (
        <Section title={t('rightNow.say')}>
          <Card tint={colors.bridgeSoft} style={{ gap: space(2.5) }}>
            {words.length ? <Label>{t('rightNow.yourWords')}</Label> : null}
            {words.map((w) => (
              <Body key={w.id} style={{ fontStyle: 'italic', fontWeight: '600' }}>“{w.words}”</Body>
            ))}
            {words.length && say.length ? <Label>{t('rightNow.orTry')}</Label> : null}
            {say.map((line, i) => (
              <Body key={i} style={{ fontStyle: 'italic' }}>{line}</Body>
            ))}
            {!def.danger ? <Button small kind="ghost" icon="chatbubbles" title={t('rightNow.practice')} onPress={() => router.push({ pathname: '/tools/rehearse', params: { topic: carryText(clip(label(sel), 600)) } })} /> : null}
          </Card>
        </Section>
      ) : null}

      {agreed.length ? (
        <Section title={t('rightNow.agreed')}>
          <Card tint={colors.plumSoft} style={{ gap: space(2) }}>
            {agreed.map((b) => (
              <Body key={b.id}>{t('rightNow.ifThen', { ifText: b.ifText, thenText: b.thenText })}</Body>
            ))}
          </Card>
        </Section>
      ) : null}

      {showPlan ? (
        <Section title={t('rightNow.relapsePlan')}>
          <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
            {plan.steps.map((st, i) => (
              <Body key={i}><Text style={{ fontWeight: '700' }}>{st.who}:</Text> {st.action}</Body>
            ))}
            {plan.whatWeWillNotDo.length ? <Label style={{ marginTop: space(1) }}>{t('rightNow.weWont')}</Label> : null}
            {plan.whatWeWillNotDo.map((x, i) => (
              <Body key={`n${i}`}>• {x}</Body>
            ))}
          </Card>
        </Section>
      ) : null}

      {dont.length ? (
        <Section title={t('rightNow.dont')}>
          <Card style={{ gap: space(2) }}>
            {dont.map((line, i) => (
              <Row key={i} style={{ alignItems: 'flex-start' }}>
                <Ionicons name="close-circle" size={18} color={colors.coral} style={{ marginTop: 1 }} />
                <Body style={{ flex: 1 }}>{line}</Body>
              </Row>
            ))}
          </Card>
        </Section>
      ) : null}

      {after.length ? (
        <Section title={t('rightNow.after')}>
          <Card style={{ gap: space(2) }}>
            {after.map((line, i) => (
              <Row key={i} style={{ alignItems: 'flex-start' }}>
                <Ionicons name="checkmark-circle" size={18} color={colors.sage} style={{ marginTop: 1 }} />
                <Body style={{ flex: 1 }}>{line}</Body>
              </Row>
            ))}
          </Card>
        </Section>
      ) : null}

      <View style={{ gap: space(2) }}>
        {def.links.filter((l): l is Exclude<SituationLink, 'rehearse'> => l !== 'rehearse').map((l) => (
          <Button key={l} kind="secondary" icon={LINK[l].icon} title={t(`rightNow.links.${l}`)} onPress={() => router.push(LINK[l].href)} />
        ))}
        <Button kind="secondary" icon="sparkles" title={t('rightNow.coach')} onPress={() => router.push({ pathname: '/(tabs)/coach', params: { ask: carryText(t('rightNow.coachAsk', { situation: label(sel) })) } })} />
      </View>

      <Section title={t('rightNow.logTitle')}>
        {saved?.situation === sel ? (
          <Card tint={colors.sageSoft}>
            <Row>
              <Ionicons name="checkmark-circle" size={22} color={colors.sage} />
              <Body style={{ flex: 1 }}>{saved.told ? t('rightNow.savedTold', { count: helpers.length }) : t('rightNow.saved')}</Body>
            </Row>
          </Card>
        ) : (
          <Card style={{ gap: space(3) }}>
            <Small>{t('rightNow.logWhy')}</Small>
            <Field label={t('rightNow.note')} placeholder={t('rightNow.notePlaceholder')} value={note} onChangeText={setNote} maxLength={500} multiline />
            {helpers.length ? (
              <Row>
                <Body style={{ flex: 1 }}>{t('rightNow.tell', { name: lovedName })}</Body>
                <Switch value={tell} onValueChange={setTell} accessibilityLabel={t('rightNow.tell', { name: lovedName })} />
              </Row>
            ) : null}
            {failed[sel] ? (
              <View style={{ gap: space(2) }}>
                <Body style={{ color: colors.coralDeep }}>
                  {failed[sel]!.told ? t('rightNow.notToldFailed') : t('rightNow.notSavedFailed')} {failed[sel]!.why}
                </Body>
                {failed[sel]!.told ? <EmergencyButtons lines={['call911', 'call988']} /> : null}
              </View>
            ) : null}
            <Button icon="bookmark" title={saving === sel ? t('common:actions.oneMoment') : t('rightNow.save')} disabled={!!saving} onPress={save} />
          </Card>
        )}
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3.5), borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  itemText: { flex: 1, fontSize: 15.5, fontWeight: '700', color: colors.ink },
});
