import { cn } from '@tinacms/ui/lib/utils';
import type { LucideProps } from 'lucide-react';
import { forwardRef } from 'react';

/** Reads the batch progress, 0 to 100, from `--upload-done` on itself or on an ancestor. */
const UploadRing = forwardRef<SVGSVGElement, Omit<LucideProps, 'ref'>>(
  function UploadRing(
    {
      className,
      size: _size,
      strokeWidth: _weight,
      absoluteStrokeWidth: _absolute,
      color: _color,
      ...props
    },
    ref
  ) {
    return (
      <svg
        ref={ref}
        viewBox='0 0 16 16'
        fill='none'
        aria-hidden='true'
        {...props}
        className={cn('block size-4 flex-none -rotate-90', className)}
      >
        <circle className='stroke-border' cx='8' cy='8' r='6' strokeWidth='2' />
        <circle
          className='stroke-primary motion-safe:transition-[stroke-dashoffset]'
          cx='8'
          cy='8'
          r='6'
          strokeWidth='2'
          pathLength={100}
          strokeDasharray='100'
          style={{
            strokeDashoffset: 'calc((100 - var(--upload-done, 0)) * 1px)',
          }}
        />
      </svg>
    );
  }
);

export { UploadRing };
