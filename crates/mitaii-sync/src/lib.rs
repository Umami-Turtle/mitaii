//! DATA-03: the server of mitaii's sync. It keeps files for each user, and nothing else: what is in them, and how
//! they are merged, is the browsers' business (docs/sync-format.md). So it cannot get the merging wrong, and with a
//! passphrase set in the browser it cannot read anything either.
//!
//! - One SQLite database in a folder; a token per user, of which only the SHA-256 is kept.
//! - It listens on this computer only (`127.0.0.1`) unless told otherwise, and speaks plain HTTP: to reach it from
//!   other computers, put a web server with https in front (docs/sync-server.md).
//! - Nothing is logged but its own start and errors: no names of files, no addresses, no tokens.

pub mod server;
pub mod store;
