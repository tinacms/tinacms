import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { toFormId, useFormStore } from '../form/form-store';
import { useSaveRunningGuard } from './use-save-running-guard';

const reload = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

const formId = toFormId('content/posts/hello.mdx');

describe('useSaveRunningGuard', () => {
  it('warns on reload only while a save runs, also once the write landed and afterSave runs', () => {
    renderHook(() => useSaveRunningGuard());
    expect(reload()).toBe(false);

    act(() => {
      useFormStore.getState().setSavePhase(formId, { phase: 'saving' });
      useFormStore.getState().beginSave();
    });
    expect(reload()).toBe(true);

    act(() => useFormStore.getState().setSavePhase(formId, { phase: 'saved' }));
    expect(reload()).toBe(true);

    act(() => useFormStore.getState().endSave());
    expect(reload()).toBe(false);
  });

  it('warns between two documents of Save All', () => {
    renderHook(() => useSaveRunningGuard());
    act(() => useFormStore.getState().startSaveAll(2));
    expect(reload()).toBe(true);
    act(() => useFormStore.getState().endSaveAll());
    expect(reload()).toBe(false);
  });
});
