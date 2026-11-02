/**
 * Just enough React to run a screen and the components it defines itself: jsx() builds elements, render() calls every
 * function component in the tree with its own hook slots (kept by position in the tree) and runs effects whose
 * dependencies changed. Components are never mounted for real: tests read and press the resulting tree.
 */
type Store = { slots: any[]; at: number; deps: Record<number, any[] | undefined>; cleanups: Record<number, (() => void) | void> };

export function miniReact() {
  const stores = new Map<string, Store>();
  let current: Store | null = null;
  let effects: { store: Store; k: number; fn: () => any; deps?: any[] }[] = [];
  const slot = () => current!.at++;
  const react = {
    useState: (init: any) => {
      const s = current!; const k = slot();
      if (!(k in s.slots)) s.slots[k] = typeof init === 'function' ? init() : init;
      return [s.slots[k], (v: any) => { s.slots[k] = typeof v === 'function' ? v(s.slots[k]) : v; }];
    },
    useRef: (init: any) => { const s = current!; const k = slot(); if (!(k in s.slots)) s.slots[k] = { current: init }; return s.slots[k]; },
    useEffect: (fn: () => any, deps?: any[]) => { effects.push({ store: current!, k: slot(), fn, deps }); },
    useMemo: (fn: () => any) => { slot(); return fn(); },
    useCallback: (fn: any) => { slot(); return fn; },
  };
  const jsx = (type: any, props: any, key?: any) => ({ type, props, key });
  const expand = (node: any, path: string): any => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((n, i) => expand(n, `${path}.${n?.key ?? i}`));
    if (typeof node.type === 'function') {
      const id = `${path}/${node.type.name}`;
      const store = stores.get(id) ?? { slots: [], at: 0, deps: {}, cleanups: {} };
      stores.set(id, store);
      const outer = current;
      current = store; store.at = 0;
      const out = node.type(node.props);
      current = outer;
      return expand(out, id);
    }
    return { ...node, props: node.props?.children === undefined ? node.props : { ...node.props, children: expand(node.props.children, path) } };
  };
  const render = (root: () => any) => {
    effects = [];
    const tree = expand({ type: root, props: {} }, '');
    for (const e of effects) {
      const prev = e.store.deps[e.k];
      if (e.deps && prev && e.deps.every((d, i) => d === prev[i])) continue;
      e.store.deps[e.k] = e.deps;
      e.store.cleanups[e.k]?.();
      e.store.cleanups[e.k] = e.fn();
    }
    return tree;
  };
  return { react, jsx, render };
}

/** Every element in a rendered tree, depth first. */
export const nodes = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(nodes) : [n, ...nodes(n.props?.children)]);
/** All the text a tree shows (children, and the title/text props of buttons and pills). */
export const texts = (n: any): string[] =>
  n == null || n === false ? [] : typeof n === 'string' || typeof n === 'number' ? [String(n)] : Array.isArray(n) ? n.flatMap(texts)
    : typeof n === 'object' ? [...(typeof n.props?.title === 'string' ? [n.props.title] : []), ...(typeof n.props?.text === 'string' ? [n.props.text] : []), ...texts(n.props?.children)] : [];
