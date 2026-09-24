import { useTranslation } from 'react-i18next';
import { Image, Text, View } from 'react-native';
import { useBrand } from '@/components/BrandProvider';
import { colors } from '@/theme';

/** Header title: the practice's logo and name when white-labeled, otherwise FamilyBridge. */
export function BrandTitle() {
  const { t } = useTranslation();
  const brand = useBrand();
  if (!brand) return <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 18 }}>{t('common:appName')}</Text>;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 230 }}>
      {brand.logoUrl ? <Image source={{ uri: brand.logoUrl }} accessibilityLabel={brand.name} resizeMode="contain" style={{ height: 30, width: 30 }} /> : null}
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} style={{ fontWeight: '800', color: colors.bridgeDeep, fontSize: 17 }}>
          {brand.name}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 10, color: colors.muted, fontWeight: '600' }}>
          {t('common:poweredBy')}
        </Text>
      </View>
    </View>
  );
}
