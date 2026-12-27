import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Modal } from '../components/Modal';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom lacks dialog methods. Match native close events arriving asynchronously.
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      queueMicrotask(() => this.dispatchEvent(new Event('close')));
    },
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  vi.unstubAllGlobals();
});

it('keeps a newly mounted modal open through StrictMode and reports its actual dismissal once', async () => {
  const onClose = vi.fn();
  await act(async () => {
    root.render(
      <StrictMode>
        <Modal open onClose={onClose} label="Komentarze">
          <button type="button">Zamknij</button>
        </Modal>
      </StrictMode>
    );
  });

  const dialog = container.querySelector('dialog');
  expect(dialog?.open).toBe(true);
  expect(onClose).not.toHaveBeenCalled();

  await act(async () => dialog?.close());
  expect(dialog?.open).toBe(false);
  expect(onClose).toHaveBeenCalledTimes(1);
});
