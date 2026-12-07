//! `POST /links/preview` and `POST /events/{id}/links/import`.
//!
//! Preview statically parses an HTML page: it never executes scripts and never
//! downloads the files it finds. Import re-validates every selected URL, downloads
//! the file through the SSRF-safe fetcher, checks its magic bytes, and stores it in
//! S3 as a regular `e_brain` attachment.

use std::collections::HashSet;
use std::io::Cursor;

use axum::Json;
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::Response;
use chrono::Utc;
use scraper::{ElementRef, Html, Selector};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use url::Url;
use uuid::Uuid;

use crate::shared::attachments::{
    AttachmentView, MAX_FILE_BYTES, MAX_FILES_PER_EVENT, MAX_TOTAL_BYTES_PER_EVENT, delete_row,
    finalize_ready, ready_usage, storage_key,
};
use crate::shared::error::AppError;
use crate::shared::link_fetch::{LinkFetcher, MAX_DOWNLOAD_BYTES, parse_url};
use crate::shared::state::AppState;
use crate::shared::storage::ObjectStorage;

/// Maximum number of candidate URLs accepted in one import request.
const MAX_REQUEST_URLS: usize = 30;
/// Maximum number of candidates returned by preview.
const MAX_CANDIDATES: usize = 30;
const MAX_TITLE_CHARS: usize = 300;
const MAX_DESCRIPTION_CHARS: usize = 2000;
const MAX_SITE_NAME_CHARS: usize = 200;
const MAX_URL_CHARS: usize = 2048;
const DOCX_MAX_ENTRIES: usize = 2000;
const DOCX_MAX_UNCOMPRESSED: u64 = 100 * 1024 * 1024;

const IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "avif"];
const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "m4a", "ogg", "oga", "opus", "wav", "aac", "flac", "weba",
];
const DOCUMENT_EXTENSIONS: &[&str] = &["pdf", "doc", "docx"];

/// Request body for a link preview.
#[derive(Debug, Deserialize)]
pub(crate) struct PreviewLinkRequest {
    pub(crate) url: String,
}

/// Metadata shown above the file list.
#[derive(Debug, Default, Serialize)]
pub(crate) struct PageMetadata {
    pub(crate) title: Option<String>,
    pub(crate) description: Option<String>,
    pub(crate) site_name: Option<String>,
    pub(crate) image_url: Option<String>,
}

/// One file found on the page.
#[derive(Debug, Serialize)]
pub(crate) struct LinkCandidate {
    pub(crate) url: String,
    pub(crate) kind: CandidateKind,
    pub(crate) content_type_guess: String,
    pub(crate) name: Option<String>,
    pub(crate) width: Option<u32>,
    pub(crate) height: Option<u32>,
}

/// What kind of file a candidate is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum CandidateKind {
    Image,
    Audio,
    Document,
}

impl CandidateKind {
    fn default_content_type(self) -> &'static str {
        match self {
            Self::Image => "image/*",
            Self::Audio => "audio/*",
            Self::Document => "application/octet-stream",
        }
    }
}

/// Response of a successful preview.
#[derive(Debug, Serialize)]
pub(crate) struct PreviewLinkResponse {
    pub(crate) url: String,
    pub(crate) metadata: PageMetadata,
    pub(crate) files: Vec<LinkCandidate>,
}

/// Request body for importing selected files.
#[derive(Debug, Deserialize)]
pub(crate) struct ImportLinksRequest {
    pub(crate) urls: Vec<String>,
}

/// Query for the file preview endpoint.
#[derive(Debug, Deserialize)]
pub(crate) struct PreviewFileQuery {
    pub(crate) url: String,
}

/// Result of importing one URL.
#[derive(Debug, Serialize)]
pub(crate) struct ImportItemResult {
    pub(crate) url: String,
    pub(crate) status: &'static str,
    pub(crate) attachment: Option<AttachmentView>,
    pub(crate) error: Option<String>,
}

/// Partial-success response of the import endpoint.
#[derive(Debug, Serialize)]
pub(crate) struct ImportLinksResponse {
    pub(crate) results: Vec<ImportItemResult>,
}

/// A pending row reserved before network work starts.
struct Reservation {
    url: String,
    id: Uuid,
    storage_key: String,
    file_name: String,
}

/// A file type accepted by the importer.
#[derive(Debug, Clone, Copy)]
struct DetectedFile {
    content_type: &'static str,
    extension: &'static str,
    kind: CandidateKind,
}

const JPEG: DetectedFile = DetectedFile {
    content_type: "image/jpeg",
    extension: "jpg",
    kind: CandidateKind::Image,
};
const PNG: DetectedFile = DetectedFile {
    content_type: "image/png",
    extension: "png",
    kind: CandidateKind::Image,
};
const GIF: DetectedFile = DetectedFile {
    content_type: "image/gif",
    extension: "gif",
    kind: CandidateKind::Image,
};
const WEBP: DetectedFile = DetectedFile {
    content_type: "image/webp",
    extension: "webp",
    kind: CandidateKind::Image,
};
const AVIF: DetectedFile = DetectedFile {
    content_type: "image/avif",
    extension: "avif",
    kind: CandidateKind::Image,
};
const PDF: DetectedFile = DetectedFile {
    content_type: "application/pdf",
    extension: "pdf",
    kind: CandidateKind::Document,
};
const DOC: DetectedFile = DetectedFile {
    content_type: "application/msword",
    extension: "doc",
    kind: CandidateKind::Document,
};
const DOCX: DetectedFile = DetectedFile {
    content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
    kind: CandidateKind::Document,
};
const MP3: DetectedFile = DetectedFile {
    content_type: "audio/mpeg",
    extension: "mp3",
    kind: CandidateKind::Audio,
};
const M4A: DetectedFile = DetectedFile {
    content_type: "audio/mp4",
    extension: "m4a",
    kind: CandidateKind::Audio,
};
const OGG: DetectedFile = DetectedFile {
    content_type: "audio/ogg",
    extension: "ogg",
    kind: CandidateKind::Audio,
};
const WAV: DetectedFile = DetectedFile {
    content_type: "audio/wav",
    extension: "wav",
    kind: CandidateKind::Audio,
};
const AAC: DetectedFile = DetectedFile {
    content_type: "audio/aac",
    extension: "aac",
    kind: CandidateKind::Audio,
};
const FLAC: DetectedFile = DetectedFile {
    content_type: "audio/flac",
    extension: "flac",
    kind: CandidateKind::Audio,
};

/// `POST /links/preview` — fetches a page and lists its metadata and files.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] when the URL violates the fetch policy and
/// [`AppError::Upstream`] when the page cannot be fetched.
pub(crate) async fn preview_link(
    State(state): State<AppState>,
    Json(request): Json<PreviewLinkRequest>,
) -> Result<Json<PreviewLinkResponse>, AppError> {
    if request.url.trim().is_empty() || request.url.chars().count() > MAX_URL_CHARS {
        return Err(AppError::BadRequest(
            "the link is empty or too long".to_owned(),
        ));
    }

    let page = state.link_fetcher.fetch_page(&request.url).await?;

    Ok(Json(extract_preview(&page.url, &page.html)))
}

/// `GET /links/file` — streams one previewable candidate through the safe fetcher.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] when the URL or file type is not previewable
/// and [`AppError::Upstream`] when the download fails.
pub(crate) async fn preview_file(
    State(state): State<AppState>,
    Query(query): Query<PreviewFileQuery>,
) -> Result<Response, AppError> {
    if query.url.trim().is_empty() || query.url.chars().count() > MAX_URL_CHARS {
        return Err(AppError::BadRequest(
            "the link is empty or too long".to_owned(),
        ));
    }

    let downloaded = state
        .link_fetcher
        .download(&query.url, MAX_DOWNLOAD_BYTES)
        .await?;
    let detected = detect_file(&downloaded.bytes).ok_or_else(|| {
        AppError::BadRequest("the file type is not supported for preview".to_owned())
    })?;

    if !is_previewable(detected) {
        return Err(AppError::BadRequest(
            "preview is available only for images, audio, and PDF".to_owned(),
        ));
    }
    if let Some(extension) = path_extension(&downloaded.url)
        && let Some(expected_kind) = classify_extension(&extension)
        && expected_kind != detected.kind
    {
        return Err(AppError::BadRequest(
            "the file content does not match its extension".to_owned(),
        ));
    }
    if server_type_conflicts(downloaded.content_type.as_deref(), detected) {
        return Err(AppError::BadRequest(
            "the file type reported by the server does not match its content".to_owned(),
        ));
    }

    preview_response(detected, downloaded.bytes)
}

/// Whether a detected file can be shown in the browser preview.
fn is_previewable(file: DetectedFile) -> bool {
    let family = file.content_type.split('/').next().unwrap_or_default();

    family == "image" || family == "audio" || file.content_type == PDF.content_type
}

/// Builds an inline response with headers that prevent content sniffing.
fn preview_response(file: DetectedFile, bytes: Vec<u8>) -> Result<Response, AppError> {
    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", file.content_type)
        .header("content-disposition", "inline")
        .header("x-content-type-options", "nosniff")
        .header("cache-control", "private, max-age=300")
        .body(Body::from(bytes))
        .map_err(|error| {
            AppError::Upstream(format!("could not build the preview response: {error}"))
        })
}

/// `POST /events/{id}/links/import` — stores the selected files as attachments.
///
/// # Errors
///
/// Returns [`AppError::Storage`] when storage is not configured, [`AppError::NotFound`]
/// when the event does not exist, and [`AppError::BadRequest`] for invalid selections.
pub(crate) async fn import_links(
    State(state): State<AppState>,
    Path(event_id): Path<Uuid>,
    Json(request): Json<ImportLinksRequest>,
) -> Result<Json<ImportLinksResponse>, AppError> {
    let storage = state
        .storage
        .as_deref()
        .ok_or_else(|| AppError::Storage("attachment storage is not configured".to_owned()))?;
    let urls = normalize_urls(request.urls)?;
    ensure_event_exists(&state.db, event_id).await?;

    let (reservations, mut results) = reserve_slots(&state.db, event_id, &urls).await?;
    let mut remaining = MAX_TOTAL_BYTES_PER_EVENT - ready_usage(&state.db, event_id).await?;

    for reservation in &reservations {
        let max_bytes = remaining.clamp(0, MAX_FILE_BYTES) as usize;
        if max_bytes == 0 {
            cleanup_reservation(&state.db, storage, reservation).await;
            results.push(ImportItemResult::failed(
                &reservation.url,
                "attachments would exceed the 100 MiB total limit",
            ));
            continue;
        }

        match import_one(
            &state.db,
            storage,
            &state.link_fetcher,
            event_id,
            reservation,
            max_bytes,
        )
        .await
        {
            Ok(attachment) => {
                remaining -= attachment.size_bytes;
                results.push(ImportItemResult::imported(&reservation.url, attachment));
            }
            Err(error) => {
                cleanup_reservation(&state.db, storage, reservation).await;
                results.push(ImportItemResult::failed(
                    &reservation.url,
                    error.to_string(),
                ));
            }
        }
    }

    Ok(Json(ImportLinksResponse { results }))
}

impl ImportItemResult {
    fn imported(url: &str, attachment: AttachmentView) -> Self {
        Self {
            url: url.to_owned(),
            status: "imported",
            attachment: Some(attachment),
            error: None,
        }
    }

    fn failed(url: &str, error: impl Into<String>) -> Self {
        Self {
            url: url.to_owned(),
            status: "failed",
            attachment: None,
            error: Some(error.into()),
        }
    }
}

fn normalize_urls(raw: Vec<String>) -> Result<Vec<String>, AppError> {
    let mut seen = HashSet::new();
    let mut urls = Vec::new();

    for value in raw {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.chars().count() > MAX_URL_CHARS {
            return Err(AppError::BadRequest(
                "one of the links is too long".to_owned(),
            ));
        }
        parse_url(trimmed, false)?;
        if seen.insert(trimmed.to_owned()) {
            urls.push(trimmed.to_owned());
        }
    }

    if urls.is_empty() {
        return Err(AppError::BadRequest(
            "select at least one file to import".to_owned(),
        ));
    }
    if urls.len() > MAX_REQUEST_URLS {
        return Err(AppError::BadRequest(format!(
            "at most {MAX_REQUEST_URLS} files can be imported at once"
        )));
    }

    Ok(urls)
}

async fn ensure_event_exists(pool: &SqlitePool, event_id: Uuid) -> Result<(), AppError> {
    let exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM memory_events WHERE id = ?")
        .bind(event_id)
        .fetch_optional(pool)
        .await?;

    if exists.is_none() {
        return Err(AppError::NotFound(format!(
            "memory event {event_id} does not exist"
        )));
    }

    Ok(())
}

async fn reserve_slots(
    pool: &SqlitePool,
    event_id: Uuid,
    urls: &[String],
) -> Result<(Vec<Reservation>, Vec<ImportItemResult>), AppError> {
    let mut transaction = pool.begin().await?;
    let (mut slots, total_bytes): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), COALESCE(SUM(size_bytes), 0) FROM memory_attachments \
         WHERE memory_event_id = ? AND owner = 'e_brain' AND status IN ('pending', 'ready')",
    )
    .bind(event_id)
    .fetch_one(&mut *transaction)
    .await?;

    let mut reservations = Vec::new();
    let mut failures = Vec::new();

    for url in urls {
        if slots >= MAX_FILES_PER_EVENT {
            failures.push(ImportItemResult::failed(
                url,
                format!("an event can have at most {MAX_FILES_PER_EVENT} attachments"),
            ));
            continue;
        }
        if total_bytes >= MAX_TOTAL_BYTES_PER_EVENT {
            failures.push(ImportItemResult::failed(
                url,
                "attachments would exceed the 100 MiB total limit",
            ));
            continue;
        }

        let id = Uuid::now_v7();
        let (file_name, content_type) = hints_from_url(url);
        let key = storage_key(event_id, id);
        let created_at = Utc::now();

        sqlx::query(
            "INSERT INTO memory_attachments (id, memory_event_id, file_name, content_type, \
             size_bytes, storage_key, owner, status, created_at) \
             VALUES (?, ?, ?, ?, 0, ?, 'e_brain', 'pending', ?)",
        )
        .bind(id)
        .bind(event_id)
        .bind(file_name.as_str())
        .bind(content_type.as_str())
        .bind(key.as_str())
        .bind(created_at)
        .execute(&mut *transaction)
        .await?;

        slots += 1;
        reservations.push(Reservation {
            url: url.clone(),
            id,
            storage_key: key,
            file_name,
        });
    }

    transaction.commit().await?;

    Ok((reservations, failures))
}

async fn import_one(
    pool: &SqlitePool,
    storage: &dyn ObjectStorage,
    fetcher: &LinkFetcher,
    event_id: Uuid,
    reservation: &Reservation,
    max_bytes: usize,
) -> Result<AttachmentView, AppError> {
    let downloaded = fetcher.download(&reservation.url, max_bytes).await?;
    let detected = detect_file(&downloaded.bytes).ok_or_else(|| {
        AppError::BadRequest("the file type is not supported for attachments".to_owned())
    })?;

    if let Some(extension) = path_extension(&downloaded.url)
        && let Some(expected_kind) = classify_extension(&extension)
        && expected_kind != detected.kind
    {
        return Err(AppError::BadRequest(
            "the file content does not match its extension".to_owned(),
        ));
    }

    if server_type_conflicts(downloaded.content_type.as_deref(), detected) {
        return Err(AppError::BadRequest(
            "the file type reported by the server does not match its content".to_owned(),
        ));
    }

    let size_bytes = i64::try_from(downloaded.bytes.len())
        .map_err(|_| AppError::BadRequest("the file is too large".to_owned()))?;
    if size_bytes <= 0 || size_bytes > MAX_FILE_BYTES {
        return Err(AppError::BadRequest(
            "the file size is outside the allowed range".to_owned(),
        ));
    }

    let source_name =
        file_name_from_url(&downloaded.url).unwrap_or_else(|| reservation.file_name.clone());
    let file_name = with_extension(&source_name, detected.extension);

    storage
        .put_object(
            &reservation.storage_key,
            detected.content_type,
            &downloaded.bytes,
        )
        .await?;

    if let Err(error) = finalize_ready(
        pool,
        event_id,
        reservation.id,
        &file_name,
        detected.content_type,
        size_bytes,
    )
    .await
    {
        if let Err(cleanup) = storage.delete(&reservation.storage_key).await {
            tracing::warn!(%cleanup, "failed to remove an object after a rejected import");
        }
        return Err(error);
    }

    Ok(AttachmentView {
        id: reservation.id,
        file_name,
        content_type: detected.content_type.to_owned(),
        size_bytes,
        owner: "e_brain".to_owned(),
        created_at: Utc::now(),
    })
}

async fn cleanup_reservation(
    pool: &SqlitePool,
    storage: &dyn ObjectStorage,
    reservation: &Reservation,
) {
    if let Err(error) = delete_row(pool, reservation.id).await {
        tracing::warn!(attachment_id = %reservation.id, %error, "failed to remove a pending import row");
    }
    if let Err(error) = storage.delete(&reservation.storage_key).await {
        tracing::warn!(attachment_id = %reservation.id, %error, "failed to remove an import object");
    }
}

/// Extracts metadata and candidate files from a static HTML document.
fn extract_preview(page_url: &Url, html: &str) -> PreviewLinkResponse {
    let document = Html::parse_document(html);

    let title = meta_content(&document, "og:title")
        .or_else(|| meta_content(&document, "twitter:title"))
        .or_else(|| element_text(&document, "title"))
        .map(|value| truncate(value, MAX_TITLE_CHARS));
    let description = meta_content(&document, "og:description")
        .or_else(|| meta_content(&document, "description"))
        .or_else(|| meta_content(&document, "twitter:description"))
        .map(|value| truncate(value, MAX_DESCRIPTION_CHARS));
    let site_name = meta_content(&document, "og:site_name")
        .map(|value| truncate(value, MAX_SITE_NAME_CHARS))
        .or_else(|| page_url.host_str().map(str::to_owned));
    let image_url = meta_content(&document, "og:image")
        .or_else(|| meta_content(&document, "twitter:image"))
        .and_then(|raw| resolve_url(page_url, &raw))
        .map(|mut url| {
            url.set_fragment(None);
            url.to_string()
        });

    let mut candidates = Vec::new();
    let mut seen = HashSet::new();

    if let Some(image) = &image_url {
        push_candidate(
            &mut candidates,
            &mut seen,
            page_url,
            image,
            CandidateKind::Image,
            None,
            None,
        );
    }

    for element in document.select(&selector("img")) {
        if !dimensions_ok(&element) {
            continue;
        }
        let width = element.value().attr("width").and_then(parse_dimension);
        let height = element.value().attr("height").and_then(parse_dimension);

        for raw in image_sources(&element) {
            push_candidate(
                &mut candidates,
                &mut seen,
                page_url,
                &raw,
                CandidateKind::Image,
                width,
                height,
            );
        }
    }

    for element in document.select(&selector("picture source[srcset]")) {
        if let Some(first) = element.value().attr("srcset").and_then(first_srcset_url) {
            push_candidate(
                &mut candidates,
                &mut seen,
                page_url,
                first,
                CandidateKind::Image,
                None,
                None,
            );
        }
    }

    for element in document.select(&selector("audio[src], audio source[src]")) {
        if let Some(src) = element.value().attr("src") {
            push_candidate(
                &mut candidates,
                &mut seen,
                page_url,
                src,
                CandidateKind::Audio,
                None,
                None,
            );
        }
    }

    for element in document.select(&selector("a[href], embed[src], object[data], iframe[src]")) {
        let raw = element
            .value()
            .attr("href")
            .or_else(|| element.value().attr("src"))
            .or_else(|| element.value().attr("data"));
        let Some(raw) = raw else {
            continue;
        };
        let Some(url) = resolve_url(page_url, raw) else {
            continue;
        };
        let Some(extension) = path_extension(&url) else {
            continue;
        };
        let Some(kind) = classify_extension(&extension) else {
            continue;
        };

        push_candidate(&mut candidates, &mut seen, page_url, raw, kind, None, None);
    }

    PreviewLinkResponse {
        url: page_url.to_string(),
        metadata: PageMetadata {
            title,
            description,
            site_name,
            image_url,
        },
        files: candidates,
    }
}

fn selector(css: &str) -> Selector {
    Selector::parse(css).expect("static CSS selector is valid")
}

fn meta_content(document: &Html, key: &str) -> Option<String> {
    let css = format!("meta[property=\"{key}\"], meta[name=\"{key}\"]");
    let selector = selector(&css);
    document
        .select(&selector)
        .next()
        .and_then(|element| element.value().attr("content"))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

fn element_text(document: &Html, css: &str) -> Option<String> {
    let selector = selector(css);
    document
        .select(&selector)
        .next()
        .map(|element| element.text().collect::<String>().trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn image_sources(element: &ElementRef<'_>) -> Vec<String> {
    let mut sources = Vec::new();
    if let Some(src) = element.value().attr("src") {
        sources.push(src.to_owned());
    }
    if let Some(first) = element.value().attr("srcset").and_then(first_srcset_url) {
        sources.push(first.to_owned());
    }

    sources
}

fn first_srcset_url(value: &str) -> Option<&str> {
    value
        .split(',')
        .next()?
        .split_whitespace()
        .next()
        .filter(|url| !url.is_empty())
}

fn dimensions_ok(element: &ElementRef<'_>) -> bool {
    let width = element.value().attr("width").and_then(parse_dimension);
    let height = element.value().attr("height").and_then(parse_dimension);

    !(width.is_some_and(|value| value < 100) || height.is_some_and(|value| value < 100))
}

fn parse_dimension(value: &str) -> Option<u32> {
    value
        .trim()
        .trim_end_matches("px")
        .trim()
        .parse::<u32>()
        .ok()
}

fn push_candidate(
    candidates: &mut Vec<LinkCandidate>,
    seen: &mut HashSet<String>,
    base: &Url,
    raw: &str,
    kind: CandidateKind,
    width: Option<u32>,
    height: Option<u32>,
) {
    if candidates.len() >= MAX_CANDIDATES {
        return;
    }
    let Some(mut url) = resolve_url(base, raw) else {
        return;
    };
    if kind == CandidateKind::Image && path_extension(&url).as_deref() == Some("svg") {
        return;
    }
    url.set_fragment(None);
    let key = url.to_string();
    if key.chars().count() > MAX_URL_CHARS || !seen.insert(key.clone()) {
        return;
    }

    let content_type_guess = path_extension(&url)
        .as_deref()
        .and_then(guess_content_type)
        .unwrap_or_else(|| kind.default_content_type())
        .to_owned();

    candidates.push(LinkCandidate {
        url: key,
        kind,
        content_type_guess,
        name: file_name_from_url(&url),
        width,
        height,
    });
}

fn resolve_url(base: &Url, raw: &str) -> Option<Url> {
    let raw = raw.trim();
    if raw.is_empty() || raw.starts_with('#') {
        return None;
    }

    let lowered = raw.to_ascii_lowercase();
    if ["data:", "blob:", "javascript:", "mailto:", "tel:"]
        .iter()
        .any(|prefix| lowered.starts_with(prefix))
    {
        return None;
    }

    let url = base.join(raw).ok()?;
    matches!(url.scheme(), "http" | "https").then_some(url)
}

fn classify_extension(extension: &str) -> Option<CandidateKind> {
    if IMAGE_EXTENSIONS.contains(&extension) {
        Some(CandidateKind::Image)
    } else if AUDIO_EXTENSIONS.contains(&extension) {
        Some(CandidateKind::Audio)
    } else if DOCUMENT_EXTENSIONS.contains(&extension) {
        Some(CandidateKind::Document)
    } else {
        None
    }
}

fn guess_content_type(extension: &str) -> Option<&'static str> {
    Some(match extension {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "weba" => "audio/webm",
        "pdf" => "application/pdf",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        _ => return None,
    })
}

fn path_extension(url: &Url) -> Option<String> {
    let name = url.path_segments()?.next_back()?;
    let dot = name.rfind('.')?;
    let extension = name[dot + 1..].to_ascii_lowercase();

    if extension.is_empty() || extension.len() > 8 {
        None
    } else {
        Some(extension)
    }
}

fn file_name_from_url(url: &Url) -> Option<String> {
    let segment = url.path_segments()?.rfind(|segment| !segment.is_empty())?;
    let decoded = percent_encoding::percent_decode_str(segment).decode_utf8_lossy();

    crate::shared::attachments::clean_file_name(&decoded)
}

fn hints_from_url(raw: &str) -> (String, String) {
    let Ok(url) = Url::parse(raw) else {
        return ("download".to_owned(), "application/octet-stream".to_owned());
    };
    let file_name = file_name_from_url(&url).unwrap_or_else(|| "download".to_owned());
    let content_type = path_extension(&url)
        .as_deref()
        .and_then(guess_content_type)
        .unwrap_or("application/octet-stream")
        .to_owned();

    (file_name, content_type)
}

fn with_extension(file_name: &str, extension: &str) -> String {
    let stem = match file_name.rfind('.') {
        Some(index) if index > 0 => &file_name[..index],
        _ => file_name,
    };
    let budget = 255usize.saturating_sub(extension.len() + 1);
    let stem: String = stem.chars().take(budget).collect();
    let stem = if stem.is_empty() {
        "download"
    } else {
        stem.as_str()
    };

    format!("{stem}.{extension}")
}

fn truncate(value: String, max_chars: usize) -> String {
    if value.chars().count() <= max_chars {
        return value;
    }

    let mut truncated: String = value.chars().take(max_chars).collect();
    truncated.push('…');

    truncated
}

fn detect_file(bytes: &[u8]) -> Option<DetectedFile> {
    if bytes.starts_with(b"%PDF-") {
        return Some(PDF);
    }
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) {
        return Some(DOC);
    }
    if bytes.starts_with(b"PK\x03\x04") {
        return detect_docx(bytes);
    }
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some(PNG);
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some(JPEG);
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some(GIF);
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" {
        match &bytes[8..12] {
            b"WEBP" => return Some(WEBP),
            b"WAVE" => return Some(WAV),
            _ => {}
        }
    }
    if bytes.starts_with(b"OggS") {
        return Some(OGG);
    }
    if bytes.starts_with(b"fLaC") {
        return Some(FLAC);
    }
    if bytes.starts_with(b"ID3") {
        return Some(MP3);
    }
    if bytes.len() >= 2 && bytes[0] == 0xFF && (bytes[1] & 0xF6) == 0xF0 {
        return Some(AAC);
    }
    if bytes.len() >= 2 && bytes[0] == 0xFF && (bytes[1] & 0xE0) == 0xE0 {
        return Some(MP3);
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brands = &bytes[8..bytes.len().min(40)];
        if brands
            .windows(4)
            .any(|brand| brand == b"avif" || brand == b"avis")
        {
            return Some(AVIF);
        }
        if brands
            .windows(4)
            .any(|brand| brand == b"M4A " || brand == b"M4B ")
        {
            return Some(M4A);
        }
    }

    detect_with_infer(bytes)
}

fn detect_docx(bytes: &[u8]) -> Option<DetectedFile> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
    if archive.len() > DOCX_MAX_ENTRIES {
        return None;
    }

    let mut uncompressed = 0u64;
    for index in 0..archive.len() {
        let entry = archive.by_index_raw(index).ok()?;
        uncompressed = uncompressed.saturating_add(entry.size());
        if uncompressed > DOCX_MAX_UNCOMPRESSED {
            return None;
        }
    }

    archive.by_name("[Content_Types].xml").ok()?;

    Some(DOCX)
}

fn detect_with_infer(bytes: &[u8]) -> Option<DetectedFile> {
    let detected = infer::get(bytes)?;

    match detected.mime_type() {
        "image/jpeg" => Some(JPEG),
        "image/png" => Some(PNG),
        "image/gif" => Some(GIF),
        "image/webp" => Some(WEBP),
        "image/avif" => Some(AVIF),
        "application/pdf" => Some(PDF),
        "audio/mpeg" => Some(MP3),
        "audio/mp4" => Some(M4A),
        "audio/ogg" => Some(OGG),
        "audio/wav" | "audio/x-wav" => Some(WAV),
        "audio/aac" => Some(AAC),
        "audio/flac" | "audio/x-flac" => Some(FLAC),
        _ => None,
    }
}

fn server_type_conflicts(server: Option<&str>, detected: DetectedFile) -> bool {
    let Some(server) = server.and_then(first_mime) else {
        return false;
    };
    if server == "application/octet-stream" || server == "binary/octet-stream" {
        return false;
    }

    let server_top = server.split('/').next().unwrap_or_default();
    let detected_top = detected.content_type.split('/').next().unwrap_or_default();
    if server_top != detected_top {
        return true;
    }

    if detected_top == "application" && server != detected.content_type {
        let zip_docx = server == "application/zip" && detected.content_type == DOCX.content_type;
        return !zip_docx;
    }

    false
}

fn first_mime(value: &str) -> Option<&str> {
    value
        .split(';')
        .next()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;
    use crate::db;

    fn page() -> Url {
        Url::parse("https://example.com/articles/post").expect("test page URL parses")
    }

    #[test]
    fn extracts_metadata_with_og_precedence() {
        let html = r#"
            <html>
              <head>
                <title>Plain title</title>
                <meta property="og:title" content="OG title">
                <meta name="description" content="Plain description">
                <meta property="og:description" content="OG description">
                <meta property="og:site_name" content="Example">
                <meta property="og:image" content="/cover.png">
              </head>
              <body><p>text</p></body>
            </html>
        "#;

        let preview = extract_preview(&page(), html);

        assert_eq!(preview.metadata.title.as_deref(), Some("OG title"));
        assert_eq!(
            preview.metadata.description.as_deref(),
            Some("OG description")
        );
        assert_eq!(preview.metadata.site_name.as_deref(), Some("Example"));
        assert_eq!(
            preview.metadata.image_url.as_deref(),
            Some("https://example.com/cover.png")
        );
        assert_eq!(preview.files.len(), 1);
        assert_eq!(preview.files[0].url, "https://example.com/cover.png");
    }

    #[test]
    fn collects_media_and_filters_icons() {
        let html = r#"
            <html><body>
              <img src="/photo.jpg" width="800" height="600" alt="">
              <img src="/img/icon.png" width="16" height="16" alt="">
              <img src="/small.png" height="40" alt="">
              <img src="data:image/png;base64,xxx" alt="">
              <img src="/vector.svg" alt="">
              <img srcset="/large.webp 2x, /small.webp 1x" alt="">
              <audio src="/sound.mp3"></audio>
              <audio><source src="/voice.ogg"></audio>
              <a href="/report.pdf">PDF</a>
              <a href="/notes.docx">Word</a>
              <a href="/other.html">Page</a>
              <iframe src="/embedded.pdf"></iframe>
              <a href="https://cdn.example.net/audio/track.m4a">Track</a>
            </body></html>
        "#;

        let preview = extract_preview(&page(), html);
        let urls: Vec<&str> = preview.files.iter().map(|file| file.url.as_str()).collect();

        assert!(urls.contains(&"https://example.com/photo.jpg"));
        assert!(urls.contains(&"https://example.com/large.webp"));
        assert!(urls.contains(&"https://example.com/sound.mp3"));
        assert!(urls.contains(&"https://example.com/voice.ogg"));
        assert!(urls.contains(&"https://example.com/report.pdf"));
        assert!(urls.contains(&"https://example.com/notes.docx"));
        assert!(urls.contains(&"https://example.com/embedded.pdf"));
        assert!(urls.contains(&"https://cdn.example.net/audio/track.m4a"));
        assert!(!urls.contains(&"https://example.com/img/icon.png"));
        assert!(!urls.contains(&"https://example.com/small.png"));
        assert!(!urls.contains(&"https://example.com/vector.svg"));
        assert!(!urls.contains(&"https://example.com/other.html"));
        assert!(!urls.iter().any(|url| url.starts_with("data:")));
    }

    #[test]
    fn caps_candidates_and_deduplicates() {
        let mut html = String::from("<html><body>");
        for index in 0..40 {
            html.push_str(&format!("<img src=\"/image-{index}.png\" width=\"200\">"));
        }
        html.push_str("<img src=\"/image-0.png\" width=\"200\"></body></html>");

        let preview = extract_preview(&page(), &html);

        assert_eq!(preview.files.len(), MAX_CANDIDATES);
    }

    #[test]
    fn detects_supported_magic_bytes() {
        let png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];
        assert_eq!(
            detect_file(&png).map(|file| file.content_type),
            Some("image/png")
        );

        let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0, 0];
        assert_eq!(
            detect_file(&jpeg).map(|file| file.content_type),
            Some("image/jpeg")
        );

        let pdf = b"%PDF-1.7\n";
        assert_eq!(
            detect_file(pdf).map(|file| file.content_type),
            Some("application/pdf")
        );

        let doc = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
        assert_eq!(
            detect_file(&doc).map(|file| file.content_type),
            Some("application/msword")
        );

        let gif = b"GIF89a....";
        assert_eq!(
            detect_file(gif).map(|file| file.content_type),
            Some("image/gif")
        );

        let webp = b"RIFF\x00\x00\x00\x00WEBPVP8 ";
        assert_eq!(
            detect_file(webp).map(|file| file.content_type),
            Some("image/webp")
        );

        let audio = b"ID3\x04\x00\x00";
        assert_eq!(
            detect_file(audio).map(|file| file.content_type),
            Some("audio/mpeg")
        );
    }

    #[test]
    fn rejects_unknown_and_script_bytes() {
        assert!(detect_file(b"<html><script>alert(1)</script></html>").is_none());
        assert!(detect_file(b"plain text").is_none());
        assert!(detect_file(b"").is_none());
    }

    #[test]
    fn detects_docx_and_guards_zip_bombs() {
        let docx = docx_bytes(1);
        assert_eq!(
            detect_file(&docx).map(|file| file.content_type),
            Some(DOCX.content_type)
        );

        let zip_without_types = plain_zip_bytes("hello.txt", b"hello");
        assert!(detect_file(&zip_without_types).is_none());
    }

    #[test]
    fn rejects_mismatched_server_type() {
        assert!(server_type_conflicts(Some("text/html"), JPEG));
        assert!(server_type_conflicts(Some("audio/ogg"), JPEG));
        assert!(server_type_conflicts(Some("application/pdf"), DOC));
        assert!(!server_type_conflicts(Some("image/jpeg"), JPEG));
        assert!(!server_type_conflicts(
            Some("application/octet-stream"),
            DOCX
        ));
        assert!(!server_type_conflicts(Some("application/zip"), DOCX));
        assert!(!server_type_conflicts(None, PNG));
    }

    #[test]
    fn normalizes_extensions_and_names() {
        assert_eq!(with_extension("photo.jpeg", "jpg"), "photo.jpg");
        assert_eq!(with_extension("download", "pdf"), "download.pdf");
        assert_eq!(with_extension(".hidden", "png"), ".hidden.png");
        assert_eq!(
            file_name_from_url(
                &Url::parse("https://example.com/files/report%20final.pdf").expect("URL parses")
            )
            .as_deref(),
            Some("report final.pdf")
        );
    }

    #[test]
    fn preview_is_limited_to_images_audio_and_pdf() {
        assert!(is_previewable(JPEG));
        assert!(is_previewable(AVIF));
        assert!(is_previewable(MP3));
        assert!(is_previewable(FLAC));
        assert!(is_previewable(PDF));
        assert!(!is_previewable(DOC));
        assert!(!is_previewable(DOCX));
    }

    #[test]
    fn preview_response_sets_security_headers() {
        let response = preview_response(PNG, vec![1, 2, 3]).expect("preview response builds");
        let header = |name: &str| {
            response
                .headers()
                .get(name)
                .and_then(|value| value.to_str().ok())
        };

        assert_eq!(header("content-type"), Some("image/png"));
        assert_eq!(header("content-disposition"), Some("inline"));
        assert_eq!(header("x-content-type-options"), Some("nosniff"));
        assert_eq!(header("cache-control"), Some("private, max-age=300"));
    }

    #[tokio::test]
    async fn reserves_slots_up_to_the_event_limit() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let urls: Vec<String> = (0..12)
            .map(|index| format!("https://example.com/file-{index}.png"))
            .collect();

        let (reservations, failures) = reserve_slots(&pool, event_id, &urls)
            .await
            .expect("reservation succeeds");

        assert_eq!(
            reservations.len(),
            usize::try_from(MAX_FILES_PER_EVENT).expect("limit fits")
        );
        assert_eq!(failures.len(), 2);
        assert!(failures.iter().all(|item| item.status == "failed"));
    }

    async fn test_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("in-memory sqlite connects");

        db::migrate(&pool).await.expect("migrations apply");
        pool
    }

    async fn insert_event(pool: &SqlitePool) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, payload, entity_refs) \
             VALUES (?, ?, NULL, ?, 'test', NULL, 'title', 'content', '{}', '[]')",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .execute(pool)
        .await
        .expect("event insert succeeds");

        id
    }

    fn docx_bytes(entries: usize) -> Vec<u8> {
        use std::io::Write;

        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            let options = zip::write::SimpleFileOptions::default();
            writer
                .start_file("[Content_Types].xml", options)
                .expect("docx entry starts");
            writer.write_all(b"<Types/>").expect("docx entry writes");
            for index in 0..entries {
                writer
                    .start_file(format!("word/document-{index}.xml"), options)
                    .expect("docx entry starts");
                writer.write_all(b"<w/>").expect("docx entry writes");
            }
            writer.finish().expect("docx zip finishes");
        }

        cursor.into_inner()
    }

    fn plain_zip_bytes(name: &str, contents: &[u8]) -> Vec<u8> {
        use std::io::Write;

        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            writer
                .start_file(name, zip::write::SimpleFileOptions::default())
                .expect("zip entry starts");
            writer.write_all(contents).expect("zip entry writes");
            writer.finish().expect("zip finishes");
        }

        cursor.into_inner()
    }
}
