import '@testing-library/jest-dom';
import { configure } from '@testing-library/dom';
import { toast } from '@tinacms/ui/components/toast';
import { Node as HappyNode, PropertySymbol } from 'happy-dom';
import { afterAll, afterEach, beforeEach } from 'vitest';
import { resolveClientSegments } from '../core/plugin';
import { useBranchSaveStore } from '../admin/branch-save';
import { IDLE_SAVE_ALL, useFormStore } from '../form/form-store';
import { corePlugins } from '../plugins/fields';

// TinaProvider renders null until its boot resolves each plugin's client() thunk —
// a dynamic import Vite transforms on demand. Load the core segments up front so
// that cost never lands in a test's findBy* budget, where a loaded runner blows it.
await resolveClientSegments(corePlugins);

// Backstop. No test that renders <TinaProvider> should need the headroom.
configure({ asyncUtilTimeout: 5000 });

// happy-dom 15 holds an observer's callback in a WeakRef alone, so a garbage collection mid-test
// silences every MutationObserver. Fixed in happy-dom 21, so delete this on that upgrade.
const observerCallbacks = new WeakMap<object, unknown>();
const observeMutations = HappyNode.prototype[PropertySymbol.observeMutations];
HappyNode.prototype[PropertySymbol.observeMutations] = function (listener) {
  observerCallbacks.set(listener, listener.callback.deref());
  observeMutations.call(this, listener);
};

// react-aria restores HTMLElement.prototype.focus by assignment on `beforeunload`.
// A render turns that property into a getter-only accessor, so the restore throws.
const keepFocusAssignable = () => {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'focus'
  );
  if (!descriptor || 'value' in descriptor) return;
  Object.defineProperty(HTMLElement.prototype, 'focus', {
    value: HTMLElement.prototype.focus,
    writable: true,
    configurable: true,
  });
};

beforeEach(() => {
  keepFocusAssignable();
  useFormStore.getState().setBranch(undefined);
  useFormStore.setState({
    userId: undefined,
    userEpoch: 0,
    branchEpoch: 0,
    instances: {},
    carriedBase: {},
    forms: {},
    saves: {},
    savesRunning: 0,
    waiting: {},
    held: {},
    unstored: {},
    failures: {},
    swapFailures: {},
    hidden: {},
    promptDown: {},
    active: null,
    carriedFocus: null,
    collections: {},
    revealOnOpen: {},
    savePending: {},
    saveAll: IDLE_SAVE_ALL,
  });
  useBranchSaveStore.setState({ record: null, reopen: null, saveAgain: null });
  localStorage.clear();
  toast.dismiss();
});

afterEach(async () => {
  const { flushPendingToastDismissals, forgetStorageWarnings } = await import(
    '../admin/document-form'
  );
  flushPendingToastDismissals();
  forgetStorageWarnings();
});

// Sonner removes a closed toast 200 ms later, with a timer it never clears. A test
// file that ends inside that window lets the timer fire after its environment is
// gone, and vitest exits 1 on `window is not defined`.
const TOAST_REMOVAL_MS = 250;

let toastShown = false;
new MutationObserver(() => {
  if (document.querySelector('[data-sonner-toast]')) toastShown = true;
}).observe(document.body, { childList: true, subtree: true });

afterAll(async () => {
  if (toastShown) {
    await new Promise((resolve) => setTimeout(resolve, TOAST_REMOVAL_MS));
  }
});
