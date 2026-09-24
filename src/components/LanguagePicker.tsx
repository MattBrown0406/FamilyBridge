import { useTranslation } from 'react-i18next';
import { Chips } from '@/components/ui';
import { LANGUAGES, setLanguage, type Language } from '@/i18n';

export function LanguagePicker() {
  const { i18n } = useTranslation();
  const current = (i18n.language === 'es' ? 'es' : 'en') as Language;
  const labels = Object.fromEntries(LANGUAGES.map((l) => [l.code, l.label])) as Record<Language, string>;
  return <Chips options={LANGUAGES.map((l) => l.code)} value={current} onChange={(v) => setLanguage(v)} labels={labels} />;
}
