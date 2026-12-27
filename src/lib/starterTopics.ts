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
] as const;
export type StarterTopic = (typeof starterTopics)[number];
export type PlanStep = 'goal' | 'boundary' | 'checkin';
export function suggestedStep(topic: StarterTopic): PlanStep {
  if (['boundaries', 'money', 'home', 'enabling'].includes(topic)) return 'boundary';
  if (['accountability', 'support', 'communication', 'continuity', 'discharge'].includes(topic)) return 'checkin';
  return 'goal';
}
export function readStarter(value: unknown): StarterTopic[] {
  if (
    !Array.isArray(value) ||
    value.length > starterTopics.length ||
    new Set(value).size !== value.length ||
    !value.every((item) => starterTopics.includes(item))
  )
    return [];
  return value;
}
