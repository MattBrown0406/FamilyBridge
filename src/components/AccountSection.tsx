import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Switch, View } from 'react-native';
import { useAiConsent } from '@/components/AiConsent';
import { Body, Button, Card, Field, Intro, Row, Section, Sheet, Small } from '@/components/ui';
import { friendlyAuthError, sessionLost, userGone } from '@/lib/authErrors';
import { functionFailure } from '@/lib/errors';
import { dataSafetyUrl, PRIVACY_URL, TERMS_URL } from '@/lib/legal';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Settings → Privacy & account: AI consent, legal links, and deleting the account (App Store 5.1.1(v)). */
export function AccountSection() {
  const { t, i18n } = useTranslation('account');
  const { mode, signOut, markDeletion, unmarkDeletion, forgetDeleted } = useFamily();
  const ai = useAiConsent();
  const live = mode === 'synced' || mode === 'pro' || mode === 'pending' || mode === 'proPending' || mode === 'noFamily';
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const toggleAi = async (on: boolean) => {
    setErr(null);
    try {
      if (on) await ai.grant();
      else await ai.revoke();
    } catch (e) {
      setErr(friendlyAuthError(e instanceof Error ? e.message : null));
    }
  };

  // A delete can finish on the server with its answer lost; every retry then gets 401 because the user is gone.
  // Ask the auth server: only its word that the user doesn't exist counts as deleted, never a network failure. If the
  // session is gone instead (the deleted account's token couldn't be refreshed, so auth-js signed out), there is
  // nothing left to ask with: its private data goes from the device as after a delete, and the screen signs out.
  const deletedAfterAll = async (uid: string | null) => {
    try {
      const { error } = await supabase!.auth.getUser();
      if (userGone(error)) return true;
      return !!uid && sessionLost(error) && (await forgetDeleted(uid));
    } catch {
      return false;
    }
  };

  const remove = async () => {
    if (!supabase) return;
    setBusy(true);
    setErr(null);
    try {
      // Before asking: if the answer is lost and the session then ends by itself, the data still goes with the account.
      const uid = await markDeletion();
      try {
        const { error } = await supabase.functions.invoke('delete-account', { body: { confirm: 'DELETE' } });
        if (error) {
          const f = await functionFailure(error);
          if (!((f.status === 0 || f.status === 401) && (await deletedAfterAll(uid)))) {
            // The server answered that it didn't delete (any status but none or 401): sign-outs keep the data again.
            if (uid && f.status !== 0 && f.status !== 401) await unmarkDeletion(uid);
            return setErr(f.error === 'crisis_line' ? t('delete.crisisLine') : f.error === 'billing_cancel_failed' ? t('delete.billingCancelFailed') : f.error === 'checkout_finishing' ? t('delete.checkoutFinishing') : t('delete.failed'));
          }
        }
      } catch {
        if (!(await deletedAfterAll(uid))) return setErr(t('delete.failed'));
      }
      setOpen(false);
      await signOut({ forget: true });
    } catch {
      setErr(t('delete.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t('title')}>
      <Card style={{ gap: space(3) }}>
        <Row style={{ alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Body style={{ fontWeight: '700' }}>{t('ai.title')}</Body>
            <Small>{t('ai.body')}</Small>
          </View>
          <Switch value={ai.granted} onValueChange={toggleAi} accessibilityLabel={t('ai.title')} disabled={!live} />
        </Row>
        <Small>{t('dataSafetyDescription', { defaultValue: 'Learn what information FamilyBridge collects, how it is used and who may receive it.' })}</Small>
        <Row style={{ flexWrap: 'wrap', gap: 4 }}>
          <Button small kind="ghost" icon="shield-checkmark-outline" title={t('privacy')} onPress={() => Linking.openURL(PRIVACY_URL)} />
          <Button
            small
            kind="ghost"
            icon="open-outline"
            title={t('dataSafety')}
            accessibilityLabel={t('dataSafetyAccessibility')}
            onPress={() => {
              setErr(null);
              void Linking.openURL(dataSafetyUrl(i18n.resolvedLanguage || i18n.language)).catch(() => {
                setErr(t('dataSafetyOpenError'));
              });
            }}
          />
          <Button small kind="ghost" icon="document-text-outline" title={t('terms')} onPress={() => Linking.openURL(TERMS_URL)} />
        </Row>
        {live ? <Button small kind="danger" icon="trash-outline" title={t('delete.button')} onPress={() => { setTyped(''); setErr(null); setOpen(true); }} /> : null}
        {err && !open ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
      </Card>

      <Sheet visible={open} onClose={() => setOpen(false)} title={t('delete.title')}>
        <Intro icon="warning" color={colors.coral}>
          {t('delete.warning')}
        </Intro>
        <Body>{t('delete.what')}</Body>
        <Small>{t('delete.subscriptions')}</Small>
        <Field label={t('delete.typeLabel')} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} placeholder="DELETE" />
        {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
        <Button kind="danger" icon="trash" title={busy ? t('common:actions.oneMoment') : t('delete.confirm')} disabled={busy || typed.trim().toUpperCase() !== 'DELETE'} onPress={remove} />
        <Button kind="ghost" title={t('common:actions.cancel')} onPress={() => setOpen(false)} />
      </Sheet>
    </Section>
  );
}
