"""A desktop portal for the tests, on a session bus of their own: answers as xdg-desktop-portal does,
without asking anybody. Commands come on standard input, one a line: `press <id>`, `refuse`, `allow`.

    python3 portal.py [--picture <png file>]
"""
import shutil
import sys
import tempfile

import dbus
import dbus.mainloop.glib
import dbus.service
from gi.repository import GLib

NAME = "org.freedesktop.portal.Desktop"
PATH = "/org/freedesktop/portal/desktop"
SHORTCUTS = "org.freedesktop.portal.GlobalShortcuts"
SCREENSHOT = "org.freedesktop.portal.Screenshot"

dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
name = dbus.service.BusName(NAME, bus)
picture = sys.argv[sys.argv.index("--picture") + 1] if "--picture" in sys.argv else None
VERSIONED = (SHORTCUTS, SCREENSHOT) if picture else (SHORTCUTS,)
refuse = False


class Request(dbus.service.Object):
    @dbus.service.signal("org.freedesktop.portal.Request", signature="ua{sv}")
    def Response(self, code, results):
        pass


class Session(dbus.service.Object):
    @dbus.service.method("org.freedesktop.portal.Session")
    def Close(self):
        print("closed", flush=True)
        self.remove_from_connection()
        portal.session = None


class Portal(dbus.service.Object):
    session = None

    def answer(self, sender, options, results):
        path = f"{PATH}/request/{sender[1:].replace('.', '_')}/{options['handle_token']}"
        request = Request(bus, path)
        request.Response(1 if refuse else 0, dbus.Dictionary({} if refuse else results, signature="sv"))
        GLib.timeout_add(500, lambda: request.remove_from_connection())
        return dbus.ObjectPath(path)

    @dbus.service.method("org.freedesktop.DBus.Properties", in_signature="ss", out_signature="v")
    def Get(self, interface, prop):
        if interface in VERSIONED and prop == "version":
            return dbus.UInt32(1)
        raise dbus.DBusException("no such property", name="org.freedesktop.DBus.Error.UnknownProperty")

    @dbus.service.method("org.freedesktop.DBus.Properties", in_signature="s", out_signature="a{sv}")
    def GetAll(self, interface):
        return dbus.Dictionary({"version": dbus.UInt32(1)} if interface in VERSIONED else {}, signature="sv")

    @dbus.service.method(SHORTCUTS, in_signature="a{sv}", out_signature="o", sender_keyword="sender")
    def CreateSession(self, options, sender=None):
        path = f"{PATH}/session/{sender[1:].replace('.', '_')}/{options['session_handle_token']}"
        if self.session is not None:
            self.session.remove_from_connection()
        self.session = Session(bus, path)
        self.at = path
        return self.answer(sender, options, {"session_handle": path})

    @dbus.service.method(SHORTCUTS, in_signature="oa(sa{sv})sa{sv}", out_signature="o", sender_keyword="sender")
    def BindShortcuts(self, session, shortcuts, parent, options, sender=None):
        made = dbus.Array([(i, dbus.Dictionary({"description": o["description"], "trigger_description": o["preferred_trigger"].replace("LOGO", "Super")}, signature="sv")) for i, o in shortcuts], signature="(sa{sv})")
        print("bound", [str(i) for i, _ in shortcuts], flush=True)
        return self.answer(sender, options, {"shortcuts": made})

    @dbus.service.signal(SHORTCUTS, signature="osta{sv}")
    def Activated(self, session, shortcut, timestamp, options):
        pass

    @dbus.service.method(SCREENSHOT, in_signature="sa{sv}", out_signature="o", sender_keyword="sender")
    def Screenshot(self, parent, options, sender=None):
        if refuse:
            return self.answer(sender, options, {})
        # A file of its own for each request, as the real one makes.
        copy = tempfile.NamedTemporaryFile(prefix="mitaii-picture-", suffix=".png", delete=False).name
        shutil.copyfile(picture, copy)
        print("picture", copy, flush=True)
        return self.answer(sender, options, {"uri": "file://" + copy})


portal = Portal(bus, PATH)


def command(source, _):
    global refuse
    line = source.readline()
    if not line:
        loop.quit()
        return False
    word, *rest = line.split()
    if word == "press":
        portal.Activated(dbus.ObjectPath(portal.at), rest[0], dbus.UInt64(0), dbus.Dictionary({}, signature="sv"))
    refuse = word == "refuse" or (refuse and word != "allow")
    return True


GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, command)
loop = GLib.MainLoop()
print("ready", flush=True)
loop.run()
