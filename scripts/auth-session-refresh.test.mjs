import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Drives AuthProvider with a minimal synchronous hook runtime and a synthetic Supabase client.
// It records every loading state the provider exposes, which is what decides whether
// the Admin layout swaps open pages (and their unsaved edits) for a spinner.
function mount({ profiles }) {
  const hooks = [], effects = [], loadingSeen = [];
  let index = 0, authListener = null, element = null;
  const session = id => ({ user: { id } });
  let current = session('admin-1');
  const supabase = {
    auth: {
      getSession: async () => ({ data: { session: current } }),
      onAuthStateChange: listener => { authListener = listener; return { data: { subscription: { unsubscribe() {} } } }; },
    },
    from: () => ({ select: () => ({ eq: (_column, id) => ({ single: async () => profiles(id) }) }) }),
  };
  const react = {
    createContext: value => ({ value, Provider: 'provider' }),
    useContext: context => context.value,
    useRef: value => (hooks[index++] ??= { current: value }),
    useCallback: (callback, deps) => {
      const slot = index++;
      const previous = hooks[slot];
      if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return previous.callback;
      hooks[slot] = { callback, deps }; return callback;
    },
    useState: initial => {
      const slot = index++;
      hooks[slot] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [hooks[slot].value, next => {
        const value = typeof next === 'function' ? next(hooks[slot].value) : next;
        if (Object.is(value, hooks[slot].value)) return;
        hooks[slot].value = value; render();
      }];
    },
    useEffect: (setup, deps) => {
      const slot = index++;
      const previous = hooks[slot];
      if (!previous || !deps || deps.some((value, i) => !Object.is(value, previous.deps[i]))) { hooks[slot] = { deps }; effects.push(setup); }
    },
  };
  const exports = {};
  const source = ts.transpileModule(readFileSync(new URL('../src/lib/AuthContext.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  runInNewContext(source, {
    exports, Promise, console: { warn() {}, error() {} },
    window: { setTimeout: (callback, ms) => setTimeout(callback, ms ?? 0), clearTimeout, sessionStorage: { removeItem() {}, key: () => null, length: 0 } },
    setTimeout, clearTimeout,
    require: name => ({
      react: { __esModule: true, default: react, ...react },
      'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
      '@/lib/draftRecovery': { clearDraftRecovery() {} },
      '@/lib/types': {},
      '@/utils/supabase/client': { createClient: () => supabase, hasSupabaseConfig: () => true },
    })[name] ?? assert.fail(`Unexpected dependency: ${name}`),
  });
  function render() {
    index = 0;
    element = exports.AuthProvider({ children: null });
    const value = element?.props?.value;
    if (value) loadingSeen.push(value.isLoading);
    while (effects.length) effects.shift()();
  }
  render();
  const settle = () => new Promise(resolve => setTimeout(resolve, 5));
  return {
    loadingSeen, settle,
    value: () => element.props.value,
    emit: async (event, id) => { current = session(id); loadingSeen.length = 0; authListener(event, current); await settle(); },
  };
}

const active = id => ({ data: { id, role: 'admin', is_active: true, full_name: `Synthetic ${id}` }, error: null });

test('returning to the tab and token refreshes keep the signed-in Admin page mounted', async () => {
  const auth = mount({ profiles: active });
  await auth.settle();
  assert.equal(auth.value().isLoading, false); assert.equal(auth.value().user.id, 'admin-1');
  for (const event of ['SIGNED_IN', 'TOKEN_REFRESHED', 'USER_UPDATED']) {
    await auth.emit(event, 'admin-1');
    assert.ok(auth.loadingSeen.every(loading => loading === false), `${event} must not show the loading screen`);
    assert.equal(auth.value().user.id, 'admin-1');
  }
});

test('a failed background profile request keeps the Admin signed in; a deactivated profile does not', async () => {
  let mode = 'active';
  const auth = mount({ profiles: id => mode === 'error' ? { data: null, error: { message: 'network' } } : mode === 'inactive' ? { data: { id, is_active: false }, error: null } : active(id) });
  await auth.settle();
  mode = 'error'; await auth.emit('TOKEN_REFRESHED', 'admin-1');
  assert.equal(auth.value().user.id, 'admin-1'); assert.ok(auth.loadingSeen.every(loading => loading === false));
  mode = 'inactive'; await auth.emit('TOKEN_REFRESHED', 'admin-1');
  assert.equal(auth.value().user, null);
});

test('a different account signing in still shows the loading screen and switches user', async () => {
  const auth = mount({ profiles: active });
  await auth.settle();
  await auth.emit('SIGNED_IN', 'admin-2');
  assert.ok(auth.loadingSeen.includes(true));
  assert.equal(auth.value().isLoading, false); assert.equal(auth.value().user.id, 'admin-2');
});
