"""A file to drag, as a file manager offers one: a small window at the left edge of the hidden display.

    python3 drop.py <x> <y> <file>...
"""
import signal
import sys
from pathlib import Path

import gi

gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
from gi.repository import Gdk, Gtk  # noqa: E402

x, y, *files = sys.argv[1:]
window = Gtk.Window(type=Gtk.WindowType.POPUP)
window.set_default_size(60, 60)
box = Gtk.EventBox()
box.add(Gtk.Label(label="file"))
box.drag_source_set(Gdk.ModifierType.BUTTON1_MASK, [], Gdk.DragAction.COPY)
box.drag_source_add_uri_targets()
box.connect("drag-data-get", lambda _w, _c, data, _i, _t: data.set_uris([Path(f).resolve().as_uri() for f in files]))
box.connect("drag-end", lambda *_: print("dropped", flush=True))
window.add(box)
window.show_all()
window.move(int(x), int(y))
signal.signal(signal.SIGINT, signal.SIG_DFL)
print("ready", flush=True)
Gtk.main()
