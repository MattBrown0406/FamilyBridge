import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Platform, Share, Text, View } from 'react-native';
import { QrCode } from '@/components/QrCode';
import { Button, Card, Field, Label, Row, Sheet, Small, Unsplit } from '@/components/ui';
import { mailtoFor, parseInviteList, type InviteRow } from '@/lib/bulkInvite';
import { connectLink } from '@/lib/links';
import { colors, space } from '@/theme';

async function copyOrShare(text: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  await Share.share({ message: text }).catch(() => {});
  return false;
}

/**
 * The practice's connect link and QR code (for intake packets, discharge papers, a waiting-room poster), and a bulk
 * invite: paste a list of families, get a personal message for each with the link. Messages go out from the
 * practice's own mail or phone; FamilyBridge sends nothing. A practice that provides FamilyBridge (a paid plan) says what
 * connecting shares instead of "you choose what we can see", which isn't how it works for its families.
 */
export function ConnectFamilies({ code, practice, paid = false }: { code: string; practice: string; paid?: boolean }) {
  const { t } = useTranslation('pro');
  const link = connectLink(code);
  const [copied, setCopied] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState('');
  const rows = parseInviteList(list);
  // Families past the list's limit, which get no message.
  const dropped = (rows as { dropped?: number }).dropped ?? 0;
  const message = (r?: InviteRow) => t(paid ? 'connectFamilies.messagePaid' : 'connectFamilies.message', { greeting: r ? t('connectFamilies.greeting', { name: r.name }) : '', practice, link, code });
  const subject = t('connectFamilies.subject', { practice });
  const copy = async (key: string, text: string) => setCopied((await copyOrShare(text)) ? key : null);

  return (
    <Card style={{ gap: space(2) }}>
      <Label>{t('connectFamilies.title')}</Label>
      <Row style={{ alignItems: 'flex-start', gap: space(3), flexWrap: 'wrap' }}>
        <QrCode value={link} size={150} label={t('connectFamilies.title')} />
        <View style={{ flex: 1, minWidth: 160, gap: space(1.5) }}>
          <Small style={{ color: colors.ink }}>{t('connectFamilies.body')}</Small>
          {/* Too long for a phone's line: it breaks after a "/", never inside the code. */}
          <Text selectable style={{ color: colors.bridgeDeep, fontWeight: '700' }}>
            <Unsplit text={link} />
          </Text>
        </View>
      </Row>
      <Button small kind="secondary" icon={copied === 'link' ? 'checkmark' : 'link'} title={copied === 'link' ? t('copied') : t('connectFamilies.shareLink')} onPress={() => copy('link', message())} />
      <Button small kind="secondary" icon="people" title={t('connectFamilies.bulk')} onPress={() => setOpen(true)} />

      <Sheet visible={open} onClose={() => setOpen(false)} title={t('connectFamilies.bulk')}>
        <Small>{t('connectFamilies.bulkBody')}</Small>
        <Field label={t('connectFamilies.listLabel')} value={list} onChangeText={setList} multiline placeholder={t('connectFamilies.listPlaceholder')} style={{ minHeight: 120 }} autoCapitalize="words" />
        {rows.length ? (
          <>
            <Small style={{ fontWeight: '700' }}>{t('connectFamilies.count', { count: rows.length })}</Small>
            {dropped ? <Small style={{ color: colors.coralDeep }}>{t('connectFamilies.dropped', { count: dropped })}</Small> : null}
            <Button
              small
              icon={copied === 'all' ? 'checkmark' : 'copy-outline'}
              title={copied === 'all' ? t('copied') : t('connectFamilies.copyAll')}
              onPress={() => copy('all', rows.map((r) => `${r.name}${r.email ? ` <${r.email}>` : ''}\n${message(r)}`).join('\n\n———\n\n'))}
            />
            {rows.map((r, i) => {
              const mail = mailtoFor(r, subject, message(r));
              return (
                <Row key={`${r.name}|${r.email}`} style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700', color: colors.ink }}>{r.name}</Text>
                    {r.email ? <Small>{r.email}</Small> : null}
                  </View>
                  {mail ? <Button small kind="ghost" icon="mail-outline" title={t('connectFamilies.email')} onPress={() => Linking.openURL(mail).catch(() => {})} /> : null}
                  <Button small kind="ghost" icon={copied === `r${i}` ? 'checkmark' : 'share-outline'} title={copied === `r${i}` ? t('copied') : t('connectFamilies.share')} onPress={() => copy(`r${i}`, message(r))} />
                </Row>
              );
            })}
          </>
        ) : null}
      </Sheet>
    </Card>
  );
}
