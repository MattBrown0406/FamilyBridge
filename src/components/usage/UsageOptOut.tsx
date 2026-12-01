import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';
import { Body, Row, Section, Small } from '@/components/ui';
import { setUsageOff, usageOff } from '@/lib/usage';
import { colors } from '@/theme';

/** Family settings: "Help improve FamilyBridge" — anonymous usage counts on this phone, on unless turned off. */
export function UsageOptOut() {
  const { t } = useTranslation('usage');
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void usageOff().then((off) => live && setOn(!off));
    return () => {
      live = false;
    };
  }, []);
  return (
    <Section title={t('optOut.title')}>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Body style={{ fontWeight: '700' }}>{t('optOut.label')}</Body>
          <Small style={{ color: colors.ink }}>{t('optOut.body')}</Small>
        </View>
        <Switch
          accessibilityLabel={t('optOut.label')}
          value={on ?? true}
          disabled={on === null}
          onValueChange={(next) => {
            setOn(next);
            void setUsageOff(!next);
          }}
        />
      </Row>
    </Section>
  );
}
