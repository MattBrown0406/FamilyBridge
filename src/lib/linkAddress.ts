import { Platform } from 'react-native';

/**
 * Takes what an emailed link carried (its ?query and its #fragment: a sign-in, a one-time code, an error) out of the
 * web address bar and the browser's history, once the page has read it, so nobody using this browser later finds it
 * there and a reload doesn't send a used code again.
 *
 * Both ways, because either alone left it there (December 2):
 *  - history.replaceState, right away;
 *  - and off this screen's own route (`setParams`, from the screen's navigation). The router writes the address from
 *    its route on every navigation change, so with the link still in the route's params it put the whole link straight
 *    back after the line above ("#" is how the router keeps a fragment).
 * Nothing on a phone: there is no address bar, and the link the app was opened with is read from expo-linking.
 */
/**
 * `setParams` of a screen's own navigation (useNavigation), for names its route type doesn't list. The screen's own, not
 * router.setParams: that one goes to whichever route is in front, which is not always the screen that is asking.
 */
export const ownParams = (navigation: unknown) => (params: Record<string, undefined>): void =>
  (navigation as { setParams: (p: Record<string, undefined>) => void }).setParams(params);

export function clearLinkFromAddress(setParams: (params: Record<string, undefined>) => void): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  const { location, history } = window;
  if (!location.hash && !location.search) return;
  const names = [...new URLSearchParams(location.search).keys(), '#'];
  history.replaceState(history.state, '', location.pathname);
  try {
    setParams(Object.fromEntries(names.map((n) => [n, undefined])));
  } catch {
    /* the screen is already gone: the address was cleaned above */
  }
}
