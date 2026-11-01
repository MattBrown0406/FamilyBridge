// A family chat pause notice, as the app words and shows it (src/lib/pauseNotice.ts), for the functions that pass one
// on: notify (its push) and insights (the chat it reads). One copy, so both tell a pause the same way.

/**
 * A pause notice's wording, as in the app's chat.json (pause.message / messageTopic / messagePlain / windows); keep them
 * the same. As the app does (src/lib/pauseNotice.ts), a pause the server recorded a poster for is told with the
 * poster's name as it is now and only the topic and window read from the stored text, never the rest of it.
 */
export type PauseWindow = '1h' | 'tonight' | '24h';
const PAUSE_WINDOWS: PauseWindow[] = ['1h', 'tonight', '24h'];
export const PAUSE_COPY: Record<'en' | 'es', { message: string; messageTopic: string; messagePlain: string; windows: Record<PauseWindow, string> }> = {
  en: {
    message: "{{name}} asked for a pause — {{window}}. Nobody is in trouble. We'll come back to it calmly.",
    messageTopic: "{{name}} asked for a pause on \"{{topic}}\" — {{window}}. Nobody is in trouble. We'll come back to it calmly.",
    messagePlain: '{{name}} asked for a pause.',
    windows: { '1h': '1 hour', tonight: 'Tonight', '24h': '24 hours' },
  },
  es: {
    message: '{{name}} pidió una pausa — {{window}}. Nadie está en problemas. Lo retomaremos con calma.',
    messageTopic: '{{name}} pidió una pausa sobre "{{topic}}" — {{window}}. Nadie está en problemas. Lo retomaremos con calma.',
    messagePlain: '{{name}} pidió una pausa.',
    windows: { '1h': '1 hora', tonight: 'Esta noche', '24h': '24 horas' },
  },
};
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PAUSE_PATTERNS = Object.values(PAUSE_COPY).flatMap((l) => {
  const windows = PAUSE_WINDOWS.map((w) => l.windows[w].toLowerCase());
  const build = (template: string) => new RegExp(`^${reEscape(template)
    .replace(reEscape('{{name}}'), '[\\s\\S]+?')
    .replace(reEscape('{{topic}}'), '([\\s\\S]*)')
    .replace(reEscape('{{window}}'), `(${windows.map(reEscape).join('|')})`)}$`);
  return [{ re: build(l.messageTopic), topic: true, windows }, { re: build(l.message), topic: false, windows }];
});
/** The topic and window of a pause notice the app wrote (in either language), or null for any other text. */
export function parsePause(text: string): { topic?: string; window?: PauseWindow } | null {
  for (const p of PAUSE_PATTERNS) {
    const m = p.re.exec(text);
    if (!m) continue;
    const i = p.windows.indexOf(p.topic ? m[2] : m[1]);
    return { topic: (p.topic ? m[1] : undefined) || undefined, window: i >= 0 ? PAUSE_WINDOWS[i] : undefined };
  }
  return null;
}
export function pauseText(lang: 'en' | 'es', name: string, text: string): string {
  const l = PAUSE_COPY[lang];
  const parts = parsePause(text);
  // One pass, with the values taken as they are: a name or topic can't bring in another placeholder (or a $ pattern).
  const fill = (template: string, v: Record<string, string>) => template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => v[k] ?? '');
  if (!parts?.window) return fill(l.messagePlain, { name });
  return fill(parts.topic ? l.messageTopic : l.message, { name, topic: parts.topic ?? '', window: l.windows[parts.window].toLowerCase() });
}

/** A pause in one line for a reader that isn't a family member (insights' model): "<name> asked for a pause on "<topic>" — <window>". */
export function pauseSummary(name: string, text: string, quoteTopic: (t: string) => string = (t) => `"${t}"`): string {
  const parts = parsePause(text);
  if (!parts?.window) return `${name} asked for a pause`;
  return `${name} asked for a pause${parts.topic ? ` on ${quoteTopic(parts.topic)}` : ''} — ${PAUSE_COPY.en.windows[parts.window].toLowerCase()}`;
}
