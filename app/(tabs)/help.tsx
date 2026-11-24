import Crisis from '../tools/crisis';

/**
 * Easy view's Help tab: Crisis & Safety, one tap away. The tab shows only in Easy view; /tools/crisis stays where it
 * always was (the header's SOS, links, every state of the app).
 */
export default function HelpTab() {
  return <Crisis inTab />;
}
