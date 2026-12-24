import type { AlertLevel, Alerts as AlertsCollection } from '@toolkit/alerts';
import { useSubscribable } from '@toolkit/react-core';
import { ErrorModal } from '@toolkit/react-modals';
import { Button } from '@toolkit/styles';
import { CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import React from 'react';

const parseUrlsInText = (text: string): React.ReactNode => {
  const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/g;
  const parts = text.split(urlRegex);

  return parts.map((part, index) => {
    if (part.match(urlRegex)) {
      const href = part.startsWith('http') ? part : `https://${part}`;
      return (
        <a
          key={index}
          href={href}
          target='_blank'
          rel='noopener noreferrer'
          className='text-blue-600 underline hover:text-blue-800'
        >
          {part}
        </a>
      );
    }
    return part;
  });
};

export interface AlertsProps {
  alerts: AlertsCollection;
}

export function Alerts({ alerts }: AlertsProps) {
  useSubscribable(alerts);
  const stack = React.useRef<HTMLDivElement>(null);
  const newestId = alerts.all
    .filter((alert) => alert.level !== 'error')
    .at(-1)?.id;

  // A full stack scrolls, so bring each new message into view.
  React.useEffect(() => {
    if (stack.current) stack.current.scrollTop = stack.current.scrollHeight;
  }, [newestId]);

  if (!alerts.all.length) {
    return null;
  }

  return (
    <>
      {/* Clicks pass between the messages to whatever is under the stack. */}
      <div
        ref={stack}
        className='pointer-events-none fixed inset-x-0 bottom-6 flex max-h-[calc(50vh+2rem)] flex-col items-center gap-4 overflow-y-auto px-2 py-4 z-[999999]'
      >
        {alerts.all
          .filter((alert) => {
            return alert.level !== 'error';
          })
          .map((alert) => {
            return (
              <Alert key={alert.id} level={alert.level}>
                {alert.level === 'info' && (
                  <Info className='w-5 h-auto text-blue-500' />
                )}
                {alert.level === 'success' && (
                  <CircleCheck className='w-5 h-auto text-green-500' />
                )}
                {alert.level === 'warn' && (
                  <TriangleAlert className='w-5 h-auto text-yellow-500' />
                )}
                <p
                  className='m-0 flex-1 max-w-[680px] max-h-[calc(50vh-2rem)] overflow-y-auto text-left [overflow-wrap:anywhere]'
                  // A long message that stays until closed must scroll by keyboard.
                  tabIndex={alert.timeout === 0 ? 0 : undefined}
                >
                  {parseUrlsInText(alert.message.toString())}
                </p>
                <CloseAlert
                  onClick={() => {
                    alerts.dismiss(alert);
                  }}
                />
              </Alert>
            );
          })}
      </div>
      {alerts.all
        .filter((alert) => {
          return alert.level === 'error';
        })
        .map((alert) => {
          const AlertMessage =
            typeof alert.message === 'string'
              ? () => {
                  return (
                    <p className='text-base mb-3 overflow-y-auto'>
                      {parseUrlsInText(alert.message.toString())}
                    </p>
                  );
                }
              : alert.message;

          const dismiss = () => {
            alerts.dismiss(alert);
          };

          return (
            <ErrorModal
              key={alert.id}
              title={alert.title ?? 'Error'}
              close={dismiss}
              actions={
                <Button className='w-full sm:w-auto' onClick={dismiss}>
                  Close
                </Button>
              }
            >
              <AlertMessage />
            </ErrorModal>
          );
        })}
    </>
  );
}

const Alert: React.FC<{ level: AlertLevel; children: React.ReactNode }> = ({
  level,
  ...props
}) => {
  const colorClasses = {
    info: 'bg-white',
    success: 'bg-white',
    warn: 'bg-white',
    error: 'bg-white',
  };

  const borderClasses = {
    info: 'border-blue-500',
    success: 'border-green-500',
    warn: 'border-amber-500',
    error: 'border-red-500',
  };

  return (
    <div
      className={`rounded-md shadow-lg font-medium pointer-events-auto shrink-0 text-sm transition-all duration-100 ease-out max-w-full text-gray-700 ${colorClasses[level]}`}
      style={{
        animationName: 'fly-in-up, fade-in',
        animationTimingFunction: 'ease-out',
        animationIterationCount: 1,
        animationFillMode: 'both',
        animationDuration: '150ms',
      }}
    >
      <div
        className={`flex items-center gap-2 min-w-[350px] rounded-md border px-4 py-3 ${borderClasses[level]}`}
        {...props}
      />
    </div>
  );
};

const CloseAlert = ({ ...styleProps }) => (
  <button
    className='border-none bg-transparent p-0 outline-none flex items-center'
    {...styleProps}
  >
    <X className='w-5 auto flex-grow-0 flex-shrink-0 text-gray-700' />
  </button>
);
