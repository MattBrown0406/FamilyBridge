import { Stack } from 'expo-router';
import { colors } from '@/theme';

export default function AdminLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.ink },
        headerShadowVisible: false,
        headerTintColor: '#fff',
        headerTitleStyle: { fontWeight: '800', color: '#fff' },
        headerBackTitle: '',
        contentStyle: { backgroundColor: colors.bg },
      }}
    />
  );
}
