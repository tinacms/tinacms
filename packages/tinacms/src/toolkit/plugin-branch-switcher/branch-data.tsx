import * as React from 'react';
import { BranchChangeEvent } from './types';
import { useEvent } from '@toolkit/react-core';

export interface BranchContextData {
  currentBranch: string;
  setCurrentBranch: (string) => void;
  /** Unset once the project settings have loaded, or with none to load. */
  projectSettings?: 'loading' | 'failed';
}

const BranchContext = React.createContext<BranchContextData>({
  currentBranch: null,
  setCurrentBranch: (branch) => {
    console.warn('BranchContext not initialized');
  },
});

export const BranchDataProvider = ({
  currentBranch,
  setCurrentBranch,
  projectSettings = undefined,
  children,
}: React.PropsWithChildren<BranchContextData>) => {
  return (
    <BranchContext.Provider
      value={{
        currentBranch,
        setCurrentBranch,
        projectSettings,
      }}
    >
      {children}
    </BranchContext.Provider>
  );
};

export const useBranchData: () => BranchContextData = () => {
  const branchData = React.useContext(BranchContext);
  const { dispatch } = useEvent<BranchChangeEvent>('branch:change');
  React.useEffect(() => {
    dispatch({ branchName: branchData.currentBranch });
  }, [branchData.currentBranch]);
  return branchData;
};
