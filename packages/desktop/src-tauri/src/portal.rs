//! The desktop portals: the way a program on Wayland (and in a sandbox) asks for a global key or a
//! picture of the screen, with the system asking the learner where it wants to. Plain D-Bus; the tests
//! put a portal of their own on a bus of their own (packages/desktop/test/portal.py).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};

use zbus::blocking::{Connection, Proxy};
use zbus::zvariant::{ObjectPath, OwnedObjectPath, OwnedValue, Value};

const SERVICE: &str = "org.freedesktop.portal.Desktop";
const PATH: &str = "/org/freedesktop/portal/desktop";
const SHORTCUTS: &str = "org.freedesktop.portal.GlobalShortcuts";
const SCREENSHOT: &str = "org.freedesktop.portal.Screenshot";

type Options<'a> = HashMap<&'a str, Value<'a>>;
type Results = HashMap<String, OwnedValue>;

#[derive(Debug, PartialEq)]
pub enum Refused {
    /// This desktop has no such portal.
    Missing,
    /// The learner said no.
    Cancelled,
    Failed(String),
}

impl From<zbus::Error> for Refused {
    fn from(error: zbus::Error) -> Self {
        use zbus::fdo::Error as F;
        match &error {
            zbus::Error::MethodError(name, ..) if ["ServiceUnknown", "UnknownMethod", "UnknownInterface", "UnknownObject", "NameHasNoOwner"].iter().any(|n| name.ends_with(n)) => Self::Missing,
            zbus::Error::FDO(e) if matches!(**e, F::ServiceUnknown(_) | F::UnknownMethod(_) | F::UnknownInterface(_) | F::UnknownObject(_) | F::NameHasNoOwner(_)) => Self::Missing,
            _ => Self::Failed(error.to_string()),
        }
    }
}

#[derive(Clone)]
pub struct Portal {
    bus: Connection,
}

/// A key the desktop calls the app for.
pub struct Shortcut {
    pub id: &'static str,
    /// What it does, for the desktop's own list of shortcuts.
    pub text: String,
    /// The key asked for; the desktop or the learner may give another.
    pub key: &'static str,
}

/// How the desktop says a shortcut is pressed, by its id. Empty where it does not say.
pub type Keys = Vec<(String, String)>;

impl Portal {
    pub fn new(app_id: &str) -> Result<Self, Refused> {
        let bus = Connection::session().map_err(|_| Refused::Missing)?;
        // Tells the portal which app this is; older portals do not have it and guess.
        if let Ok(registry) = Proxy::new(&bus, SERVICE, PATH, "org.freedesktop.host.portal.Registry") {
            let _ = registry.call_method("Register", &(app_id, Options::new()));
        }
        Ok(Self { bus })
    }

    fn proxy(&self, interface: &'static str) -> Result<Proxy<'static>, Refused> {
        Ok(Proxy::new(&self.bus, SERVICE, PATH, interface)?)
    }

    /// Whether the desktop answers for this portal.
    pub fn has_shortcuts(&self) -> bool {
        self.proxy(SHORTCUTS).and_then(|p| Ok(p.get_property::<u32>("version")?)).is_ok()
    }

    /// Whether the desktop gives pictures of the screen.
    pub fn has_pictures(&self) -> bool {
        self.proxy(SCREENSHOT).and_then(|p| Ok(p.get_property::<u32>("version")?)).is_ok()
    }

    /// One request, as the portals have them: the call names a request object, and the answer comes as
    /// a signal of that object. Waits as long as the learner takes.
    fn request(&self, call: impl FnOnce(&str) -> Result<OwnedObjectPath, Refused>) -> Result<Results, Refused> {
        static NEXT: AtomicU32 = AtomicU32::new(1);
        let token = format!("mitaii{}_{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
        let me = self.bus.unique_name().map(|n| n.trim_start_matches(':').replace('.', "_")).unwrap_or_default();
        let path = format!("{PATH}/request/{me}/{token}");
        // Listens before it asks: the answer may come at once.
        let request = Proxy::new(&self.bus, SERVICE, path.as_str(), "org.freedesktop.portal.Request")?;
        let mut answers = request.receive_signal("Response")?;
        let given = call(&token)?;
        if given.as_str() != path {
            return Err(Refused::Failed("the portal answers elsewhere".into()));
        }
        let answer = answers.next().ok_or_else(|| Refused::Failed("the portal went away".into()))?;
        let (code, results): (u32, Results) = answer.body().deserialize().map_err(|e| Refused::Failed(e.to_string()))?;
        match code {
            0 => Ok(results),
            1 => Err(Refused::Cancelled),
            _ => Err(Refused::Failed("the portal could not do it".into())),
        }
    }

    /// Asks for global keys and calls `pressed` with a shortcut's id for as long as the app runs.
    pub fn shortcuts(&self, wanted: &[Shortcut], pressed: impl Fn(&str) + Send + 'static) -> Result<Keys, Refused> {
        let portal = self.proxy(SHORTCUTS)?;
        portal.get_property::<u32>("version")?;
        let made = self.request(|token| {
            let options = Options::from([("handle_token", token.into()), ("session_handle_token", "mitaii".into())]);
            Ok(portal.call("CreateSession", &(options,))?)
        })?;
        let session = made.get("session_handle").and_then(|v| <&str>::try_from(v).ok()).ok_or_else(|| Refused::Failed("no session".into()))?.to_string();
        let session = ObjectPath::try_from(session).map_err(|e| Refused::Failed(e.to_string()))?;
        let mut activated = portal.receive_signal("Activated")?;
        let list: Vec<(&str, Options)> = wanted.iter().map(|s| (s.id, Options::from([("description", s.text.as_str().into()), ("preferred_trigger", s.key.into())]))).collect();
        let bound = self.request(|token| Ok(portal.call("BindShortcuts", &(&session, &list, "", Options::from([("handle_token", token.into())])))?))?;
        let keys = bound.get("shortcuts").and_then(|v| v.try_clone().ok()).and_then(|v| Vec::<(String, Results)>::try_from(v).ok()).unwrap_or_default();
        let keys = keys.into_iter().map(|(id, about)| (id, about.get("trigger_description").and_then(|v| <&str>::try_from(v).ok()).unwrap_or("").to_string())).collect();
        let session = session.to_string();
        std::thread::spawn(move || {
            for signal in &mut activated {
                let body = signal.body();
                if let Ok((of, id, _, _)) = body.deserialize::<(ObjectPath, &str, u64, HashMap<&str, Value>)>()
                    && of.as_str() == session
                {
                    pressed(id);
                }
            }
        });
        Ok(keys)
    }

    /// Gives the keys back.
    pub fn end_shortcuts(&self) {
        let me = self.bus.unique_name().map(|n| n.trim_start_matches(':').replace('.', "_")).unwrap_or_default();
        if let Ok(session) = Proxy::new(&self.bus, SERVICE, format!("{PATH}/session/{me}/mitaii"), "org.freedesktop.portal.Session") {
            let _ = session.call_method("Close", &());
        }
    }

    /// A picture of the whole screen (PNG). The file the portal made for it is taken away again.
    pub fn picture(&self) -> Result<Vec<u8>, Refused> {
        let portal = self.proxy(SCREENSHOT)?;
        let results = self.request(|token| Ok(portal.call("Screenshot", &("", Options::from([("handle_token", token.into()), ("interactive", false.into())])))?))?;
        let uri = results.get("uri").and_then(|v| <&str>::try_from(v).ok()).ok_or_else(|| Refused::Failed("no picture".into()))?;
        let file = file_of(uri).ok_or_else(|| Refused::Failed("the picture is not a file".into()))?;
        let bytes = std::fs::read(&file).map_err(|e| Refused::Failed(e.to_string()))?;
        // It was made for this one request, and may show anything the learner had open.
        let _ = std::fs::remove_file(&file);
        Ok(bytes)
    }
}

fn file_of(uri: &str) -> Option<std::path::PathBuf> {
    let path = uri.strip_prefix("file://")?;
    let path = percent_encoding::percent_decode_str(path).decode_utf8().ok()?;
    path.starts_with('/').then(|| path.into_owned().into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_is_a_file_on_this_computer() {
        assert_eq!(file_of("file:///home/a/Bild%20schirm%C3%BC.png"), Some("/home/a/Bild schirmü.png".into()));
        assert_eq!(file_of("https://example.org/a.png"), None);
        assert_eq!(file_of("file://host/a.png"), None);
    }
}
