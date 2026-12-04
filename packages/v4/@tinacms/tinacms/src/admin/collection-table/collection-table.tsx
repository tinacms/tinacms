import { Badge } from '@tinacms/ui/components/badge';
import { RowHint } from '../row-hint';
import { Breadcrumb } from '@tinacms/ui/components/breadcrumb';
import { Button, buttonVariants } from '@tinacms/ui/components/button';
import {
  type DataTableCell,
  type DataTableColumn,
  type DataTableRow,
  DataTable,
} from '@tinacms/ui/components/data-table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tinacms/ui/components/dropdown-menu';
import { EmptyState } from '@tinacms/ui/components/empty-state';
import { Icon } from '@tinacms/ui/components/icon';
import { PanelHeader } from '@tinacms/ui/components/panel-header';
import { SearchBox } from '@tinacms/ui/components/search-box';
import { Segmented } from '@tinacms/ui/components/segmented';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tinacms/ui/components/select';
import { Skeleton } from '@tinacms/ui/components/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@tinacms/ui/components/tooltip';
import { useTier } from '@tinacms/ui/hooks/use-tier';
import { cn } from '@tinacms/ui/lib/utils';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ContentError, type ListQuery } from '../../core/content/contract';
import { parentOf } from '../../core/content/names';
import { HELP_URL_PATTERN } from '../../core/schema/types';
import { isRecord } from '../../utils/is-record';
import {
  directoryOf,
  extensionOfNewDocument,
  useCollectionActions,
  useCollectionCapabilities,
  useDocumentsPage,
  useDraftCounts,
  useNewDocumentDrafts,
  usePermissionsState,
} from '../../editor/collection-documents';
import {
  readFormStore,
  toFormId,
  useUnsavedFormIds,
} from '../../form/form-store';
import { exactTimeOf, relativeTimeOf } from '../../plugins/home/recent-rows';
import { useTinaSchema } from '../hooks';
import { formatAdminRoute } from '../routing';
import { markJustCreated } from '../created-document';
import { useAdminRoute } from '../use-admin-route';
import {
  DeleteDocumentDialog,
  DeleteFolderDialog,
  type FocusTarget,
  NameDialog,
} from './dialogs';
import {
  DEFAULT_SERVER_SORT,
  DEFAULT_SORT,
  type DocumentRow,
  FILTER_DELAY_MS,
  type FolderRow,
  PAGE_SIZE,
  type SortKey,
  type SortState,
  type StatusView,
  type TableRow,
  buildRows,
  countTextOf,
  countsOf,
  fileOf,
  folderFileOf,
  hasEditTimes,
  joinFolder,
  namePartsOf,
  nextSort,
  plural,
  serverSortOf,
} from './table-model';

type Pending =
  | { kind: 'rename'; row: DocumentRow }
  | { kind: 'duplicate'; row: DocumentRow }
  | { kind: 'delete'; row: DocumentRow }
  | { kind: 'new-folder' }
  | { kind: 'new-document'; from: 'menu' | 'empty' }
  | { kind: 'rename-folder'; row: FolderRow }
  | { kind: 'delete-folder'; row: FolderRow };

const GENERIC_FAILURE = 'Something went wrong. Please try again.';
const SKELETON_ROWS = 6;
// `max-w-0` keeps one long unbroken title from stretching the table; the other columns have fixed widths.
const TITLE_COLUMN = 'max-w-0 [overflow-wrap:anywhere]';
// A second click of a double-click on the pager lands on whatever the first click moved into its place.
const PAGER_HOLD_MS = 400;

// `focusableWhenDisabled` sets aria-disabled, which the Button's own disabled styles do not match.
const PAGER_DISABLED =
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-45 aria-disabled:shadow-none';

const useDebounced = <Value,>(value: Value, delay: number): Value => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
};

const BREADCRUMB_STEPS = 5;

const isFolderRow = (row: TableRow): row is FolderRow => row.kind === 'folder';

const rowTriggers = () => [
  ...document.querySelectorAll<HTMLElement>('[data-row-actions]'),
];

const triggerOfRow = (key: string): HTMLElement | null =>
  rowTriggers().find((element) => element.dataset.rowActions === key) ?? null;

const SORT_OPTIONS: { value: string; label: string; sort: SortState }[] = [
  {
    value: 'title:asc',
    label: 'Title, A to Z',
    sort: { key: 'title', direction: 'asc' },
  },
  {
    value: 'title:desc',
    label: 'Title, Z to A',
    sort: { key: 'title', direction: 'desc' },
  },
  {
    value: 'updated:desc',
    label: 'Last edited, newest first',
    sort: { key: 'updated', direction: 'desc' },
  },
  {
    value: 'updated:asc',
    label: 'Last edited, oldest first',
    sort: { key: 'updated', direction: 'asc' },
  },
  {
    value: 'status:asc',
    label: 'Status, saved first (this page)',
    sort: { key: 'status', direction: 'asc' },
  },
  {
    value: 'status:desc',
    label: 'Status, unsaved first (this page)',
    sort: { key: 'status', direction: 'desc' },
  },
];

const STATUS_OPTIONS: readonly { value: StatusView; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unsaved', label: 'Unsaved' },
  { value: 'saved', label: 'Saved' },
];

function LastEdited({
  row,
  now,
  onOpen,
}: {
  row: DocumentRow;
  now: number;
  onOpen: () => void;
}) {
  if (!row.updatedAt) return null;
  return (
    <span className='text-sm whitespace-nowrap text-muted-foreground'>
      <RowHint hint={exactTimeOf(row.updatedAt)} onOpen={onOpen}>
        <time dateTime={row.updatedAt.toISOString()}>
          {relativeTimeOf(row.updatedAt, now)}
        </time>
        {row.author ? ` · ${row.author}` : ''}
      </RowHint>
    </span>
  );
}

interface RowMenuProps {
  rowKey: string;
  label: string;
  items: ReactNode;
}

// Hidden until the row is hovered or holds focus; always shown on touch.
const MENU_CELL =
  'relative z-10 flex justify-end opacity-0 focus-within:opacity-100 has-data-popup-open:opacity-100 [tr:focus-within_&]:opacity-100 [tr:hover_&]:opacity-100 touch:opacity-100';

function RowMenu({ rowKey, label, items }: RowMenuProps) {
  return (
    <div className={MENU_CELL}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant='icon'
              size='sm'
              icon='more'
              data-row-actions={rowKey}
            />
          }
          aria-label={`Actions for ${label}`}
        />
        <DropdownMenuContent align='end' aria-label={`Actions for ${label}`}>
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Where the first rename of a row ends up: its menu button once the refetch shows the new row. */
interface RenameFocus {
  key: string;
  /** `dataUpdatedAt` of the page when the rename began; a newer one means the refetch landed. */
  since: number;
  done: boolean;
}

function SelectChoice<Value extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (next: Value) => void;
  className?: string;
}) {
  return (
    <Select
      items={[...options]}
      value={value}
      onValueChange={(next) => {
        const chosen = options.find((option) => option.value === next);
        if (chosen) onChange(chosen.value);
      }}
    >
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface TableBodyProps {
  collection: string;
  folder: string;
  /** Called before Restore opens the tree, so the shell can open `folder` in it. */
  onRestore?: (folder: string) => void;
}

// The admin renders `config.schema` as-is and a plain `vite build` never runs
// codegen, so the link guards its own config (ADR-032 §4).
function CollectionHelpLink({ help }: { help: unknown }) {
  if (!isRecord(help)) return null;
  const url: unknown = help.url;
  if (typeof url !== 'string' || !HELP_URL_PATTERN.test(url)) return null;
  const label = typeof help.label === 'string' ? help.label.trim() : '';
  const anchor = (
    <a
      href={url}
      target='_blank'
      rel='noopener noreferrer'
      aria-label={label === '' ? 'Open help' : label}
      className={buttonVariants({ variant: 'icon', size: 'sm' })}
    >
      <Icon glyph='help' size={16} />
    </a>
  );
  return label === '' ? (
    anchor
  ) : (
    <Tooltip>
      <TooltipTrigger render={anchor} />
      <TooltipContent side='bottom'>
        {/* The tooltip root is a flex row, and only a min-w-0 item shrinks
            below its text, so a long unbreakable label wraps inside. */}
        <span className='min-w-0 break-words'>{label}</span>
      </TooltipContent>
    </Tooltip>
  );
}

function CollectionTableBody({
  collection,
  folder,
  onRestore,
}: TableBodyProps) {
  const tier = useTier();
  const { navigate } = useAdminRoute();
  const schema = useTinaSchema();
  const collectionSchema = schema.collections.find(
    (candidate) => candidate.name === collection
  );
  const label = collectionSchema?.label ?? collection;
  const collectionPath = collectionSchema?.path;
  const caps = useCollectionCapabilities(collection, folder);
  const permissions = usePermissionsState();
  const actions = useCollectionActions(collection);
  const drafts = useDraftCounts(collection);
  const copies = useNewDocumentDrafts(collection, folder);
  const unsavedIds = new Set<string>(useUnsavedFormIds());

  const [filterText, setFilterText] = useState('');
  const filter = useDebounced(filterText, FILTER_DELAY_MS);
  const [view, setView] = useState<StatusView>('all');
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [serverSort, setServerSort] = useState(DEFAULT_SERVER_SORT);
  const scope = `${filter}|${serverSort.by}|${serverSort.direction}`;
  const [pages, setPages] = useState<{ scope: string; after: string[] }>({
    scope,
    after: [],
  });
  // A new filter or server sort drops the stored cursors, so clearing it later does not return to the old page.
  if (pages.scope !== scope) setPages({ scope, after: [] });
  const after = pages.scope === scope ? pages.after : [];
  const setAfter = (next: string[]) => setPages({ scope, after: next });
  const [withoutEditTimes, setWithoutEditTimes] = useState(false);

  const query: ListQuery = {
    folder,
    ...(filter === '' ? {} : { filter }),
    sort: serverSort,
    first: PAGE_SIZE,
    ...(after.length === 0 ? {} : { after: after.at(-1) }),
  };
  const page = useDocumentsPage(collection, query);
  const connection = page.data;
  const isStale = page.isPlaceholderData;
  const unfiltered = useDocumentsPage(
    collection,
    { folder, first: 1 },
    filter !== ''
  );
  const unfilteredTotal =
    filter === ''
      ? isStale
        ? undefined
        : connection?.totalCount
      : unfiltered.data?.totalCount;
  // The rows, count and page label stay those of the page on screen until the next page arrives.
  const [shownDepth, setShownDepth] = useState(0);
  useEffect(() => {
    if (!isStale && connection) setShownDepth(after.length);
  }, [isStale, connection, after.length]);
  const depthShown = isStale ? shownDepth : after.length;
  const isFirstPage = depthShown === 0;
  // Only a change of the page cursor locks the rows. A sort switch or a filter refetch keeps them live.
  const pageIsChanging = isStale && depthShown !== after.length;
  const pagerHold = useRef<number | null>(null);
  const [rowsHeld, setRowsHeld] = useState(false);
  const rowsLocked = pageIsChanging || rowsHeld;
  const tableBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tableBox.current
      ?.querySelector('tbody')
      ?.toggleAttribute('inert', rowsLocked);
  }, [rowsLocked, connection]);
  useEffect(
    () => () => {
      if (pagerHold.current !== null) window.clearTimeout(pagerHold.current);
    },
    []
  );
  const movePager = (next: string[]) => {
    if (pagerHold.current !== null) return;
    setRowsHeld(true);
    pagerHold.current = window.setTimeout(() => {
      pagerHold.current = null;
      setRowsHeld(false);
    }, PAGER_HOLD_MS);
    setAfter(next);
  };

  useEffect(() => {
    if (!connection || connection.edges.length === 0) return;
    if (withoutEditTimes || hasEditTimes(connection)) return;
    setWithoutEditTimes(true);
    if (serverSort.by === 'updatedAt') {
      setSort({ key: 'title', direction: 'asc' });
      setServerSort({ by: 'title', direction: 'asc' });
    }
  }, [connection, withoutEditTimes, serverSort.by]);

  useEffect(() => {
    if (!connection || page.isFetching || after.length === 0) return;
    if (connection.edges.length === 0)
      setPages({ scope, after: after.slice(0, -1) });
  }, [connection, page.isFetching, after, scope]);

  const error = page.error;
  useEffect(() => {
    if (
      error instanceof ContentError &&
      error.code === 'validation' &&
      after.length > 0
    ) {
      setPages({ scope, after: [] });
    }
  }, [error, after.length, scope]);

  const [dialog, setDialog] = useState<{
    pending: Pending;
    open: boolean;
    id: number;
  } | null>(null);
  const afterDelete = useRef<string | null>(null);
  const renamed = useRef<RenameFocus | null>(null);
  const dialogClosed = dialog !== null && !dialog.open;

  useEffect(() => {
    const target = renamed.current;
    if (target === null || target.done || !dialogClosed) return;
    const trigger = triggerOfRow(target.key);
    if (trigger) {
      trigger.focus();
      target.done = true;
      return;
    }
    const refetched =
      !page.isFetching && (page.dataUpdatedAt > target.since || page.isError);
    if (refetched) {
      headingTarget()?.focus();
      target.done = true;
    }
  });

  const deleted = useRef(false);
  const created = useRef(false);
  const opening = useRef(0);
  const dismissedOpenings = useRef(new Set<number>());
  const headerRef = useRef<HTMLDivElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);

  const rows = buildRows({
    connection,
    copyPaths: copies.map((copy) => copy.path),
    unsavedIds,
    isFirstPage,
    filter,
    view,
    sort,
  });
  const counts = countsOf(
    connection,
    copies.map((copy) => copy.path),
    unsavedIds,
    isFirstPage
  );

  const pageCount = Math.max(
    1,
    Math.ceil((connection?.totalCount ?? 0) / PAGE_SIZE)
  );
  const pageNumber = depthShown + 1;
  const now = Date.now();

  const open = (pending: Pending) => {
    renamed.current = null;
    created.current = false;
    opening.current += 1;
    setDialog({ pending, open: true, id: opening.current });
  };
  const close = (id: number) => {
    if (id !== opening.current) return;
    dismissedOpenings.current.add(id);
    setDialog((current) => (current ? { ...current, open: false } : null));
  };

  const headingTarget = (): HTMLElement | null => {
    const heading =
      headerRef.current?.querySelector<HTMLElement>('[aria-current="page"]') ??
      null;
    heading?.setAttribute('tabindex', '-1');
    return heading;
  };
  // Opening a table from the index or the tree leaves nothing focused, so the heading takes focus.
  useEffect(() => {
    headingTarget()?.focus();
  }, []);
  const afterRowAction =
    (key: string): FocusTarget =>
    () =>
      triggerOfRow(key) ?? headingTarget();
  const afterRenameTarget =
    (oldKey: string): FocusTarget =>
    () => {
      const target = renamed.current;
      if (target === null) return afterRowAction(oldKey)();
      return triggerOfRow(target.key) ?? false;
    };
  const afterDeleteTarget =
    (rowKey: string): FocusTarget =>
    () => {
      if (!deleted.current) return afterRowAction(rowKey)();
      const key = afterDelete.current;
      if (key === null) return headingTarget();
      const next = triggerOfRow(key)?.closest('tr')?.querySelector('button');
      return next ?? headingTarget();
    };

  const openDocument = (path: string) =>
    navigate({ view: 'document', collection, path });
  const openFolder = (path: string) =>
    navigate({ view: 'folder', collection, folder: path });

  const rowMenuOf = (row: TableRow): ReactNode => {
    if (row.kind === 'document') {
      if (row.isCopy) return null;
      const items: ReactNode[] = [];
      if (caps.canRename) {
        items.push(
          <DropdownMenuItem
            key='rename'
            icon='edit'
            onClick={() => open({ kind: 'rename', row })}
          >
            Rename
          </DropdownMenuItem>
        );
      }
      if (caps.canDuplicate) {
        items.push(
          <DropdownMenuItem
            key='duplicate'
            icon='doc-new'
            onClick={() => open({ kind: 'duplicate', row })}
          >
            Duplicate
          </DropdownMenuItem>
        );
      }
      if (caps.canDelete) {
        items.push(
          <DropdownMenuItem
            key='delete'
            variant='destructive'
            onClick={() => {
              const index = rows.findIndex(
                (candidate) => candidate.key === row.key
              );
              afterDelete.current = rows[index + 1]?.key ?? null;
              deleted.current = false;
              open({ kind: 'delete', row });
            }}
          >
            Delete
          </DropdownMenuItem>
        );
      }
      return items.length === 0 ? null : (
        <RowMenu rowKey={row.key} label={row.name} items={items} />
      );
    }
    const items: ReactNode[] = [];
    if (caps.canRename) {
      items.push(
        <DropdownMenuItem
          key='rename'
          icon='edit'
          onClick={() => open({ kind: 'rename-folder', row })}
        >
          Rename
        </DropdownMenuItem>
      );
    }
    if (caps.canDelete) {
      items.push(
        <DropdownMenuItem
          key='delete'
          variant='destructive'
          onClick={() => {
            const index = rows.findIndex(
              (candidate) => candidate.key === row.key
            );
            afterDelete.current = rows[index + 1]?.key ?? null;
            deleted.current = false;
            open({ kind: 'delete-folder', row });
          }}
        >
          Delete
        </DropdownMenuItem>
      );
    }
    return items.length === 0 ? null : (
      <RowMenu rowKey={row.key} label={row.folder.name} items={items} />
    );
  };

  const wide = tier === 'desktop';
  const sortOf = (key: SortKey) => (sort.key === key ? sort.direction : 'none');
  const applySort = (next: SortState) => {
    setSort(next);
    setServerSort(serverSortOf(next, serverSort));
    if (next.key === 'status') setAfter([]);
  };
  const press = (key: SortKey) => () => applySort(nextSort(sort, key));

  const updatedColumn: DataTableColumn = {
    key: 'updated',
    label: 'Last edited',
    align: 'right',
    className: 'w-55',
    sort: sortOf('updated'),
    onSort: press('updated'),
  };
  const actionsColumn: DataTableColumn = {
    key: 'actions',
    label: 'Actions',
    className: 'w-12 text-transparent',
  };
  const showUpdated = !withoutEditTimes || rows.some(isFolderRow);
  const columns: DataTableColumn[] = wide
    ? [
        {
          key: 'title',
          label: 'Title',
          className: TITLE_COLUMN,
          sort: sortOf('title'),
          onSort: press('title'),
        },
        { key: 'file', label: 'File', className: 'w-56 max-w-56' },
        {
          key: 'status',
          label: 'Status',
          className: 'w-32',
          sort: sortOf('status'),
          onSort: press('status'),
        },
        ...(showUpdated ? [updatedColumn] : []),
        actionsColumn,
      ]
    : [
        { key: 'title', label: 'Title', className: TITLE_COLUMN },
        actionsColumn,
      ];

  const menuCell = (row: TableRow): DataTableCell | undefined => {
    const menu = rowMenuOf(row);
    return menu ? { type: 'node', node: menu } : undefined;
  };

  const fileCell = (file: string, onOpen: () => void): DataTableCell => ({
    type: 'node',
    node: (
      <RowHint
        hint={file}
        onOpen={onOpen}
        className='block truncate text-sm text-muted-foreground'
      >
        {file}
      </RowHint>
    ),
  });

  const wideRow = (row: TableRow): DataTableRow => {
    if (row.kind === 'folder') {
      return {
        id: row.key,
        cells: {
          title: {
            type: 'link',
            icon: 'folder',
            text: `${row.folder.name}/`,
            onClick: () => openFolder(row.folder.path),
          },
          file: fileCell(folderFileOf(collectionPath, row.folder.path), () =>
            openFolder(row.folder.path)
          ),
          status: { type: 'muted', text: 'Folder' },
          updated: {
            type: 'muted',
            text: plural(row.folder.documentCount, 'document', 'documents'),
          },
          actions: menuCell(row),
        },
      };
    }
    return {
      id: row.key,
      cells: {
        title: {
          type: 'link',
          icon: 'doc',
          text: row.name,
          onClick: () => openDocument(row.path),
        },
        file: fileCell(fileOf(collectionPath, row.path), () =>
          openDocument(row.path)
        ),
        status: row.unsaved
          ? { type: 'badge', kind: 'unsaved', text: 'Unsaved' }
          : undefined,
        ...(showUpdated
          ? {
              updated: {
                type: 'node' as const,
                node: (
                  <LastEdited
                    row={row}
                    now={now}
                    onOpen={() => openDocument(row.path)}
                  />
                ),
              },
            }
          : {}),
        actions: menuCell(row),
      },
    };
  };

  const listRow = (row: TableRow): DataTableRow => {
    const folderRow = row.kind === 'folder';
    const name = folderRow ? `${row.folder.name}/` : row.name;
    const second = folderRow ? (
      <span className='text-sm text-muted-foreground'>
        {plural(row.folder.documentCount, 'document', 'documents')}
      </span>
    ) : withoutEditTimes ? null : (
      <LastEdited row={row} now={now} onOpen={() => openDocument(row.path)} />
    );
    return {
      id: row.key,
      cells: {
        title: {
          type: 'node',
          node: (
            <div className='flex min-w-0 flex-col gap-0.5'>
              <span className='flex min-w-0 items-center gap-2'>
                <button
                  type='button'
                  onClick={() =>
                    folderRow
                      ? openFolder(row.folder.path)
                      : openDocument(row.path)
                  }
                  className="min-w-0 cursor-pointer rounded-xs border-0 bg-transparent p-0 text-left font-sans text-base leading-control font-medium text-foreground outline-none after:absolute after:inset-0 after:content-[''] focus-visible:shadow-focus-ring"
                >
                  {name}
                </button>
                {!folderRow && row.unsaved ? (
                  <Badge kind='unsaved'>Unsaved</Badge>
                ) : null}
              </span>
              {second}
            </div>
          ),
        },
        actions: menuCell(row),
      },
    };
  };

  const skeletonRows: DataTableRow[] = Array.from(
    { length: SKELETON_ROWS },
    (_, index) => ({
      id: `loading-${index}`,
      cells: Object.fromEntries(
        columns
          .filter((column) => column.key !== 'actions')
          .map((column): [string, DataTableCell] => [
            column.key,
            { type: 'node', node: <Skeleton className='h-4 w-2/3' /> },
          ])
      ),
    })
  );

  const isLoading = page.isPending;
  let folderMissing = false;
  if (error instanceof ContentError && folder !== '') {
    folderMissing = error.code === 'not-found' || error.code === 'invalid-path';
  }

  const viewCount = counts[view];
  const where = folder === '' ? label : (folder.split('/').at(-1) ?? folder);
  const emptyText = (() => {
    if (error instanceof ContentError) return error.message;
    if (error) return GENERIC_FAILURE;
    if (filterText !== '') return `No documents match “${filterText}”.`;
    if (view !== 'all') return `No ${view} documents on this page.`;
    return `No documents in ${where} yet.`;
  })();

  const emptyAction = (() => {
    if (error) return { label: 'Retry', run: () => void page.refetch() };
    const levelIsEmpty =
      !isLoading &&
      filterText === '' &&
      view === 'all' &&
      rows.length === 0 &&
      caps.canCreateDocument;
    if (!levelIsEmpty) return undefined;
    return {
      label: 'New document',
      run: () => open({ kind: 'new-document', from: 'empty' }),
    };
  })();

  const openCollection = () =>
    navigate({ view: 'collection', collection, maximised: true });
  const goBack = () => {
    if (folder === '')
      return navigate({ view: 'collections', maximised: true });
    const parent = parentOf(folder);
    if (parent === '') return openCollection();
    return navigate({ view: 'folder', collection, folder: parent });
  };
  const help = collectionSchema?.help;
  const headerAction = (
    <div className='flex min-w-0 items-center gap-1'>
      <Button
        variant='icon'
        size='sm'
        icon='chevron-left'
        aria-label='Back'
        onClick={goBack}
      />
      <Breadcrumb
        aria-label='Collection path'
        max={BREADCRUMB_STEPS}
        items={[
          {
            label: 'Collections',
            onClick: () => navigate({ view: 'collections', maximised: true }),
          },
          folder === ''
            ? { label, current: true }
            : { label, onClick: openCollection },
          ...folder.split('/').flatMap((part, index, parts) =>
            folder === ''
              ? []
              : [
                  {
                    label: part,
                    current: index === parts.length - 1,
                    onClick:
                      index === parts.length - 1
                        ? undefined
                        : () =>
                            navigate({
                              view: 'folder',
                              collection,
                              folder: parts.slice(0, index + 1).join('/'),
                            }),
                  },
                ]
          ),
        ]}
      />
      {help === undefined ? null : <CollectionHelpLink help={help} />}
    </div>
  );

  const newMenu =
    caps.canCreateDocument || caps.canCreateFolder ? (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              ref={newButton}
              variant='primary'
              icon='plus'
              iconEnd='chevron-down'
              full={tier === 'phone'}
            />
          }
        >
          New
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align={tier === 'phone' ? 'start' : 'end'}
          aria-label='New'
          className={
            tier === 'phone' ? 'w-(--anchor-width) min-w-0' : undefined
          }
        >
          {caps.canCreateDocument ? (
            <DropdownMenuItem
              icon='doc-new'
              className='min-h-8'
              hint={`in ${where}`}
              onClick={() => open({ kind: 'new-document', from: 'menu' })}
            >
              Document
            </DropdownMenuItem>
          ) : null}
          {caps.canCreateFolder ? (
            <DropdownMenuItem
              icon='folder'
              className='min-h-8'
              hint={`in ${where}`}
              onClick={() => open({ kind: 'new-folder' })}
            >
              Folder
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  const countText = countTextOf({
    connection,
    unfilteredTotal,
    filter,
    view,
    viewCount,
  });

  const filterControls = (
    <>
      <SearchBox
        label='Filter by title or filename'
        value={filterText}
        onChange={(event) => setFilterText(event.target.value)}
        onClear={() => setFilterText('')}
        className={
          tier === 'desktop'
            ? 'w-70 max-w-full'
            : tier === 'phone'
              ? 'min-w-0 basis-full'
              : 'min-w-40 flex-1'
        }
      />
      {tier === 'phone' ? (
        <SelectChoice<StatusView>
          label='Filter by status'
          value={view}
          options={STATUS_OPTIONS}
          onChange={setView}
          className='w-28'
        />
      ) : (
        <Segmented
          aria-label='Filter by status'
          size='sm'
          options={STATUS_OPTIONS}
          value={view}
          onValueChange={setView}
        />
      )}
      {wide ? null : (
        <SelectChoice
          label='Sort by'
          value={`${sort.key}:${sort.direction}`}
          options={
            withoutEditTimes
              ? SORT_OPTIONS.filter((option) => option.sort.key !== 'updated')
              : SORT_OPTIONS
          }
          onChange={(next) => {
            const chosen = SORT_OPTIONS.find((option) => option.value === next);
            if (chosen) applySort(chosen.sort);
          }}
        />
      )}
      <span
        aria-live='polite'
        className='ml-auto text-sm whitespace-nowrap text-muted-foreground tabular-nums'
      >
        {isLoading ? '' : countText}
      </span>
      {tier === 'phone' ? null : newMenu}
    </>
  );

  const showPager = pageCount > 1 || after.length > 0;

  const dialogs = dialog ? renderDialog(dialog) : null;

  function renderDialog({
    pending,
    open: isOpen,
    id,
  }: NonNullable<typeof dialog>) {
    if (pending.kind === 'new-folder') {
      return (
        <NameDialog
          open={isOpen}
          title='New folder'
          label='Folder name'
          confirmLabel='Create folder'
          initialName=''
          onSubmit={async (name) => {
            await actions.createFolder(joinFolder(folder, name));
          }}
          onClose={() => close(id)}
          focusAfter={() => newButton.current ?? headingTarget()}
        />
      );
    }
    if (pending.kind === 'new-document') {
      const extension = collectionSchema
        ? extensionOfNewDocument(collectionSchema)
        : '';
      const directory = collectionSchema
        ? directoryOf(collectionSchema, folder)
        : folder;
      const templateList = collectionSchema?.templates;
      const onlyTemplate =
        templateList?.length === 1 ? templateList[0]?.name : undefined;
      const choices =
        templateList && templateList.length > 1
          ? templateList.map((template) => ({
              name: template.name,
              label: template.label ?? template.name,
            }))
          : undefined;
      return (
        <NameDialog
          open={isOpen}
          title={`New document in ${where}`}
          description='The file name is part of the page’s address.'
          label='File name'
          labelHidden={choices === undefined}
          emptyMessage='Enter a file name.'
          confirmLabel='Create document'
          initialName=''
          extension={extension}
          templates={choices}
          onSubmit={async (name, template) => {
            const path = [directory, `${name}${extension}`]
              .filter((part) => part !== '')
              .join('/');
            await actions.createDocument(path, template ?? onlyTemplate);
            if (dismissedOpenings.current.has(id)) {
              readFormStore().discardStoredDraft(toFormId(path));
              return;
            }
            created.current = true;
            markJustCreated(toFormId(path));
            openDocument(path);
          }}
          onClose={() => close(id)}
          focusAfter={() => {
            if (created.current) return false;
            if (pending.from === 'menu') {
              return newButton.current ?? headingTarget();
            }
            return (
              tableBox.current?.querySelector<HTMLElement>(
                '[role="status"] button'
              ) ??
              newButton.current ??
              headingTarget()
            );
          }}
        />
      );
    }
    if (pending.kind === 'rename' || pending.kind === 'duplicate') {
      const { row } = pending;
      const parts = namePartsOf(row.path);
      const isRename = pending.kind === 'rename';
      return (
        <NameDialog
          open={isOpen}
          title={`${isRename ? 'Rename' : 'Duplicate'} “${row.name}”`}
          description={
            isRename
              ? "The file name is part of the document's address."
              : 'The copy is a new document with everything the original has. Nothing is written until you save it.'
          }
          label={isRename ? 'File name' : 'File name for the copy'}
          confirmLabel={isRename ? 'Rename' : 'Duplicate'}
          initialName={isRename ? parts.stem : `${parts.stem}-copy`}
          extension={parts.extension}
          onSubmit={async (name) => {
            const to = `${parts.dir}${name}${parts.extension}`;
            if (isRename) {
              if (to === row.path) return;
              const since = page.dataUpdatedAt;
              await actions.renameDocument(row.path, to);
              renamed.current = { key: to, since, done: false };
              return;
            }
            await actions.duplicateDocument(row.path, to);
            if (dismissedOpenings.current.has(id)) {
              readFormStore().discardStoredDraft(toFormId(to));
              return;
            }
            openDocument(to);
          }}
          onClose={() => close(id)}
          focusAfter={
            isRename ? afterRenameTarget(row.key) : afterRowAction(row.key)
          }
        />
      );
    }
    if (pending.kind === 'delete') {
      const { row } = pending;
      return (
        <DeleteDocumentDialog
          open={isOpen}
          path={row.path}
          hasDraft={row.unsaved}
          referrersOf={actions.referrersOf}
          deleteDocument={actions.deleteDocument}
          onGone={() => void page.refetch()}
          onDeleted={() => {
            deleted.current = true;
          }}
          onClose={() => close(id)}
          focusAfter={afterDeleteTarget(row.key)}
        />
      );
    }
    if (pending.kind === 'rename-folder') {
      const { row } = pending;
      return (
        <NameDialog
          open={isOpen}
          title={`Rename “${row.folder.name}/”`}
          label='Folder name'
          confirmLabel='Rename'
          initialName={row.folder.name}
          onSubmit={async (name) => {
            const to = joinFolder(parentOf(row.folder.path), name);
            if (to === row.folder.path) return;
            const since = page.dataUpdatedAt;
            await actions.renameFolder(row.folder.path, to);
            renamed.current = { key: `folder:${to}`, since, done: false };
          }}
          onClose={() => close(id)}
          focusAfter={afterRenameTarget(row.key)}
        />
      );
    }
    const { row } = pending;
    return (
      <DeleteFolderDialog
        open={isOpen}
        name={row.folder.name}
        path={row.folder.path}
        documentCount={row.folder.documentCount}
        draftCount={drafts.draftsUnder(row.folder.path)}
        deleteFolder={actions.deleteFolder}
        onDeleted={() => {
          deleted.current = true;
        }}
        onClose={() => close(id)}
        focusAfter={afterDeleteTarget(row.key)}
      />
    );
  }

  return (
    <section
      aria-label={`${label} documents`}
      className='flex h-full min-h-0 flex-col bg-card'
    >
      <PanelHeader
        ref={headerRef}
        action={headerAction}
        maximised
        onMaximise={() => {
          onRestore?.(folder);
          navigate({ view: 'collection', collection });
        }}
        closeLabel='Close'
        onClose={() => navigate({ view: 'home' })}
      />
      <div className='min-h-0 flex-1 overflow-y-auto p-4 md:px-8 lg:px-20 lg:py-5'>
        <div className='mx-auto flex w-full max-w-280 flex-col gap-3'>
          {tier === 'phone' ? newMenu : null}
          {permissions?.status === 'failed' ? (
            <div
              role='alert'
              className='flex flex-wrap items-center gap-2 text-sm text-muted-foreground'
            >
              <span>Couldn't check your permissions.</span>
              <Button
                size='sm'
                disabled={permissions.retrying}
                onClick={permissions.retry}
              >
                {permissions.retrying ? 'Retrying…' : 'Retry'}
              </Button>
            </div>
          ) : null}
          {folderMissing ? (
            <div className='flex flex-col items-start gap-2 rounded-md border border-border p-4'>
              <EmptyState variant='plain' text='Folder not found.' />
              <Button
                variant='ghost'
                icon='arrow-left'
                href={formatAdminRoute({
                  view: 'collection',
                  collection,
                  maximised: true,
                })}
              >
                {`Back to ${label}`}
              </Button>
            </div>
          ) : (
            <>
              <div
                ref={tableBox}
                aria-busy={isLoading || isStale}
                data-rows-locked={rowsLocked ? '' : undefined}
                className={cn(
                  rowsLocked &&
                    '[&_tbody]:pointer-events-none [&_tbody]:opacity-60'
                )}
              >
                <DataTable
                  caption={`${label} documents`}
                  columns={columns}
                  rows={
                    isLoading
                      ? skeletonRows
                      : error
                        ? []
                        : rows.map(wide ? wideRow : listRow)
                  }
                  emptyText={emptyText}
                  headerWhenEmpty={wide}
                  emptyActionLabel={emptyAction?.label}
                  onEmptyAction={emptyAction?.run}
                  filter={filterControls}
                />
              </div>
              {showPager ? (
                <nav
                  aria-label='Pages'
                  className='flex items-center justify-between gap-3 text-sm text-muted-foreground'
                >
                  <Button
                    size='sm'
                    icon='chevron-left'
                    className={PAGER_DISABLED}
                    disabled={isStale || after.length === 0}
                    focusableWhenDisabled
                    onClick={() => movePager(after.slice(0, -1))}
                  >
                    Previous
                  </Button>
                  <span aria-live='polite' className='tabular-nums'>
                    {`Page ${pageNumber} of ${pageCount}`}
                  </span>
                  <Button
                    size='sm'
                    iconEnd='chevron-right'
                    className={PAGER_DISABLED}
                    disabled={
                      isStale ||
                      !connection?.pageInfo.hasNextPage ||
                      !connection.pageInfo.endCursor
                    }
                    focusableWhenDisabled
                    onClick={() => {
                      const cursor = connection?.pageInfo.endCursor;
                      if (cursor) movePager([...after, cursor]);
                    }}
                  >
                    Next
                  </Button>
                </nav>
              ) : null}
            </>
          )}
        </div>
      </div>
      {dialogs}
    </section>
  );
}

/**
 * The documents of a collection folder as a table: folders first, then documents, with filter,
 * status views, sorting, paging and the row actions. State resets when the folder changes.
 */
export function CollectionTable({
  collection,
  folder,
  onRestore,
}: TableBodyProps) {
  return (
    <CollectionTableBody
      key={`${collection}/${folder}`}
      collection={collection}
      folder={folder}
      onRestore={onRestore}
    />
  );
}
