'use client';

import React from 'react';

import { cn } from '@tinacms/ui/lib/utils';
import { PlateElement, withRef } from '@udecode/plate/react';

export const ParagraphElement = withRef<typeof PlateElement>(
  ({ children, className, ...props }, ref) => {
    return (
      <PlateElement
        ref={ref}
        className={cn(
          className,
          'm-0 mb-3 text-base leading-6 last:mb-0 [li_&]:mb-0',
          // Slate keeps an empty text on each side of a picture. The caret goes
          // into them, so they sit out of flow and the picture's line keeps its own height.
          '[&>[data-slate-node=text]:has([data-slate-zero-width]):has(+[data-slot=picture-node])]:absolute [&>[data-slate-node=text]:has([data-slate-zero-width]):has(+[data-slot=picture-node])]:w-0 [&>[data-slate-node=text]:has([data-slate-zero-width]):has(+[data-slot=picture-node])]:leading-6',
          '[&>[data-slot=picture-node]+[data-slate-node=text]:has([data-slate-zero-width])]:absolute [&>[data-slot=picture-node]+[data-slate-node=text]:has([data-slate-zero-width])]:w-0 [&>[data-slot=picture-node]+[data-slate-node=text]:has([data-slate-zero-width])]:leading-6'
        )}
        {...props}
      >
        {children}
      </PlateElement>
    );
  }
);
