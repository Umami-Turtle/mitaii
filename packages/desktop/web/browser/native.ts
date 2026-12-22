/**
 * `runtime.connectNative` in the app: the extension's sync talks to "the mitaii app" with the same messages
 * a browser would carry to it, and here they go straight to the native side (src-tauri/src/bridge.rs).
 */
import { event } from './event.ts';
import type { Invoke } from './host.ts';

export function connectNative(invoke: Invoke) {
  const onMessage = event<[unknown]>();
  const onDisconnect = event<[]>();
  let open = true;
  return {
    onMessage,
    onDisconnect,
    postMessage(message: { id: number }) {
      if (!open) throw new Error('Attempt to postMessage on disconnected port');
      void invoke<object>('bridge', { ask: message }).then(
        (answer) => open && onMessage.fire({ ...answer, id: message.id }),
        () => {
          if (open) onDisconnect.fire();
          open = false;
        },
      );
    },
    disconnect: () => void (open = false),
  };
}
