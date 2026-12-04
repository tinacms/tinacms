import { describe, expect, it, vi } from 'vitest';
import { toFormId } from '../../form/form-store';
import { toFieldAddress } from '../field/address';
import {
  type CapabilityOverride,
  type ResolvedSegment,
  definePlugin,
  resolveClientSegments,
} from '../plugin';
import { resolveServerSegments } from '../resolve';
import type { TinaDocument } from '../schema/types';
import {
  type FormHookFactory,
  type FormHooks,
  createFormHookRegistry,
  defineHook,
  defineHooksPlugin,
  defineServerHook,
  resolveFormHooks,
  runAfterSaveHooks,
  runBeforeSave,
  runOnChange,
} from './hooks';
import { createServerHookRegistry } from './server-hooks';

const scope = {
  formId: toFormId('content/posts/a.mdx'),
  path: 'content/posts/a.mdx',
  collection: { name: 'post', format: 'mdx' as const, fields: [] },
};

const stamp: FormHookFactory = (label) => ({
  beforeSave: (document) => ({
    ...document,
    trail: `${String(document.trail ?? '')}${String(label)}`,
  }),
});

const resolved = (
  spec: { name: string; hooks?: string[]; overrides?: CapabilityOverride[] },
  factories?: Record<string, FormHookFactory>
): ResolvedSegment => ({
  manifest: definePlugin({
    name: spec.name,
    provides: ['hooks'],
    hooks: spec.hooks,
    overrides: spec.overrides,
  }),
  segment: { hooks: factories },
});

describe('createFormHookRegistry', () => {
  it('registers each factory under the name its manifest declares', () => {
    const registry = createFormHookRegistry([
      resolved({ name: 'a', hooks: ['stamp'] }, { stamp }),
    ]);
    expect(registry.get('stamp')).toBe(stamp);
  });

  it('skips a plugin that declares no hooks', () => {
    expect(createFormHookRegistry([resolved({ name: 'quiet' })]).size).toBe(0);
  });

  it('rejects a declared name with no factory', () => {
    expect(() =>
      createFormHookRegistry([resolved({ name: 'a', hooks: ['stamp'] }, {})])
    ).toThrow(/no factory for "stamp"/);
  });

  it('rejects a factory the manifest does not declare', () => {
    expect(() =>
      createFormHookRegistry([resolved({ name: 'a' }, { stamp })])
    ).toThrow(/does not declare "stamp"/);
  });

  it('rejects two plugins that register the same name', () => {
    expect(() =>
      createFormHookRegistry([
        resolved({ name: 'a', hooks: ['stamp'] }, { stamp }),
        resolved({ name: 'b', hooks: ['stamp'] }, { stamp }),
      ])
    ).toThrow(/both register the form hook "stamp"/);
  });

  it('lets an override replace a name', () => {
    const replacement: FormHookFactory = () => ({});
    const registry = createFormHookRegistry([
      resolved({ name: 'a', hooks: ['stamp'] }, { stamp }),
      resolved(
        {
          name: 'b',
          hooks: ['stamp'],
          overrides: [{ capability: 'hooks', key: 'stamp' }],
        },
        { stamp: replacement }
      ),
    ]);
    expect(registry.get('stamp')).toBe(replacement);
  });
});

describe('resolveFormHooks', () => {
  const registry = createFormHookRegistry([
    resolved({ name: 'a', hooks: ['stamp'] }, { stamp }),
  ]);

  it('builds hooks from refs in ref order, passing args to the factory', async () => {
    const hooks = resolveFormHooks(registry, [
      { name: 'stamp', args: ['b'] },
      { name: 'stamp', args: ['a'] },
    ]);
    expect(await runBeforeSave(hooks, { title: 'x' }, scope)).toEqual({
      title: 'x',
      trail: 'ba',
    });
  });

  it('returns no hooks for no refs', () => {
    expect(resolveFormHooks(registry, [])).toEqual([]);
  });

  it('rejects a name no plugin registers', () => {
    expect(() => resolveFormHooks(registry, [{ name: 'missing' }])).toThrow(
      /form hook "missing"/
    );
  });
});

describe('runBeforeSave', () => {
  it('awaits async hooks and threads the document', async () => {
    const out = await runBeforeSave(
      [
        { beforeSave: async (document) => ({ ...document, seen: true }) },
        {},
        stamp('z'),
      ],
      { title: 'x' },
      scope
    );
    expect(out).toEqual({ title: 'x', seen: true, trail: 'z' });
  });

  it('stops at the first throwing hook', async () => {
    const later = vi.fn<NonNullable<FormHooks['beforeSave']>>((d) => d);
    await expect(
      runBeforeSave(
        [
          {
            beforeSave: () => {
              throw new Error('veto');
            },
          },
          { beforeSave: later },
        ],
        { title: 'x' },
        scope
      )
    ).rejects.toThrow('veto');
    expect(later).not.toHaveBeenCalled();
  });

  it('returns the input untouched when no hook defines beforeSave', async () => {
    const document: TinaDocument = { title: 'x' };
    expect(
      await runBeforeSave([{}, { afterSave: () => {} }], document, scope)
    ).toBe(document);
  });
});

describe('runAfterSaveHooks', () => {
  it('calls each hook in order with the same document', async () => {
    const calls: string[] = [];
    const result = await runAfterSaveHooks(
      [
        {
          afterSave: () => {
            calls.push('a');
          },
        },
        {
          afterSave: async () => {
            calls.push('b');
          },
        },
      ],
      { title: 'x' },
      scope
    );
    expect(calls).toEqual(['a', 'b']);
    expect(result).toEqual({ failed: [], causes: [], unstarted: [] });
  });

  it('runs every hook and reports the ones that threw, in order', async () => {
    const later = vi.fn();
    const first: FormHooks = {
      afterSave: () => {
        throw new Error('first');
      },
    };
    const second: FormHooks = {
      afterSave: () => {
        throw new Error('second');
      },
    };
    const { failed, causes } = await runAfterSaveHooks(
      [first, { afterSave: later }, second],
      { title: 'x' },
      scope
    );
    expect(later).toHaveBeenCalled();
    expect(failed).toEqual([first, second]);
    expect(causes).toEqual([
      expect.objectContaining({ message: 'first' }),
      expect.objectContaining({ message: 'second' }),
    ]);
  });

  it('starts no further hook once proceed returns false, and reports the rest as unstarted', async () => {
    let open = true;
    const later: FormHooks = { afterSave: vi.fn() };
    const { unstarted } = await runAfterSaveHooks(
      [
        {
          afterSave: () => {
            open = false;
          },
        },
        later,
      ],
      { title: 'x' },
      scope,
      () => open
    );
    expect(later.afterSave).not.toHaveBeenCalled();
    expect(unstarted).toEqual([later]);
  });
});

describe('runOnChange', () => {
  it('calls each hook synchronously with the edit and scope', () => {
    const seen = vi.fn();
    const edit = { address: toFieldAddress('title'), value: 'x' };
    runOnChange([{ onChange: seen }, {}], edit, scope);
    expect(seen).toHaveBeenCalledWith(edit, scope);
  });

  it('logs a throwing hook and still calls the next one', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const later = vi.fn();
    const edit = { address: toFieldAddress('title'), value: 'x' };
    runOnChange(
      [
        {
          onChange: () => {
            throw new Error('observer broke');
          },
        },
        { onChange: later },
      ],
      edit,
      scope
    );
    expect(later).toHaveBeenCalledWith(edit, scope);
    expect(error).toHaveBeenCalledWith(
      '[tinacms] onChange hook failed:',
      expect.objectContaining({ message: 'observer broke' })
    );
    error.mockRestore();
  });
});

describe('defineHook', () => {
  const logSave = defineHook('logSave', (prefix: string) => ({
    afterSave: (_document, { path }) => {
      console.info(`${prefix} ${path}`);
    },
  }));
  const requireStars = defineHook('requireStars', () => ({}));

  it('returns a ref helper that carries the name and args', () => {
    expect(logSave('saved')).toEqual({ name: 'logSave', args: ['saved'] });
  });

  it('omits args when the hook takes none', () => {
    expect(requireStars()).toEqual({ name: 'requireStars' });
  });

  it('exposes the name and the factory for the registry', () => {
    expect(logSave.hookName).toBe('logSave');
    expect(logSave.factory('x')).toHaveProperty('afterSave');
  });

  it('types the args', () => {
    // @ts-expect-error a number is not a string
    logSave(1);
  });
});

describe('defineHooksPlugin', () => {
  const stampHook = defineHook('stamp', (label: string) => ({
    beforeSave: (document) => ({
      ...document,
      trail: `${String(document.trail ?? '')}${label}`,
    }),
  }));
  const plugin = defineHooksPlugin('test:hooks', [stampHook]);

  it('declares the hook names on the manifest', () => {
    expect(plugin.name).toBe('test:hooks');
    expect(plugin.provides).toEqual(['hooks']);
    expect(plugin.hooks).toEqual(['stamp']);
  });

  it('ships the factories in its client segment', async () => {
    const registry = createFormHookRegistry(
      await resolveClientSegments([plugin])
    );
    const hooks = resolveFormHooks(registry, [stampHook('a'), stampHook('b')]);
    expect(await runBeforeSave(hooks, { title: 'x' }, scope)).toEqual({
      title: 'x',
      trail: 'ab',
    });
  });
});

describe('defineHook with a server side', () => {
  const server = async () => ({
    default: defineServerHook((prefix: string) => ({
      beforeSave: (document, { session }) => ({
        ...document,
        by: `${prefix}${session?.identity.id ?? ''}`,
      }),
    })),
  });
  const both = defineHook('both', {
    client: (prefix: string) => ({ afterSave: () => console.info(prefix) }),
    server,
  });

  it('infers the args from either side', () => {
    expect(both('x')).toEqual({ name: 'both', args: ['x'] });
    expect(defineHook('serverOnly', { server })('y')).toEqual({
      name: 'serverOnly',
      args: ['y'],
    });
    // @ts-expect-error a number is not a string
    both(1);
  });

  it('rejects two sides whose args disagree', () => {
    // @ts-expect-error the client side takes a number, the server side a string
    defineHook('mismatch', {
      client: (count: number) => ({ afterSave: () => console.info(count) }),
      server,
    });
  });

  it('types the session and branch a server hook receives', () => {
    defineServerHook(() => ({
      beforeSave: (document, { session, branch }) => {
        // @ts-expect-error a Session has no `token`
        console.info(session?.token);
        // @ts-expect-error a branch is a string
        const count: number = branch;
        console.info(count);
        return document;
      },
    }));
  });

  it('keeps the factory form client only', () => {
    const clientOnly = defineHook('clientOnly', () => ({}));
    expect(clientOnly.server).toBeUndefined();
    expect(clientOnly.factory()).toEqual({});
  });
});

describe('defineHooksPlugin with server sides', () => {
  const serverOnly = defineHook('serverOnly', {
    server: async () => ({
      default: defineServerHook(() => ({
        beforeSave: (document) => ({ ...document, checked: true }),
      })),
    }),
  });
  const plugin = defineHooksPlugin('test:hooks', [
    serverOnly,
    defineHook('clientOnly', () => ({})),
  ]);

  it('declares which names have a server side', () => {
    expect(plugin.hooks).toEqual(['serverOnly', 'clientOnly']);
    expect(plugin.serverHooks).toEqual(['serverOnly']);
  });

  it('loads the server sides in its server segment, and none in its client segment', async () => {
    const registry = createServerHookRegistry(
      [plugin],
      await resolveServerSegments([plugin])
    );
    const factory = registry.get('serverOnly');
    expect(
      await factory?.().beforeSave?.(
        { title: 'x' },
        { path: scope.path, collection: scope.collection, session: null }
      )
    ).toEqual({ title: 'x', checked: true });

    const client = createFormHookRegistry(
      await resolveClientSegments([plugin])
    );
    expect(resolveFormHooks(client, [serverOnly()])).toEqual([{}]);
  });
});
