export const starterTopics = [
  'alignment',
  'boundaries',
  'money',
  'support',
  'home',
  'conversation',
  'continuity',
  'enabling',
  'communication',
  'preparation',
  'expectations',
  'discharge',
  'personal',
  'accountability',
  'acceptance',
  'admission',
  'transition',
  'aftercare',
] as const;
export type StarterTopic = (typeof starterTopics)[number];
export type PlanStep = 'goal' | 'boundary' | 'checkin';
export function suggestedStep(topic: StarterTopic): PlanStep {
  if (['boundaries', 'money', 'home', 'enabling'].includes(topic)) return 'boundary';
  if (['accountability', 'support', 'communication', 'continuity', 'discharge', 'admission', 'transition', 'aftercare'].includes(topic)) return 'checkin';
  return 'goal';
}
export function readStarter(value: unknown): StarterTopic[] {
  if (
    !Array.isArray(value) ||
    value.length > 15 ||
    value.filter((item) => ['acceptance', 'admission', 'transition', 'aftercare'].includes(item)).length > 1 ||
    new Set(value).size !== value.length ||
    !value.every((item) => starterTopics.includes(item))
  )
    return [];
  return value;
}
