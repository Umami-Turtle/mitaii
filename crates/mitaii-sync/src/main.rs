use std::path::PathBuf;
use std::process::ExitCode;

use mitaii_sync::{server, store::Store};

const HELP: &str = "mitaii-sync: keeps your mitaii data in step between your browsers.

  mitaii-sync user add <name>      adds a user and shows their token, once
  mitaii-sync user token <name>    a new token; the old one stops working
  mitaii-sync user list
  mitaii-sync user remove <name>   removes the user and everything kept for them
  mitaii-sync serve                answers, until it is stopped

  --data <folder>     where everything is kept (or MITAII_SYNC_DATA; ./mitaii-sync-data)
  --listen <address>  for serve: 127.0.0.1:8484, this computer only, unless you say otherwise
  --quota <gigabytes> for serve: the space of each user; no limit unless you say one
";
const LISTEN: &str = "127.0.0.1:8484";

struct Options {
    words: Vec<String>,
    data: PathBuf,
    listen: String,
    quota: Option<u64>,
}

fn options(args: impl Iterator<Item = String>) -> Result<Options, String> {
    let mut out = Options { words: Vec::new(), data: std::env::var_os("MITAII_SYNC_DATA").map_or_else(|| "mitaii-sync-data".into(), PathBuf::from), listen: LISTEN.into(), quota: None };
    let mut args = args;
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or(format!("{arg} needs a value"));
        match arg.as_str() {
            "--data" => out.data = value()?.into(),
            "--listen" => out.listen = value()?,
            "--quota" => {
                let gb: f64 = value()?.parse().map_err(|_| "--quota needs a number of gigabytes")?;
                if !(gb > 0.0) {
                    return Err("--quota needs a number of gigabytes".into());
                }
                out.quota = Some((gb * 1e9) as u64);
            }
            "-h" | "--help" => out.words = vec!["help".into()],
            other if other.starts_with('-') => return Err(format!("{other} is not known (mitaii-sync --help)")),
            _ => out.words.push(arg),
        }
    }
    Ok(out)
}

fn run() -> Result<(), String> {
    let o = options(std::env::args().skip(1))?;
    let words: Vec<&str> = o.words.iter().map(String::as_str).collect();
    let open = || Store::open(&o.data).map_err(|e| e.to_string());
    match words[..] {
        ["user", "add", name] => println!("{}", open()?.add_user(name).map_err(|e| e.to_string())?),
        ["user", "token", name] => println!("{}", open()?.renew_token(name).map_err(|e| e.to_string())?),
        ["user", "remove", name] => open()?.remove_user(name).map_err(|e| e.to_string())?,
        ["user", "list"] => {
            for user in open()?.users().map_err(|e| e.to_string())? {
                println!("{}\t{} files\t{:.1} MB", user.name, user.files, user.bytes as f64 / 1e6);
            }
        }
        ["serve"] => {
            let running = server::start(o.data.clone(), &o.listen, o.quota)?;
            eprintln!("mitaii-sync answers at http://{}, and keeps its data in {}", running.address, o.data.display());
            if !running.address.ip().is_loopback() {
                eprintln!("Other computers can reach it, and what they send can be read on the way: put https in front of it (docs/sync-server.md).");
            }
            running.wait();
        }
        [] | ["help"] => print!("{HELP}"),
        _ => return Err("not understood (mitaii-sync --help)".into()),
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("mitaii-sync: {error}");
            ExitCode::FAILURE
        }
    }
}
