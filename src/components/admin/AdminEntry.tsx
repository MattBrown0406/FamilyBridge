import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Body, Card, Row, Small } from '@/components/ui';
import { colors } from '@/theme';

/** Shown only to FamilyBridge admins. */
export function AdminEntry() {
  const { t } = useTranslation('admin');
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push('/admin')}>
      <Card style={{ backgroundColor: colors.ink, borderColor: colors.ink }}>
        <Row>
          <Ionicons name="shield-half" size={22} color="#fff" />
          <View style={{ flex: 1 }}>
            <Body style={{ color: '#fff', fontWeight: '800' }}>{t('adminPortal')}</Body>
            <Small style={{ color: 'rgba(255,255,255,0.8)' }}>{t('adminPortalBody')}</Small>
          </View>
          <Ionicons name="chevron-forward" size={18} color="#fff" />
        </Row>
      </Card>
    </Pressable>
  );
}
