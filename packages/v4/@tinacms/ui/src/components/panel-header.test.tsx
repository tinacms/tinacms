import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { DropdownMenuItem } from '@tinacms/ui/components/dropdown-menu';
import { PanelHeader } from '@tinacms/ui/components/panel-header';

const trail = [
  { label: 'Collections', onClick: () => {} },
  { label: 'Posts', onClick: () => {} },
];

describe('PanelHeader tools', () => {
  it('groups the toggles before Maximise, ⋯ and close in Tab order', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <PanelHeader
        heading='Hello'
        toolsLabel='Document tools'
        tools={[
          { label: 'History', icon: 'history', pressed: true, onPress },
          { label: 'References', icon: 'link', pressed: false, onPress },
        ]}
        onMaximise={() => {}}
        menu={<DropdownMenuItem>Rename</DropdownMenuItem>}
        menuLabel='Form actions'
        closeLabel='Close'
      />
    );
    const group = within(screen.getByRole('group', { name: 'Document tools' }));
    expect(group.getByRole('button', { name: 'History' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await user.click(group.getByRole('button', { name: 'References' }));
    expect(onPress).toHaveBeenCalledOnce();
    expect(
      screen.getByRole('button', { name: 'Maximise' })
    ).not.toHaveAttribute('aria-pressed');
    group.getByRole('button', { name: 'History' }).focus();
    for (const name of ['References', 'Maximise', 'Form actions', 'Close']) {
      await user.tab();
      expect(screen.getByRole('button', { name })).toHaveFocus();
    }
  });
});

describe('PanelHeader with a trail', () => {
  it('is the 64px head: a Location trail over the heading, no back button', () => {
    render(
      <PanelHeader
        heading='Hello world'
        trail={trail}
        backLabel='Return'
        menu={<DropdownMenuItem>Rename</DropdownMenuItem>}
        menuLabel='Form actions'
      />
    );
    const head = document.querySelector('[data-slot=panel-header]');
    expect(head).toHaveClass('h-16');
    expect(head).not.toHaveClass('h-11');
    const nav = screen.getByRole('navigation', { name: 'Location' });
    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Hello world',
    });
    expect(
      nav.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(heading).toHaveClass('truncate');
    expect(screen.queryByRole('button', { name: 'Return' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Form actions' })
    ).toBeInTheDocument();
    expect(nav.querySelector('[aria-current]')).toBeNull();
  });

  it('goes to a step when pressed, and folds five steps', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const five = ['A', 'B', 'C', 'D', 'E'].map((label) => ({
      label,
      onClick: () => onClick(label),
    }));
    render(<PanelHeader heading='Title' trail={five} />);
    const nav = screen.getByRole('navigation', { name: 'Location' });
    await user.click(within(nav).getByRole('button', { name: 'E' }));
    expect(onClick).toHaveBeenCalledWith('E');
    expect(
      within(nav).getByRole('button', { name: 'Show 2 more levels' })
    ).toBeInTheDocument();
    expect(within(nav).queryByRole('button', { name: 'B' })).toBeNull();
  });

  it('keeps the 44px bar and no Location trail without one', () => {
    render(<PanelHeader heading='Media' closeLabel='Close' />);
    expect(document.querySelector('[data-slot=panel-header]')).toHaveClass(
      'h-11'
    );
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
