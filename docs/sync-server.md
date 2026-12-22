# Your own sync server

`mitaii-sync` is one program without anything to install beside it. It keeps the files mitaii's sync writes
([sync-format.md](sync-format.md)) for you and whoever you add, in one SQLite file. You do not need it to sync: a
folder that Syncthing or a cloud drive carries, or any WebDAV server, does the same.

## Start it

```sh
cargo build --release -p mitaii-sync        # target/release/mitaii-sync
mitaii-sync user add ada                    # shows the token, once
mitaii-sync serve
```

Then in mitaii: Settings → Your data → Set up sync → Your own mitaii-sync server, with the address
`http://127.0.0.1:8484` and the token.

| Command | |
|---|---|
| `user add <name>` | adds a user and shows the token. Only a hash of it is kept: it cannot be shown again |
| `user token <name>` | a new token; the old one stops working |
| `user list` | each user's files and space |
| `user remove <name>` | removes the user and everything kept for them |
| `serve` | answers until it is stopped |

`--data <folder>` (or `MITAII_SYNC_DATA`) says where everything is kept, `./mitaii-sync-data` otherwise.
`--quota <gigabytes>` limits each user's space.

## From other computers

It listens on this computer only. To reach it from others, keep it so and put a web server with https in front of
it. With [Caddy](https://caddyserver.com):

```
sync.example.org {
	request_body {
		max_size 110MB
	}
	reverse_proxy 127.0.0.1:8484
}
```

`--listen 0.0.0.0:8484` makes it answer the network directly, without https: the token and everything not
encrypted with a passphrase can then be read on the way. Only for a network such as Tailscale or WireGuard that
encrypts by itself.

Turn on encryption with a passphrase in mitaii when you set up the sync if whoever runs the computer should not be
able to read your data.

## Back it up

Stop it and copy the folder, or while it runs: `sqlite3 mitaii-sync.sqlite ".backup copy.sqlite"`. If it is lost,
your browsers still have everything: set the sync up again.

## What it answers

Every request but `GET /` needs `Authorization: Bearer <token>`. Names have at most three parts of letters, digits,
`.`, `-` and `_`.

| Request | Answer |
|---|---|
| `GET /v1/list/<folder>` | `{"files":[{"name":"ops/…","size":123}]}` |
| `GET /v1/file/<name>` | the bytes, or 404 |
| `PUT /v1/file/<name>` | 201; 412 with `If-None-Match: *` when it is there; 413 over 110 MiB; 507 when the space is used up |
| `DELETE /v1/file/<name>` | 204, or 404 |

It writes no log of requests. It sends no CORS headers, so no web page can use it through your browser.
