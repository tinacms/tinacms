import { render } from '@testing-library/react';
import React from 'react';
import { Alerts } from './alerts';
import { Alert } from '../alerts';
import { describe, it, vi } from 'vitest';

vi.mock('@toolkit/react-modals', () => ({
  ErrorModal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('Alerts', () => {
  it('subscribes to the `alerts`', () => {
    const alerts = createMockAlerts();

    render(<Alerts alerts={alerts} />);

    expect(alerts.subscribe).toHaveBeenCalled();
  });
  describe("when there's no alerts", () => {
    it('renders nothing', () => {
      const alerts = createMockAlerts();

      const { container } = render(<Alerts alerts={alerts} />);

      expect(container.children).toHaveLength(0);
    });
  });
  describe('when there are alerts', () => {
    it('renders one alert', () => {
      const alert: Alert = {
        id: '',
        level: 'success',
        message: 'Hello World',
        timeout: 1000,
      };
      const alerts = createMockAlerts([alert]);

      const output = render(<Alerts alerts={alerts} />);

      const alertMessage = alert.message;
      if (typeof alertMessage === 'string') {
        output.getByText(alertMessage);
      }
    });
    it.each([
      [0, '0'],
      [4000, null],
    ])('bounds and scrolls the message (timeout %s)', (timeout, tabIndex) => {
      const alerts = createMockAlerts([
        { id: '1', level: 'warn', message: 'Long', timeout },
      ]);

      const message = render(<Alerts alerts={alerts} />).getByText('Long');

      expect(message.className).toContain(
        'max-h-[calc(50vh-2rem)] overflow-y-auto'
      );
      expect(message.getAttribute('tabindex')).toBe(tabIndex);
    });
    it('keeps a stack of messages in the window, showing the newest', () => {
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(
        900
      );
      const long = (id: string): Alert => ({
        id,
        level: 'warn',
        message: `Long ${id}`,
        timeout: 0,
      });
      const list = [long('1')];
      const alerts = createMockAlerts(list);
      const output = render(<Alerts alerts={alerts} />);
      const box = output.getByText('Long 1').parentElement!.parentElement!;
      const stack = box.parentElement!;

      expect(stack.className).toContain(
        'max-h-[calc(50vh+2rem)] flex-col items-center gap-4 overflow-y-auto'
      );
      expect(stack.className).toContain('pointer-events-none');
      expect(box.className).toContain('pointer-events-auto shrink-0');

      stack.scrollTop = 0;
      list.push(long('2'));
      output.rerender(<Alerts alerts={alerts} />);

      expect(stack.scrollTop).toBe(900);

      stack.scrollTop = 0;
      list.pop();
      output.rerender(<Alerts alerts={alerts} />);

      expect(stack.scrollTop).toBe(0);
      vi.restoreAllMocks();
    });
    it('hides the messages while an error is open, then brings them back', () => {
      const list: Alert[] = [
        { id: '1', level: 'warn', message: 'Not shown', timeout: 0 },
      ];
      const alerts = createMockAlerts(list);
      const output = render(<Alerts alerts={alerts} />);
      const stack =
        output.getByText('Not shown').parentElement!.parentElement!
          .parentElement!;

      list.push({ id: '2', level: 'error', message: 'Refused', timeout: 0 });
      output.rerender(<Alerts alerts={alerts} />);

      output.getByText('Refused');
      expect(stack.classList).toContain('invisible');

      list.pop();
      output.rerender(<Alerts alerts={alerts} />);

      expect(stack.classList).not.toContain('invisible');
    });
    it('lets an alert be narrower than 350px in a narrower window', () => {
      const alerts = createMockAlerts([
        { id: '1', level: 'success', message: 'Saved', timeout: 0 },
      ]);

      const box = render(<Alerts alerts={alerts} />).getByText('Saved')
        .parentElement!;

      expect(box.className).toContain('min-w-[min(350px,calc(100vw-1rem))]');
    });
    describe('clicking an alert', () => {
      it('calls dismiss on the collection', () => {
        const alert: Alert = {
          id: '',
          level: 'success',
          message: 'Hello World',
          timeout: 1000,
        };
        const alerts = createMockAlerts([alert]);
        const output = render(<Alerts alerts={alerts} />);

        output.getByRole('button').click();

        expect(alerts.dismiss).toHaveBeenCalledWith(alert);
      });
    });
  });
});

function createMockAlerts(alerts: Alert[] = []): any {
  return {
    get all() {
      return alerts;
    },
    subscribe: vi.fn(),
    dismiss: vi.fn(),
  };
}
