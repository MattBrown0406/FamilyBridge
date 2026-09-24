import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';
import { Body, Row, Small } from '@/components/ui';
import { colors, space } from '@/theme';
import { SCOPES, type Scope, type Scopes } from '@/types';

export const SCOPE_ICON: Record<Scope, React.ComponentProps<typeof Ionicons>['name']> = {
  money: 'wallet', meetings: 'people', appointments: 'calendar', meds: 'medical', tests: 'flask', plan: 'shield-checkmark', checkins: 'heart', chat: 'chatbubbles',
};

/** What a practice may see. Each row says in plain words what sharing means. */
export function ScopeToggles({ value, onChange, disabled }: { value: Scopes; onChange: (s: Scopes) => void; disabled?: boolean }) {
  const { t } = useTranslation('careTeam');
  return (
    <View style={{ gap: space(3) }}>
      {SCOPES.map((s) => (
        <Row key={s} style={{ alignItems: 'flex-start' }}>
          <Ionicons name={SCOPE_ICON[s]} size={18} color={value[s] ? colors.bridge : colors.muted} style={{ marginTop: 2 }} />
          <View style={{ flex: 1 }}>
            <Body style={{ fontWeight: '700' }}>{t(`scopes.${s}.title`)}</Body>
            <Small>{t(`scopes.${s}.body`)}</Small>
          </View>
          <Switch accessibilityLabel={t(`scopes.${s}.title`)} value={value[s]} disabled={disabled} onValueChange={(v) => onChange({ ...value, [s]: v })} />
        </Row>
      ))}
    </View>
  );
}
