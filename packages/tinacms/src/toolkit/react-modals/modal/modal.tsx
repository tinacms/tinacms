import * as Dialog from '@radix-ui/react-dialog';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useFocusStack, useModalContainer } from '../modal-provider';
import { ModalOverlay } from './modal-overlay';

export type ModalProps = React.DetailedHTMLProps<
  React.HTMLAttributes<HTMLDivElement>,
  HTMLDivElement
> & { focusTrapLabel?: string };

export const Modal = ({ focusTrapLabel, ...props }: ModalProps) => {
  const { portalNode } = useModalContainer();
  const { focusStack, registerFocusModal } = useFocusStack();
  const id = React.useId();
  // Keep covered dialog contents mounted while their host is detached.
  const contentHost = React.useMemo(
    () => portalNode?.ownerDocument.createElement('div'),
    [portalNode]
  );

  React.useEffect(() => {
    if (focusTrapLabel && portalNode) return registerFocusModal(id);
  }, [focusTrapLabel, id, portalNode, registerFocusModal]);

  if (!portalNode) return null;

  if (focusTrapLabel) {
    return (
      <>
        {contentHost && createPortal(<div {...props} />, contentHost)}
        {focusStack.at(-1) === id && (
          <Dialog.Root open>
            <Dialog.Portal container={portalNode}>
              <div>
                <ModalOverlay>
                  <Dialog.Content
                    aria-label={focusTrapLabel}
                    aria-labelledby={undefined}
                    aria-describedby={undefined}
                    onOpenAutoFocus={(event) => {
                      const button = (
                        event.target as HTMLElement
                      ).querySelector<HTMLButtonElement>(
                        'button:not(:disabled)'
                      );
                      if (button) {
                        event.preventDefault();
                        button.focus();
                      }
                    }}
                    onEscapeKeyDown={(event) => event.preventDefault()}
                    onPointerDownOutside={(event) => event.preventDefault()}
                    ref={(node) => {
                      if (
                        node &&
                        contentHost &&
                        contentHost.parentNode !== node
                      ) {
                        node.appendChild(contentHost);
                      }
                    }}
                    onClickCapture={(event) => {
                      if (
                        event.detail > 1 &&
                        (event.target as Element).closest('button')
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                      }
                    }}
                  ></Dialog.Content>
                </ModalOverlay>
              </div>
            </Dialog.Portal>
          </Dialog.Root>
        )}
      </>
    );
  }

  return createPortal(
    <ModalOverlay>
      <div {...props} />
    </ModalOverlay>,
    portalNode
  );
};
