export const starterTopics = [
  'alignment',
  'boundaries',
  'money',
  'support',
  'home',
  'conversation',
  'continuity',
] as const;
export type StarterTopic = (typeof starterTopics)[number];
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
