import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { FormScopeContext, type FormScope } from './context';
import { createFormViewStore } from './form-view-state';
import { pickerOf, useOwnedPicker } from './media-picker';

describe('useOwnedPicker', () => {
  it('closes its open picker when the reset key changes', () => {
    const view = createFormViewStore();
    const scope = { view } as FormScope;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <FormScopeContext value={scope}>{children}</FormScopeContext>
    );
    const { result, rerender } = renderHook(
      ({ resetKey }) => useOwnedPicker(resetKey),
      { wrapper, initialProps: { resetKey: 'a' } }
    );
    pickerOf(view).open({
      mode: 'single',
      forLabel: 'Body',
      target: result.current.owner,
      opener: null,
      choose: () => {},
    });
    rerender({ resetKey: 'a' });
    expect(view.getState().picker).not.toBeNull();
    rerender({ resetKey: 'b' });
    expect(view.getState().picker).toBeNull();
  });
});
