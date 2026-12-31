import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import type { Collection, TinaField } from '@tinacms/schema-tools';
import {
  ERR_ALREADY_EXISTS,
  ERR_HAS_REFERENCES,
  RELATIVE_PATH_ALLOWED_CHARS_MESSAGE,
  isValidRelativePath,
} from '@tinacms/schema-tools';
import {
  BaseTextField,
  Button,
  CreateBranchModal,
  CursorPaginator,
  Input,
  Message,
  Modal,
  ModalActions,
  ModalBody,
  ModalHeader,
  OverflowMenu,
  PopupModal,
  Select,
  type TinaCMS,
  useCMS,
} from '@tinacms/toolkit';
import { isSessionExpiredError } from '@tinacms/toolkit';
import { useBranchData } from '@toolkit/plugin-branch-switcher';
import { Callout } from '@toolkit/react-sidebar/components/callout';
import { cn } from '@utils/cn';
import {
  ArrowLeft,
  Copy,
  File,
  Folder,
  House,
  Plus,
  Search,
  SquarePen,
  TextCursorInput,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import {
  Link,
  Navigate,
  type NavigateFunction,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import {
  CollectionListPageItemClickedEvent,
  CollectionListPageSearchEvent,
  CollectionListPageSortEvent,
} from '../../lib/posthog/posthog';
import { captureEvent } from '../../lib/posthog/posthogProvider';
import {
  CREATE_FOLDER_GQL,
  RENAME_DOCUMENT_GQL,
  type TinaAdminApi,
} from '../api';
import GetCMS from '../components/GetCMS';
import GetCollection from '../components/GetCollection';
import LoadingPage from '../components/LoadingPage';
import { PageBody, PageHeader, PageWrapper } from '../components/Page';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../components/ui/tooltip';
import type { RouteMappingPlugin } from '../plugins/route-mapping';
import type {
  CollectionResponse,
  DocumentNode,
  DocumentSys,
  TemplateResponse,
} from '../types';
import { type CollectionFolder, useCollectionFolder } from './utils';

const LOCAL_STORAGE_KEY = 'tinacms.admin.collection.list.page';
const isSSR = typeof window === 'undefined';

const TemplateMenu = ({
  templates,
  folder,
  collectionName,
}: {
  collectionName: string;
  templates: TemplateResponse[];
  folder: CollectionFolder;
}) => {
  return (
    <DropdownMenuPrimitive.Root modal={false}>
      <DropdownMenuPrimitive.Trigger className='w-full md:w-auto icon-parent inline-flex items-center font-medium focus:outline-none focus:ring-2 focus:shadow-outline text-center rounded justify-center transition-all duration-150 ease-out  shadow text-white bg-tina-orange-dark hover:bg-tina-orange focus:ring-tina-orange-dark text-sm h-10 px-6'>
        Create New <Plus className='w-5 h-full ml-1 opacity-70' />
      </DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align='end'
          sideOffset={8}
          className='z-menu w-56 py-1 rounded shadow-lg bg-white ring-1 ring-black ring-opacity-5 focus:outline-none'
        >
          {templates.map((template) => (
            // asChild keeps the router <Link>; Radix's data-highlighted replaces
            // Headless UI's `focus` render prop.
            <DropdownMenuPrimitive.Item
              key={`${template.label}-${template.name}`}
              asChild
            >
              <Link
                to={`/${
                  folder.fullyQualifiedName
                    ? [
                        'collections',
                        'new',
                        collectionName,
                        template.name,
                        '~',
                        folder.name,
                      ].join('/')
                    : [
                        'collections',
                        'new',
                        collectionName,
                        template.name,
                      ].join('/')
                }`}
                className='w-full text-md px-4 py-2 tracking-wide flex items-center transition ease-out duration-100 cursor-pointer opacity-80 text-gray-600 data-[highlighted]:text-blue-600 data-[highlighted]:opacity-100 data-[highlighted]:bg-gray-50'
              >
                {template.label}
              </Link>
            </DropdownMenuPrimitive.Item>
          ))}
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
};

export const handleNavigate = async (
  navigate: NavigateFunction,
  cms: TinaCMS,
  // FIXME: `Collection` is deceiving because it's just the value we get back from the API request
  collection: CollectionResponse,
  // The actual Collection definition
  collectionDefinition: Collection<true>,
  document: DocumentSys
) => {
  /**
   * Retrieve the RouteMapping Plugin
   */
  const plugins = cms.plugins.all<RouteMappingPlugin>('tina-admin');
  const routeMapping = plugins.find(({ name }) => name === 'route-mapping');
  const tinaPreview = cms.flags.get('tina-preview') || false;
  const basePath = cms.flags.get('tina-basepath');

  /**
   * Determine if the document has a route mapped
   */
  let routeOverride = collectionDefinition.ui?.router
    ? await collectionDefinition.ui?.router({
        document,
        collection: collectionDefinition,
      })
    : routeMapping
      ? routeMapping.mapper(collection, document)
      : undefined;

  /**
   * Redirect the browser if 'yes', else navigate react-router.
   */
  if (routeOverride) {
    // remove leading /
    if (routeOverride.startsWith('/')) {
      routeOverride = routeOverride.slice(1);
    }
    tinaPreview
      ? navigate(`/~${basePath ? `/${basePath}` : ''}/${routeOverride}`)
      : (window.location.href = `${
          basePath ? `/${basePath}` : ''
        }/${routeOverride}`);
    return null;
  } else {
    const pathToDoc = document._sys.breadcrumbs;
    navigate(
      `/${['collections', 'edit', collection.name, ...pathToDoc].join('/')}`,
      { replace: true }
    );
  }
};

function getUniqueTemplateFields(collection: Collection<true>): TinaField[] {
  const fieldSet: TinaField[] = [];

  collection.templates.forEach((template) => {
    template.fields
      .filter((f) => {
        return fieldSet.find((x) => x.name === f.name) === undefined;
      })
      .forEach((field) => {
        fieldSet.push(field as TinaField);
      });
  });

  return [...fieldSet];
}

/** What the create-branch prompt runs, captured when the name is confirmed. */
type BranchPrompt = Pick<
  React.ComponentProps<typeof CreateBranchModal>,
  | 'crudType'
  | 'path'
  | 'contentOp'
  | 'safeSubmit'
  | 'onSuccess'
  | 'onFailureAfterLeaving'
>;

/**
 * Adds the row for `addedPath` (`~/news/drafts`) to the list of a folder above
 * it, unless the list already has it.
 */
const withAddedFolder = (
  edges: CollectionResponse['documents']['edges'],
  addedPath: string | undefined,
  viewedFolder: string
): typeof edges => {
  if (!viewedFolder || !addedPath?.startsWith(`${viewedFolder}/`)) return edges;
  const name = addedPath.slice(viewedFolder.length + 1).split('/')[0];
  const path = `${viewedFolder}/${name}`;
  const listed = edges.some(
    ({ node }) => node.__typename === 'Folder' && node.path === path
  );
  return listed
    ? edges
    : // a folder row has no `_sys`, which the type does not say
      [
        { node: { __typename: 'Folder', name, path } } as DocumentNode,
        ...edges,
      ];
};

const CollectionListPage = () => {
  const navigate = useNavigate();
  const { collectionName } = useParams();
  const [deleteModalOpen, setDeleteModalOpen] = React.useState(false);
  const [renameModalOpen, setRenameModalOpen] = React.useState(false);
  const [folderModalOpen, setFolderModalOpen] = React.useState(false);
  const [branchPrompt, setBranchPrompt] = useState<BranchPrompt | null>(null);
  // Keys the list, so raising it loads the current route and branch afresh
  const [listReloads, setListReloads] = useState(0);
  // The content API can list a new folder some time after it is written
  const [addedFolder, setAddedFolder] = useState<{
    collection: string;
    path: string;
    branch: string;
  } | null>(null);
  const { currentBranch, projectSettings } = useBranchData();
  const previousBranch = useRef(currentBranch);
  const pageCms = useCMS();
  // Replaced or cleared to make a name check still in flight count for nothing
  const pendingNameCheck = useRef<symbol | null>(null);
  const cancelNameCheck = () => {
    pendingNameCheck.current = null;
  };
  const [vars, setVars] = React.useState({
    collection: collectionName,
    relativePath: '',
    relativePathWithoutExtension: '',
    newRelativePath: '',
    filterField: '',
    folderName: '',
    startsWith: '',
    endsWith: '',
    before: '',
    after: '',
    booleanEquals: null,
  });
  const [endCursor, setEndCursor] = useState('');
  const [prevCursors, setPrevCursors] = useState([]);
  const [sortKey, setSortKey] = useState(
    // set sort key to cached value if it exists
    isSSR
      ? ''
      : window.localStorage.getItem(`${LOCAL_STORAGE_KEY}.${collectionName}`) ||
          JSON.stringify({
            order: 'asc',
            name: '',
          })
  );
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');

  const { order = 'asc', name: sortName } = JSON.parse(sortKey || '{}');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(order);
  const loc = useLocation();
  const folder = useCollectionFolder();
  const clearListPosition = () => {
    setSearch('');
    setSearchInput('');
    setEndCursor('');
    setPrevCursors([]);
  };
  // nothing is left to report a check to once the page is gone
  useEffect(() => cancelNameCheck, []);
  useEffect(() => {
    if (previousBranch.current === currentBranch) return;
    previousBranch.current = currentBranch;
    cancelNameCheck();
    setRenameModalOpen(false);
    setFolderModalOpen(false);
    setDeleteModalOpen(false);
    setBranchPrompt(null);
    setListReloads((count) => count + 1);
  }, [currentBranch]);
  // The effect above runs after the render, and Delete must not mount on a
  // branch it wasn't opened on
  const showDelete =
    deleteModalOpen && previousBranch.current === currentBranch;
  useEffect(() => {
    // set sort key to cached value on route change
    setSortKey(
      window.localStorage.getItem(`${LOCAL_STORAGE_KEY}.${collectionName}`) ||
        JSON.stringify({
          order: 'asc',
          name: '',
        })
    );
    // reset state when the route is changed
    clearListPosition();
    setBranchPrompt(null);
    cancelNameCheck();
    // the name must not be confirmed for another collection or folder
    if (pageCms.api.tina.usingProtectedBranch()) {
      setRenameModalOpen(false);
      setFolderModalOpen(false);
    }
  }, [loc]);

  useEffect(() => {
    // reset filter when the route is changed
    setVars((old) => ({
      ...old,
      collection: collectionName,
      relativePath: '',
      relativePathWithoutExtension: '',
      newRelativePath: '',
      filterField: '',
      startsWith: '',
      endsWith: '',
      before: '',
      after: '',
      booleanEquals: null,
    }));
  }, [collectionName]);

  // Reset pagination when search query changes
  useEffect(() => {
    setEndCursor('');
    setPrevCursors([]);
  }, [search]);

  const tableRowStyle =
    'hover:bg-gray-50/50 border-b-2 border-gray-50 transition-colors duration-300';

  const tableHeadingCellStyle =
    'px-3 py-3 text-left text-xs font-bold text-gray-700 tracking-wider';

  const tableHeadingStyle = 'bg-gray-100 border-b-2 border-gray-200';
  return (
    <GetCMS>
      {(cms: TinaCMS) => {
        return (
          <PageWrapper>
            <GetCollection
              key={listReloads}
              cms={cms}
              collectionName={collectionName}
              includeDocuments
              startCursor={endCursor}
              sortKey={sortKey}
              folder={folder}
              filterArgs={
                // only pass filter args if the collection is the same as the current route
                // We need this hear because this runs before the useEffect above
                collectionName === vars.collection
                  ? vars
                  : {
                      collection: collectionName,
                      relativePath: '',
                      relativePathWithoutExtension: '',
                      newRelativePath: '',
                      filterField: '',
                      startsWith: '',
                      endsWith: '',
                      before: '',
                      after: '',
                      booleanEquals: null,
                    }
              }
              search={search}
            >
              {(
                collection: CollectionResponse,
                loading,
                reFetchCollection,
                collectionExtra: Collection<true>
              ) => {
                const documents = withAddedFolder(
                  collection.documents.edges,
                  addedFolder?.collection === collection.name &&
                    collection.name === collectionName &&
                    !search &&
                    !endCursor &&
                    addedFolder.branch === currentBranch
                    ? addedFolder.path
                    : undefined,
                  folder.fullyQualifiedName
                );
                const admin: TinaAdminApi = cms.api.admin;
                const pageInfo = collection.documents.pageInfo;

                // Global collections are single-document; skip the list and
                // jump straight to the document's edit form. Only redirect when
                // there's exactly one document — with zero or many, fall through
                // to the list so the user can create or fix the extras.
                if (
                  collectionExtra?.ui?.global &&
                  !folder.fullyQualifiedName.startsWith('~/')
                ) {
                  // The fetched documents lag a render behind when switching
                  // collections; show loading until they match to avoid
                  // flashing the list before the redirect.
                  if (loading || collection.name !== collectionName) {
                    return <LoadingPage />;
                  }
                  if (documents?.length === 1) {
                    const globalDoc = documents[0]?.node;
                    if (globalDoc?._sys?.breadcrumbs) {
                      return (
                        <Navigate
                          replace
                          to={`/collections/edit/${
                            collection.name
                          }/${globalDoc._sys.breadcrumbs.join('/')}`}
                        />
                      );
                    }
                  }
                }

                // get unique fields from all templates
                const fields = (
                  collectionExtra.templates?.length
                    ? getUniqueTemplateFields(collectionExtra)
                    : collectionExtra.fields
                ).filter((x) =>
                  // only allow sortable fields
                  ['string', 'number', 'datetime', 'boolean'].includes(x.type)
                );

                const sortField = fields?.find(
                  (field) => field.name === sortName
                );

                const searchEnabled =
                  !!cms.api.tina.schema?.config?.config?.search;

                const collectionDefinition = cms.api.tina.schema.getCollection(
                  collection.name
                );
                const parse = collectionDefinition?.ui?.filename?.parse;
                const isGlobalCollection = !!collectionExtra?.ui?.global;
                // Global collections are single-document: allow creating only
                // while there's no document yet, and never allow folders.
                const allowCreate =
                  (collectionDefinition?.ui?.allowedActions?.create ?? true) &&
                  (!isGlobalCollection || documents.length === 0);
                const allowDelete =
                  collectionDefinition?.ui?.allowedActions?.delete ?? true;
                const allowCreateFolder =
                  !isGlobalCollection &&
                  (collectionDefinition?.ui?.allowedActions?.createFolder ??
                    true);
                const allowCreateNestedFolder =
                  !isGlobalCollection &&
                  (collectionDefinition?.ui?.allowedActions
                    ?.createNestedFolder ??
                    true);

                const folderView = folder.fullyQualifiedName !== '';

                // Without the settings, nobody knows whether the branch is
                // protected, so Add Folder and Rename write nothing
                const requireProjectSettings = () => {
                  if (projectSettings !== 'failed') return;
                  const message =
                    "Couldn't load the project settings. Nothing was changed. Reload the page and try again.";
                  cms.alerts.error(message);
                  throw new Error(message);
                };

                // Opens the create-branch prompt, or throws so that the name
                // dialog asking stays as it is
                const openBranchPrompt = async ({
                  paths,
                  invalidPathMessage,
                  isNameTaken,
                  nameTakenMessage,
                  prompt,
                }: {
                  paths: string[];
                  invalidPathMessage: string;
                  isNameTaken: () => Promise<boolean>;
                  nameTakenMessage: string;
                  prompt: BranchPrompt;
                }) => {
                  if (!paths.every(isValidRelativePath)) {
                    cms.alerts.error(invalidPathMessage);
                    throw new Error(invalidPathMessage);
                  }
                  const check = Symbol();
                  pendingNameCheck.current = check;
                  const taken = await isNameTaken().catch((error) => {
                    if (
                      pendingNameCheck.current === check &&
                      !isSessionExpiredError(error)
                    ) {
                      cms.alerts.error(
                        "Couldn't check this name. Nothing was changed. Try again."
                      );
                      console.error(error);
                    }
                    throw error;
                  });
                  if (pendingNameCheck.current !== check) {
                    throw new Error('Name check superseded');
                  }
                  if (taken) {
                    cms.alerts.error(nameTakenMessage);
                    throw new Error(nameTakenMessage);
                  }
                  setBranchPrompt(prompt);
                };

                return (
                  <>
                    {/* Normal Flow */}
                    {showDelete && !cms.api.tina.usingProtectedBranch() && (
                      <DeleteModal
                        filename={vars.relativePath}
                        checkRefsFunc={async () => {
                          try {
                            const doc = await admin.fetchDocument(
                              collection.name,
                              vars.relativePath,
                              true
                            );
                            return doc?.document?._sys?.hasReferences;
                          } catch (error) {
                            if (isSessionExpiredError(error)) throw error;
                            cms.alerts.error(
                              'Document was not found, ask a developer for help or check the console for an error message'
                            );
                            console.error(error);
                            throw error;
                          }
                        }}
                        deleteFunc={async () => {
                          try {
                            await admin.deleteDocument(vars);
                            cms.alerts.info(
                              'Document was successfully deleted'
                            );
                            reFetchCollection();
                          } catch (error) {
                            if (isSessionExpiredError(error)) throw error;
                            if (error.message.includes(ERR_HAS_REFERENCES)) {
                              cms.alerts.error(
                                error.message.split('\n\t').filter(Boolean)[1]
                              );
                              return;
                            }
                            cms.alerts.warn(
                              'Document was not deleted, ask a developer for help or check the console for an error message'
                            );
                            console.error(error);
                          }
                        }}
                        close={() => setDeleteModalOpen(false)}
                      />
                    )}
                    {/* Editorial workflow  */}
                    {showDelete && cms.api.tina.usingProtectedBranch() && (
                      <CreateBranchModal
                        crudType='delete'
                        path={`${collectionExtra.path}/${vars.relativePath}`}
                        values={vars}
                        close={() => setDeleteModalOpen(false)}
                        safeSubmit={async () => {
                          try {
                            await admin.deleteDocument(vars);
                            cms.alerts.info(
                              'Document was successfully deleted'
                            );
                            reFetchCollection();
                          } catch (error) {
                            if (isSessionExpiredError(error)) throw error;
                            cms.alerts.warn(
                              'Document was not deleted, ask a developer for help or check the console for an error message'
                            );
                            console.error(error);
                            throw error;
                          }
                        }}
                      />
                    )}

                    {renameModalOpen && (
                      <RenameModal
                        parser={parse}
                        filename={vars.relativePathWithoutExtension}
                        newRelativePath={vars.newRelativePath}
                        setNewRelativePath={(newRelativePath) => {
                          cancelNameCheck();
                          setVars((vars) => {
                            return { ...vars, newRelativePath };
                          });
                        }}
                        loading={projectSettings === 'loading'}
                        renameFunc={async () => {
                          requireProjectSettings();
                          const target = {
                            collection: vars.collection,
                            relativePath: vars.relativePath,
                            // add the file extension
                            newRelativePath: `${vars.newRelativePath}.${collection.format}`,
                          };
                          const nameTakenMessage = `Document was not renamed. The filename "${vars.newRelativePath}" is already used by another document, please choose a different name.`;
                          const rename = async () => {
                            try {
                              await admin.renameDocument(target);
                              cms.alerts.info(
                                'Document was successfully renamed'
                              );
                              reFetchCollection();
                            } catch (error) {
                              if (isSessionExpiredError(error)) throw error;
                              if (
                                error.message &&
                                error.message.includes(ERR_ALREADY_EXISTS)
                              ) {
                                cms.alerts.error(nameTakenMessage);
                              } else if (
                                error.message &&
                                error.message.includes(ERR_HAS_REFERENCES)
                              ) {
                                cms.alerts.error(
                                  error.message.split('\n\t').filter(Boolean)[1]
                                );
                              } else {
                                cms.alerts.error(
                                  'There was an error renaming the document. Please try again. If the problem continues, please contact the developer.'
                                );
                              }
                              throw error;
                            }
                          };

                          if (!cms.api.tina.usingProtectedBranch()) {
                            return rename();
                          }
                          await openBranchPrompt({
                            paths: [
                              target.relativePath,
                              target.newRelativePath,
                            ],
                            invalidPathMessage: `Document was not renamed. Its current and new path ${RELATIVE_PATH_ALLOWED_CHARS_MESSAGE.replace('Must', 'must')}`,
                            isNameTaken: () =>
                              admin.documentExists(
                                target.collection,
                                target.newRelativePath
                              ),
                            nameTakenMessage,
                            prompt: {
                              crudType: 'rename',
                              path: `${collectionExtra.path}/${target.relativePath}`,
                              contentOp: {
                                query: RENAME_DOCUMENT_GQL,
                                variables: target,
                              },
                              safeSubmit: rename,
                              onSuccess: (left) => {
                                if (!left && search) clearListPosition();
                              },
                              onFailureAfterLeaving: () =>
                                cms.alerts.error(
                                  `We couldn't confirm that "${target.relativePath}" was renamed to "${target.newRelativePath}". Look for the new branch in the branch menu before you try again.`
                                ),
                            },
                          });
                        }}
                        close={() => {
                          cancelNameCheck();
                          setRenameModalOpen(false);
                        }}
                      />
                    )}

                    {folderModalOpen && (
                      <FolderModal
                        folderName={vars.folderName}
                        setFolderName={(folderName) => {
                          cancelNameCheck();
                          setVars((vars) => {
                            return { ...vars, folderName };
                          });
                        }}
                        validationRegex={
                          cms.api.tina?.schema.config.config.ui?.regexValidation
                            ?.folderNameRegex
                        }
                        loading={projectSettings === 'loading'}
                        createFunc={async () => {
                          requireProjectSettings();
                          const folderName = folder.name
                            ? [folder.name, vars.folderName].join('/')
                            : vars.folderName;
                          const target = {
                            collection: vars.collection,
                            folderName,
                          };
                          const nameTakenMessage = `Folder was not created, folder with name "${vars.folderName}" already exists ${folder.name ? `in ${folder.name}` : ''}`;
                          const create = async () => {
                            try {
                              await admin.createFolder(
                                target.collection,
                                target.folderName
                              );

                              reFetchCollection();
                              navigate(
                                `/${[
                                  'collections',
                                  collectionName,
                                  '~',
                                  folderName,
                                ].join('/')}`,
                                { replace: true }
                              );
                              cms.alerts.info(
                                'Folder was successfully created'
                              );
                            } catch (error) {
                              if (isSessionExpiredError(error)) throw error;
                              if (
                                error.message &&
                                error.message.includes(ERR_ALREADY_EXISTS)
                              ) {
                                cms.alerts.error(nameTakenMessage);
                              } else {
                                cms.alerts.error(
                                  'There was an error creating the folder. Please try again. If the problem continues, please contact the developer'
                                );
                              }
                              throw error;
                            }
                          };

                          if (!cms.api.tina.usingProtectedBranch()) {
                            return create();
                          }
                          // `news/`, `./news` and `news` are the same folder
                          const segments = folderName
                            .split('/')
                            .filter((part) => part !== '' && part !== '.');
                          const path = segments.join('/');
                          await openBranchPrompt({
                            // `..` could put the folder outside this one
                            paths: segments.includes('..') ? [''] : [path],
                            invalidPathMessage: `Folder was not created. Its path can't use ".." and ${RELATIVE_PATH_ALLOWED_CHARS_MESSAGE.replace('Must', 'must')}`,
                            isNameTaken: () =>
                              admin.folderExists(
                                target.collection,
                                path,
                                collection.format || 'md'
                              ),
                            nameTakenMessage,
                            prompt: {
                              crudType: 'createFolder',
                              path: `${collectionExtra.path}/${path}`,
                              contentOp: {
                                query: CREATE_FOLDER_GQL,
                                variables: { ...target, folderName: path },
                              },
                              safeSubmit: create,
                              onSuccess: (left, branch) => {
                                setAddedFolder({
                                  collection: target.collection,
                                  path: `~/${path}`,
                                  branch,
                                });
                                if (left) return;
                                clearListPosition();
                                // the flat list shows documents, not folders
                                if (!folder.fullyQualifiedName) {
                                  navigate(`/collections/${collectionName}/~`, {
                                    replace: true,
                                  });
                                }
                              },
                              onFailureAfterLeaving: () =>
                                cms.alerts.error(
                                  `We couldn't confirm that the folder "${path}" was created. Look for the new branch in the branch menu before you try again.`
                                ),
                            },
                          });
                        }}
                        close={() => {
                          cancelNameCheck();
                          setFolderModalOpen(false);
                        }}
                      />
                    )}

                    {branchPrompt && (
                      <CreateBranchModal
                        {...branchPrompt}
                        values={{}}
                        close={() => setBranchPrompt(null)}
                        onBaseBranchDeleted={() => {
                          setBranchPrompt(null);
                          cms.alerts.error(
                            `The branch "${decodeURIComponent(cms.api.tina.branch)}" no longer exists. Switch to another branch from the branch menu and try again.`
                          );
                        }}
                      />
                    )}

                    <PageHeader>
                      <div className='w-full mx-auto max-w-screen-xl'>
                        <h3 className='font-sans text-2xl text-tina-orange'>
                          {collection.label
                            ? collection.label
                            : collection.name}
                        </h3>
                        <div className='flex flex-col lg:flex-row justify-between lg:items-end pt-2'>
                          <div className='flex flex-col md:flex-row gap-2 md:gap-4'>
                            {fields?.length > 0 && (
                              <>
                                {!search && (
                                  <div className='flex flex-col gap-2 items-start w-full md:w-auto'>
                                    <label
                                      htmlFor='sort'
                                      className='block font-sans text-xs font-semibold text-gray-500 whitespace-normal'
                                    >
                                      Sort by
                                    </label>
                                    <Select
                                      name='sort'
                                      options={[
                                        {
                                          label: 'Default',
                                          value: JSON.stringify({
                                            order: 'asc',
                                            name: '',
                                          }),
                                        },
                                        ...fields.flatMap((x) => [
                                          {
                                            label:
                                              (x.label || x.name) +
                                              (x.type === 'datetime'
                                                ? ' (Oldest First)'
                                                : ' (Ascending)'),
                                            value: JSON.stringify({
                                              name: x.name,
                                              order: 'asc',
                                            }),
                                          },
                                          {
                                            label:
                                              (x.label || x.name) +
                                              (x.type === 'datetime'
                                                ? ' (Newest First)'
                                                : ' (Descending)'),
                                            value: JSON.stringify({
                                              name: x.name,
                                              order: 'desc',
                                            }),
                                          },
                                        ]),
                                      ]}
                                      input={{
                                        id: 'sort',
                                        name: 'sort',
                                        value: sortKey,
                                        onChange: (e) => {
                                          captureEvent(
                                            CollectionListPageSortEvent,
                                            {
                                              sortKey: e.target.value,
                                              collectionName: collectionName,
                                            }
                                          );
                                          const val = JSON.parse(
                                            e.target.value
                                          );
                                          setEndCursor('');
                                          setPrevCursors([]);
                                          window?.localStorage.setItem(
                                            `${LOCAL_STORAGE_KEY}.${collectionName}`,
                                            e.target.value
                                          );
                                          setSortKey(e.target.value);
                                          setSortOrder(val.order);
                                        },
                                      }}
                                    />
                                  </div>
                                )}
                              </>
                            )}
                            <div className='flex flex-1 flex-row gap-2 items-end w-full'>
                              {searchEnabled ? (
                                <SearchInput
                                  cms={cms}
                                  collectionName={collectionName}
                                  loading={loading}
                                  search={search}
                                  setSearch={setSearch}
                                  searchInput={searchInput}
                                  setSearchInput={(searchInput) => {
                                    setSearchInput(searchInput);
                                  }}
                                />
                              ) : (
                                <div className='flex flex-col gap-2 items-start w-full md:w-auto'>
                                  <div className='block font-sans text-xs font-semibold opacity-0'>
                                    {' '}
                                  </div>
                                  <Callout calloutStyle='info'>
                                    {' '}
                                    You have not configured search.{' '}
                                    <a
                                      href='https://tina.io/docs/r/content-search'
                                      target='_blank'
                                      className='underline hover:text-blue-700 transition-all duration-150'
                                    >
                                      Read the docs
                                    </a>
                                  </Callout>
                                </div>
                              )}
                            </div>
                          </div>
                          {allowCreate && (
                            <div className='flex flex-col md:flex-row items-start md:items-end gap-2 md:gap-0 pt-4 lg:pt-0'>
                              {allowCreateNestedFolder && (
                                <>
                                  <TooltipProvider>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Link
                                          onMouseDown={(evt) => {
                                            if (
                                              collection.templates ||
                                              !allowCreateFolder
                                            ) {
                                              // TODO: behavior not supported yet - see https://github.com/tinacms/tinacms/issues/4797
                                              evt.preventDefault();
                                              return;
                                            }
                                            setVars((old) => ({
                                              ...old,
                                              collection: collectionName,
                                              folderName: '',
                                            }));
                                            setFolderModalOpen(true);
                                            evt.stopPropagation();
                                          }}
                                          to='/collections/new-folder'
                                          className={cn(
                                            'icon-parent inline-flex items-center font-medium focus:outline-none focus:ring-2 focus:shadow-outline text-center rounded justify-center transition-all duration-150 ease-out whitespace-nowrap shadow text-gray-500 bg-white hover:bg-gray-50 border border-gray-100 focus:ring-white focus:ring-blue-500 w-full md:w-auto text-sm h-10 px-6 mr-4',
                                            (collection.templates ||
                                              !allowCreateFolder) &&
                                              'opacity-50 pointer-events-none cursor-not-allowed'
                                          )}
                                          aria-disabled={
                                            !!collection.templates ||
                                            !allowCreateFolder
                                          }
                                          tabIndex={
                                            collection.templates ||
                                            !allowCreateFolder
                                              ? -1
                                              : 0
                                          }
                                        >
                                          <Folder className='mr-2 w-4 h-4' />
                                          Add Folder
                                        </Link>
                                      </TooltipTrigger>
                                      {(collection.templates ||
                                        !allowCreateFolder) && (
                                        <TooltipContent
                                          side='top'
                                          align='center'
                                        >
                                          <p>
                                            {collection.templates ? (
                                              <>
                                                Folders can&apos;t be manually
                                                added when using templates.
                                                <br />
                                                See the docs -{' '}
                                                <a
                                                  href='https://tina.io/docs/r/content-modelling-templates'
                                                  target='_blank'
                                                  rel='noopener noreferrer'
                                                  className='underline text-blue-500'
                                                >
                                                  https://tina.io/docs/r/content-modelling-templates
                                                </a>
                                              </>
                                            ) : (
                                              'Folder creation is disabled for this collection.'
                                            )}
                                          </p>
                                        </TooltipContent>
                                      )}
                                    </Tooltip>
                                  </TooltipProvider>
                                </>
                              )}
                              {!collection.templates && (
                                <>
                                  <Link
                                    to={`/${
                                      folder.fullyQualifiedName
                                        ? [
                                            'collections',
                                            'new',
                                            collectionName,
                                            '~',
                                            folder.name,
                                          ].join('/')
                                        : [
                                            'collections',
                                            'new',
                                            collectionName,
                                          ].join('/')
                                    }`}
                                    className='inline-flex items-center font-medium focus:ring-2 focus:outline-none focus:ring-tina-orange-dark focus:shadow-outline text-center rounded justify-center transition-all duration-150 ease-out whitespace-nowrap shadow text-white bg-tina-orange-dark hover:bg-tina-orange w-full md:w-auto text-sm h-10 px-6'
                                  >
                                    <File className='mr-2 w-4 h-4' />
                                    Add File
                                  </Link>
                                </>
                              )}
                              {collection.templates && (
                                <TemplateMenu
                                  collectionName={collectionName}
                                  templates={collection.templates}
                                  folder={folder}
                                />
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </PageHeader>
                    <PageBody>
                      <div className='w-full mx-auto max-w-screen-xl'>
                        {sortField && !sortField.required && (
                          <p className='mb-4 text-gray-500'>
                            <em>
                              Sorting on a non-required field. Some documents
                              may be excluded (if they don't have a value for{' '}
                              {sortName})
                            </em>
                          </p>
                        )}
                        <div className='w-full overflow-x-auto shadow-md rounded-md'>
                          {((folder.name && !search) ||
                            documents.length > 0) && (
                            <table className='table-auto shadow bg-white border border-gray-200 w-full max-w-full rounded-lg'>
                              {(() => {
                                // Check if any documents have titles to determine column structure
                                const hasAnyDocuments = documents.some(
                                  (doc) => doc.node.__typename !== 'Folder'
                                );
                                const hasAnyFolders = documents.some(
                                  (doc) => doc.node.__typename === 'Folder'
                                );
                                const hasAnyTitles = documents.some(
                                  (doc) =>
                                    doc.node.__typename !== 'Folder' &&
                                    Boolean(doc.node._sys?.title)
                                );

                                return (
                                  <>
                                    {hasAnyDocuments && (
                                      <thead className={tableHeadingStyle}>
                                        <tr>
                                          <th
                                            className={tableHeadingCellStyle}
                                            colSpan={hasAnyTitles ? 1 : 2}
                                          >
                                            {hasAnyTitles
                                              ? 'Title'
                                              : 'Filename'}
                                          </th>
                                          {hasAnyTitles && (
                                            <th
                                              className={tableHeadingCellStyle}
                                            >
                                              Filename
                                            </th>
                                          )}
                                          <th className={tableHeadingCellStyle}>
                                            Extension
                                          </th>
                                          <th className={tableHeadingCellStyle}>
                                            Template
                                          </th>
                                          <th>
                                            {/* Empty heading for options column */}
                                          </th>
                                        </tr>
                                      </thead>
                                    )}
                                    {!hasAnyDocuments && hasAnyFolders && (
                                      <thead className={tableHeadingStyle}>
                                        <tr>
                                          <th className={tableHeadingCellStyle}>
                                            Name
                                          </th>
                                          <th
                                            className={tableHeadingCellStyle}
                                            colSpan={4}
                                          >
                                            Path
                                          </th>
                                        </tr>
                                      </thead>
                                    )}
                                    <tbody>
                                      {folder.name && !search ? (
                                        <tr>
                                          <td colSpan={5}>
                                            <Breadcrumb
                                              folder={folder}
                                              navigate={navigate}
                                              collectionName={collectionName}
                                            />
                                          </td>
                                        </tr>
                                      ) : null}
                                      {documents.length > 0 &&
                                        documents.map((document) => {
                                          if (
                                            document.node.__typename ===
                                            'Folder'
                                          ) {
                                            return (
                                              <tr
                                                className={tableRowStyle}
                                                key={`folder-${document.node.path}`}
                                              >
                                                <td className='pl-5 pr-3 py-3'>
                                                  <a
                                                    className='text-blue-600 flex items-center gap-3 cursor-pointer truncate'
                                                    onClick={() => {
                                                      captureEvent(
                                                        CollectionListPageItemClickedEvent,
                                                        {
                                                          itemType: 'folder',
                                                          itemName:
                                                            document.node.name,
                                                          collectionName:
                                                            collectionName,
                                                        }
                                                      );
                                                      navigate(
                                                        `/${[
                                                          'collections',
                                                          collectionName,
                                                          document.node.path,
                                                        ].join('/')}`,
                                                        { replace: true }
                                                      );
                                                    }}
                                                  >
                                                    <Folder className='inline-block h-6 w-auto flex-shrink-0 opacity-70' />
                                                    <span className='truncate block'>
                                                      <span className='leading-5 block truncate'>
                                                        <span>
                                                          {document.node.name}
                                                        </span>
                                                      </span>
                                                    </span>
                                                  </a>
                                                </td>
                                                <td
                                                  className='px-3 py-3'
                                                  colSpan={4}
                                                >
                                                  <span className='leading-5 block text-sm font-medium text-gray-400 truncate'>
                                                    {document.node.path
                                                      .substring(2)
                                                      .split('/')
                                                      .map((node) => {
                                                        return (
                                                          <span key={node}>
                                                            <span className='text-gray-300 pr-0.5'>
                                                              /
                                                            </span>
                                                            <span className='pr-0.5'>
                                                              {node}
                                                            </span>
                                                          </span>
                                                        );
                                                      })}
                                                  </span>
                                                </td>
                                              </tr>
                                            );
                                          }

                                          const hasTitle = Boolean(
                                            document.node._sys.title
                                          );
                                          const subfolders =
                                            document.node._sys.breadcrumbs
                                              .slice(0, -1)
                                              .join('/');

                                          return (
                                            <tr
                                              className={tableRowStyle}
                                              key={`document-${document.node._sys.relativePath}`}
                                            >
                                              <td
                                                className='pl-5 pr-3 py-3'
                                                colSpan={hasTitle ? 1 : 2}
                                              >
                                                <a
                                                  className='text-blue-600 flex items-center gap-3 cursor-pointer truncate'
                                                  onClick={() => {
                                                    captureEvent(
                                                      CollectionListPageItemClickedEvent,
                                                      {
                                                        itemType: 'document',
                                                        itemName:
                                                          document.node._sys
                                                            .basename,
                                                        collectionName:
                                                          collectionName,
                                                      }
                                                    );
                                                    handleNavigate(
                                                      navigate,
                                                      cms,
                                                      collection,
                                                      collectionDefinition,
                                                      document.node
                                                    );
                                                  }}
                                                >
                                                  <File className='inline-block h-6 w-auto flex-shrink-0 opacity-70' />
                                                  <span className='truncate block'>
                                                    <span className='leading-5 block truncate mb-1'>
                                                      {!folderView &&
                                                        !hasTitle &&
                                                        subfolders && (
                                                          <span className='text-xs text-gray-400'>
                                                            {`${subfolders}/`}
                                                          </span>
                                                        )}
                                                      <span>
                                                        {hasTitle
                                                          ? document.node._sys
                                                              ?.title
                                                          : document.node._sys
                                                              .filename}
                                                      </span>
                                                    </span>
                                                    <span className='block text-xs text-gray-400'>
                                                      {document.node._sys.path}
                                                    </span>
                                                  </span>
                                                </a>
                                              </td>
                                              {hasTitle && (
                                                <td className='px-3 py-3'>
                                                  <span className='leading-5 block text-sm font-medium text-gray-900 truncate'>
                                                    {!folderView &&
                                                      subfolders && (
                                                        <span className='text-xs text-gray-400'>
                                                          {`${subfolders}/`}
                                                        </span>
                                                      )}
                                                    <span>
                                                      {
                                                        document.node._sys
                                                          .filename
                                                      }
                                                    </span>
                                                  </span>
                                                </td>
                                              )}
                                              <td className='px-3 py-3'>
                                                <span className='leading-5 block text-sm font-medium text-gray-900'>
                                                  {document.node._sys.extension}
                                                </span>
                                              </td>
                                              <td className='px-3 py-3'>
                                                <span className='leading-5 block text-sm font-medium text-gray-900'>
                                                  {document.node._sys.template}
                                                </span>
                                              </td>
                                              <td className='w-0'>
                                                <OverflowMenu
                                                  toolbarItems={[
                                                    {
                                                      name: 'edit',
                                                      label: 'Edit in Admin',
                                                      Icon: (
                                                        <SquarePen size='1.3rem' />
                                                      ),
                                                      onMouseDown: () => {
                                                        const pathToDoc =
                                                          document.node._sys
                                                            .breadcrumbs;
                                                        if (
                                                          folder.fullyQualifiedName
                                                        ) {
                                                          pathToDoc.unshift(
                                                            '~'
                                                          );
                                                        }
                                                        navigate(
                                                          `/${[
                                                            'collections',
                                                            'edit',
                                                            collectionName,
                                                            ...pathToDoc,
                                                          ].join('/')}`,
                                                          { replace: true }
                                                        );
                                                      },
                                                    },
                                                    allowCreate && {
                                                      name: 'duplicate',
                                                      label: 'Duplicate',
                                                      Icon: (
                                                        <Copy size='1.3rem' />
                                                      ),
                                                      onMouseDown: () => {
                                                        const pathToDoc =
                                                          document.node._sys
                                                            .breadcrumbs;
                                                        if (
                                                          folder.fullyQualifiedName
                                                        ) {
                                                          pathToDoc.unshift(
                                                            '~'
                                                          );
                                                        }
                                                        navigate(
                                                          `/${[
                                                            'collections',
                                                            'duplicate',
                                                            collectionName,
                                                            ...pathToDoc,
                                                          ].join('/')}`,
                                                          { replace: true }
                                                        );
                                                      },
                                                    },
                                                    allowDelete && {
                                                      name: 'rename',
                                                      label: 'Rename',
                                                      Icon: (
                                                        <TextCursorInput size='1.3rem' />
                                                      ),
                                                      onMouseDown: () => {
                                                        setVars((old) => ({
                                                          ...old,
                                                          collection:
                                                            collectionName,
                                                          relativePathWithoutExtension:
                                                            document.node._sys.breadcrumbs.join(
                                                              '/'
                                                            ),
                                                          relativePath:
                                                            document.node._sys.breadcrumbs.join(
                                                              '/'
                                                            ) +
                                                            document.node._sys
                                                              .extension,
                                                          newRelativePath: '',
                                                        }));
                                                        setRenameModalOpen(
                                                          true
                                                        );
                                                      },
                                                    },
                                                    allowDelete && {
                                                      name: 'delete',
                                                      label: 'Delete',
                                                      Icon: (
                                                        <Trash2
                                                          size='1.3rem'
                                                          className='text-red-500'
                                                        />
                                                      ),
                                                      className: 'text-red-500',
                                                      onMouseDown: () => {
                                                        setVars((old) => ({
                                                          ...old,
                                                          collection:
                                                            collectionName,
                                                          relativePathWithoutExtension:
                                                            document.node._sys.breadcrumbs.join(
                                                              '/'
                                                            ),
                                                          relativePath:
                                                            document.node._sys.breadcrumbs.join(
                                                              '/'
                                                            ) +
                                                            document.node._sys
                                                              .extension,
                                                          newRelativePath: '',
                                                        }));
                                                        setDeleteModalOpen(
                                                          true
                                                        );
                                                      },
                                                    },
                                                  ].filter(Boolean)}
                                                />
                                              </td>
                                            </tr>
                                          );
                                        })}
                                    </tbody>
                                  </>
                                );
                              })()}
                            </table>
                          )}
                        </div>
                        {documents.length === 0 && <NoDocumentsPlaceholder />}
                        <div className='pt-4'>
                          <CursorPaginator
                            variant='white'
                            hasNext={
                              sortOrder === 'asc'
                                ? pageInfo?.hasNextPage
                                : pageInfo.hasPreviousPage
                            }
                            navigateNext={() => {
                              const newState = [...prevCursors, endCursor];
                              setPrevCursors(newState);
                              setEndCursor(pageInfo?.endCursor);
                            }}
                            hasPrev={prevCursors.length > 0}
                            navigatePrev={() => {
                              const prev = prevCursors[prevCursors.length - 1];
                              if (typeof prev === 'string') {
                                const newState = prevCursors.slice(0, -1);
                                setPrevCursors(newState);
                                setEndCursor(prev);
                              }
                            }}
                          />
                        </div>
                      </div>
                    </PageBody>
                  </>
                );
              }}
            </GetCollection>
          </PageWrapper>
        );
      }}
    </GetCMS>
  );
};

const SearchInput = ({
  loading,
  search,
  setSearch,
  searchInput,
  setSearchInput,
}: {
  cms: TinaCMS;
  collectionName: string;
  loading: boolean;
  search: string;
  setSearch: (search: string) => void;
  searchInput: string;
  setSearchInput: (input: string) => void;
}) => {
  const [searchLoaded, setSearchLoaded] = useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSearchLoaded(!loading);
  }, [loading]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (searchInput.trim()) {
        setSearch(searchInput.trim());
        setSearchLoaded(false);
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchInput.trim()) {
      setSearch(searchInput.trim());
      captureEvent(CollectionListPageSearchEvent, {
        searchQuery: searchInput.trim(),
      });
      setSearchLoaded(false);
    }
  };

  return (
    <form
      className='flex flex-1 flex-col gap-2 items-start w-full'
      onSubmit={handleSubmit}
    >
      <div className='h-4'></div>
      <div className='flex items-center w-full md:w-auto gap-3'>
        <div className='flex-1 min-w-[200px] relative'>
          <Search className='absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400 pointer-events-none z-10' />
          <input
            ref={inputRef}
            type='text'
            name='search'
            placeholder='Search...'
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={handleKeyDown}
            className='shadow appearance-none bg-white block pl-10 pr-10 py-2 truncate w-full text-base border border-gray-200 focus:outline-none focus:shadow-outline focus:ring-blue-500 focus:border-blue-500 sm:text-sm rounded placeholder:text-gray-300 text-gray-600 focus:text-gray-900'
            autoComplete='off'
          />
          {search && searchLoaded && (
            <button
              onClick={(e) => {
                e.preventDefault();
                setSearch('');
                setSearchInput('');
              }}
              className='absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors z-10'
            >
              <X className='w-5 h-5' />
            </button>
          )}
        </div>
        <Button
          variant='primary'
          type='submit'
          className='focus:ring-0 focus:shadow-none'
        >
          Search
        </Button>
      </div>
    </form>
  );
};

const Breadcrumb = ({ folder, navigate, collectionName }) => {
  const folderArray = folder.name.split('/');

  return (
    <div className='w-full bg-gray-50/30 flex items-stretch'>
      <button
        onClick={() => {
          const folders = folder.fullyQualifiedName.split('/');
          navigate(
            `/${[
              'collections',
              collectionName,
              ...folders.slice(0, folders.length - 1),
            ].join('/')}`,
            { replace: true }
          );
        }}
        className='px-3 py-2 bg-white hover:bg-gray-50/50 transition ease-out duration-100 border-r border-gray-100 text-blue-500 hover:text-blue-600'
      >
        <ArrowLeft className='w-6 h-full opacity-70' />
      </button>
      <span className='px-3 py-2 text-gray-600 flex flex-wrap items-center justify-start gap-1'>
        <button
          onClick={() => {
            navigate(`/collections/${collectionName}/~`, {
              replace: true,
            });
          }}
          className='shrink-0 bg-transparent p-0 border-0 text-blue-400 hover:text-blue-500 transition-all ease-out duration-100 opacity-70 hover:opacity-100'
        >
          <House className='w-5 h-auto' />
        </button>
        {folderArray.map((node, index) => {
          return (
            <>
              <span className='text-gray-200 shrink-0'>/</span>
              {index < folderArray.length - 1 ? (
                <button
                  className='bg-transparent whitespace-nowrap truncate p-0 border-0 text-blue-500 hover:text-blue-600 transition-all ease-out duration-100 underline underline-offset-2 decoration-1	decoration-blue-200 hover:decoration-blue-400'
                  onClick={() => {
                    const folders = folder.fullyQualifiedName.split('/');
                    navigate(
                      `/${[
                        'collections',
                        collectionName,
                        ...folders.slice(
                          0,
                          folders.length - (folders.length - (index + 2))
                        ),
                      ].join('/')}`,
                      { replace: true }
                    );
                  }}
                >
                  {node}
                </button>
              ) : (
                <span className='whitespace-nowrap truncate'>{node}</span>
              )}
            </>
          );
        })}
      </span>
    </div>
  );
};

interface DeleteModalProps {
  close(): void;
  deleteFunc(): void;
  checkRefsFunc(): Promise<true | false>;
  filename: string;
}

const NoDocumentsPlaceholder = () => {
  return (
    <div className='text-center px-5 py-3 flex flex-col items-center justify-center shadow border border-gray-100 bg-gray-50 border-b border-gray-200 w-full max-w-full rounded-lg'>
      <p className='text-base italic font-medium text-gray-300'>
        No documents found.
      </p>
    </div>
  );
};

const DeleteModal = ({
  close,
  deleteFunc,
  checkRefsFunc,
  filename,
}: DeleteModalProps) => {
  const [hasRefs, setHasRefs] = React.useState<true | false | undefined>();
  useEffect(() => {
    checkRefsFunc()
      .then((result) => {
        setHasRefs(result);
      })
      .catch(() => {
        // error is already handled by checkRefsFunc; on session expiry the
        // auth wall unmounts this modal
      });
  }, [filename, checkRefsFunc]);
  return (
    <Modal>
      <PopupModal>
        <ModalHeader close={close}>Delete {filename}</ModalHeader>
        <ModalBody padded={true}>
          <p>{`Are you sure you want to delete ${filename}?${
            hasRefs ? ' References to this document will also be deleted.' : ''
          }`}</p>
        </ModalBody>
        <ModalActions>
          <Button style={{ flexGrow: 2 }} onClick={close}>
            Cancel
          </Button>
          <Button
            style={{ flexGrow: 3 }}
            variant='danger'
            onClick={async () => {
              try {
                await deleteFunc();
              } catch {
                // error is already handled by deleteFunc; on session expiry
                // the auth wall unmounts this modal
              }
              close();
            }}
          >
            Delete
          </Button>
        </ModalActions>
      </PopupModal>
    </Modal>
  );
};

interface FolderModalProps {
  close(): void;
  createFunc(): Promise<void>;
  loading: boolean;
  folderName: string;
  setFolderName(folderName: string): void;
  validationRegex?: string;
}

const FolderModal = ({
  close,
  createFunc,
  loading,
  folderName,
  setFolderName,
  validationRegex,
}: FolderModalProps) => {
  const [isFolderNameValid, setIsFolderNameValid] = useState(false);
  const [validationMessage, setValidationMessage] = useState<string | null>(
    null
  );
  const [isInteracted, setIsInteracted] = useState(false);

  useEffect(() => {
    validateFolderName(folderName);
  }, [folderName]);

  const validateFolderName = (name: string) => {
    if (!name.trim()) {
      setIsFolderNameValid(false);
      setValidationMessage(null);
      return false;
    }

    // Baseline mirrors the backend allowlist; a project-level folderNameRegex
    // layers on top, so the UI can only ever be stricter than the resolver.
    if (!isValidRelativePath(name)) {
      setIsFolderNameValid(false);
      setValidationMessage(RELATIVE_PATH_ALLOWED_CHARS_MESSAGE);
      return false;
    }

    if (validationRegex) {
      let passesCustomRegex = false;
      try {
        passesCustomRegex = new RegExp(validationRegex).test(name);
      } catch (error) {
        passesCustomRegex = false;
      }
      if (!passesCustomRegex) {
        setIsFolderNameValid(false);
        setValidationMessage(
          'Folder name is not valid, please enter a valid folder name.'
        );
        return false;
      }
    }

    setIsFolderNameValid(true);
    setValidationMessage(null);
    return true;
  };

  return (
    <Modal>
      <PopupModal>
        <ModalHeader close={close}>Create Folder</ModalHeader>
        <ModalBody padded={true}>
          <>
            <BaseTextField
              placeholder='Enter the name of the new folder'
              value={folderName}
              className={`mb-4 ${
                isInteracted && validationMessage ? 'border-red-500' : ''
              }`}
              onChange={(event) => {
                setFolderName(event.target.value);
                setIsInteracted(true);
                validateFolderName(event.target.value);
              }}
            />
            {isInteracted && validationMessage && (
              <p className='text-red-500 text-sm pl-1'>{validationMessage}</p>
            )}
          </>
        </ModalBody>
        <ModalActions>
          <Button style={{ flexGrow: 2 }} onClick={close}>
            Cancel
          </Button>
          <Button
            style={{ flexGrow: 3 }}
            variant='primary'
            disabled={loading || !isFolderNameValid}
            onClick={async () => {
              try {
                await createFunc();
                close();
              } catch (error) {
                // error is already handled by createFunc
              }
            }}
          >
            {loading ? 'Loading settings…' : 'Create'}
          </Button>
        </ModalActions>
      </PopupModal>
    </Modal>
  );
};

interface ModalProps {
  close(): void;
  renameFunc(): Promise<void>;
  loading: boolean;
  filename: string;
  setNewRelativePath(newRelativePath: string): void;
  newRelativePath: string;
}

const RenameModal = ({
  parser,
  close,
  renameFunc,
  loading,
  filename,
  newRelativePath,
  setNewRelativePath,
}: ModalProps & { parser?: (filename: string) => string }) => {
  return (
    <Modal>
      <PopupModal>
        <ModalHeader close={close}>Rename {filename}</ModalHeader>
        <ModalBody padded={true}>
          <>
            <p className='mb-4'>
              Are you sure you want to rename <strong>{filename}</strong>?
            </p>
            <BaseTextField
              placeholder="Enter a new name for the document's file"
              value={newRelativePath}
              onChange={(event) => {
                let value = event.target.value;
                if (parser) {
                  value = parser(value);
                }
                setNewRelativePath(value);
              }}
            />
          </>
        </ModalBody>
        <ModalActions>
          <Button style={{ flexGrow: 2 }} onClick={close}>
            Cancel
          </Button>
          <Button
            style={{ flexGrow: 3 }}
            variant='primary'
            onClick={async () => {
              try {
                await renameFunc();
                close();
              } catch (error) {
                // error is already handled by renameFunc
              }
            }}
            disabled={
              loading || !newRelativePath || newRelativePath === filename
            }
          >
            {loading ? 'Loading settings…' : 'Rename'}
          </Button>
        </ModalActions>
      </PopupModal>
    </Modal>
  );
};
export default CollectionListPage;
