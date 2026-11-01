import * as Linking from 'expo-linking';
import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Platform } from 'react-native';
import { Body, Button, Card, Field, H2, Intro, Screen, Small } from '@/components/ui';
import { friendlyAuthError } from '@/lib/authErrors';
import { parseResetLink, resetLinkKey, sessionFromResetLink } from '@/lib/resetLink';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function ResetPassword() {
  const { t } = useTranslation('auth');
  const { signIn } = useFamily();
  const url = Linking.useURL();
  const [ready, setReady] = useState<'checking' | 'ok' | 'invalid'>('checking');
  const [email, setEmail] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The link's sign-in, tried once: this effect runs again when useURL catches up, and a code can't be exchanged twice.
  const tried = useRef<{ key: string; session: ReturnType<typeof sessionFromResetLink> } | null>(null);

  useEffect(() => {
    if (!supabase) return setReady('invalid');
    let cancelled = false;
    (async () => {
      const link = url ?? (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.href : await Linking.getInitialURL());
      const parsed = parseResetLink(link);
      if (parsed.error) return !cancelled && setReady('invalid');
      const key = resetLinkKey(parsed);
      let session;
      if (key) {
        // A link that didn't work is invalid — never the account already signed in on this browser.
        if (tried.current?.key !== key) tried.current = { key, session: sessionFromResetLink(supabase!.auth, parsed) };
        session = await tried.current.session;
      } else session = (await supabase!.auth.getSession()).data.session;
      if (cancelled) return;
      setEmail(session?.user.email ?? null);
      setReady(session ? 'ok' : 'invalid');
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  const save = async () => {
    if (!supabase || !email) return;
    setErr(null);
    if (pw.length < 8) return setErr(t('reset.tooShort'));
    if (pw !== pw2) return setErr(t('reset.mismatch'));
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) {
      setBusy(false);
      return setErr(friendlyAuthError(error.message));
    }
    const e = await signIn(email, pw);
    setBusy(false);
    if (e) return setErr(e);
    router.replace('/');
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('reset.title') }} />
      {ready === 'checking' ? (
        <ActivityIndicator color={colors.bridge} style={{ marginTop: space(10) }} />
      ) : ready === 'invalid' ? (
        <Card style={{ gap: space(3) }}>
          <H2>{t('reset.invalidTitle')}</H2>
          <Body>{t('reset.invalidBody')}</Body>
          <Button title={t('reset.back')} onPress={() => router.replace('/welcome')} />
        </Card>
      ) : (
        <Card style={{ gap: space(3) }}>
          <Intro icon="key">{t('reset.intro', { email })}</Intro>
          <Field label={t('reset.new')} value={pw} onChangeText={setPw} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
          <Field label={t('reset.confirm')} value={pw2} onChangeText={setPw2} secureTextEntry autoComplete="new-password" textContentType="newPassword" onSubmitEditing={save} />
          {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
          <Button title={busy ? t('common:actions.oneMoment') : t('reset.save')} disabled={busy} onPress={save} />
        </Card>
      )}
    </Screen>
  );
}
