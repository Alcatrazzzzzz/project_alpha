//! S3-compatible object storage shared with the scheduler.

use std::time::Duration;

use async_trait::async_trait;
use aws_config::BehaviorVersion;
use aws_sdk_s3::Client;
use aws_sdk_s3::config::{Credentials, Region};
use aws_sdk_s3::presigning::PresigningConfig;
use chrono::{DateTime, Utc};

use crate::config::StorageConfig;
use crate::shared::error::AppError;

/// How the browser should treat a presigned download.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Disposition {
    /// Render in place, for previews and playback.
    Inline,
    /// Save to disk.
    Attachment,
}

/// Presigned upload details returned to the browser.
#[derive(Debug, Clone)]
pub(crate) struct UploadTicket {
    /// Presigned URL.
    pub(crate) url: String,
    /// HTTP method the browser must use.
    pub(crate) method: &'static str,
    /// Headers the browser must send with the upload.
    pub(crate) headers: Vec<(String, String)>,
    /// When the ticket stops working.
    pub(crate) expires_at: DateTime<Utc>,
}

/// Presigned download details returned to the browser.
#[derive(Debug, Clone)]
pub(crate) struct DownloadTicket {
    /// Presigned URL.
    pub(crate) url: String,
    /// When the ticket stops working.
    pub(crate) expires_at: DateTime<Utc>,
}

/// Object metadata read back from storage.
#[derive(Debug, Clone)]
pub(crate) struct StoredObject {
    /// Actual object size in bytes.
    pub(crate) size_bytes: i64,
    /// Content type reported by storage, when present.
    pub(crate) content_type: Option<String>,
}

/// Object storage operations needed by the attachments slice.
#[async_trait]
pub(crate) trait ObjectStorage: Send + Sync {
    /// Presigns a direct browser upload; `Content-Type` is part of the signature.
    async fn presign_put(&self, key: &str, content_type: &str) -> Result<UploadTicket, AppError>;

    /// Presigns a download with inline or attachment disposition.
    async fn presign_get(
        &self,
        key: &str,
        content_type: &str,
        file_name: &str,
        disposition: Disposition,
    ) -> Result<DownloadTicket, AppError>;

    /// Reads object metadata; `None` when the object does not exist.
    async fn stat(&self, key: &str) -> Result<Option<StoredObject>, AppError>;

    /// Writes an object from the server side.
    async fn put_object(&self, key: &str, content_type: &str, bytes: &[u8])
    -> Result<(), AppError>;

    /// Deletes an object; a missing object counts as success.
    async fn delete(&self, key: &str) -> Result<(), AppError>;
}

const UPLOAD_TTL: Duration = Duration::from_secs(10 * 60);
const DOWNLOAD_TTL: Duration = Duration::from_secs(60 * 60);

/// S3-compatible storage backed by `aws-sdk-s3`.
pub(crate) struct S3Storage {
    client: Client,
    bucket: String,
}

impl S3Storage {
    /// Builds the client from configuration without making network calls.
    ///
    /// # Errors
    ///
    /// Returns [`AppError::Storage`] when the SDK configuration cannot be loaded.
    pub(crate) async fn new(config: &StorageConfig) -> Result<Self, AppError> {
        let mut loader = aws_config::defaults(BehaviorVersion::latest())
            .region(Region::new(config.region.clone()));

        // Explicit credentials avoid a metadata-service lookup on local machines.
        if let (Some(access_key_id), Some(secret_access_key)) =
            (&config.access_key_id, &config.secret_access_key)
        {
            loader = loader.credentials_provider(Credentials::new(
                access_key_id.clone(),
                secret_access_key.clone(),
                None,
                None,
                "e_brain-env",
            ));
        }

        if let Some(endpoint) = &config.endpoint {
            loader = loader.endpoint_url(endpoint);
        }

        let shared = loader.load().await;
        let client = Client::from_conf(
            aws_sdk_s3::config::Builder::from(&shared)
                .force_path_style(config.force_path_style)
                .build(),
        );

        Ok(Self {
            client,
            bucket: config.bucket.clone(),
        })
    }

    fn presigning(ttl: Duration) -> Result<PresigningConfig, AppError> {
        PresigningConfig::expires_in(ttl)
            .map_err(|error| AppError::Storage(format!("invalid presigning config: {error}")))
    }
}

#[async_trait]
impl ObjectStorage for S3Storage {
    async fn presign_put(&self, key: &str, content_type: &str) -> Result<UploadTicket, AppError> {
        let request = self
            .client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .content_type(content_type)
            .presigned(Self::presigning(UPLOAD_TTL)?)
            .await
            .map_err(|error| AppError::Storage(error.to_string()))?;

        Ok(UploadTicket {
            url: request.uri().to_string(),
            method: "PUT",
            headers: vec![("Content-Type".to_owned(), content_type.to_owned())],
            expires_at: Utc::now() + chrono::Duration::minutes(10),
        })
    }

    async fn presign_get(
        &self,
        key: &str,
        content_type: &str,
        file_name: &str,
        disposition: Disposition,
    ) -> Result<DownloadTicket, AppError> {
        let request = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .response_content_type(content_type)
            .response_content_disposition(disposition_header(disposition, file_name))
            .presigned(Self::presigning(DOWNLOAD_TTL)?)
            .await
            .map_err(|error| AppError::Storage(error.to_string()))?;

        Ok(DownloadTicket {
            url: request.uri().to_string(),
            expires_at: Utc::now() + chrono::Duration::hours(1),
        })
    }

    async fn stat(&self, key: &str) -> Result<Option<StoredObject>, AppError> {
        match self
            .client
            .head_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
        {
            Ok(output) => Ok(Some(StoredObject {
                size_bytes: output.content_length().unwrap_or(0),
                content_type: output.content_type().map(str::to_owned),
            })),
            Err(error) => {
                let not_found = error
                    .as_service_error()
                    .map(|service| service.is_not_found())
                    .unwrap_or(false);

                if not_found {
                    Ok(None)
                } else {
                    Err(AppError::Storage(error.to_string()))
                }
            }
        }
    }

    async fn delete(&self, key: &str) -> Result<(), AppError> {
        // S3 treats deleting a missing object as success, so no not-found branch is needed.
        self.client
            .delete_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
            .map(|_| ())
            .map_err(|error| AppError::Storage(error.to_string()))
    }

    async fn put_object(
        &self,
        key: &str,
        content_type: &str,
        bytes: &[u8],
    ) -> Result<(), AppError> {
        self.client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .content_type(content_type)
            .body(aws_sdk_s3::primitives::ByteStream::from(bytes.to_vec()))
            .send()
            .await
            .map(|_| ())
            .map_err(|error| AppError::Storage(error.to_string()))
    }
}

/// Builds a `Content-Disposition` value with an ASCII fallback and RFC 5987 name.
fn disposition_header(disposition: Disposition, file_name: &str) -> String {
    let kind = match disposition {
        Disposition::Inline => "inline",
        Disposition::Attachment => "attachment",
    };

    format!(
        "{kind}; filename=\"{}\"; filename*=UTF-8''{}",
        ascii_fallback(file_name),
        percent_encode(file_name),
    )
}

fn ascii_fallback(file_name: &str) -> String {
    file_name
        .chars()
        .map(|character| {
            if character.is_ascii()
                && !character.is_ascii_control()
                && !matches!(character, '"' | '\\')
            {
                character
            } else {
                '_'
            }
        })
        .collect()
}

fn percent_encode(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());

    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            encoded.push(char::from(byte));
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }

    encoded
}

#[cfg(test)]
pub(crate) mod fake {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use async_trait::async_trait;
    use chrono::{Duration, Utc};

    use super::{Disposition, DownloadTicket, ObjectStorage, StoredObject, UploadTicket};
    use crate::shared::error::AppError;

    /// In-memory storage for handler tests; no network involved.
    pub(crate) struct FakeStorage {
        objects: Mutex<HashMap<String, StoredObject>>,
        deleted: Mutex<Vec<String>>,
    }

    impl FakeStorage {
        pub(crate) fn new() -> Self {
            Self {
                objects: Mutex::new(HashMap::new()),
                deleted: Mutex::new(Vec::new()),
            }
        }

        pub(crate) fn insert(&self, key: &str, size_bytes: i64, content_type: Option<&str>) {
            self.objects.lock().expect("fake storage lock").insert(
                key.to_owned(),
                StoredObject {
                    size_bytes,
                    content_type: content_type.map(str::to_owned),
                },
            );
        }

        pub(crate) fn deleted_keys(&self) -> Vec<String> {
            self.deleted.lock().expect("fake storage lock").clone()
        }
    }

    #[async_trait]
    impl ObjectStorage for FakeStorage {
        async fn presign_put(
            &self,
            key: &str,
            content_type: &str,
        ) -> Result<UploadTicket, AppError> {
            Ok(UploadTicket {
                url: format!("https://fake/{key}?upload=1"),
                method: "PUT",
                headers: vec![("Content-Type".to_owned(), content_type.to_owned())],
                expires_at: Utc::now() + Duration::minutes(10),
            })
        }

        async fn presign_get(
            &self,
            key: &str,
            _content_type: &str,
            _file_name: &str,
            disposition: Disposition,
        ) -> Result<DownloadTicket, AppError> {
            let mode = match disposition {
                Disposition::Inline => "inline",
                Disposition::Attachment => "attachment",
            };

            Ok(DownloadTicket {
                url: format!("https://fake/{key}?{mode}=1"),
                expires_at: Utc::now() + Duration::hours(1),
            })
        }

        async fn stat(&self, key: &str) -> Result<Option<StoredObject>, AppError> {
            Ok(self
                .objects
                .lock()
                .expect("fake storage lock")
                .get(key)
                .cloned())
        }

        async fn delete(&self, key: &str) -> Result<(), AppError> {
            self.objects.lock().expect("fake storage lock").remove(key);
            self.deleted
                .lock()
                .expect("fake storage lock")
                .push(key.to_owned());
            Ok(())
        }

        async fn put_object(
            &self,
            key: &str,
            content_type: &str,
            bytes: &[u8],
        ) -> Result<(), AppError> {
            self.objects.lock().expect("fake storage lock").insert(
                key.to_owned(),
                StoredObject {
                    size_bytes: i64::try_from(bytes.len()).unwrap_or(i64::MAX),
                    content_type: Some(content_type.to_owned()),
                },
            );
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_cyrillic_file_name() {
        let header = disposition_header(Disposition::Inline, "фото.png");

        assert!(header.starts_with("inline;"));
        assert!(header.contains("filename*=UTF-8''%D1%84%D0%BE%D1%82%D0%BE.png"));
        assert!(!header.contains('ф'));
    }

    #[test]
    fn uses_attachment_disposition() {
        let header = disposition_header(Disposition::Attachment, "report.pdf");

        assert!(header.starts_with("attachment;"));
        assert!(header.contains("filename=\"report.pdf\""));
    }
}
