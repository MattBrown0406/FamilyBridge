import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, type IconName, Small } from '@/components/ui';
import { looksLikeCrisis } from '@/lib/coach';
import { coachRoutes, type CoachRouteId } from '@/lib/coachRoutes';
import { useFeature } from '@/lib/featureSwitches';
import type { FamilyStage, Role } from '@/types';
import { space } from '@/theme';

const ICON: Record<CoachRouteId, IconName> = {
  crisis: 'call', rightNow: 'flash', talkPlan: 'map', rehearse: 'chatbubbles', replyCheck: 'checkmark-done', debrief: 'chatbubble-ellipses',
  boundaries: 'shield-checkmark', money: 'wallet', findProfessional: 'search', treatmentPlan: 'medkit', meetings: 'people', relapsePlan: 'git-branch',
  trust: 'trending-up', letters: 'mail', naloxone: 'medkit', support: 'heart', familyMeeting: 'people-circle', checkIn: 'heart',
};

/**
 * The tools a Coach answer points to, as buttons under it (7.0, "Tell me what happened"): crisis help first when the
 * question looks like an emergency, then what the question and the answer are about (src/lib/coachRoutes.ts).
 */
export function CoachNextTools({ question, answer, role, stage, crisis = false }: { question: string; answer: string; role: Role; stage: FamilyStage; crisis?: boolean }) {
  const { t } = useTranslation('nextStep');
  // Part of the front door (switch coach_front_door): off, answers have no tool buttons, as before 7.0.
  const on = useFeature('coach_front_door');
  // The word check, or the AI check's mark on the question (CoachMessage.crisis): crisis help first.
  const routes = coachRoutes({ question, answer, role, stage, crisis: crisis || looksLikeCrisis(question) });
  if (!on || !routes.length) return null;
  return (
    <View style={{ gap: space(1.5), alignSelf: 'flex-start', maxWidth: '90%' }}>
      <Small style={{ fontWeight: '700' }}>{t('routes.title')}</Small>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {routes.map((r) => (
          <Button key={r.id} small kind={r.id === 'crisis' ? 'danger' : 'secondary'} icon={ICON[r.id]} title={t(`routes.${r.id}`)} onPress={() => router.push(r.href as Href)} />
        ))}
      </View>
    </View>
  );
}
