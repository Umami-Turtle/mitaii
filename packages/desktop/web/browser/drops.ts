/**
 * Files dropped from another program. WebKitGTK tells the page of an address list (`text/uri-list`) and
 * gives it neither `Files` nor the files. Here such a drag says `Files`, as every browser's does, so the
 * pages take it; at the drop the native side (src-tauri/src/drops.rs) puts the files into a file field
 * of ours, and the page gets a drop that has them.
 */
export function takeDrops(invoke: (command: string) => Promise<unknown>): { dropped(): void } {
  let own = false; // a drag that began in this page: a link, a picture, selected text
  let field: HTMLInputElement | undefined;

  const foreign = (e: DragEvent) => {
    const types = e.dataTransfer?.types;
    return !own && Boolean(types?.includes('text/uri-list')) && !types!.includes('Files');
  };
  addEventListener('dragstart', () => (own = true), true);
  addEventListener('dragend', () => (own = false), true);
  for (const type of ['dragenter', 'dragover', 'dragleave'] as const)
    addEventListener(type, (e) => foreign(e) && Object.defineProperty(e.dataTransfer, 'types', { value: ['Files'] }), true);

  addEventListener(
    'drop',
    (e) => {
      if (!e.isTrusted || !foreign(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const target = e.composedPath()[0] ?? window;
      const at = { bubbles: true, cancelable: true, composed: true, clientX: e.clientX, clientY: e.clientY };
      field = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
      document.documentElement.append(field); // out of the page it opens nothing
      field.addEventListener('change', (chosen) => {
        const from = chosen.target as HTMLInputElement;
        const data = new DataTransfer();
        for (const file of from.files ?? []) data.items.add(file);
        from.remove();
        target.dispatchEvent(new DragEvent('drop', { ...at, dataTransfer: data }));
      });
      const nothing = () => {
        field?.remove();
        target.dispatchEvent(new DragEvent('dragleave', { ...at, dataTransfer: new DataTransfer() }));
      };
      invoke('take_drop').then((some) => some || nothing(), nothing);
    },
    true,
  );
  return {
    dropped() {
      field?.click();
      field = undefined;
    },
  };
}
