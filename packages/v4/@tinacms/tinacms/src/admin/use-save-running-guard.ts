import { useEffect } from 'react';
import { useFormStore, useSaveRunning } from '../form/form-store';
import { useBranchSaveStore } from './branch-save';

// A reload mid-save abandons it, also once the write landed and `afterSave` still runs.
export function useSaveRunningGuard(): void {
  const saveRunning = useSaveRunning();
  const saveAllRunning = useFormStore(
    (state) => state.saveAll.running !== null
  );
  const branchSaveRunning = useBranchSaveStore(
    (state) => state.record?.state === 'running'
  );
  const running = saveRunning || saveAllRunning || branchSaveRunning;
  useEffect(() => {
    if (!running) return;
    const blockReload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', blockReload);
    return () => window.removeEventListener('beforeunload', blockReload);
  }, [running]);
}
