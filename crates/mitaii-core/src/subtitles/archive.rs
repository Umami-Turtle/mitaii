//! Archives that subtitle sites serve: zip (stored or deflated entries), gzip,
//! and tar inside gzip. RAR, 7-Zip, bzip2 and xz are recognised and refused
//! with a clear message.
//!
//! Everything is bounds-checked and capped: a hostile archive can make these
//! functions return an error, never read out of range or inflate without
//! limit.

use encoding_rs::Encoding;
use serde::Serialize;

/// Largest file we inflate from an archive. Subtitle files are a few hundred
/// kilobytes; this leaves room for odd ones and stops decompression bombs.
pub const MAX_ENTRY_SIZE: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ArchiveKind {
    Zip,
    Gzip,
    /// A tar archive, possibly inside gzip.
    Tar,
    Rar,
    SevenZip,
    Bzip2,
    Xz,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveEntry {
    /// Path inside the archive, decoded to text; pass it back to extract.
    pub name: String,
    /// Uncompressed size in bytes, as the archive states it.
    pub size: u64,
    /// True for names with a subtitle extension, outside macOS metadata folders.
    pub is_subtitle: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ArchiveError {
    /// Not an archive: the bytes may be a subtitle file themselves.
    NotAnArchive,
    /// A kind of archive we recognise but cannot open.
    Unsupported(String),
    NotFound(String),
    Corrupt(String),
    TooLarge,
}

impl std::fmt::Display for ArchiveError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ArchiveError::NotAnArchive => f.write_str("not an archive"),
            ArchiveError::Unsupported(what) => write!(f, "unsupported archive: {what}"),
            ArchiveError::NotFound(name) => write!(f, "no file named {name:?} in the archive"),
            ArchiveError::Corrupt(why) => write!(f, "the archive is damaged: {why}"),
            ArchiveError::TooLarge => write!(
                f,
                "a file in the archive is larger than {MAX_ENTRY_SIZE} bytes"
            ),
        }
    }
}

impl std::error::Error for ArchiveError {}

type Result<T> = std::result::Result<T, ArchiveError>;

/// What kind of archive the bytes are, if any.
pub fn archive_kind(bytes: &[u8]) -> Option<ArchiveKind> {
    let starts = |magic: &[u8]| bytes.starts_with(magic);
    if starts(b"PK\x03\x04") || starts(b"PK\x05\x06") || starts(b"PK\x07\x08") {
        Some(ArchiveKind::Zip)
    } else if starts(&[0x1f, 0x8b]) {
        Some(ArchiveKind::Gzip)
    } else if starts(b"Rar!\x1a\x07") {
        Some(ArchiveKind::Rar)
    } else if starts(b"7z\xbc\xaf\x27\x1c") {
        Some(ArchiveKind::SevenZip)
    } else if starts(b"BZh") && bytes.get(3).is_some_and(|b| (b'1'..=b'9').contains(b)) {
        Some(ArchiveKind::Bzip2)
    } else if starts(b"\xfd7zXZ\x00") {
        Some(ArchiveKind::Xz)
    } else if is_tar(bytes) {
        Some(ArchiveKind::Tar)
    } else {
        None
    }
}

fn refuse(kind: ArchiveKind) -> ArchiveError {
    let name = match kind {
        ArchiveKind::Rar => "RAR",
        ArchiveKind::SevenZip => "7-Zip",
        ArchiveKind::Bzip2 => "bzip2",
        ArchiveKind::Xz => "xz",
        _ => "this kind",
    };
    ArchiveError::Unsupported(format!(
        "{name} archives cannot be opened here; extract the subtitle file and add it directly"
    ))
}

/// True for file names that look like subtitles.
pub fn is_subtitle_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let file = lower.rsplit('/').next().unwrap_or(&lower);
    if lower.starts_with("__macosx/") || lower.contains("/__macosx/") || file.starts_with("._") {
        return false;
    }
    let Some((_, ext)) = file.rsplit_once('.') else {
        return false;
    };
    matches!(
        ext,
        "srt"
            | "vtt"
            | "ass"
            | "ssa"
            | "sub"
            | "sbv"
            | "ttml"
            | "dfxp"
            | "xml"
            | "json"
            | "txt"
            | "mpl"
            | "smi"
    )
}

/// The files in an archive (directories are left out).
pub fn list_archive(bytes: &[u8]) -> Result<Vec<ArchiveEntry>> {
    match archive_kind(bytes) {
        Some(ArchiveKind::Zip) => Ok(zip_entries(bytes)?
            .into_iter()
            .map(|e| entry(e.name, e.size))
            .collect()),
        Some(ArchiveKind::Gzip) => {
            let gz = gunzip(bytes)?;
            if is_tar(&gz.data) {
                return tar_entries(&gz.data).map(|v| {
                    v.into_iter()
                        .map(|(n, d)| entry(n, d.len() as u64))
                        .collect()
                });
            }
            Ok(vec![entry(gz.name, gz.data.len() as u64)])
        }
        Some(ArchiveKind::Tar) => tar_entries(bytes).map(|v| {
            v.into_iter()
                .map(|(n, d)| entry(n, d.len() as u64))
                .collect()
        }),
        Some(kind) => Err(refuse(kind)),
        None => Err(ArchiveError::NotAnArchive),
    }
}

/// The contents of one file in an archive, by the name `list_archive` gave.
pub fn extract_archive(bytes: &[u8], name: &str) -> Result<Vec<u8>> {
    match archive_kind(bytes) {
        Some(ArchiveKind::Zip) => {
            let e = zip_entries(bytes)?
                .into_iter()
                .find(|e| e.name == name)
                .ok_or_else(|| ArchiveError::NotFound(name.to_owned()))?;
            zip_extract(bytes, &e, MAX_ENTRY_SIZE)
        }
        Some(ArchiveKind::Gzip) => {
            let gz = gunzip(bytes)?;
            if is_tar(&gz.data) {
                return tar_find(&gz.data, name);
            }
            if gz.name == name {
                Ok(gz.data)
            } else {
                Err(ArchiveError::NotFound(name.to_owned()))
            }
        }
        Some(ArchiveKind::Tar) => tar_find(bytes, name),
        Some(kind) => Err(refuse(kind)),
        None => Err(ArchiveError::NotAnArchive),
    }
}

fn entry(name: String, size: u64) -> ArchiveEntry {
    let is_subtitle = is_subtitle_name(&name);
    ArchiveEntry {
        name,
        size,
        is_subtitle,
    }
}

// ------------------------------------------------------------------------ zip

struct ZipEntry {
    name: String,
    method: u16,
    flags: u16,
    crc: u32,
    compressed: u64,
    size: u64,
    local_header: u64,
}

fn u16_at(b: &[u8], at: usize) -> Result<u16> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(|| corrupt("truncated"))
}

fn u32_at(b: &[u8], at: usize) -> Result<u32> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| corrupt("truncated"))
}

fn u64_at(b: &[u8], at: usize) -> Result<u64> {
    b.get(at..at + 8)
        .map(|s| u64::from_le_bytes(s.try_into().unwrap_or([0; 8])))
        .ok_or_else(|| corrupt("truncated"))
}

fn corrupt(why: &str) -> ArchiveError {
    ArchiveError::Corrupt(why.to_owned())
}

/// Reads the central directory, which is where zip files list their contents
/// reliably (local headers may leave sizes out).
fn zip_entries(b: &[u8]) -> Result<Vec<ZipEntry>> {
    // The end-of-directory record is in the last 22 + 65535 bytes.
    let search_from = b.len().saturating_sub(22 + 0xFFFF);
    let eocd = (search_from..b.len().saturating_sub(21))
        .rev()
        .find(|&i| b[i..i + 4] == *b"PK\x05\x06")
        .ok_or_else(|| corrupt("no central directory (the download may be incomplete)"))?;
    let mut count = u64::from(u16_at(b, eocd + 10)?);
    let mut dir_offset = u64::from(u32_at(b, eocd + 16)?);
    // Zip64: the real values are in the zip64 end record, found via its locator.
    if (count == 0xFFFF || dir_offset == 0xFFFF_FFFF)
        && eocd >= 20
        && b[eocd - 20..eocd - 16] == *b"PK\x06\x07"
    {
        let record = usize::try_from(u64_at(b, eocd - 12)?)
            .ok()
            .filter(|r| *r < b.len())
            .ok_or_else(|| corrupt("bad zip64 record"))?;
        if b.get(record..record + 4) != Some(b"PK\x06\x06") {
            return Err(corrupt("bad zip64 record"));
        }
        count = u64_at(b, record + 32)?;
        dir_offset = u64_at(b, record + 48)?;
    }
    let mut at = usize::try_from(dir_offset).map_err(|_| corrupt("bad directory offset"))?;
    // Each directory record is at least 46 bytes, which bounds a forged count.
    if count > (b.len() / 46) as u64 {
        return Err(corrupt("directory lists more files than fit"));
    }
    let mut entries = Vec::with_capacity(count as usize);
    for _ in 0..count {
        if at >= b.len() || u32_at(b, at)? != 0x0201_4b50 {
            return Err(corrupt("bad directory record"));
        }
        let flags = u16_at(b, at + 8)?;
        let method = u16_at(b, at + 10)?;
        let crc = u32_at(b, at + 16)?;
        let mut compressed = u64::from(u32_at(b, at + 20)?);
        let mut size = u64::from(u32_at(b, at + 24)?);
        let name_len = usize::from(u16_at(b, at + 28)?);
        let extra_len = usize::from(u16_at(b, at + 30)?);
        let comment_len = usize::from(u16_at(b, at + 32)?);
        let mut local_header = u64::from(u32_at(b, at + 42)?);
        let name_bytes = b
            .get(at + 46..at + 46 + name_len)
            .ok_or_else(|| corrupt("truncated name"))?;
        let extra = b
            .get(at + 46 + name_len..at + 46 + name_len + extra_len)
            .ok_or_else(|| corrupt("truncated extra field"))?;
        let mut unicode_name = None;
        let mut e = 0;
        while e + 4 <= extra.len() {
            let id = u16_at(extra, e)?;
            let len = usize::from(u16_at(extra, e + 2)?);
            let data = extra
                .get(e + 4..e + 4 + len)
                .ok_or_else(|| corrupt("bad extra field"))?;
            match id {
                // Zip64 extended information: present fields in a fixed order.
                0x0001 => {
                    let mut f = 0;
                    if size == 0xFFFF_FFFF {
                        size = u64_at(data, f)?;
                        f += 8;
                    }
                    if compressed == 0xFFFF_FFFF {
                        compressed = u64_at(data, f)?;
                        f += 8;
                    }
                    if local_header == 0xFFFF_FFFF {
                        local_header = u64_at(data, f)?;
                    }
                }
                // Info-ZIP Unicode path: version, CRC of the plain name, UTF-8 name.
                0x7075 if data.len() > 5 => {
                    unicode_name = std::str::from_utf8(&data[5..]).ok().map(str::to_owned);
                }
                _ => {}
            }
            e += 4 + len;
        }
        let name = unicode_name.unwrap_or_else(|| zip_name(name_bytes, flags));
        at += 46 + name_len + extra_len + comment_len;
        if !name.ends_with('/') {
            entries.push(ZipEntry {
                name,
                method,
                flags,
                crc,
                compressed,
                size,
                local_header,
            });
        }
    }
    Ok(entries)
}

/// Entry names are UTF-8 when flagged so; otherwise they are in whatever code
/// page the archiving computer used (often GBK or Shift_JIS for Chinese and
/// Japanese archives), so they are detected like subtitle text.
fn zip_name(bytes: &[u8], flags: u16) -> String {
    if flags & 0x0800 != 0 || bytes.is_ascii() {
        return String::from_utf8_lossy(bytes).into_owned();
    }
    if let Ok(name) = std::str::from_utf8(bytes) {
        return name.to_owned();
    }
    let mut detector = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Deny);
    detector.feed(bytes, true);
    let encoding: &'static Encoding = detector.guess(None, chardetng::Utf8Detection::Allow);
    encoding.decode_without_bom_handling(bytes).0.into_owned()
}

/// Raw deflate data, inflated to at most `limit` bytes.
fn inflate(data: &[u8], limit: usize) -> Result<Vec<u8>> {
    miniz_oxide::inflate::decompress_to_vec_with_limit(data, limit).map_err(|err| {
        if err.status == miniz_oxide::inflate::TINFLStatus::HasMoreOutput {
            ArchiveError::TooLarge
        } else {
            corrupt("bad deflate data")
        }
    })
}

fn zip_extract(b: &[u8], e: &ZipEntry, limit: usize) -> Result<Vec<u8>> {
    if e.flags & 0x0001 != 0 {
        return Err(ArchiveError::Unsupported(
            "the file is password-protected".to_owned(),
        ));
    }
    if e.size > limit as u64 {
        return Err(ArchiveError::TooLarge);
    }
    let at = usize::try_from(e.local_header)
        .ok()
        .filter(|at| *at < b.len())
        .ok_or_else(|| corrupt("bad offset"))?;
    if u32_at(b, at)? != 0x0403_4b50 {
        return Err(corrupt("bad local header"));
    }
    let start = at + 30 + usize::from(u16_at(b, at + 26)?) + usize::from(u16_at(b, at + 28)?);
    let compressed = usize::try_from(e.compressed).map_err(|_| ArchiveError::TooLarge)?;
    let data = b
        .get(
            start
                ..start
                    .checked_add(compressed)
                    .ok_or_else(|| corrupt("bad size"))?,
        )
        .ok_or_else(|| corrupt("file data runs past the end"))?;
    let out = match e.method {
        0 => data.to_vec(),
        8 => inflate(data, limit)?,
        12 => {
            return Err(ArchiveError::Unsupported(
                "bzip2-compressed zip entries".to_owned(),
            ));
        }
        14 => {
            return Err(ArchiveError::Unsupported(
                "LZMA-compressed zip entries".to_owned(),
            ));
        }
        93 => {
            return Err(ArchiveError::Unsupported(
                "zstd-compressed zip entries".to_owned(),
            ));
        }
        m => {
            return Err(ArchiveError::Unsupported(format!(
                "zip compression method {m}"
            )));
        }
    };
    if out.len() as u64 != e.size {
        return Err(corrupt("size does not match the directory"));
    }
    if crc32(&out) != e.crc {
        return Err(corrupt("checksum mismatch"));
    }
    Ok(out)
}

// ----------------------------------------------------------------------- gzip

struct Gunzipped {
    name: String,
    data: Vec<u8>,
}

fn gunzip(b: &[u8]) -> Result<Gunzipped> {
    if b.len() < 18 || b[2] != 8 {
        return Err(corrupt("not deflate-compressed gzip"));
    }
    let flags = b[3];
    let mut at = 10;
    if flags & 0x04 != 0 {
        at += 2 + usize::from(u16_at(b, at)?);
    }
    let mut name = String::new();
    if flags & 0x08 != 0 {
        let len = b
            .get(at..)
            .and_then(|r| r.iter().position(|&c| c == 0))
            .ok_or_else(|| corrupt("bad name"))?;
        // The gzip name field is Latin-1.
        name = b[at..at + len].iter().map(|&c| char::from(c)).collect();
        at += len + 1;
    }
    if flags & 0x10 != 0 {
        at += b
            .get(at..)
            .and_then(|r| r.iter().position(|&c| c == 0))
            .ok_or_else(|| corrupt("bad comment"))?
            + 1;
    }
    if flags & 0x02 != 0 {
        at += 2;
    }
    let body = b.get(at..b.len() - 8).ok_or_else(|| corrupt("truncated"))?;
    let data = inflate(body, MAX_ENTRY_SIZE)?;
    let tail = &b[b.len() - 8..];
    let crc = u32::from_le_bytes([tail[0], tail[1], tail[2], tail[3]]);
    if crc32(&data) != crc {
        return Err(corrupt("checksum mismatch"));
    }
    if name.is_empty() {
        name = "subtitle".to_owned();
    }
    Ok(Gunzipped { name, data })
}

// ------------------------------------------------------------------------ tar

fn is_tar(b: &[u8]) -> bool {
    b.len() >= 512 && (&b[257..262] == b"ustar")
}

/// Regular files in a tar archive, with their contents.
fn tar_entries(b: &[u8]) -> Result<Vec<(String, &[u8])>> {
    let mut out = Vec::new();
    let mut at = 0;
    let mut long_name: Option<String> = None;
    while at + 512 <= b.len() {
        let header = &b[at..at + 512];
        if header.iter().all(|&c| c == 0) {
            break;
        }
        let field = |from: usize, len: usize| {
            let f = &header[from..from + len];
            &f[..f.iter().position(|&c| c == 0).unwrap_or(len)]
        };
        let size_text = String::from_utf8_lossy(field(124, 12));
        let size =
            usize::from_str_radix(size_text.trim(), 8).map_err(|_| corrupt("bad tar size"))?;
        let data_start = at + 512;
        let data = b
            .get(
                data_start
                    ..data_start
                        .checked_add(size)
                        .ok_or_else(|| corrupt("bad tar size"))?,
            )
            .ok_or_else(|| corrupt("tar entry runs past the end"))?;
        let mut name = String::from_utf8_lossy(field(0, 100)).into_owned();
        let prefix = String::from_utf8_lossy(field(345, 155)).into_owned();
        if !prefix.is_empty() {
            name = format!("{prefix}/{name}");
        }
        match header[156] {
            // GNU long name: the next entry's name is this entry's data.
            b'L' => {
                long_name = Some(
                    String::from_utf8_lossy(data)
                        .trim_end_matches('\0')
                        .to_owned(),
                )
            }
            b'0' | 0 => out.push((long_name.take().unwrap_or(name), data)),
            _ => long_name = None,
        }
        at = data_start + size.div_ceil(512) * 512;
    }
    Ok(out)
}

fn tar_find(b: &[u8], name: &str) -> Result<Vec<u8>> {
    tar_entries(b)?
        .into_iter()
        .find(|(n, _)| n == name)
        .map(|(_, d)| d.to_vec())
        .ok_or_else(|| ArchiveError::NotFound(name.to_owned()))
}

// ---------------------------------------------------------------------- crc32

fn crc32(data: &[u8]) -> u32 {
    static TABLE: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let table = TABLE.get_or_init(|| {
        let mut t = [0u32; 256];
        for (i, slot) in t.iter_mut().enumerate() {
            let mut c = i as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 {
                    0xEDB8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                };
            }
            *slot = c;
        }
        t
    });
    !data.iter().fold(!0u32, |c, &b| {
        table[((c ^ u32::from(b)) & 0xFF) as usize] ^ (c >> 8)
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn crc32_for_tests(data: &[u8]) -> u32 {
        crc32(data)
    }

    /// Builds a zip in memory: each file (name, contents, deflate?, utf8 flag).
    fn zip(files: &[(&[u8], &[u8], bool, bool)]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut dir = Vec::new();
        for (name, data, deflate, utf8) in files {
            let body = if *deflate {
                miniz_oxide::deflate::compress_to_vec(data, 6)
            } else {
                data.to_vec()
            };
            let method: u16 = if *deflate { 8 } else { 0 };
            let flags: u16 = if *utf8 { 0x0800 } else { 0 };
            let offset = out.len() as u32;
            let crc = crc32(data);
            let mut common = Vec::new();
            common.extend_from_slice(&20u16.to_le_bytes());
            common.extend_from_slice(&flags.to_le_bytes());
            common.extend_from_slice(&method.to_le_bytes());
            common.extend_from_slice(&[0; 4]); // time, date
            common.extend_from_slice(&crc.to_le_bytes());
            common.extend_from_slice(&(body.len() as u32).to_le_bytes());
            common.extend_from_slice(&(data.len() as u32).to_le_bytes());
            common.extend_from_slice(&(name.len() as u16).to_le_bytes());
            common.extend_from_slice(&0u16.to_le_bytes()); // extra
            out.extend_from_slice(b"PK\x03\x04");
            out.extend_from_slice(&common);
            out.extend_from_slice(name);
            out.extend_from_slice(&body);
            dir.extend_from_slice(b"PK\x01\x02");
            dir.extend_from_slice(&20u16.to_le_bytes()); // made by
            dir.extend_from_slice(&common);
            dir.extend_from_slice(&[0; 6]); // comment len, disk, internal attrs
            dir.extend_from_slice(&[0; 4]); // external attrs
            dir.extend_from_slice(&offset.to_le_bytes());
            dir.extend_from_slice(name);
        }
        let dir_offset = out.len() as u32;
        out.extend_from_slice(&dir);
        out.extend_from_slice(b"PK\x05\x06");
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&(files.len() as u16).to_le_bytes());
        out.extend_from_slice(&(files.len() as u16).to_le_bytes());
        out.extend_from_slice(&(dir.len() as u32).to_le_bytes());
        out.extend_from_slice(&dir_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    fn gzip(name: Option<&str>, data: &[u8]) -> Vec<u8> {
        let mut out = vec![
            0x1f,
            0x8b,
            8,
            if name.is_some() { 0x08 } else { 0 },
            0,
            0,
            0,
            0,
            0,
            3,
        ];
        if let Some(name) = name {
            out.extend_from_slice(name.as_bytes());
            out.push(0);
        }
        out.extend_from_slice(&miniz_oxide::deflate::compress_to_vec(data, 6));
        out.extend_from_slice(&crc32(data).to_le_bytes());
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out
    }

    const SRT: &[u8] = b"1\r\n00:00:01,000 --> 00:00:02,000\r\nHallo\r\n";

    #[test]
    fn checksums_match_the_standard() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        assert_eq!(crc32(b""), 0);
    }

    #[test]
    fn lists_and_extracts_zip_entries() {
        let gbk_name = encoding_rs::GBK
            .encode("字幕/第一集.简体.srt")
            .0
            .into_owned();
        let z = zip(&[
            (b"Show.S01E01.de.srt", SRT, true, false),
            (b"readme.nfo", b"made by someone", false, false),
            (&gbk_name, "你好".as_bytes(), true, false),
            ("ü.ass".as_bytes(), b"[Script Info]", false, true),
            (
                b"__MACOSX/._Show.S01E01.de.srt",
                b"\0\x05\x16\x07",
                false,
                false,
            ),
            (b"folder/", b"", false, false),
        ]);
        assert_eq!(archive_kind(&z), Some(ArchiveKind::Zip));
        let list = list_archive(&z).unwrap();
        let names: Vec<_> = list
            .iter()
            .map(|e| (e.name.as_str(), e.size, e.is_subtitle))
            .collect();
        assert_eq!(
            names,
            vec![
                ("Show.S01E01.de.srt", SRT.len() as u64, true),
                ("readme.nfo", 15, false),
                ("字幕/第一集.简体.srt", 6, true),
                ("ü.ass", 13, true),
                ("__MACOSX/._Show.S01E01.de.srt", 4, false),
            ]
        );
        assert_eq!(extract_archive(&z, "Show.S01E01.de.srt").unwrap(), SRT);
        assert_eq!(
            extract_archive(&z, "字幕/第一集.简体.srt").unwrap(),
            "你好".as_bytes()
        );
        assert_eq!(
            extract_archive(&z, "readme.nfo").unwrap(),
            b"made by someone"
        );
        assert_eq!(
            extract_archive(&z, "nope.srt"),
            Err(ArchiveError::NotFound("nope.srt".to_owned()))
        );
    }

    #[test]
    fn notices_damage() {
        let mut z = zip(&[(b"a.srt", SRT, true, false)]);
        // Flip a byte of the compressed data: the checksum or inflate must catch it.
        z[30 + 5 + 3] ^= 0x55;
        assert!(matches!(
            extract_archive(&z, "a.srt"),
            Err(ArchiveError::Corrupt(_))
        ));
        let truncated = &zip(&[(b"a.srt", SRT, true, false)])[..40];
        assert!(matches!(
            list_archive(truncated),
            Err(ArchiveError::Corrupt(_))
        ));
        // Every prefix of a valid archive fails cleanly.
        let z = zip(&[(b"a.srt", SRT, true, false), (b"b.srt", SRT, false, false)]);
        for len in 0..z.len() {
            let _ = list_archive(&z[..len]);
            let _ = extract_archive(&z[..len], "b.srt");
        }
    }

    #[test]
    fn refuses_encrypted_entries_and_bombs() {
        let mut z = zip(&[(b"a.srt", SRT, false, false)]);
        // Set the encryption flag in the central directory record.
        let dir = z.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
        z[dir + 8] |= 1;
        assert!(matches!(
            extract_archive(&z, "a.srt"),
            Err(ArchiveError::Unsupported(_))
        ));

        // A small limit stands in for MAX_ENTRY_SIZE, which would make the test slow.
        let zeros = vec![0u8; 100_000];
        let mut bomb = zip(&[(b"big.srt", &zeros, true, false)]);
        assert!(bomb.len() < 1000);
        let entry = |bomb: &[u8]| zip_entries(bomb).unwrap().remove(0);
        assert_eq!(
            zip_extract(&bomb, &entry(&bomb), 50_000).err(),
            Some(ArchiveError::TooLarge)
        );
        // Lying about the size in the directory does not get past the inflate limit.
        let dir = bomb.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
        bomb[dir + 24..dir + 28].copy_from_slice(&10u32.to_le_bytes());
        assert_eq!(
            zip_extract(&bomb, &entry(&bomb), 50_000).err(),
            Some(ArchiveError::TooLarge)
        );
        assert!(matches!(
            zip_extract(&bomb, &entry(&bomb), 200_000),
            Err(ArchiveError::Corrupt(_))
        ));
    }

    #[test]
    fn opens_gzip_and_tar_gz() {
        let gz = gzip(Some("film.de.srt"), SRT);
        assert_eq!(
            list_archive(&gz).unwrap(),
            vec![ArchiveEntry {
                name: "film.de.srt".into(),
                size: SRT.len() as u64,
                is_subtitle: true
            }]
        );
        assert_eq!(extract_archive(&gz, "film.de.srt").unwrap(), SRT);
        assert_eq!(list_archive(&gzip(None, SRT)).unwrap()[0].name, "subtitle");

        let mut tar = vec![0u8; 512];
        tar[..9].copy_from_slice(b"ep1/a.srt");
        tar[124..135].copy_from_slice(format!("{:011o}", SRT.len()).as_bytes());
        tar[156] = b'0';
        tar[257..263].copy_from_slice(b"ustar\0");
        tar.extend_from_slice(SRT);
        tar.resize(tar.len().div_ceil(512) * 512 + 1024, 0);
        let tgz = gzip(Some("subs.tar"), &tar);
        assert_eq!(list_archive(&tgz).unwrap()[0].name, "ep1/a.srt");
        assert_eq!(extract_archive(&tgz, "ep1/a.srt").unwrap(), SRT);
        assert_eq!(extract_archive(&tar, "ep1/a.srt").unwrap(), SRT);
    }

    #[test]
    fn recognises_and_refuses_other_archives() {
        for (bytes, kind) in [
            (&b"Rar!\x1a\x07\x01\x00rest"[..], ArchiveKind::Rar),
            (&b"7z\xbc\xaf\x27\x1c\x00\x04"[..], ArchiveKind::SevenZip),
            (&b"BZh91AY&SY"[..], ArchiveKind::Bzip2),
            (&b"\xfd7zXZ\x00\x00"[..], ArchiveKind::Xz),
        ] {
            assert_eq!(archive_kind(bytes), Some(kind));
            let err = list_archive(bytes).unwrap_err();
            assert!(err.to_string().starts_with("unsupported archive"), "{err}");
        }
        assert_eq!(archive_kind(SRT), None);
        assert_eq!(list_archive(SRT), Err(ArchiveError::NotAnArchive));
    }
}
