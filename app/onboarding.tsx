import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Body, Button, Card, Chips, Field, H1, Label, Small } from '@/components/ui';
import { addDays, dayKey } from '@/lib/dates';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { Role } from '@/types';

const ROLES: readonly Role[] = ['parent', 'spouse', 'sibling', 'child', 'grandparent', 'recovery', 'professional'];

export default function Onboarding() {
  const { t } = useTranslation('auth');
  const { createFamily, joinFamily, signOut, syncError } = useFamily();
  const ROLE_LABEL: Record<Role, string> = {
    recovery: t('onboarding.roleRecovery'),
    parent: t('common:roles.parent'),
    spouse: t('common:roles.spouse'),
    sibling: t('common:roles.sibling'),
    child: t('common:roles.child'),
    grandparent: t('common:roles.grandparent'),
    professional: t('common:roles.professional'),
  };
  const [path, setPath] = useState<'create' | 'join' | null>(null);
  const [familyName, setFamilyName] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('parent');
  const [relation, setRelation] = useState('');
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setErr(null);
    const you = { name, role, relation: relation.trim() || ROLE_LABEL[role] };
    const n = Number(days);
    const start = days.trim() && n >= 0 ? dayKey(addDays(new Date(), -n)) : undefined;
    const e = path === 'create' ? await createFamily(familyName, you, start) : await joinFamily(code, you);
    setBusy(false);
    if (e) setErr(e === 'invalid-code' ? t('onboarding.invalidCode') : e);
  };

  const valid = name.trim() && (path === 'create' ? familyName.trim() : code.trim().length >= 6);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <H1>{t('onboarding.title')}</H1>
        <Body style={{ color: colors.muted }}>{t('onboarding.intro')}</Body>
        {syncError ? <Small style={{ color: colors.coral }}>{syncError}</Small> : null}

        <View style={{ gap: space(3), marginTop: space(2) }}>
          {([
            ['create', 'home', t('onboarding.createTitle'), t('onboarding.createSub')],
            ['join', 'key', t('onboarding.joinTitle'), t('onboarding.joinSub')],
          ] as const).map(([k, icon, title, sub]) => (
            <Pressable key={k} onPress={() => setPath(k)}>
              <Card style={[styles.choice, path === k && { borderColor: colors.bridge, borderWidth: 2 }]}>
                <View style={styles.choiceIcon}>
                  <Ionicons name={icon} size={22} color={colors.bridge} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.choiceTitle}>{title}</Text>
                  <Small>{sub}</Small>
                </View>
                <Ionicons name={path === k ? 'radio-button-on' : 'radio-button-off'} size={22} color={path === k ? colors.bridge : colors.muted} />
              </Card>
            </Pressable>
          ))}
        </View>

        {path ? (
          <Card style={{ gap: space(3.5) }}>
            {path === 'create' ? (
              <Field label={t('onboarding.familyName')} value={familyName} onChangeText={setFamilyName} placeholder={t('onboarding.familyNamePlaceholder')} />
            ) : (
              <Field label={t('onboarding.inviteCode')} value={code} onChangeText={(v) => setCode(v.toUpperCase())} autoCapitalize="characters" placeholder={t('onboarding.inviteCodePlaceholder')} />
            )}
            <Field label={t('onboarding.firstName')} value={name} onChangeText={setName} />
            <Label>{t('onboarding.role')}</Label>
            <Chips options={ROLES} value={role} onChange={setRole} labels={ROLE_LABEL} />
            <Field label={t('onboarding.relation')} value={relation} onChangeText={setRelation} placeholder={t('onboarding.relationPlaceholder')} />
            {path === 'create' ? (
              <Field label={t('onboarding.days')} value={days} onChangeText={setDays} keyboardType="number-pad" placeholder={t('onboarding.daysPlaceholder')} />
            ) : null}
            {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
            <Button title={busy ? t('common:actions.oneMoment') : path === 'create' ? t('onboarding.createSubmit') : t('onboarding.joinSubmit')} onPress={go} disabled={busy || !valid} />
          </Card>
        ) : null}

        <Button title={t('onboarding.signOut')} kind="ghost" onPress={signOut} style={{ alignSelf: 'center' }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: space(5), paddingTop: space(10), gap: space(3), width: '100%', maxWidth: 560, alignSelf: 'center' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: space(3), borderRadius: radius.md },
  choiceIcon: { width: 44, height: 44, borderRadius: 13, backgroundColor: colors.bridgeSoft, alignItems: 'center', justifyContent: 'center' },
  choiceTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
});
