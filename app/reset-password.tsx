import * as Linking from 'expo-linking';
import { router, Stack, useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Platform } from 'react-native';
import { Body, Button, Card, Field, H2, Intro, Screen, Small } from '@/components/ui';
import { friendlyAuthError } from '@/lib/authErrors';
import { clearLinkFromAddress, ownParams } from '@/lib/linkAddress';
import { endResetAttempt, heldResetAttempt, pickResetLink, resetAttempt, resetLinkKey, sessionFromResetLink, startResetAttempt, type ResetAttempt } from '@/lib/resetLink';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function ResetPassword() {
  const { t } = useTranslation('auth');
  const { signIn } = useFamily();
  // useLinkingURL starts from the URL the app was last opened with, so a link opened while the app was already running
  // (whose 'url' event expo-router consumed before this screen mounted) is still seen. useURL would miss it.
  const url = Linking.useLinkingURL();
  // This screen's own route, to take the link out of it (clearLinkFromAddress).
  const navigation = useNavigation();
  const clearParams = ownParams(navigation);
  const [ready, setReady] = useState<'checking' | 'ok' | 'invalid'>('checking');
  const [email, setEmail] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // On the web (where the emailed link opens, Nov 26) the new password is for the phone app too: say so once it's saved.
  const [done, setDone] = useState(false);
  // The link's sign-in is tried once per link, and kept outside this screen (resetAttempt): this effect runs again when
  // another URL arrives, a code can't be exchanged twice, and the screen itself may be started over (see below).
  // The link this screen is showing its form for. While the form is open it keeps that link however long she takes (the
  // half hour is for opening the page with no link), unless the link is over: saved and left, or its account signed out.
  const mine = useRef<ResetAttempt | null>(null);
  const openLink = () => (mine.current && heldResetAttempt() === mine.current ? mine.current : null);
  useEffect(() => {
    if (!supabase) return setReady('invalid');
    let cancelled = false;
    (async () => {
      // getLinkingURL (not getInitialURL): on web the page's URL, on iOS/Android the latest link the app was opened with.
      const parsed = pickResetLink(url, Linking.getLinkingURL());
      // This page is reached only from an emailed reset link. A link error is invalid, and so is no link at all: never a
      // new password for the account already signed in here. A link that arrives with an error is read like any other,
      // as one with no sign-in: kept as that (its address is cleaned too, and the cleaned address must stay "invalid"
      // rather than offer an earlier link's form).
      const key = parsed.error ? 'error' : resetLinkKey(parsed);
      // Once this page has read a link, an address without one is this page's own cleaned address: the browser reports
      // it on any window message after the sign-in is taken out of it, and it is all a screen started over finds
      // (signing the link in loads the account, and a practice's or a white label's colors redraw every screen). What
      // was read is kept, and a link that didn't work stays invalid.
      const attempt = key ? startResetAttempt(key, () => (parsed.error ? Promise.resolve(null) : sessionFromResetLink(supabase!.auth, parsed))) : openLink() ?? resetAttempt();
      if (!attempt) return !cancelled && setReady('invalid');
      mine.current = attempt;
      // On the web the link's sign-in sits in the address: once read, take it out of the address bar and the browser's
      // history (the app keeps what it read), so a shared computer doesn't keep a working sign-in in its history.
      clearLinkFromAddress(clearParams);
      const session = await attempt.session;
      if (cancelled) return;
      setEmail(session?.user.email ?? null);
      setReady(session ? 'ok' : 'invalid');
      // Saved before the screen was started over: say so, rather than offer the form again.
      if (session && attempt.done) setDone(true);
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
        // The new password goes to whoever is signed in on this browser: only ever the account the link signed in. If
        // that is no longer who is signed in (signed out since, another account in another tab), the link is over.
        // The form's own link, however long it has been open: taking half an hour over a new password is not a reason
        // to be told the link is invalid.
        const link = await openLink()?.session;
        const { data: now } = await supabase.auth.getSession();
        if (!link || now.session?.user.id !== link.user.id) {
          endResetAttempt();
          return setReady('invalid');
        }
        const { error } = await supabase.auth.updateUser({ password: pw });
        // "Should be different from the old password": it already is this one (an earlier save landed and its answer
        // was lost), so signing in with it is what's left to do.
        if (error && !/different from the old password/i.test(error.message)) return setErr(friendlyAuthError(error.message));
        changedTo.current = pw;
        // A new password ends this account's sessions everywhere else (a phone someone else may hold, a browser left
        // signed in), whatever the auth server's own setting: Sign out itself now only ends this device's. Best effort:
        // the password is saved either way.
        try {
          await supabase.auth.signOut({ scope: 'others' });
        } catch {
          /* couldn't be reached: nothing more to do from here */
        }
      }
      const e = await signIn(email, pw);
      if (e) return setErr(e);
      const attempt = openLink();
      if (Platform.OS === 'web') {
        if (attempt) attempt.done = true;
        return setDone(true);
      }
      endResetAttempt();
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
          <Button kind="secondary" title={t('reset.doneHere')} onPress={() => { endResetAttempt(); router.replace('/'); }} />
        </Card>
      ) : ready === 'invalid' ? (
        <Card style={{ gap: space(3) }}>
          <H2>{t('reset.invalidTitle')}</H2>
          <Body>{t('reset.invalidBody')}</Body>
          <Button title={t('reset.back')} onPress={() => { endResetAttempt(); router.replace('/welcome'); }} />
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
