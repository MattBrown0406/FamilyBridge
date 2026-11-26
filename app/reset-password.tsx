import * as Linking from 'expo-linking';
import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Platform } from 'react-native';
import { Body, Button, Card, Field, H2, Intro, Screen, Small } from '@/components/ui';
import { friendlyAuthError } from '@/lib/authErrors';
import { pickResetLink, resetLinkKey, sessionFromResetLink } from '@/lib/resetLink';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function ResetPassword() {
  const { t } = useTranslation('auth');
  const { signIn } = useFamily();
  // useLinkingURL starts from the URL the app was last opened with, so a link opened while the app was already running
  // (whose 'url' event expo-router consumed before this screen mounted) is still seen. useURL would miss it.
  const url = Linking.useLinkingURL();
  const [ready, setReady] = useState<'checking' | 'ok' | 'invalid'>('checking');
  const [email, setEmail] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // On the web (where the emailed link opens, Nov 26) the new password is for the phone app too: say so once it's saved.
  const [done, setDone] = useState(false);
  // The link's sign-in, tried once: this effect runs again when another URL arrives, and a code can't be exchanged twice.
  const tried = useRef<{ key: string; session: ReturnType<typeof sessionFromResetLink> } | null>(null);

  useEffect(() => {
    if (!supabase) return setReady('invalid');
    let cancelled = false;
    (async () => {
      // getLinkingURL (not getInitialURL): on web the page's URL, on iOS/Android the latest link the app was opened with.
      const parsed = pickResetLink(url, Linking.getLinkingURL());
      const key = resetLinkKey(parsed);
      // This page is reached only from an emailed reset link. No link (or a link error) is invalid: never a new
      // password for the account already signed in here.
      // Once this page has read a link, a later address without one is this page's own cleaned address (the browser
      // reports it on any window message after the sign-in is taken out of it): keep what was read.
      if (!key && !parsed.error && tried.current) return;
      if (parsed.error || !key) return !cancelled && setReady('invalid');
      // A link that didn't work is invalid too.
      if (tried.current?.key !== key) tried.current = { key, session: sessionFromResetLink(supabase!.auth, parsed) };
      // On the web the link's sign-in sits in the address: once read, take it out of the address bar and the browser's
      // history (this page keeps what it read), so a shared computer doesn't keep a working sign-in in its history.
      if (Platform.OS === 'web' && typeof window !== 'undefined' && (window.location.hash || window.location.search)) {
        window.history.replaceState(window.history.state, '', window.location.pathname);
      }
      const session = await tried.current.session;
      if (cancelled) return;
      setEmail(session?.user.email ?? null);
      setReady(session ? 'ok' : 'invalid');
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  // One save at a time, also from Enter in the confirm field (which bypassed the button's busy check); the ref also
  // holds off a second Enter before the re-render.
  const saving = useRef(false);
  const changedTo = useRef<string | null>(null);
  const save = async () => {
    if (!supabase || !email || busy || saving.current) return;
    setErr(null);
    if (pw.length < 8) return setErr(t('reset.tooShort'));
    if (pw !== pw2) return setErr(t('reset.mismatch'));
    saving.current = true;
    setBusy(true);
    try {
      // Once the new password is saved, a retry only signs in with it: saving the same one again is refused ("should
      // be different from the old password") and would leave them stuck on this screen.
      if (changedTo.current !== pw) {
        const { error } = await supabase.auth.updateUser({ password: pw });
        // "Should be different from the old password": it already is this one (an earlier save landed and its answer
        // was lost), so signing in with it is what's left to do.
        if (error && !/different from the old password/i.test(error.message)) return setErr(friendlyAuthError(error.message));
        changedTo.current = pw;
      }
      const e = await signIn(email, pw);
      if (e) return setErr(e);
      if (Platform.OS === 'web') return setDone(true);
      router.replace('/');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('reset.title') }} />
      {ready === 'checking' ? (
        <ActivityIndicator color={colors.bridge} style={{ marginTop: space(10) }} />
      ) : done ? (
        <Card style={{ gap: space(3) }}>
          <H2>{t('reset.doneTitle')}</H2>
          <Body>{t('reset.doneBody', { email })}</Body>
          <Button icon="phone-portrait" title={t('confirmed.openApp')} onPress={() => void Linking.openURL('familybridge://').catch(() => {})} />
          <Button kind="secondary" title={t('reset.doneHere')} onPress={() => router.replace('/')} />
        </Card>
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
          {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
          <Button title={busy ? t('common:actions.oneMoment') : t('reset.save')} disabled={busy} onPress={save} />
        </Card>
      )}
    </Screen>
  );
}
