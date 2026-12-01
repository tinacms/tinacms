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
          // Slate keeps an empty text on each side of a picture. Shown, each
          // one takes a line of its own beside the block-shaped card.
          '[&>[data-slate-node=text]:has([data-slate-zero-width]):has(+[data-slot=picture-node])]:hidden',
          '[&>[data-slot=picture-node]+[data-slate-node=text]:has([data-slate-zero-width])]:hidden'
        )}
        {...props}
      >
        {children}
      </PlateElement>
    );
  }
);
