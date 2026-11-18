import { Alert, Platform } from 'react-native';

import { confirmAction, confirmDestructive, registerConfirmHost } from '@/lib/confirm';

const OPTIONS = { title: 'Title', message: 'Message', confirmLabel: 'Go' };

type Button = { text: string; style: string; onPress?: () => void };

describe.each([
  ['confirmDestructive', confirmDestructive, 'destructive'],
  ['confirmAction', confirmAction, 'default'],
] as const)('%s', (_name, confirm, style) => {
  const originalOS = Platform.OS;
  // jest.restoreAllMocks does not undo Object.defineProperty, so put window.confirm back by hand.
  const originalConfirm = Object.getOwnPropertyDescriptor(window, 'confirm');
  afterEach(() => {
    Platform.OS = originalOS;
    jest.restoreAllMocks();
    if (originalConfirm) Object.defineProperty(window, 'confirm', originalConfirm);
    else delete (window as { confirm?: unknown }).confirm;
  });

  it('starts each test with the original window.confirm', () => {
    expect(Object.getOwnPropertyDescriptor(window, 'confirm')).toEqual(originalConfirm);
  });

  it(`shows Cancel and a ${style} confirm button on native, and runs onConfirm only from it`, () => {
    Platform.OS = 'ios';
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const onConfirm = jest.fn();

    confirm(OPTIONS, onConfirm);

    const buttons = alert.mock.calls[0][2] as Button[];
    expect(alert.mock.calls[0].slice(0, 2)).toEqual(['Title', 'Message']);
    expect(buttons.map((b) => [b.text, b.style])).toEqual([
      ['Cancel', 'cancel'],
      ['Go', style],
    ]);
    expect(onConfirm).not.toHaveBeenCalled();
    buttons[1].onPress?.();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('hands the request to the in-app dialog on web when one is mounted', () => {
    Platform.OS = 'web';
    const browserConfirm = jest.fn();
    Object.defineProperty(window, 'confirm', { value: browserConfirm, configurable: true });
    const host = jest.fn();
    const unregister = registerConfirmHost(host);
    const onConfirm = jest.fn();

    confirm(OPTIONS, onConfirm);
    unregister();

    expect(browserConfirm).not.toHaveBeenCalled();
    expect(host).toHaveBeenCalledWith({ ...OPTIONS, style, onConfirm });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('keeps the newer dialog when an older one unregisters', () => {
    Platform.OS = 'web';
    const first = jest.fn();
    const second = jest.fn();
    const unregisterFirst = registerConfirmHost(first);
    const unregisterSecond = registerConfirmHost(second);
    unregisterFirst();

    confirm(OPTIONS, jest.fn());
    unregisterSecond();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("falls back to the browser's confirm on web when no dialog is mounted", () => {
    Platform.OS = 'web';
    const browserConfirm = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    Object.defineProperty(window, 'confirm', { value: browserConfirm, configurable: true });
    const onConfirm = jest.fn();

    confirm(OPTIONS, onConfirm);
    expect(onConfirm).not.toHaveBeenCalled();
    confirm(OPTIONS, onConfirm);

    expect(browserConfirm).toHaveBeenCalledWith('Title\n\nMessage');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
