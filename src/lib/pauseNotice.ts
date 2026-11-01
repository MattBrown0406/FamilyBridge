import en from '@/locales/en/chat.json';
import es from '@/locales/es/chat.json';
import type { ChatMessage, Member } from '@/types';

/**
 * A pause notice in the family chat. It is posted with no member (it shows as the app's notice), built from
 * chat:pause.message / pause.messageTopic, which put the poster's name first in every language: the server refuses a
 * pause whose text doesn't start with the poster's own name and a space (guard_chat_message), so keep {{name}} first
 * in any new wording or language. Since the server also records who posted it (postedBy), a notice is shown as that
 * member's, with their name as it is now; only the topic and the time window are read from the stored text, so the
 * poster can't put words in anyone else's mouth.
 */
export type PauseWindow = '1h' | 'tonight' | '24h';
export interface PauseParts {
  topic?: string;
  window?: PauseWindow;
}

type ChatStrings = { pause: { message: string; messageTopic: string; windows: Record<PauseWindow, string> } };
const LOCALES: ChatStrings[] = [en as ChatStrings, es as ChatStrings];
const WINDOWS: PauseWindow[] = ['1h', 'tonight', '24h'];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One pattern per wording and language: the name (any prefix), then the topic and the window as the app wrote them. */
const PATTERNS = LOCALES.flatMap((l) => {
  const windows = WINDOWS.map((w) => l.pause.windows[w].toLowerCase());
  const build = (template: string) =>
    new RegExp(
      `^${escape(template)
        .replace(escape('{{name}}'), '[\\s\\S]+?')
        .replace(escape('{{topic}}'), '([\\s\\S]*)')
        .replace(escape('{{window}}'), `(${windows.map(escape).join('|')})`)}$`,
    );
  return [
    { re: build(l.pause.messageTopic), topic: true, windows },
    { re: build(l.pause.message), topic: false, windows },
  ];
});

/** The topic and window of a pause notice the app wrote (in any language), or null for any other text. */
export function parsePause(text: string): PauseParts | null {
  for (const p of PATTERNS) {
    const m = p.re.exec(text);
    if (!m) continue;
    const topic = p.topic ? m[1] : undefined;
    const label = p.topic ? m[2] : m[1];
    const i = p.windows.indexOf(label);
    return { topic: topic || undefined, window: i >= 0 ? WINDOWS[i] : undefined };
  }
  return null;
}

/**
 * What a pause notice says. With a recorded poster: their current name (or "A family member" once they're gone) in
 * this language's wording, with the topic and window read from the stored text. A pause posted before the poster was
 * recorded keeps its stored text.
 */
export function pauseNoticeText(m: ChatMessage, members: Member[], t: (key: string, opts?: Record<string, unknown>) => string): string {
  if (!m.postedBy) return m.text;
  const name = members.find((x) => x.id === m.postedBy)?.name || t('chat:pause.someone');
  const parts = parsePause(m.text);
  if (!parts?.window) return t('chat:pause.messagePlain', { name });
  const window = t(`chat:pause.windows.${parts.window}`).toLowerCase();
  return t(parts.topic ? 'chat:pause.messageTopic' : 'chat:pause.message', { name, topic: parts.topic, window });
}
