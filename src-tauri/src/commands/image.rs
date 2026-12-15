use crate::error::AppError;
use base64::{engine::general_purpose, Engine as _};
use std::path::Path;
use std::sync::OnceLock;

pub(crate) const MAX_REMOTE_IMAGE_BYTES: usize = 10 * 1024 * 1024;
static IMAGE_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

fn image_client() -> Result<reqwest::Client, AppError> {
    if let Some(client) = IMAGE_CLIENT.get() {
        return Ok(client.clone());
    }

    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|error| AppError::Network(format!("创建客户端失败: {}", error)))?;

    let _ = IMAGE_CLIENT.set(client);
    IMAGE_CLIENT
        .get()
        .cloned()
        .ok_or_else(|| AppError::Network("图片客户端初始化失败".to_string()))
}

/// 从响应头 content-type 中提取干净的 MIME（去掉 `; charset=...` 等参数）。
fn clean_content_type(raw: &str) -> String {
    raw.split(';').next().unwrap_or(raw).trim().to_ascii_lowercase()
}

/// 通过 magic number 嗅探图片真实类型，不信任响应头。
/// 部分 S3 兼容服务（MinIO 等）对图片对象返回 `application/octet-stream`，
/// 直接拼 data URL 会导致 WKWebView 拒绝渲染。
fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if bytes.starts_with(b"\xff\xd8\xff") {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.starts_with(b"<svg")
        || (bytes.starts_with(b"<?xml") && bytes.windows(b"<svg".len()).any(|w| w == b"<svg"))
    {
        return Some("image/svg+xml");
    }
    None
}

/// 校验抓取结果确实是图片：优先用响应头（去掉参数），头不可靠时用 magic number
/// 嗅探；两者都不可用时返回明确错误，避免把 `data:application/xml` 这类
/// 坏 data URL 交给 webview（会静默渲染失败）。
pub(crate) fn resolve_image_mime(declared: &str, bytes: &[u8]) -> Result<String, AppError> {
    let clean = clean_content_type(declared);
    if clean.starts_with("image/") {
        return Ok(clean);
    }
    if let Some(sniffed) = sniff_image_mime(bytes) {
        return Ok(sniffed.to_string());
    }
    Err(AppError::Network(format!(
        "响应不是图片（Content-Type: {}）",
        clean
    )))
}

/// 异步获取网络图片并返回 base64 数据 URL
#[tauri::command]
pub async fn fetch_remote_image(url: String) -> Result<String, AppError> {
    println!("[fetch_image] Fetching: {}", url);

    let client = image_client()?;
    let mut response = client
        .get(&url)
        .header("Referer", &url)
        .header(
            "Accept",
            "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        )
        .send()
        .await
        .map_err(|error| AppError::Network(format!("请求失败: {}", error)))?;

    let status = response.status();
    if !status.is_success() {
        return Err(AppError::Network(format!("HTTP 错误: {}", status)));
    }

    if let Some(content_length) = response.content_length() {
        if content_length > MAX_REMOTE_IMAGE_BYTES as u64 {
            return Err(AppError::Network(format!(
                "图片过大: {} bytes，最大支持 {} bytes",
                content_length, MAX_REMOTE_IMAGE_BYTES
            )));
        }
    }

    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/png")
        .to_string();

    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| AppError::Network(format!("读取响应失败: {}", error)))?
    {
        if bytes.len() + chunk.len() > MAX_REMOTE_IMAGE_BYTES {
            return Err(AppError::Network(format!(
                "图片过大: 超过 {} bytes",
                MAX_REMOTE_IMAGE_BYTES
            )));
        }
        bytes.extend_from_slice(&chunk);
    }

    // 转换为 base64 data URL；MIME 以响应头为准（不可靠时嗅探），确保 webview 可渲染
    let mime = resolve_image_mime(&content_type, &bytes)?;
    let base64_data = general_purpose::STANDARD.encode(&bytes);
    let data_url = format!("data:{};base64,{}", mime, base64_data);

    println!("[fetch_image] Success! Size: {} bytes", bytes.len());
    Ok(data_url)
}

/// 读取本地图片为 base64 data URL（导出 Word / 长图时嵌入图片用）。
#[tauri::command]
pub fn read_local_image_data_url(path: String) -> Result<String, AppError> {
    let path = Path::new(&path);
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_lowercase())
        .ok_or_else(|| AppError::validation("无法识别图片类型"))?;
    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => return Err(AppError::validation("不支持的图片类型")),
    };

    let metadata = std::fs::metadata(path)?;
    if !metadata.is_file() {
        return Err(AppError::validation("只能读取图片文件"));
    }
    if metadata.len() > MAX_REMOTE_IMAGE_BYTES as u64 {
        return Err(AppError::validation("图片过大，无法嵌入导出文件"));
    }

    let bytes = std::fs::read(path)?;
    let encoded = general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{};base64,{}", mime, encoded))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_content_type_strips_parameters() {
        assert_eq!(clean_content_type("Image/PNG; charset=utf-8"), "image/png");
        assert_eq!(clean_content_type("application/octet-stream"), "application/octet-stream");
    }

    #[test]
    fn sniff_image_mime_detects_common_formats() {
        assert_eq!(sniff_image_mime(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(sniff_image_mime(b"\xff\xd8\xff\xe0rest"), Some("image/jpeg"));
        assert_eq!(sniff_image_mime(b"GIF89a...."), Some("image/gif"));
        assert_eq!(sniff_image_mime(b"RIFF\x00\x00\x00\x00WEBPVP8 "), Some("image/webp"));
        assert_eq!(sniff_image_mime(b"<svg xmlns='x'></svg>"), Some("image/svg+xml"));
        assert_eq!(sniff_image_mime(b"<?xml version='1.0'?><svg></svg>"), Some("image/svg+xml"));
        assert_eq!(sniff_image_mime(b"not an image"), None);
    }

    #[test]
    fn resolve_image_mime_prefers_header_then_sniffs() {
        assert_eq!(
            resolve_image_mime("image/webp", b"\x89PNG\r\n\x1a\n").unwrap(),
            "image/webp"
        );
        assert_eq!(
            resolve_image_mime("application/octet-stream", b"\xff\xd8\xff\xe0").unwrap(),
            "image/jpeg"
        );
        assert!(resolve_image_mime("application/xml", b"not an image").is_err());
        assert!(resolve_image_mime("", b"").is_err());
    }
}
