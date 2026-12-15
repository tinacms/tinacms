import { TinaAdmin } from '@tinacms/tinacms/admin';
import {
  ContentError,
  defineConfig,
  definePlugin,
  localMediaPlugin,
} from '@tinacms/tinacms';
import { createRoot } from 'react-dom/client';
import { pageCollection, postCollection } from '../tina/config';
import './index.css';

const params = new URLSearchParams(location.search);
const protectedBranch = params.get('protected') === '1';
const branchName = params.get('branch') ?? 'feature/news';
const signedIn = params.get('account') === '1';

// Home states for manual checks and the e2e tests:
// `docs=N` lists N posts, `dates=0` leaves out who and when, `long=1` uses long
// names, `pr=<url>` gives the branch a pull request, `slow=1` never answers
// (`slowBranches=1`: only the branch list), and `fail=lists` or
// `fail=branches` makes that read fail. `fail=branch-gone` deletes the branch
// on the first save, so the save fails with `branch-not-found`. `create=ok|fail|failonce|failonce-unready|slow|unready`
// adds `branches.create`: it makes the branch, fails, fails the first time only (then never gets ready), takes 2s to get ready, or never gets ready.
// `save=ok|fail|slow|landed|failonce|aftersave|slowafter` adds `branches.saveToNewBranch`, unlike `slow=1` and `fail=`, which act on reads:
// it saves after 1s, fails at the write, saves after 8s, writes at once but answers after 8s (a reload then finds the branch made),
// fails the first time only, saves and then fails afterSave, or saves after 1s with an afterSave that takes 8s.
// `protected=1&save=ok` is the Save to new branch route.
const documentCount = Number(params.get('docs') ?? 0);
const withDates = params.get('dates') !== '0';
const longNames = params.get('long') === '1';
const pullRequestUrl = params.get('pr') ?? undefined;
const slow = params.get('slow') === '1';
const slowBranches = slow || params.get('slowBranches') === '1';
const failing = params.get('fail');
const createMode = params.get('create');
const saveMode = params.get('save');
let saveFailedOnce = false;
// The branches made and the documents each branch saved, keyed "<branch> <path>".
// Kept in sessionStorage, so a reload mid-save finds what the save wrote.
const readKept = <T,>(key: string, fallback: T): T => {
  const raw = sessionStorage.getItem(`playground:${key}`);
  return raw ? (JSON.parse(raw) as T) : fallback;
};
const keep = (key: string, value: unknown) =>
  sessionStorage.setItem(`playground:${key}`, JSON.stringify(value));
const saved = new Map<string, Record<string, unknown>>(
  Object.entries(readKept<Record<string, Record<string, unknown>>>('saved', {}))
);
const save = (key: string, value: Record<string, unknown>) => {
  saved.set(key, value);
  keep('saved', Object.fromEntries(saved));
};
const branchOf = (state: { branch?: Record<string, unknown> }) => {
  const current = state.branch?.current;
  return typeof current === 'string' && current ? current : branchName;
};
const extraBranches = Number(params.get('many') ?? 0);
const madeBranches: string[] = readKept<string[]>('made', []);
const made = (name: string) => {
  if (!madeBranches.includes(name)) madeBranches.push(name);
  keep('made', madeBranches);
};
let failedOnce = false;

const AUTHORS = ['Priya Raman', 'Josh Berman', 'Ada Lovelace'];
const HOUR = 3_600_000;
const never = new Promise<never>(() => {});
let branchGone = false;

const posts = Array.from({ length: documentCount }, (_, index) => ({
  path: longNames
    ? `content/posts/a-document-with-a-really-long-file-name-that-must-wrap-on-a-phone-number-${index + 1}.mdx`
    : `content/posts/post-${String(index + 1).padStart(2, '0')}.mdx`,
  ...(withDates
    ? {
        updatedAt: new Date(Date.now() - (index + 1) * 5 * HOUR).toISOString(),
        lastAuthor: { name: AUTHORS[index % AUTHORS.length] ?? 'Editor' },
      }
    : {}),
}));

// `home=long` replaces Home with 120 plain paragraphs and registers the same
// component as the ordinary screen `plain`. `home=short` renders one paragraph.
const customHome = params.get('home');

const PlainScreen = () =>
  Array.from({ length: customHome === 'short' ? 1 : 120 }, (_, index) => (
    <p key={index}>Paragraph {index + 1}</p>
  ));

const homeOverride = definePlugin({
  name: 'playground:custom-home',
  provides: ['screen'],
  overrides: [{ capability: 'screen', key: 'home' }],
  client: async () => ({
    default: {
      screens: [
        { name: 'home', label: 'Home', component: PlainScreen },
        { name: 'plain', label: 'Plain', component: PlainScreen },
      ],
    },
  }),
});

// `save=slowafter` gives posts an afterSave hook that takes 8s, so a save can be reloaded in its last step.
const slowAfter = definePlugin({
  name: 'playground:slow-after',
  provides: ['hooks'],
  hooks: ['slow-after'],
  client: async () => ({
    default: {
      hooks: {
        'slow-after': () => ({
          afterSave: () =>
            new Promise<void>((resolve) => setTimeout(resolve, 8000)),
        }),
      },
    },
  }),
});

const postsCollection =
  saveMode === 'slowafter'
    ? { ...postCollection, hooks: [{ name: 'slow-after' }] }
    : postCollection;

const collections = longNames
  ? [
      {
        ...postsCollection,
        label:
          'Posts-and-announcements-and-a-really-long-collection-name-without-a-space',
      },
      pageCollection,
    ]
  : [postsCollection, pageCollection];

const auth = definePlugin({
  name: 'playground:branch-auth',
  provides: ['auth'],
  server: async () => ({ default: {} }),
  client: async () => ({
    default: {
      slice: () => ({
        status: 'signed-in' as const,
        user: { id: 'editor', name: 'Editor', email: 'editor@example.com' },
        roles: ['editor'],
        getToken: async () => undefined,
        login: async () => {},
        logout: async () => {},
      }),
    },
  }),
});

const content = definePlugin({
  name: 'playground:branch-content',
  provides: ['content'],
  client: async () => ({
    default: {
      slice: (_set, get) => ({
        branches: {
          list: async () => {
            if (slowBranches) return never;
            if (failing === 'branches') throw new Error('offline');
            return [
              { name: 'main', protected: true },
              ...Array.from({ length: extraBranches }, (_, at) => ({
                name: `many/branch-${at + 1}`,
              })),
              ...madeBranches.map((name) => ({ name })),
              ...(branchGone
                ? []
                : [
                    {
                      name: branchName,
                      protected: protectedBranch,
                      pullRequestUrl,
                    },
                  ]),
            ];
          },
          defaultBranch: async () => branchName,
          ...(createMode
            ? {
                create: async ({ name }: { name: string; from: string }) => {
                  await new Promise((resolve) => setTimeout(resolve, 500));
                  if (createMode === 'fail') throw new Error('offline');
                  if (
                    (createMode === 'failonce' ||
                      createMode === 'failonce-unready') &&
                    !failedOnce
                  ) {
                    failedOnce = true;
                    throw new Error('offline');
                  }
                  made(name);
                  return {
                    name,
                    ready:
                      createMode === 'slow'
                        ? new Promise<void>((resolve) =>
                            setTimeout(resolve, 2000)
                          )
                        : createMode === 'unready' ||
                            createMode === 'failonce-unready'
                          ? Promise.reject(new Error('timed out'))
                          : undefined,
                  };
                },
              }
            : {}),
          ...(saveMode
            ? {
                saveToNewBranch: async ({
                  name,
                  path,
                  value,
                }: {
                  name: string;
                  path: string;
                  value: Record<string, unknown>;
                }) => {
                  if (saveMode === 'landed') {
                    made(name);
                    save(`${name} ${path}`, value);
                  }
                  // A real request, because a reload rejects one and leaves a timer alone.
                  await fetch(
                    `/slow.html?ms=${saveMode === 'slow' || saveMode === 'landed' ? 8000 : 1000}`
                  );
                  if (
                    saveMode === 'fail' ||
                    (saveMode === 'failonce' && !saveFailedOnce)
                  ) {
                    saveFailedOnce = true;
                    throw new Error('offline');
                  }
                  made(name);
                  save(`${name} ${path}`, value);
                  return {
                    path,
                    document: value,
                    ...(saveMode === 'aftersave'
                      ? { hookWarnings: ['The search index did not update.'] }
                      : {}),
                  };
                },
              }
            : {}),
        },
        list: async (collection: string) => {
          if (slow) return never;
          if (failing === 'lists') throw new Error('offline');
          const documents = collection === 'post' ? posts : [];
          return {
            edges: documents.map((node) => ({ node, cursor: node.path })),
            pageInfo: { hasNextPage: false, endCursor: null },
            totalCount: documents.length,
            folders: [],
          };
        },
        get: async (_collection: string, path: string) => {
          if (!posts.some((post) => post.path === path)) return null;
          return {
            path,
            document: saved.get(`${branchOf(get())} ${path}`) ?? {
              title: path,
            },
          };
        },
        update: async (_collection: string, path: string, value: never) => {
          if (failing === 'branch-gone') {
            branchGone = true;
            throw new ContentError('branch-not-found');
          }
          save(`${branchOf(get())} ${path}`, value);
          return { path, document: value };
        },
      }),
    },
  }),
});

const config = defineConfig({
  projectName: params.get('project') ?? 'Acme site',
  plugins: [
    content,
    localMediaPlugin(),
    ...(signedIn ? [auth] : []),
    ...(customHome ? [homeOverride] : []),
    ...(saveMode === 'slowafter' ? [slowAfter] : []),
  ],
  schema: { collections },
});

const root = document.getElementById('root');
if (!root) throw new Error('branches.html is missing #root');
createRoot(root).render(<TinaAdmin config={config} preview='/preview.html' />);
