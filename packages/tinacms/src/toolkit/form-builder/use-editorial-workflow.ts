import { Form } from '@toolkit/forms';
import { useBranchData } from '@toolkit/plugin-branch-switcher';
import * as React from 'react';
import {
  CREATE_DOCUMENT_GQL,
  DELETE_DOCUMENT_GQL,
  UPDATE_DOCUMENT_GQL,
} from '../../admin/api';
import { useCMS } from '../react-core';
import { createWorkflowBranch } from './create-workflow-branch';
import { EDITORIAL_WORKFLOW_STATUS } from './editorial-workflow-constants';
import {
  type EditorialWorkflowErrorCopy,
  TARGET_BRANCH_EXISTS_ERROR,
  checkTargetBranchExists,
  collectionLabelResolver,
  getEditorialWorkflowError,
  getEditorialWorkflowPrTitle,
  messageText,
  plainMessage,
} from './editorial-workflow-utils';

export {
  collectionLabelResolver,
  getEditorialWorkflowError,
  plainMessage,
} from './editorial-workflow-utils';

const pathRelativeToCollection = (
  collectionPath: string,
  fullPath: string
): string => {
  const normalizedCollectionPath = collectionPath.replace(/\\/g, '/');
  const normalizedFullPath = fullPath.replace(/\\/g, '/');
  const collectionPathWithSlash = normalizedCollectionPath.endsWith('/')
    ? normalizedCollectionPath
    : normalizedCollectionPath + '/';
  if (normalizedFullPath.startsWith(collectionPathWithSlash)) {
    return normalizedFullPath.substring(collectionPathWithSlash.length);
  }
  throw new Error(
    `Path ${fullPath} not within collection path ${collectionPath}`
  );
};

const getEditorialWorkflowMutation = (crudType: string): string => {
  if (crudType === 'create') {
    return CREATE_DOCUMENT_GQL;
  }
  if (crudType === 'delete') {
    return DELETE_DOCUMENT_GQL;
  }
  if (crudType !== 'view') {
    return UPDATE_DOCUMENT_GQL;
  }
  return '';
};

export const WORKFLOW_STEPS = [
  { id: 1, name: 'Creating branch', description: 'Setting up workspace' },
  { id: 2, name: 'Updating branch', description: 'Syncing content to branch' },
  { id: 3, name: 'Creating pull request', description: 'Preparing for review' },
];

export const formatTime = (seconds: number): string => {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

export interface ExecuteWorkflowOptions {
  branchName: string;
  baseBranch: string;
  path: string;
  values: Record<string, unknown>;
  crudType: string;
  tinaForm?: Form;
  signal?: AbortSignal;
  // When false, opens a ready-for-review PR. Omitted keeps the server's draft-first default.
  isDraft?: boolean;
  targetBranchExists?: boolean;
  autoRenameBranch?: boolean;
  /**
   * A finished GraphQL operation to run on the new branch. Replaces the document
   * operation otherwise built from `path`, `values` and `crudType`.
   */
  contentOp?: { query: string; variables: Record<string, unknown> };
}

type WorkflowOutcome = {
  success: boolean;
  error?: string;
  /** The branch the change is on, when `success`. */
  branchName?: string;
};

export interface UseEditorialWorkflowResult {
  isExecuting: boolean;
  error?: EditorialWorkflowErrorCopy;
  currentStep: number;
  elapsedTime: number;
  /**
   * Resolves with the outcome; on failure `error` holds the message. A run
   * aborted before its request was sent has none.
   */
  executeWorkflow: (opts: ExecuteWorkflowOptions) => Promise<WorkflowOutcome>;
  /** Reset error/executing state so the form can be retried */
  reset: () => void;
}

export function useEditorialWorkflow(): UseEditorialWorkflowResult {
  const cms = useCMS();
  const tinaApi = cms.api.tina;
  const { setCurrentBranch } = useBranchData();

  const [isExecuting, setIsExecuting] = React.useState(false);
  const [error, setError] = React.useState<
    EditorialWorkflowErrorCopy | undefined
  >(undefined);
  const [currentStep, setCurrentStep] = React.useState(0);
  const [elapsedTime, setElapsedTime] = React.useState(0);

  React.useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (isExecuting && currentStep > 0) {
      interval = setInterval(() => {
        setElapsedTime((prev) => prev + 1);
      }, 1000);
    } else {
      setElapsedTime(0);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isExecuting, currentStep]);

  const reset = () => {
    setError(undefined);
    setIsExecuting(false);
    setCurrentStep(0);
  };

  const executeWorkflow = async ({
    branchName,
    baseBranch,
    path,
    values,
    crudType,
    tinaForm,
    signal,
    isDraft,
    targetBranchExists: precomputedTargetBranchExists,
    autoRenameBranch = false,
    contentOp,
  }: ExecuteWorkflowOptions): Promise<WorkflowOutcome> => {
    let requestSent = false;
    try {
      if (signal?.aborted) return { success: false };

      const targetBranchExists =
        precomputedTargetBranchExists ??
        (await checkTargetBranchExists(
          tinaApi,
          branchName,
          'executeEditorialWorkflow',
          signal
        ));

      if (signal?.aborted) return { success: false };

      if (targetBranchExists && !autoRenameBranch) {
        setError({ messageParts: plainMessage(TARGET_BRANCH_EXISTS_ERROR) });
        setIsExecuting(false);
        setCurrentStep(0);
        return { success: false, error: TARGET_BRANCH_EXISTS_ERROR };
      }

      setIsExecuting(true);
      setCurrentStep(1);

      const buildDocumentOp = async () => {
        const collection = tinaApi.schema.getCollectionByFullPath(path);

        let submittedValues = values;
        if (collection?.ui?.beforeSubmit) {
          const valOverride = await collection.ui.beforeSubmit({
            cms,
            values,
            form: tinaForm,
          });
          if (valOverride) {
            submittedValues = valOverride;
          }
        }

        return {
          query: getEditorialWorkflowMutation(crudType),
          variables: {
            collection: collection.name,
            params: tinaApi.schema.transformPayload(
              collection.name,
              submittedValues
            ),
            relativePath: pathRelativeToCollection(collection.path, path),
          },
        };
      };
      const documentOp = contentOp ? undefined : await buildDocumentOp();

      const create = (resolvedBranchName: string) => {
        requestSent = true;
        return tinaApi.executeEditorialWorkflow({
          branchName: resolvedBranchName,
          baseBranch,
          prTitle: getEditorialWorkflowPrTitle(resolvedBranchName),
          isDraft,
          graphQLContentOp: contentOp ?? documentOp,
          onStatusUpdate: (status) => {
            switch (status.status) {
              case EDITORIAL_WORKFLOW_STATUS.SETTING_UP:
              case EDITORIAL_WORKFLOW_STATUS.CREATING_BRANCH:
                setCurrentStep(1);
                break;
              case EDITORIAL_WORKFLOW_STATUS.INDEXING:
                setCurrentStep(2);
                break;
              case EDITORIAL_WORKFLOW_STATUS.CONTENT_GENERATION:
              case EDITORIAL_WORKFLOW_STATUS.CREATING_PR:
                setCurrentStep(3);
                break;
              case EDITORIAL_WORKFLOW_STATUS.COMPLETE:
                setCurrentStep(4);
                break;
            }
          },
        });
      };

      const result = autoRenameBranch
        ? await createWorkflowBranch({
            branchName,
            targetBranchExists,
            listBranchNames: async () => {
              const branches = await tinaApi.listBranches({
                includeIndexStatus: false,
                signal,
              });
              return branches
                .map((branch: { name?: string }) => branch.name)
                .filter((name): name is string => typeof name === 'string');
            },
            create: (name) => {
              setCurrentStep(1);
              return create(name);
            },
            signal,
          })
        : await create(branchName);

      if (!result.branchName) {
        throw new Error('Branch creation failed.');
      }

      setCurrentBranch(result.branchName);

      if (result.warning) {
        cms.alerts.warn(
          `${result.warning} Please reconnect GitHub authoring here: ${tinaApi.gitSettingsLink}`,
          0
        );
      }

      cms.alerts.success(
        `Branch ${result.branchName} created successfully - Pull Request at ${result.pullRequestUrl}`,
        0
      );

      if (crudType === 'create' && documentOp) {
        const { collection, relativePath } = documentOp.variables;
        const folderPath = relativePath.includes('/')
          ? relativePath.substring(0, relativePath.lastIndexOf('/'))
          : '';
        window.location.hash = `#/collections/${collection}${
          folderPath ? `/${folderPath}` : ''
        }`;
      }

      return { success: true, branchName: result.branchName };
    } catch (e: unknown) {
      if (signal?.aborted && !requestSent) return { success: false };
      console.error(e);
      const copy = getEditorialWorkflowError(
        e,
        collectionLabelResolver(cms.api.tina.schema)
      );

      setError(copy);
      setIsExecuting(false);
      setCurrentStep(0);

      return { success: false, error: messageText(copy.messageParts) };
    }
  };

  return {
    isExecuting,
    error,
    currentStep,
    elapsedTime,
    executeWorkflow,
    reset,
  };
}
