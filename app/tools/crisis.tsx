import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { Linking, Pressable, Text, View } from 'react-native';
import { Body, Card, H2, Label, Screen, Section, Small } from '@/components/ui';
import { colors, radius, space } from '@/theme';

const LINES: { title: string; sub: string; url: string; icon: React.ComponentProps<typeof Ionicons>['name']; color: string }[] = [
  { title: 'Call 911', sub: 'Overdose, not breathing, violence, seizure', url: 'tel:911', icon: 'call', color: colors.coral },
  { title: 'Call or text 988', sub: 'Suicide & Crisis Lifeline — 24/7', url: 'tel:988', icon: 'chatbubble-ellipses', color: colors.plum },
  { title: 'SAMHSA Helpline', sub: '1-800-662-4357 · free treatment referrals, 24/7', url: 'tel:18006624357', icon: 'medkit', color: colors.bridge },
  { title: 'Domestic Violence Hotline', sub: '1-800-799-7233 · or text START to 88788', url: 'tel:18007997233', icon: 'shield', color: colors.sunrise },
];

const NARCAN = [
  'Check for response: shout their name, rub knuckles hard on the breastbone.',
  'Call 911. Say "someone is not breathing."',
  'Give naloxone (Narcan): one spray in one nostril.',
  'Start rescue breathing if you know how; otherwise put them on their side (recovery position).',
  'If no response in 2–3 minutes, give a second dose in the other nostril.',
  'Stay with them. Naloxone wears off — an overdose can return.',
];

export default function Crisis() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Get help now' }} />
      {LINES.map((l) => (
        <Pressable key={l.title} onPress={() => Linking.openURL(l.url)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: l.color, borderRadius: radius.md, padding: space(4) }}>
            <Ionicons name={l.icon} size={26} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 18 }}>{l.title}</Text>
              <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13 }}>{l.sub}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#fff" />
          </View>
        </Pressable>
      ))}

      <Section title="Suspected opioid overdose">
        <Card style={{ gap: 10 }}>
          <Small>Signs: won't wake up, slow or no breathing, blue/gray lips or fingertips, pinpoint pupils, gurgling.</Small>
          {NARCAN.map((s, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
              <H2 style={{ color: colors.coral, fontSize: 15, width: 18 }}>{i + 1}</H2>
              <Body style={{ flex: 1 }}>{s}</Body>
            </View>
          ))}
          <Small>Good Samaritan laws in most states protect people who call 911 for an overdose.</Small>
        </Card>
      </Section>

      <Section title="Alcohol or benzo withdrawal">
        <Card>
          <Body>Stopping heavy drinking or benzodiazepines suddenly can cause seizures and can be life-threatening. Shaking, sweating, confusion or hallucinations = get medical help. Call 911 for a seizure.</Body>
        </Card>
      </Section>

      <Section title="If you're the one struggling">
        <Card tint={colors.bridgeSoft}>
          <Label>You are not a burden</Label>
          <Body style={{ marginTop: 4 }}>Call or text 988 anytime. You can also call your sponsor or anyone on your Care Team. Reaching out is part of recovery, not a failure of it.</Body>
        </Card>
      </Section>
    </Screen>
  );
}
