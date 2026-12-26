import * as React from 'react';
import { useCallback, useState } from 'react';

type ModalProviderProps = {
  children?: React.ReactNode;
};

export const ModalProvider: React.FC<ModalProviderProps> = ({ children }) => {
  const [modalRootContainerRef, setModalRootContainerRef] = useState(
    null as Element | null
  );
  const [focusStack, setFocusStack] = useState<string[]>([]);
  const registerFocusModal = useCallback((id: string) => {
    setFocusStack((stack) => [...stack, id]);
    return () => setFocusStack((stack) => stack.filter((item) => item !== id));
  }, []);

  const setModalRef = useCallback((node) => {
    if (node !== null) {
      setModalRootContainerRef(node);
    }
  }, []);

  return (
    <>
      <div id='modal-root' ref={setModalRef} />
      <ModalContainerContext.Provider
        value={{ portalNode: modalRootContainerRef }}
      >
        <FocusStackContext.Provider value={{ focusStack, registerFocusModal }}>
          {children}
        </FocusStackContext.Provider>
      </ModalContainerContext.Provider>
    </>
  );
};

export interface ModalContext {
  portalNode: Element | null;
}

interface FocusStack {
  focusStack: string[];
  registerFocusModal(id: string): () => void;
}

const ModalContainerContext = React.createContext<ModalContext | null>(null);
const FocusStackContext = React.createContext<FocusStack | null>(null);

export function useFocusStack(): FocusStack {
  const stack = React.useContext(FocusStackContext);
  if (!stack) throw new Error('No Modal Container context provided');
  return stack;
}

export function useModalContainer(): ModalContext {
  const modalContainer = React.useContext(ModalContainerContext);

  if (!modalContainer) {
    throw new Error('No Modal Container context provided');
  }

  return modalContainer;
}
