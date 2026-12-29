import {
  MEDIA_CATEGORIES,
  type MediaAccept,
  type MediaCategory,
  type MediaExtension,
  resolveMediaAccept,
} from '@tinacms/schema-tools';
import {
  Media,
  MediaList,
  MediaListError,
  MediaListOffset,
} from '@toolkit/core';
import { LoadingDots } from '@toolkit/form-builder';
import { CloseIcon, TrashIcon } from '@toolkit/icons';
import { FullscreenModal, Modal, ModalBody } from '@toolkit/react-modals';
import { useCMS } from '@toolkit/react-tinacms';
import { Button, IconButton } from '@toolkit/styles';
import {
  ArrowDownToLine,
  ChevronDown,
  CircleAlert,
  CloudUpload,
  ExternalLink,
  File,
  Folder,
  LayoutGrid,
  List,
  Lock,
  RefreshCw,
  Search,
  TextCursorInput,
  X,
} from 'lucide-react';
import React, { useEffect, useState, forwardRef, useRef } from 'react';
import { createContext, useContext } from 'react';
import { unstable_batchedUpdates } from 'react-dom';
import * as dropzone from 'react-dropzone';
import type { FileError } from 'react-dropzone';
import {
  MediaManagerContentDeletedEvent,
  MediaManagerContentUploadedEvent,
} from '../../../lib/posthog/posthog';
import { captureEvent } from '../../../lib/posthog/posthogProvider';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { Breadcrumb } from './breadcrumb';
import { CopyField } from './copy-field';
import {
  GridFolderItem,
  GridMediaItem,
  ListMediaItem,
  checkerboardStyle,
} from './media-item';
import { DeleteModal, NewFolderModal, RenameModal } from './modal';
import {
  announceNewNames,
  DEFAULT_MEDIA_UPLOAD_TYPES,
  absoluteImgURL,
  dropzoneAcceptFromExtensions,
  dropzoneAcceptFromString,
  isImage,
} from './utils';
const { useDropzone } = dropzone;
// Can not use path.join on the frontend
const join = function (...parts) {
  // From: https://stackoverflow.com/questions/29855098/is-there-a-built-in-javascript-function-similar-to-os-path-join
  /* This function takes zero or more strings, which are concatenated
  together to form a path or URL, which is returned as a string. This
  function intelligently adds and removes slashes as required, and is
  aware that `file` URLs will contain three adjacent slashes. */

  const [first, last, slash] = [0, parts.length - 1, '/'];

  const matchLeadingSlash = new RegExp('^' + slash);
  const matchTrailingSlash = new RegExp(slash + '$');

  parts = parts.map(function (part, index) {
    if (index === first && part === 'file://') return part;

    if (index > first) part = part.replace(matchLeadingSlash, '');

    if (index < last) part = part.replace(matchTrailingSlash, '');

    return part;
  });

  return parts.join(slash);
};

/**
 * Media-root-relative `directory/filename`, the path shape the store's rename
 * and delete calls expect — no origin, public folder or media root prefix.
 */
const mediaItemPath = (item: Media) => {
  const directory = item.directory === '.' ? '' : item.directory || '';
  const trimmed = directory.replace(/^\/+|\/+$/g, '');
  return trimmed ? `${trimmed}/${item.filename}` : item.filename;
};

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

const siblingPath = (path: string, name: string) =>
  `${path.slice(0, path.lastIndexOf('/') + 1)}${name}`;

export interface MediaRequest {
  directory?: string;
  onSelect?(_media: Media): void;
  close?(): void;
  allowDelete?: boolean;
  accept?: MediaAccept | MediaAccept[];
}

export function MediaManager() {
  const cms = useCMS();

  const [request, setRequest] = useState<MediaRequest | undefined>();

  useEffect(() => {
    return cms.events.subscribe('media:open', ({ type, ...request }) => {
      setRequest(request);
    });
  }, []);

  if (!request) return null;

  const close = () => setRequest(undefined);

  return (
    <Modal>
      <FullscreenModal>
        <div className='w-full bg-gray-50 flex items-center justify-between px-5 pt-3 m-0'>
          <h2 className='text-gray-500 font-sans font-medium text-base leading-none m-0 block truncate'>
            Media Manager
          </h2>
          <div
            onClick={close}
            className='flex items-center fill-gray-400 cursor-pointer transition-colors duration-100 ease-out hover:fill-gray-700'
          >
            <CloseIcon className='w-6 h-auto' />
          </div>
        </div>
        <ModalBody className='flex h-full flex-col'>
          <MediaPicker {...request} close={close} />
        </ModalBody>
      </FullscreenModal>
    </Modal>
  );
}

type MediaListState = 'loading' | 'loaded' | 'error' | 'not-configured';

const defaultListError = new MediaListError({
  title: 'Error fetching media',
  message: 'Something went wrong while requesting the resource.',
  docsLink: 'https://tina.io/docs/r/repo-based-media',
});

/** The kind and delivery type a Cloudinary address names, if it is one. */
const assetKind = (src?: string) =>
  src?.match(/\/(image|video|raw)\/(?!(?:image|video|raw)\/)[a-z0-9_]+\//)?.[0];

export function MediaPicker({
  allowDelete,
  onSelect,
  close,
  accept: fieldAccept,
  ...props
}: MediaRequest) {
  const cms = useCMS();
  const [listState, setListState] = useState<MediaListState>(() => {
    if (cms.media.isConfigured) return 'loading';
    return 'not-configured';
  });

  const [deleteModalOpen, setDeleteModalOpen] = React.useState(false);
  const [renameModalOpen, setRenameModalOpen] = React.useState(false);
  const [newFolderModalOpen, setNewFolderModalOpen] = React.useState(false);
  const [listError, setListError] = useState<MediaListError>(defaultListError);
  const [directory, setDirectory] = useState<string | undefined>(
    props.directory
  );

  const [list, setList] = useState<MediaList>({
    items: [],
    nextOffset: undefined,
  });
  const resetList = () => {
    newMediaSrcsRef.current = new Set();
    setList({
      items: [],
      nextOffset: undefined,
    });
  };

  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [activeItem, setActiveItem] = useState<Media | false>(false);
  const closePreview = () => setActiveItem(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadFolders, setLoadFolders] = useState(true);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'folders' | 'files'>(
    'all'
  );
  const [typeFilter, setTypeFilter] = useState<MediaCategory | 'all'>('all');

  /**
   * current offset is last element in offsetHistory[]
   * control offset by pushing/popping to offsetHistory
   */
  const [offsetHistory, setOffsetHistory] = useState<MediaListOffset[]>([]);
  const offset = offsetHistory[offsetHistory.length - 1];
  const resetOffset = () => setOffsetHistory([]);

  const navigateToDirectory = (dir: string) => {
    setDirectory(dir);
    setSearch('');
    setDebouncedSearch('');
    setLoadFolders(true);
    resetOffset();
    resetList();
    setActiveItem(false);
  };

  // Narrowing the type is a new listing, not more of the current one: without
  // resetting the offset the next page is appended to results the filter has
  // already excluded.
  const changeTypeFilter = (next: MediaCategory | 'all') => {
    if (next === typeFilter) return;
    setTypeFilter(next);
    setLoadFolders(true);
    resetOffset();
    resetList();
    setActiveItem(false);
  };

  const listRequestRef = useRef(0);
  const newMediaSrcsRef = useRef<Set<string>>(new Set());

  const fieldExtensions = React.useMemo(
    () => resolveMediaAccept(fieldAccept),
    [fieldAccept]
  );

  // A store that ignores `ext` would return everything, so honour the field's
  // `accept` only when the store says it filters. The dropzone still enforces
  // it on upload either way.
  const acceptedExtensions = React.useMemo(() => {
    if (!cms.media.store.extensionFilterable) return [];

    // A field's `accept` replaces the toolbar rather than seeding it — the
    // control renders as a locked chip in that case, so `typeFilter` stays
    // 'all' and there is nothing to combine.
    if (fieldExtensions.length) return fieldExtensions;

    return typeFilter === 'all' ? [] : resolveMediaAccept(typeFilter);
  }, [fieldExtensions, typeFilter, cms.media.store.extensionFilterable]);

  const listOptions = () => ({
    limit: cms.media.pageSize,
    directory,
    thumbnailSizes: [
      { w: 75, h: 75 },
      { w: 400, h: 400 },
      { w: 1000, h: 1000 },
    ],
  });

  // A first page already in hand, for the next refresh to show.
  const fetchedPageRef = useRef<MediaList>();

  async function loadMedia(loadFolders = true, fetchedPage?: MediaList) {
    const requestId = ++listRequestRef.current;
    setListState('loading');
    try {
      const _list =
        fetchedPage ??
        (await cms.media.list({
          ...listOptions(),
          offset,
          filesOnly: !loadFolders,
          search: debouncedSearch || undefined,
          ext: acceptedExtensions.length ? acceptedExtensions : undefined,
        }));
      if (requestId !== listRequestRef.current) return;
      setList((prev) => {
        const items = offset ? [...prev.items, ..._list.items] : _list.items;
        const newSrcs = newMediaSrcsRef.current;
        return {
          items:
            newSrcs.size === 0
              ? items
              : items.map((item) =>
                  newSrcs.has(item.src) ? { ...item, new: true } : item
                ),
          nextOffset: _list.nextOffset,
        };
      });
      setListState('loaded');
    } catch (e) {
      if (requestId !== listRequestRef.current) return;
      console.error(e);
      if (e.ERR_TYPE === 'MediaListError') {
        setListError(e);
      } else {
        setListError(defaultListError);
      }
      setListState('error');
    }
  }

  useEffect(() => {
    const next = search.trim();
    const timer = setTimeout(() => {
      if (next === debouncedSearch) return;
      setDebouncedSearch(next);
      resetOffset();
      setLoadFolders(true);
      setActiveItem(false);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, debouncedSearch]);

  useEffect(() => {
    if (!refreshing) return;
    loadMedia(true, fetchedPageRef.current);
    fetchedPageRef.current = undefined;
    setRefreshing(false);
  }, [refreshing]);

  // Subscribed independently of the load effect below: the handler resets the
  // offset, which re-runs that effect into its `refreshing` guard — a
  // subscription registered there would be cleaned up and never re-created.
  useEffect(() => {
    if (!cms.media.isConfigured) return;

    return cms.events.subscribe(
      ['media:delete:success', 'media:rename:success', 'media:pageSize'],
      (event) => {
        if (event.type === 'media:rename:success') {
          // Every mounted picker sees this, so only the ones actually
          // previewing the renamed file swap their selection.
          setActiveItem((current) =>
            current && mediaItemPath(current) === event.from
              ? event.media
              : current
          );
        }
        setRefreshing(true);
        resetOffset();
        resetList();
      }
    );
  }, [cms.media.isConfigured]);

  useEffect(() => {
    if (!cms.media.isConfigured) return;
    if (refreshing) return;

    loadMedia(loadFolders);
    if (loadFolders) setLoadFolders(false);
  }, [
    offset,
    directory,
    debouncedSearch,
    acceptedExtensions,
    cms.media.isConfigured,
  ]);

  // Some of the files may have been saved, so show the folder as it is now.
  // A folder that can't be listed is left as it was on screen.
  const relistAfterFailedUpload = async () => {
    try {
      fetchedPageRef.current = await cms.media.list({
        ...listOptions(),
        offset: undefined,
        filesOnly: false,
        search: undefined,
        ext:
          cms.media.store.extensionFilterable && fieldExtensions.length
            ? fieldExtensions
            : undefined,
      });
    } catch (error) {
      console.error(error);
      return;
    }
    // React 16 and 17 don't batch updates made after an await.
    unstable_batchedUpdates(() => {
      setSearch('');
      setDebouncedSearch('');
      setMediaFilter('all');
      setTypeFilter('all');
      setActiveItem(false);
      setRefreshing(true);
      resetOffset();
      resetList();
    });
  };

  const onClickMediaItem = (item: Media) => {
    if (!item) {
      setActiveItem(false);
    } else if (item.type === 'dir') {
      // Only join when there is a directory to join to
      navigateToDirectory(
        item.directory === '.' || item.directory === ''
          ? item.filename
          : join(item.directory, item.filename)
      );
    } else {
      setActiveItem(item);
    }
  };

  let deleteMediaItem: (_item: Media) => Promise<void>;
  if (allowDelete) {
    deleteMediaItem = async (item: Media) => {
      await cms.media.delete(item);
      const ext = item.filename.split('.').pop()?.toLowerCase() || 'unknown';
      captureEvent(MediaManagerContentDeletedEvent, { fileType: ext });
    };
  }

  // Only stores that implement rename can offer the action; a store without it
  // would fail on click. Static stores are read-only, and folders never become
  // the active item, so neither needs a separate check here.
  const allowRename =
    allowDelete &&
    !cms.media.store.isStatic &&
    typeof cms.media.store.rename === 'function';

  const renameMediaItem = async (item: Media, newFilename: string) => {
    const from = mediaItemPath(item);
    await cms.media.rename(from, siblingPath(from, newFilename));
  };

  let selectMediaItem: (_item: Media) => void;

  if (onSelect) {
    selectMediaItem = (item: Media) => {
      onSelect(item);
      if (close) close();
    };
  }

  const [uploading, setUploading] = useState(false);
  const globalAccept = Array.isArray(
    cms.api.tina.schema.schema?.config?.media?.accept
  )
    ? cms.api.tina.schema.schema?.config?.media?.accept.join(',')
    : cms.api.tina.schema.schema?.config?.media?.accept;
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept:
      dropzoneAcceptFromExtensions(fieldExtensions) ??
      dropzoneAcceptFromString(
        globalAccept || cms.media.accept || DEFAULT_MEDIA_UPLOAD_TYPES
      ),
    maxSize: cms.media.maxSize,
    multiple: true,
    onDrop: async (files, fileRejections) => {
      try {
        setUploading(true);
        let mediaItems: Media[] = [];
        try {
          mediaItems = await cms.media.persist(
            files.map((file) => {
              return {
                directory: directory || '/',
                file,
              };
            })
          );
          announceNewNames(cms.alerts, files, mediaItems);
        } catch {
          // The failure alert comes from the `media:upload:failure` event.
          if (files.length > 1) await relistAfterFailedUpload();
        }

        // Codes here https://github.com/react-dropzone/react-dropzone/blob/c36ab5bd8b8fd74e2074290d80e3ecb93d26b014/typings/react-dropzone.d.ts#LL13-L18C2
        const errorCodes = {
          'file-invalid-type': 'Invalid file type',
          'file-too-large': 'File too large',
          'file-too-small': 'File too small',
          'too-many-files': 'Too many files',
        };

        const printError = (error: FileError) => {
          const message = errorCodes[error.code];
          if (message) {
            return message;
          }
          console.error(error);
          return 'Unknown error';
        };

        // Upload Failed
        if (fileRejections.length > 0) {
          const messages = [];
          fileRejections.map((fileRejection) => {
            messages.push(
              `${fileRejection.file.name}: ${fileRejection.errors
                .map((error) => printError(error))
                .join(', ')}`
            );
          });
          cms.alerts.error(`${messages.join('. ')}.`, {
            title: 'Upload Failed',
          });
        }

        // if there are media items, set the first one as active and prepend all the items to the list
        if (mediaItems.length !== 0) {
          const extensions = [
            ...new Set(
              mediaItems.map((item) => {
                const ext = item.filename.split('.').pop()?.toLowerCase();
                return ext || 'unknown';
              })
            ),
          ];
          captureEvent(MediaManagerContentUploadedEvent, {
            fileType: extensions.join(','),
            fileCount: mediaItems.length,
          });
          setActiveItem(mediaItems[0]);
          newMediaSrcsRef.current = new Set(mediaItems.map((x) => x.src));
          if (mediaFilter === 'folders') {
            setMediaFilter('all');
          }
          if (debouncedSearch) {
            setSearch('');
            setDebouncedSearch('');
            resetOffset();
            setLoadFolders(true);
          } else {
            setList((mediaList) => {
              return {
                items: [
                  // all the newly added items are new
                  ...mediaItems.map((x) => ({ ...x, new: true })),
                  ...mediaList.items,
                ],
                nextOffset: mediaList.nextOffset,
              };
            });
          }
        }
      } finally {
        setUploading(false);
      }
    },
  });

  const { onClick, ...rootProps } = getRootProps();

  function disableScrollBody() {
    const body = document?.body;
    body.style.overflow = 'hidden';

    return () => {
      body.style.overflow = 'auto';
    };
  }

  useEffect(disableScrollBody, []);

  const loaderRef = useRef(null);

  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      const target = entries[0];
      if (target.isIntersecting && list.nextOffset) {
        setOffsetHistory((offsetHistory) => [
          ...offsetHistory,
          list.nextOffset,
        ]);
      }
    });

    if (loaderRef.current) {
      observer.observe(loaderRef.current);
    }

    return () => {
      if (loaderRef.current) {
        observer.unobserve(loaderRef.current);
      }
    };
  }, [list.nextOffset, loaderRef.current]);

  const isSearching = !!debouncedSearch;
  const canSearch = !cms.media.store.isStatic && !!cms.media.store.searchable;
  const visibleItems = list.items.filter((item) => {
    if (mediaFilter === 'folders') return item.type === 'dir';
    if (mediaFilter === 'files') return item.type === 'file';
    return true;
  });
  const folders = visibleItems.filter((item) => item.type === 'dir');
  const files = visibleItems.filter((item) => item.type === 'file');
  // Two files can share an id, so their `src` tells them apart. A file whose
  // listed `src` differs from the selected item's is found by id and kind.
  const activeFile =
    activeItem &&
    (files.find(
      ({ id, src }) => id === activeItem.id && src === activeItem.src
    ) ??
      files.find(
        ({ id, src }) =>
          id === activeItem.id && assetKind(src) === assetKind(activeItem.src)
      ));
  const showLoader = !!list.nextOffset && mediaFilter !== 'folders';

  const emptyMessage = () => {
    if (isSearching) {
      return mediaFilter === 'folders'
        ? 'No folders match'
        : `No media matches “${debouncedSearch}”`;
    }
    if (mediaFilter === 'folders') return 'No folders here';
    if (mediaFilter === 'files') return 'No files here';
    return undefined;
  };

  if (
    (listState === 'loading' && !list?.items?.length && !isSearching) ||
    uploading
  ) {
    return <LoadingMediaList />;
  }

  if (listState === 'not-configured') {
    return (
      <DocsLink
        title='No Media Store Configured'
        message='To use the media manager, you need to configure a Media Store.'
        docsLink='https://tina.io/docs/r/repo-based-media'
      />
    );
  }

  if (listState === 'error') {
    const { title, message, docsLink } = listError;
    return <DocsLink title={title} message={message} docsLink={docsLink} />;
  }

  return (
    <>
      {deleteModalOpen && (
        <DeleteModal
          filename={activeItem ? activeItem.filename : ''}
          deleteFunc={async () => {
            if (activeItem) {
              await deleteMediaItem(activeItem);
              setActiveItem(false);
            }
          }}
          close={() => setDeleteModalOpen(false)}
        />
      )}
      {renameModalOpen && activeItem && (
        <RenameModal
          filename={basename(activeItem.filename)}
          renameFunc={async (newFilename) => {
            await renameMediaItem(activeItem, newFilename);
          }}
          close={() => setRenameModalOpen(false)}
        />
      )}
      {newFolderModalOpen && (
        <NewFolderModal
          onSubmit={(name) => {
            navigateToDirectory(directory ? join(directory, name) : name);
          }}
          close={() => setNewFolderModalOpen(false)}
        />
      )}

      <MediaPickerWrap>
        <SyncStatusContainer>
          <div className='flex flex-wrap items-center bg-gray-50 border-b border-gray-150 gap-4 py-3 px-5 shadow-sm flex-shrink-0'>
            <div className='flex flex-1 items-center gap-4'>
              <ViewModeToggle viewMode={viewMode} setViewMode={setViewMode} />
              <Breadcrumb
                directory={directory}
                setDirectory={(dir: string) => {
                  navigateToDirectory(dir);
                }}
              />
            </div>

            {cms.media.store.isStatic ? null : (
              <div className='flex flex-wrap items-center gap-4'>
                <Button
                  busy={false}
                  variant='white'
                  onClick={() => {
                    setRefreshing(true);
                    resetOffset();
                    resetList();
                    setActiveItem(false);
                  }}
                  className='whitespace-nowrap'
                >
                  Refresh
                  <RefreshCw className='w-6 h-full ml-2 opacity-70 text-blue-500' />
                </Button>
                <Button
                  busy={false}
                  variant='white'
                  onClick={() => {
                    setNewFolderModalOpen(true);
                  }}
                  className='whitespace-nowrap'
                >
                  New Folder
                  <Folder className='w-6 h-full ml-2 opacity-70 text-tina-orange' />
                </Button>
                <UploadButton onClick={onClick} uploading={uploading} />
              </div>
            )}
          </div>

          <div className='flex flex-wrap items-center gap-4 bg-gray-50 border-b border-gray-150 py-3 px-5 shadow-sm flex-shrink-0'>
            {canSearch && (
              <SearchInput
                value={search}
                setValue={setSearch}
                clear={() => setSearch('')}
              />
            )}
            <div className='ml-auto flex items-center gap-3'>
              {cms.media.store.extensionFilterable && (
                <MediaTypeFilter
                  value={typeFilter}
                  setValue={changeTypeFilter}
                  lockedTo={fieldAccept}
                  lockedExtensions={fieldExtensions}
                />
              )}
              <MediaFilterToggle
                value={mediaFilter}
                setValue={setMediaFilter}
              />
            </div>
          </div>

          <div className='flex h-full overflow-hidden bg-white'>
            <div className='flex w-full flex-col h-full @container'>
              <div
                {...rootProps}
                className={`h-full grow overflow-y-auto p-4 transition duration-150 ease-out bg-gradient-to-b from-gray-50/50 to-gray-50 ${
                  isDragActive ? `border-2 border-tina-orange rounded-lg` : ``
                }`}
              >
                <input {...getInputProps()} />

                {listState === 'loaded' &&
                  visibleItems.length === 0 &&
                  !showLoader && <EmptyMediaList message={emptyMessage()} />}

                {viewMode === 'list' ? (
                  <ul className='w-full flex flex-col -mb-px'>
                    {withKeys(visibleItems).map(([key, item]) => (
                      <ListMediaItem
                        key={key}
                        item={item}
                        onClick={onClickMediaItem}
                        active={item === activeFile}
                      />
                    ))}
                  </ul>
                ) : (
                  <>
                    {folders.length > 0 && (
                      <section className='mb-6'>
                        <h3 className='text-xs font-semibold tracking-wider text-gray-400 mb-3'>
                          FOLDERS
                        </h3>
                        <ul className='grid grid-cols-2 gap-4 @md:grid-cols-3 @2xl:grid-cols-4 @4xl:grid-cols-5'>
                          {withKeys(folders).map(([key, item]) => (
                            <GridFolderItem
                              key={key}
                              item={item}
                              onClick={onClickMediaItem}
                            />
                          ))}
                        </ul>
                      </section>
                    )}
                    {files.length > 0 && (
                      <section>
                        <h3 className='text-xs font-semibold tracking-wider text-gray-400 mb-3'>
                          FILES
                        </h3>
                        <ul className='grid grid-cols-2 gap-4 @sm:grid-cols-3 @lg:grid-cols-4 @2xl:grid-cols-6 @4xl:grid-cols-8'>
                          {withKeys(files).map(([key, item]) => (
                            <GridMediaItem
                              key={key}
                              item={item}
                              onClick={onClickMediaItem}
                              active={item === activeFile}
                            />
                          ))}
                        </ul>
                      </section>
                    )}
                  </>
                )}

                {showLoader && <LoadingMediaList ref={loaderRef} />}
              </div>
            </div>

            <ActiveItemPreview
              activeItem={activeItem}
              close={closePreview}
              selectMediaItem={selectMediaItem}
              allowDelete={cms.media.store.isStatic ? false : allowDelete}
              deleteMediaItem={() => {
                setDeleteModalOpen(true);
              }}
              allowRename={allowRename}
              renameMediaItem={() => {
                setRenameModalOpen(true);
              }}
            />
          </div>
        </SyncStatusContainer>
      </MediaPickerWrap>
    </>
  );
}

const withKeys = (items: Media[]) => {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const nth = seen.get(item.id) ?? 0;
    seen.set(item.id, nth + 1);
    return [`${nth}-${item.id}`, item] as const;
  });
};

const ActiveItemPreview = ({
  activeItem,
  close,
  selectMediaItem,
  deleteMediaItem,
  allowDelete,
  renameMediaItem,
  allowRename,
}) => {
  const thumbnail = activeItem
    ? (activeItem.thumbnails || {})['1000x1000']
    : '';
  return (
    <div
      className={`shrink-0 h-full flex flex-col items-start gap-3 overflow-y-auto bg-white border-l border-gray-100 bg-white shadow-md transition ease-out duration-150 ${
        activeItem
          ? `p-4 opacity-100 w-[35%] max-w-[560px] min-w-[240px]`
          : `translate-x-8 opacity-0 w-[0px]`
      }`}
    >
      {activeItem && (
        <>
          <div className='flex grow-0 shrink-0 gap-2 w-full items-center justify-between'>
            <h3 className='text-lg text-gray-600 w-full max-w-full break-words block truncate flex-1'>
              {activeItem.filename}
            </h3>
            <IconButton
              variant='ghost'
              className='group grow-0 shrink-0'
              onClick={close}
            >
              <X
                className={`w-7 h-auto text-gray-500 opacity-50 group-hover:opacity-100 transition duration-150 ease-out`}
              />
            </IconButton>
          </div>
          {isImage(thumbnail) ? (
            <div className='w-full max-h-[75%]'>
              <img
                className='block border border-gray-100 bg-gray-50/50 rounded overflow-hidden object-center object-contain max-w-full max-h-full m-auto shadow'
                style={checkerboardStyle}
                src={thumbnail}
                alt={activeItem.filename}
              />
            </div>
          ) : (
            <span className='p-3 border border-gray-100 rounded overflow-hidden bg-gray-50 shadow'>
              <File className='w-14 h-auto text-gray-300' />
            </span>
          )}
          <div className='grow h-full w-full shrink flex flex-col gap-3 items-start justify-start'>
            <CopyField value={absoluteImgURL(activeItem.src)} label='URL' />
          </div>
          <div className='shrink-0 w-full flex flex-col justify-end items-start'>
            <div className='flex w-full gap-3'>
              {selectMediaItem && (
                <Button
                  size='medium'
                  variant='primary'
                  onClick={() => selectMediaItem(activeItem)}
                >
                  <ArrowDownToLine className='mr-1 -ml-0.5 w-6 h-auto opacity-70' />
                  Insert
                </Button>
              )}
              {allowRename && (
                <Button size='medium' onClick={renameMediaItem}>
                  <TextCursorInput className='mr-1 -ml-0.5 w-6 h-auto opacity-70' />
                  Rename
                </Button>
              )}
              {allowDelete && (
                <Button
                  variant='danger'
                  size='medium'
                  onClick={deleteMediaItem}
                >
                  <TrashIcon className='mr-1 -ml-0.5 w-6 h-auto opacity-70' />
                  Delete
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

const UploadButton = ({ onClick, uploading }: any) => {
  return (
    <Button
      variant='primary'
      size='custom'
      className='text-sm h-10 px-6'
      busy={uploading}
      onClick={onClick}
    >
      Upload <CloudUpload className='w-6 h-full ml-2 opacity-70' />
    </Button>
  );
};

const LoadingMediaList = forwardRef<HTMLDivElement, { extraText?: string }>(
  (props, ref) => {
    const { extraText, ...rest } = props;
    return (
      <div
        ref={ref}
        className='w-full h-full flex flex-col items-center justify-center'
        {...rest}
      >
        {extraText && <p>{extraText}</p>}
        <LoadingDots color={'var(--tina-color-primary)'} />
      </div>
    );
  }
);

const MediaPickerWrap = ({ children }) => {
  return (
    <div className='h-full flex-1 text-gray-700 flex flex-col relative bg-gray-50 outline-none active:outline-none focus:outline-none'>
      {children}
    </div>
  );
};

interface SyncStatusContextProps {
  syncStatus: 'loading' | 'synced' | 'needs-sync';
}

const SyncStatusContext = createContext<SyncStatusContextProps | undefined>(
  undefined
);

const SyncStatusContainer = ({ children }) => {
  const cms = useCMS();
  const isLocal = cms.api.tina.isLocalMode;

  const tinaMedia = cms.api.tina.schema.schema?.config?.media?.tina;
  const hasTinaMedia = !!(tinaMedia?.mediaRoot || tinaMedia?.publicFolder);

  const doCheckSyncStatus = hasTinaMedia && !isLocal;
  const [syncStatus, setSyncStatus] = useState<
    'loading' | 'synced' | 'needs-sync'
  >(doCheckSyncStatus ? 'loading' : 'synced');
  //

  useEffect(() => {
    const checkSyncStatus = async () => {
      if (doCheckSyncStatus) {
        const project = await cms.api.tina.getProject();

        setSyncStatus(project.mediaBranch ? 'synced' : 'needs-sync');
      }
    };

    if (!cms.media.store.isStatic) {
      checkSyncStatus();
    }
  }, []);

  return syncStatus == 'needs-sync' ? (
    <div className='h-full flex items-center justify-center p-6 bg-gradient-to-t from-gray-200 to-transparent'>
      <div className='rounded-lg border shadow-sm px-4 lg:px-6 py-3 lg:py-4 bg-gradient-to-r from-yellow-50 to-yellow-100 border-yellow-200 mx-auto mb-12'>
        <div className='flex items-start sm:items-center gap-2'>
          <CircleAlert
            className={`w-7 h-auto flex-shrink-0 text-yellow-400 -mt-px`}
          />
          <div
            className={`flex-1 flex flex-col items-start gap-0.5 text-base text-yellow-700`}
          >
            Media needs to be turned on for this project.
            <a
              className='transition-all duration-150 ease-out text-blue-500 hover:text-blue-400 hover:underline underline decoration-blue-200 hover:decoration-blue-400 font-medium flex items-center justify-start gap-1'
              target='_blank'
              href={`${cms.api.tina.appDashboardLink}/media`}
            >
              Sync Your Media In TinaCloud.
              <ExternalLink className={`w-5 h-auto flex-shrink-0`} />
            </a>
          </div>
        </div>
      </div>
    </div>
  ) : (
    <SyncStatusContext.Provider value={{ syncStatus }}>
      {children}
    </SyncStatusContext.Provider>
  );
};

const useSyncStatus = () => {
  const context = useContext(SyncStatusContext);
  if (!context) {
    throw new Error('useSyncStatus must be used within a SyncStatusProvider');
  }
  return context;
};

const EmptyMediaList = ({ message }: { message?: string }) => {
  const { syncStatus } = useSyncStatus();
  return (
    <div className={`p-12 text-xl opacity-50 text-center`}>
      {message ??
        (syncStatus == 'synced' ? 'Drag and drop assets here' : 'Loading...')}
    </div>
  );
};

const DocsLink = ({ title, message, docsLink, ...props }) => {
  return (
    <div className='h-3/4 text-center flex flex-col justify-center' {...props}>
      <h2 className='mb-3 text-xl text-gray-600'>{title}</h2>
      <div className='mb-3 text-base text-gray-700'>{message}</div>
      <a
        href={docsLink}
        target='_blank'
        rel='noreferrer noopener'
        className='font-bold text-blue-500 hover:text-blue-600 hover:underline transition-all ease-out duration-150'
      >
        Learn More
      </a>
    </div>
  );
};

const SearchInput = ({
  value,
  setValue,
  clear,
}: {
  value: string;
  setValue: (value: string) => void;
  clear: () => void;
}) => {
  return (
    <div className='relative flex flex-1 items-center min-w-[200px] max-w-md'>
      <Search className='absolute left-3 w-5 h-5 text-gray-400 pointer-events-none' />
      <input
        type='text'
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label='Search media library'
        placeholder='Search this library...'
        className='w-full rounded-lg border border-gray-200 bg-white py-2 pl-10 pr-9 text-base text-gray-700 shadow-sm placeholder:text-gray-400 focus:border-tina-orange focus:outline-none focus:ring-1 focus:ring-tina-orange'
      />
      {value && (
        <button
          type='button'
          onClick={clear}
          aria-label='Clear search'
          className='absolute right-2 flex items-center justify-center text-gray-400 hover:text-gray-600'
        >
          <X className='w-5 h-5' />
        </button>
      )}
    </div>
  );
};

const MediaFilterToggle = ({
  value,
  setValue,
}: {
  value: 'all' | 'folders' | 'files';
  setValue: (value: 'all' | 'folders' | 'files') => void;
}) => {
  const base =
    'relative whitespace-nowrap flex items-center justify-center gap-1.5 text-sm px-3 py-1.5 transition-colors ease-out duration-150';
  const active = 'bg-white text-tina-orange font-medium';
  const inactive = 'bg-gray-50 text-gray-500 hover:text-gray-700';
  const options: { key: 'all' | 'folders' | 'files'; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'folders', label: 'Folders' },
    { key: 'files', label: 'Files' },
  ];
  return (
    <div className='grow-0 flex rounded-lg border border-gray-200 overflow-hidden'>
      {options.map((option, index) => (
        <button
          key={option.key}
          type='button'
          onClick={() => setValue(option.key)}
          aria-pressed={value === option.key}
          className={`${base} ${index > 0 ? 'border-l border-gray-200' : ''} ${
            value === option.key ? active : inactive
          }`}
        >
          {option.key === 'folders' && (
            <Folder className='w-4 h-4 opacity-80' />
          )}
          {option.key === 'files' && <File className='w-4 h-4 opacity-80' />}
          {option.label}
        </button>
      ))}
    </div>
  );
};

const TYPE_FILTER_LABELS: Record<MediaCategory, string> = {
  image: 'Images',
  video: 'Video',
  audio: 'Audio',
  document: 'Documents',
};

/**
 * How one `accept` entry reads in the locked chip: a category keeps its name
 * rather than being spelled out as the extensions it covers.
 */
const acceptEntryLabel = (entry: MediaAccept) =>
  entry in MEDIA_CATEGORIES
    ? TYPE_FILTER_LABELS[entry as MediaCategory]
    : entry.toUpperCase();

/**
 * Narrows the library to one media category. When the picker is opened from a
 * field that declares `accept`, that constraint is shown instead — offering
 * choices the field would override reads as a broken control.
 */
const MediaTypeFilter = ({
  value,
  setValue,
  lockedTo,
  lockedExtensions,
}: {
  value: MediaCategory | 'all';
  setValue: (value: MediaCategory | 'all') => void;
  lockedTo?: MediaAccept | MediaAccept[];
  lockedExtensions: MediaExtension[];
}) => {
  if (lockedExtensions.length) {
    const entries = Array.isArray(lockedTo) ? lockedTo : [lockedTo];
    const label =
      entries.length > 3
        ? `${entries.length} types only`
        : `${entries.map(acceptEntryLabel).join(', ')} only`;
    const description = `This field accepts ${lockedExtensions.join(', ')}`;

    return (
      <span
        className='grow-0 flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-dashed border-gray-200 bg-gray-100 px-3 py-1.5 text-sm text-gray-500'
        title={description}
      >
        <Lock className='w-3.5 h-3.5 opacity-80' aria-hidden='true' />
        {label}
        {/* `title` never reaches a screen reader on a non-focusable element */}
        <span className='sr-only'>{description}</span>
      </span>
    );
  }

  const active = value !== 'all';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type='button'
          className={`grow-0 flex items-center gap-2 whitespace-nowrap rounded-lg border bg-white px-3 py-1.5 text-sm transition-colors ease-out duration-150 ${
            active
              ? 'border-tina-orange text-tina-orange font-medium'
              : 'border-gray-200 text-gray-700 hover:border-gray-300'
          }`}
        >
          {active ? TYPE_FILTER_LABELS[value] : 'Any type'}
          <ChevronDown
            className={`w-4 h-4 ${active ? 'opacity-90' : 'text-gray-400'}`}
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='min-w-52'>
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => setValue(next as MediaCategory | 'all')}
        >
          <DropdownMenuRadioItem value='all'>Any type</DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Category</DropdownMenuLabel>
          {(Object.keys(MEDIA_CATEGORIES) as MediaCategory[]).map(
            (category) => (
              <DropdownMenuRadioItem key={category} value={category}>
                {TYPE_FILTER_LABELS[category]}
              </DropdownMenuRadioItem>
            )
          )}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const ViewModeToggle = ({ viewMode, setViewMode }) => {
  const base =
    'relative flex items-center justify-center w-9 py-1.5 transition-colors ease-out duration-150';
  const active = 'bg-white text-tina-orange';
  const inactive = 'bg-gray-50 text-gray-400 hover:text-gray-600';

  return (
    <div className='grow-0 flex rounded-lg border border-gray-200 overflow-hidden'>
      <button
        aria-label='Grid view'
        aria-pressed={viewMode === 'grid'}
        className={`${base} ${viewMode === 'grid' ? active : inactive}`}
        onClick={() => {
          setViewMode('grid');
        }}
      >
        <LayoutGrid className='w-5 h-5' />
      </button>
      <button
        aria-label='List view'
        aria-pressed={viewMode === 'list'}
        className={`${base} border-l border-gray-200 ${
          viewMode === 'list' ? active : inactive
        }`}
        onClick={() => {
          setViewMode('list');
        }}
      >
        <List className='w-5 h-5' />
      </button>
    </div>
  );
};
