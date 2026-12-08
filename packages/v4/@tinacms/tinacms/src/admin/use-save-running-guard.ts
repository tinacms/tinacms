import { useEffect } from 'react';
import { useSaveOrSaveAllRunning } from '../form/form-store';

// A reload mid-save abandons it, also once the write landed and `afterSave` still runs.
export function useSaveRunningGuard(): void {
  const running = useSaveOrSaveAllRunning();
  useEffect(() => {
    if (!running) return;
    const blockReload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', blockReload);
    return () => window.removeEventListener('beforeunload', blockReload);
  }, [running]);
}
