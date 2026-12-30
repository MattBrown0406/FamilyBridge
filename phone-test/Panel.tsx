import { useCallback, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAiConsent } from '@/components/AiConsent';
import { Body, Button, Card, H2, Small } from '@/components/ui';
import { playMp3, stopVoice } from '@/lib/practiceVoice';
import { supabase } from '@/lib/supabase';
import { checkout, loadOffers, testAccount, type Identity, type TestOffer } from './billing';

const blocked = 'No verified test offer, or a prior attempt needs review. Check Play and RevenueCat before any further testing.';
const results = {
  pending: 'Approval is pending. Do not buy again. Check the original test account.',
  uncertain: 'The sheet closed or an error occurred. Payment status is unknown. Do not retry.',
  returned: 'The SDK returned. Verify the test order and trial dates in Play and RevenueCat. This test does not grant family access.',
};

export function PhoneChecks(test: Identity) {
  if (!testAccount(test)) return null;
  return <Checks {...test} />;
}

function Checks(test: Identity) {
  const ai = useAiConsent();
  const [plans, setPlans] = useState<TestOffer[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const view = useRef(0);
  const focused = useRef(false);
  const interrupted = useRef(0);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        interrupted.current++;
        stopVoice();
      }
    });
    return () => {
      focused.current = false;
      view.current++;
      stopVoice();
      sub.remove();
      setPlans([]);
      setStatus('');
      setBusy(false);
    };
  }, []));

  const run = async (kind: 'offers' | 'voice' | 'checkout', generation: number, offer?: TestOffer) => {
    const same = () => focused.current && generation === view.current && testAccount(test);
    const started = interrupted.current;
    const current = () => same() && started === interrupted.current && AppState.currentState === 'active';
    if (!current() || working.current) return;
    working.current = true;
    setBusy(true);
    setStatus('Checking…');
    try {
      if (kind === 'offers') {
        setPlans([]);
        const result = await loadOffers(test, current);
        if (current()) { setPlans(result); setStatus('Check the trial and payment method on Google’s sheet.'); }
      } else if (kind === 'checkout' && offer) {
        setPlans([]);
        const result = await checkout(test, current, offer);
        if (same()) setStatus(results[result]);
      } else if (kind === 'voice') {
        if (!supabase || !await ai.request() || !current()) throw Error();
        // A fixed, public test line only. Never pass a transcript, family text or live cue.
        const { data, error } = await supabase.functions.invoke('live-coach', {
          body: { kind: 'voice_test', language: 'en' },
        });
        if (!current() || error || data?.voiceSource !== 'coach-v1' ||
            data?.spoken !== 'This is your coach. If you can hear me, your earbuds are ready.' ||
            typeof data.audio !== 'string' || !data.audio) throw Error();
        await playMp3(data.audio);
        if (current()) setStatus('Fixed sample only. Hearing it does not verify a private audio route.');
      }
    } catch {
      if (same()) setStatus(kind === 'voice' ? 'Voice sample unavailable. Check test Plus access, consent and voice setup.' : blocked);
    } finally {
      working.current = false;
      if (same()) {
        if (!current() && kind !== 'checkout') setStatus('Interrupted.');
        setBusy(false);
      }
    }
  };
  const generation = view.current;
  return <Card>
    <H2>Android phone test</H2>
    <Body>Use only the designated Play license tester. A real payment method can incur a real charge after the trial. Only one checkout attempt on this install.</Body>
    <Button title="Load eligible Family Plus test offers" disabled={busy} onPress={() => void run('offers', generation)} />
    {plans.map(p => <Button key={p.period} disabled={busy}
      title={'7 days free, then ' + p.price + (p.period === 'P1M' ? '/month' : '/year')}
      onPress={() => Alert.alert('Google Play license test', 'Subscriptions renew automatically. Confirm the 7-day offer and a Google Play test payment method. Test time may be accelerated. If either is missing or a real card appears, close the sheet.', [
        { text: 'Back', style: 'cancel' },
        { text: 'Review in Play', onPress: () => void run('checkout', generation, p) },
      ])} />)}
    <Small>The fixed coach sample may play through the speaker. It contains no private cue. Live Coaching stays visual.</Small>
    <Button kind="secondary" disabled={busy} title="Play fixed coach sample" onPress={() => void run('voice', generation)} />
    {status ? <Body>{status}</Body> : null}
  </Card>;
}
