import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

/** The light / dark / match-my-device toggle (TASK-034 AC2). */

vi.mock('server-only', () => ({}));
const setTheme = vi.hoisted(() => vi.fn(async (_data: FormData) => {}));
vi.mock('@/components/layout/theme-actions', () => ({ setTheme }));

const { ThemeToggle } = await import('@/components/layout/theme-toggle');

function group() {
  return screen.getByRole('group', { name: 'Theme' });
}

describe('ThemeToggle', () => {
  it('offers Light, Dark and Match my device, pressing only the current one', () => {
    render(<ThemeToggle current="dark" id="t" />);
    const buttons = within(group()).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Light',
      'Dark',
      'Match my device',
    ]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
    ]);
  });

  it('presses "Match my device" when the theme is system', () => {
    render(<ThemeToggle current="system" id="t" />);
    expect(screen.getByRole('button', { name: 'Match my device' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows icons with tooltips in the sidebar, and text beside them in the drawer', () => {
    const { unmount } = render(<ThemeToggle current="light" id="t" />);
    const light = screen.getByRole('button', { name: 'Light' });
    expect(light).toHaveAttribute('title', 'Light');
    expect(light).toHaveClass('size-10'); // 40px target
    expect(light).toHaveTextContent('');
    unmount();

    render(<ThemeToggle current="light" id="t" withLabels />);
    const device = screen.getByRole('button', { name: 'Match my device' });
    expect(device).toHaveTextContent('Device'); // visible text is part of the name (WCAG 2.5.3)
    expect(device).toHaveClass('h-10');
  });

  it('submits each choice as theme=<value> to the Server Action', async () => {
    render(<ThemeToggle current="light" id="t" />);
    for (const [name, value] of [
      ['Light', 'light'],
      ['Dark', 'dark'],
      ['Match my device', 'system'],
    ]) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('type', 'submit');
      expect(button).toHaveAttribute('name', 'theme');
      expect(button).toHaveAttribute('value', value);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    await waitFor(() => expect(setTheme).toHaveBeenCalledTimes(1));
    const data = setTheme.mock.calls[0]?.[0];
    expect(data?.get('theme')).toBe('dark');
  });

  it('while one choice saves: the others are disabled, it stays focused and ignores clicks', async () => {
    setTheme.mockClear();
    setTheme.mockImplementationOnce(() => new Promise<void>(() => {})); // never settles
    render(<ThemeToggle current="light" id="t" />);
    const dark = screen.getByRole('button', { name: 'Dark' });
    dark.focus();
    fireEvent.click(dark);
    await waitFor(() => expect(dark).toHaveAttribute('aria-busy', 'true'));

    expect(screen.getByRole('button', { name: 'Light' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Match my device' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Light' })).not.toHaveAttribute('aria-busy');
    // Disabling the focused button would drop keyboard focus to the page (code review).
    expect(dark).toBeEnabled();
    expect(dark).toHaveAttribute('aria-disabled', 'true');
    expect(dark).toHaveFocus();

    fireEvent.click(dark);
    expect(setTheme).toHaveBeenCalledTimes(1);
  });

  it('gives the sidebar and drawer copies their own label ids', () => {
    render(
      <>
        <ThemeToggle current="light" id="theme-sidebar" />
        <ThemeToggle current="light" id="theme-drawer" withLabels />
      </>,
    );
    expect(screen.getAllByRole('group', { name: 'Theme' })).toHaveLength(2);
  });
});
