import { UploadBar as UploadBarCard } from '@tinacms/ui/components/save-progress';
import { cn } from '@tinacms/ui/lib/utils';
import type { ReactNode } from 'react';
import type { UploadBar } from '../editor/uploads/upload-view';
import { useUploadList } from '../editor/uploads/use-uploads';
import { focusAfterClose } from './branch-save-card';
import { useFormBarUnder } from './use-form-bar-under';

// The stack's width and its right inset.
const STACK_REACH_PX = 376;

/** The corner above the Status bar where the Save progress card and the Uploads bar stack. */
export function CornerStack({ children }: { children: ReactNode }) {
  const overFormBar = useFormBarUnder(STACK_REACH_PX);
  return (
    <div
      data-slot='corner-stack'
      className={cn(
        'fixed right-4 z-40 flex w-90 max-w-[calc(100vw-2rem)] flex-col gap-2',
        overFormBar ? 'bottom-23' : 'bottom-11'
      )}
    >
      {children}
    </div>
  );
}

/** The Uploads bar for a batch that runs or has failed while Media is closed. */
export function ShellUploadBar({ bar }: { bar: UploadBar }) {
  const uploads = useUploadList();
  return (
    <UploadBarCard
      placement='stack'
      failed={bar.tone === 'fail'}
      words={bar.words}
      detail={bar.detail}
      percent={bar.percent}
      onDismiss={
        bar.tone === 'fail'
          ? () => {
              uploads.markSeen();
              focusAfterClose();
            }
          : undefined
      }
    />
  );
}
