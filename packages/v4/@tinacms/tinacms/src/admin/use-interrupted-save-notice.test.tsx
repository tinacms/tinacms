import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BranchSlice } from '../core/branch/contract';
import { type TinaRuntime, TinaRuntimeContext } from '../editor/context';
import { createTinaStore } from '../store/create-store';
import {
  clearSaveMarker,
  readSaveMarker,
  type SaveMarker,
  writeSaveMarker,
} from './branch-save-marker';
import { useInterruptedSaveNotice } from './use-interrupted-save-notice';

const shown = vi.hoisted(() => vi.fn());
const blocked = vi.hoisted(() => ({ reason: undefined as string | undefined }));
vi.mock('@tinacms/ui/components/toast', () => ({
  toast: Object.assign(shown, { dismiss: vi.fn() }),
}));
vi.mock('./shell-bars', () => ({ blockedReason: () => blocked.reason }));

const KEY = 'tinacms:branch-save';
const marker: SaveMarker = {
  name: 'docs/hello-edits',
  collection: 'post',
  path: 'content/posts/hello.mdx',
  startedAt: 0,
};
const switchTo = vi.fn();

const load = (slice: Partial<BranchSlice> = {}) => {
  const store = createTinaStore([]);
  const open = (patch: Partial<BranchSlice>) =>
    store.setState({
      branch: {
        mode: 'branches',
        listState: 'ready',
        fallback: 'main',
        list: ['main', marker.name],
        protected: [],
        switchTo,
        ...patch,
      },
    });
  open(slice);
  const runtime = { store } as unknown as TinaRuntime;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TinaRuntimeContext value={runtime}>{children}</TinaRuntimeContext>
  );
  renderHook(() => useInterruptedSaveNotice(), { wrapper });
  return (patch: Partial<BranchSlice>) => act(() => open(patch));
};

beforeEach(() => {
  shown.mockClear();
  switchTo.mockClear();
  blocked.reason = undefined;
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('the save marker', () => {
  it('round-trips and clears', () => {
    writeSaveMarker(marker);
    expect(readSaveMarker()).toEqual(marker);
    clearSaveMarker();
    expect(readSaveMarker()).toBeUndefined();
  });

  it.each([
    ['not JSON', '{'],
    ['not an object', '"docs"'],
    ['a missing field', JSON.stringify({ name: 'a', collection: 'post' })],
    ['an empty name', JSON.stringify({ ...marker, name: '' })],
    ['a wrong type', JSON.stringify({ ...marker, startedAt: 'now' })],
  ])('reads %s as no marker and removes it', (_label, raw) => {
    sessionStorage.setItem(KEY, raw);
    expect(readSaveMarker()).toBeUndefined();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('survives storage that throws', () => {
    const fail = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('sessionStorage', {
      getItem: fail,
      setItem: fail,
      removeItem: fail,
    });
    expect(() => writeSaveMarker(marker)).not.toThrow();
    expect(readSaveMarker()).toBeUndefined();
    expect(() => clearSaveMarker()).not.toThrow();
    expect(() => load()).not.toThrow();
    expect(shown).not.toHaveBeenCalled();
  });
});

describe('the notice after a reload', () => {
  it('says the save may have finished and switches to the branch, without claiming success', () => {
    writeSaveMarker(marker);
    load();
    const [toastCall] = shown.mock.calls[0];
    expect(toastCall.title).toBe(
      `Your save to ${marker.name} may have finished`
    );
    expect(toastCall.title).not.toMatch(/saved|succeeded/i);
    expect(toastCall.action.label).toBe('Switch');
    expect(sessionStorage.getItem(KEY)).toBeNull();
    toastCall.action.onClick();
    expect(switchTo).toHaveBeenCalledWith(marker.name);
  });

  it('shows once, not again when the branch changes', () => {
    writeSaveMarker(marker);
    const update = load();
    update({ current: 'other' });
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('keeps the marker and shows nothing while the list loads or after it fails, then shows once it is ready', () => {
    writeSaveMarker(marker);
    const update = load({ listState: 'loading', list: [] });
    update({ listState: 'failed', list: [] });
    expect(shown).not.toHaveBeenCalled();
    expect(readSaveMarker()).toEqual(marker);
    update({ listState: 'ready' });
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('keeps the marker while the branch may still appear, then shows on the load that lists it', () => {
    const recent = { ...marker, startedAt: performance.timeOrigin - 1 };
    writeSaveMarker(recent);
    load({ list: ['main'] });
    expect(shown).not.toHaveBeenCalled();
    expect(readSaveMarker()).toEqual(recent);
    load();
    expect(shown).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('shows nothing and drops an old marker when the branch is not in the list', () => {
    writeSaveMarker(marker);
    load({ list: ['main'] });
    expect(shown).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('shows nothing and drops the marker when the editor is already on that branch', () => {
    writeSaveMarker(marker);
    load({ current: marker.name });
    expect(shown).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('ignores a marker from a save running in this page', () => {
    writeSaveMarker({ ...marker, startedAt: performance.timeOrigin + 1 });
    load();
    expect(shown).not.toHaveBeenCalled();
    expect(readSaveMarker()).not.toBeUndefined();
  });

  it('shows nothing without a marker or in Local files', () => {
    load();
    writeSaveMarker(marker);
    load({ mode: 'local' });
    expect(shown).not.toHaveBeenCalled();
  });

  it('refuses the switch with the shell reason while edits or a save block it, and keeps the notice', () => {
    writeSaveMarker(marker);
    load();
    blocked.reason = 'Save or discard your changes first';
    shown.mock.calls[0][0].action.onClick();
    expect(switchTo).not.toHaveBeenCalled();
    expect(shown.mock.calls[1][0]).toMatchObject({
      tone: 'warning',
      title: 'Save or discard your changes first',
    });
  });
});
