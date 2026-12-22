//! Which addresses mitaii's requests may reach.
//!
//! Anything public is open, as an extension may ask for any site. This computer and the home network
//! are not: a web page read in the reader, a feed or a redirect could otherwise make mitaii talk to a
//! router or to a program listening on this machine. A private host opens only when the learner sets
//! it up (Anki, a WebDAV drive, a local AI server); the list is kept in `private-hosts.json`.
//!
//! The check is on the address a name leads to, not on the name, and it is the same resolved address
//! that is connected to, so a name that changes its answer in between gains nothing.

use std::collections::BTreeSet;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use reqwest::Url;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};

/// Whether an address belongs to this computer, a private network, or no single public machine.
pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => private_v4(ip),
        IpAddr::V6(ip) => private_v6(ip),
    }
}

fn private_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_multicast()
        || ip.is_documentation()
        || a == 0
        // Carrier-grade NAT, also what Tailscale uses.
        || (a == 100 && (64..128).contains(&b))
        || (a == 192 && b == 0 && c == 0)
        || (a == 198 && (18..20).contains(&b))
        || a >= 240
}

fn private_v6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    // IPv4 inside IPv6: mapped, compatible, NAT64 and 6to4 count as the address they carry.
    let v4 = |high: u16, low: u16| {
        let ([a, b], [c, d]) = (high.to_be_bytes(), low.to_be_bytes());
        Ipv4Addr::new(a, b, c, d)
    };
    if s[..5] == [0; 5] && (s[5] == 0xffff || s[5] == 0) {
        return s[5] == 0 || private_v4(v4(s[6], s[7]));
    }
    if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
        return private_v4(v4(s[6], s[7]));
    }
    if s[0] == 0x2002 {
        return private_v4(v4(s[1], s[2]));
    }
    // Unique local, link-local (and the old site-local), multicast, local NAT64, documentation.
    (s[0] & 0xfe00) == 0xfc00
        || (s[0] & 0xff80) == 0xfe80
        || (s[0] & 0xff00) == 0xff00
        || s[..3] == [0x64, 0xff9b, 1]
        || (s[0] == 0x2001 && s[1] == 0x0db8)
}

/// A host as it is compared: lower case, no brackets, no dot at the end.
pub fn tidy(host: &str) -> String {
    host.trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase()
}

/// The private hosts the learner set up.
#[derive(Clone)]
pub struct Grants {
    hosts: Arc<Mutex<BTreeSet<String>>>,
    file: Option<PathBuf>,
}

impl Grants {
    /// Reads the list; a file that is missing or damaged means none.
    pub fn load(file: PathBuf) -> Self {
        let hosts = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice::<BTreeSet<String>>(&b).ok())
            .unwrap_or_default();
        Self { hosts: Arc::new(Mutex::new(hosts)), file: Some(file) }
    }

    #[cfg(test)]
    pub fn of(hosts: &[&str]) -> Self {
        Self { hosts: Arc::new(Mutex::new(hosts.iter().map(|h| tidy(h)).collect())), file: None }
    }

    pub fn list(&self) -> Vec<String> {
        self.hosts.lock().unwrap().iter().cloned().collect()
    }

    pub fn has(&self, host: &str) -> bool {
        self.hosts.lock().unwrap().contains(&tidy(host))
    }

    pub fn change(&self, hosts: &[String], on: bool) -> std::io::Result<()> {
        let mut all = self.hosts.lock().unwrap();
        for host in hosts.iter().map(|h| tidy(h)).filter(|h| !h.is_empty() && h.len() < 254) {
            if on {
                all.insert(host);
            } else {
                all.remove(&host);
            }
        }
        match &self.file {
            Some(file) => write_file(file, &serde_json::to_vec_pretty(&*all)?),
            None => Ok(()),
        }
    }
}

/// Writes a file so that a crash leaves the old one or the new one, never half of one.
pub fn write_file(file: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let part = file.with_extension("part");
    std::fs::write(&part, bytes)?;
    std::fs::rename(&part, file)
}

pub const REFUSED: &str = "a private network address that is not set up in mitaii";

/// An address as written: the kind of address, and a host given as a number.
pub fn check_url(url: &Url, grants: &Grants) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("{} addresses are not supported", url.scheme()));
    }
    let host = url.host_str().ok_or("the address has no host")?;
    match tidy(host).parse::<IpAddr>() {
        Ok(ip) if is_private(ip) && !grants.has(host) => Err(REFUSED.into()),
        _ => Ok(()),
    }
}

/// The addresses of a name that may be connected to.
pub fn allowed(host: &str, found: impl IntoIterator<Item = SocketAddr>, grants: &Grants) -> Vec<SocketAddr> {
    let granted = grants.has(host);
    found.into_iter().filter(|a| granted || !is_private(a.ip())).collect()
}

/// Looks names up and leaves out private addresses.
pub struct Resolver(pub Grants);

impl Resolve for Resolver {
    fn resolve(&self, name: Name) -> Resolving {
        let grants = self.0.clone();
        Box::pin(async move {
            let host = name.as_str().to_string();
            let found: Vec<SocketAddr> = tauri::async_runtime::spawn_blocking({
                let host = host.clone();
                move || std::net::ToSocketAddrs::to_socket_addrs(&(host.as_str(), 0)).map(Iterator::collect)
            })
            .await??;
            let some = !found.is_empty();
            let open = allowed(&host, found, &grants);
            if some && open.is_empty() {
                return Err(REFUSED.into());
            }
            Ok(Box::new(open.into_iter()) as Addrs)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn private_addresses_are_told_from_public_ones() {
        for s in [
            "127.0.0.1", "127.9.9.9", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
            "100.64.0.1", "100.127.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::",
            "fe80::1", "fec0::1", "fc00::1", "fd12:3456::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:192.168.0.1",
            "::127.0.0.1", "64:ff9b::a00:1", "64:ff9b:1::1", "2002:7f00:1::", "2002:c0a8:1::",
        ] {
            assert!(is_private(ip(s)), "{s}");
        }
        for s in [
            "1.1.1.1", "8.8.8.8", "172.32.0.1", "172.15.0.1", "100.63.0.1", "100.128.0.1", "192.167.1.1",
            "2606:4700:4700::1111", "::ffff:1.1.1.1", "64:ff9b::101:101", "2002:101:101::",
        ] {
            assert!(!is_private(ip(s)), "{s}");
        }
    }

    #[test]
    fn an_address_written_as_a_number_is_checked_in_every_spelling() {
        let none = Grants::of(&[]);
        for url in [
            "http://127.0.0.1:8765/", "http://2130706433/", "http://0x7f.1/", "http://0177.0.0.1/", "http://127.1/",
            "http://[::1]/", "http://[::ffff:127.0.0.1]/", "https://192.168.0.1/admin",
        ] {
            assert_eq!(check_url(&Url::parse(url).unwrap(), &none), Err(REFUSED.into()), "{url}");
        }
        assert!(check_url(&Url::parse("https://example.org/").unwrap(), &none).is_ok());
        assert!(check_url(&Url::parse("file:///etc/passwd").unwrap(), &none).is_err());
    }

    #[test]
    fn only_the_host_that_was_set_up_opens() {
        let anki = Grants::of(&["127.0.0.1"]);
        assert!(check_url(&Url::parse("http://127.0.0.1:8765/").unwrap(), &anki).is_ok());
        assert!(check_url(&Url::parse("http://127.0.0.2/").unwrap(), &anki).is_err());
        assert!(check_url(&Url::parse("http://192.168.0.1/").unwrap(), &anki).is_err());
    }

    #[test]
    fn a_public_name_that_leads_home_is_refused_and_its_public_addresses_stay() {
        let home: SocketAddr = "192.168.1.5:0".parse().unwrap();
        let out: SocketAddr = "93.184.216.34:0".parse().unwrap();
        let none = Grants::of(&[]);
        assert_eq!(allowed("evil.example", [home], &none), []);
        assert_eq!(allowed("mixed.example", [home, out], &none), [out]);
        assert_eq!(allowed("nas.local", [home], &Grants::of(&["NAS.local."])), [home]);
    }

    #[test]
    fn the_list_is_kept_and_a_damaged_one_is_empty() {
        let file = std::env::temp_dir().join(format!("mitaii-grants-{}", std::process::id())).join("hosts.json");
        let grants = Grants::load(file.clone());
        assert!(grants.list().is_empty());
        grants.change(&["Localhost".into(), "nas.local".into()], true).unwrap();
        grants.change(&["nas.local".into()], false).unwrap();
        assert_eq!(Grants::load(file.clone()).list(), ["localhost"]);
        std::fs::write(&file, b"{").unwrap();
        assert!(Grants::load(file.clone()).list().is_empty());
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }
}
