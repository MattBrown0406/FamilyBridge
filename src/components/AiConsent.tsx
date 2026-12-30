import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Modal, Platform, ScrollView, View } from 'react-native';
import { Body, Button, Card, H2, Row, Small } from '@/components/ui';
import { friendlyAuthError } from '@/lib/authErrors';
import { dataSafetyUrl, PRIVACY_URL } from '@/lib/legal';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';

/**
 * App Store 5.1.2: before any personal data goes to an outside AI service (Anthropic's Claude), the person
 * agrees once. Stored on their account (user metadata) so every device — and the server — knows.
 * Demo modes never send data anywhere, so they don't ask.
 */
interface Ctx {
  granted: boolean;
  /** Resolves true if the person has agreed (asking now if needed). */
  request: () => Promise<boolean>;
  revoke: () => Promise<void>;
  grant: () => Promise<void>;
}
const AiConsentContext = createContext<Ctx>({ granted: false, request: async () => false, revoke: async () => {}, grant: async () => {} });
export const useAiConsent = () => useContext(AiConsentContext);

const LIVE_MODES = new Set(['synced', 'pro', 'pending', 'noFamily', 'proPending']);
const DEMO_KEY = 'familybridge:aiConsentDemo';
/** iOS reports the sheet gone through onDismiss; if that never comes (it never showed), the answer still goes out. */
const DISMISS_FALLBACK_MS = 700;

export function AiConsentProvider({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation('ai');
  const { mode, session } = useFamily();
  const live = LIVE_MODES.has(mode);
  const [granted, setGranted] = useState(false);
  const [open, setOpen] = useState(false);
  // A new key shows the sheet afresh, for a request made while an earlier sheet is still marked open.
  const [attempt, setAttempt] = useState(0);
  const waiting = useRef<((ok: boolean) => void) | null>(null);
  // The answer given, held until the sheet has gone: on iOS whatever the caller presents next (a sheet of its own) is
  // refused while this one is still going away.
  const answering = useRef<{ send: () => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  // Agree being saved (the buttons wait; a second tap does nothing), and why the last save failed (the sheet stays).
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [dataSafetyError, setDataSafetyError] = useState(false);

  useEffect(() => {
    if (live) setGranted(!!session?.user.user_metadata?.ai_consent_at);
    else AsyncStorage.getItem(DEMO_KEY).then((v) => setGranted(v === '1')).catch(() => {});
  }, [live, session?.user.user_metadata?.ai_consent_at]);

  const save = useCallback(
    async (on: boolean) => {
      if (live && supabase) {
        const { error } = await supabase.auth.updateUser({ data: { ai_consent_at: on ? new Date().toISOString() : null } });
        if (error) throw error;
        await supabase.auth.refreshSession();
      } else await AsyncStorage.setItem(DEMO_KEY, on ? '1' : '0').catch(() => {});
      setGranted(on);
    },
    [live],
  );

  const request = useCallback(async () => {
    if (!live || granted) return true;
    return new Promise<boolean>((resolve) => {
      // Only one consent sheet at a time: settle an earlier request instead of leaving it hanging. That sheet may never
      // have shown (iOS refuses a modal over a modal), so this one is presented afresh rather than waiting on it.
      if (waiting.current) {
        waiting.current(false);
        setAttempt((n) => n + 1);
      }
      waiting.current = resolve;
      setSaveErr(null);
      setDataSafetyError(false);
      setOpen(true);
    });
  }, [live, granted]);

  const finish = async (ok: boolean) => {
    if (savingNow.current) return;
    if (ok) {
      // A failed save keeps the sheet open with the reason, so Agree can be tried again (the action waits on it).
      savingNow.current = true;
      setSaving(true);
      setSaveErr(null);
      try {
        await save(true);
      } catch (e) {
        setSaveErr(friendlyAuthError((e as { message?: string } | null)?.message ?? null));
        return;
      } finally {
        savingNow.current = false;
        setSaving(false);
      }
    }
    setOpen(false);
    setSaveErr(null);
    const resolve = waiting.current;
    waiting.current = null;
    if (Platform.OS !== 'ios') {
      resolve?.(ok);
      return;
    }
    const send = () => {
      if (answering.current?.send !== send) return;
      clearTimeout(answering.current.timer);
      answering.current = null;
      resolve?.(ok);
    };
    answering.current?.send();
    answering.current = { send, timer: setTimeout(send, DISMISS_FALLBACK_MS) };
  };

  const value = useMemo<Ctx>(() => ({ granted: granted || !live, request, revoke: () => save(false), grant: () => save(true) }), [granted, live, request, save]);

  return (
    <AiConsentContext.Provider value={value}>
      {children}
      <Modal key={attempt} visible={open} animationType="slide" transparent onRequestClose={() => finish(false)} onDismiss={() => answering.current?.send()}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: colors.bg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, maxHeight: '90%' }}>
            <ScrollView contentContainerStyle={{ padding: space(5), gap: space(3.5) }}>
              <Row>
                <Ionicons name="sparkles" size={22} color={colors.plum} />
                <H2 style={{ flex: 1 }}>{t('title')}</H2>
              </Row>
              <Body>{t('intro')}</Body>
              <Card style={{ gap: space(2.5) }}>
                {(['what', 'who', 'not', 'optional'] as const).map((k) => (
                  <Row key={k} style={{ alignItems: 'flex-start' }}>
                    <Ionicons name={{ what: 'document-text', who: 'business', not: 'shield-checkmark', optional: 'toggle' }[k] as never} size={18} color={colors.bridge} style={{ marginTop: 2 }} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Body style={{ fontWeight: '700' }}>{t(`${k}.title`)}</Body>
                      <Small style={{ color: colors.ink }}>{t(`${k}.body`)}</Small>
                    </View>
                  </Row>
                ))}
              </Card>
              <Small>{t('safety')}</Small>
              <Button small kind="ghost" icon="open-outline" title={t('privacy')} onPress={() => Linking.openURL(PRIVACY_URL)} />
              <Button small kind="ghost" icon="open-outline" title={t('dataSafety')} accessibilityLabel={t('dataSafetyAccessibility')} onPress={() => { setDataSafetyError(false); void Linking.openURL(dataSafetyUrl(i18n.resolvedLanguage || i18n.language)).catch(() => setDataSafetyError(true)); }} />
              {dataSafetyError ? <Small style={{ color: colors.coralDeep }}>{t('dataSafetyOpenError')}</Small> : null}
              {saveErr ? <Small style={{ color: colors.coralDeep }}>{saveErr}</Small> : null}
              <Button icon="checkmark" title={t('agree')} disabled={saving} onPress={() => finish(true)} />
              <Button kind="ghost" title={t('notNow')} disabled={saving} onPress={() => finish(false)} />
            </ScrollView>
          </View>
        </View>
      </Modal>
    </AiConsentContext.Provider>
  );
}
