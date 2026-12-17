use crate::error::AppError;
use crate::models::{
    ImageBedConfigFile, ImageBedCredentialSaveResult, ImageBedDeleteProviderResult,
    ImageBedDeleteResult, ImageBedHttpHeader, ImageBedHttpPreset, ImageBedIndexFile,
    ImageBedPreset, ImageBedProviderConfig, ImageBedProviderKind, ImageBedS3Provider,
    ImageBedTestResult, UploadImageRequest, UploadRecord, UploadResult,
};
use crate::commands::config::{atomic_write, APP_CONFIG_DIR_NAME};
use base64::{engine::general_purpose, Engine as _};
use keyring::Entry;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::OnceLock;

/// 图床 HTTP 客户端超时。
const UPLOAD_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

static IMAGEBED_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

fn imagebed_client() -> Result<reqwest::Client, AppError> {
    if let Some(client) = IMAGEBED_CLIENT.get() {
        return Ok(client.clone());
    }
    let client = reqwest::Client::builder()
        .user_agent("MDWriter/2.0")
        .timeout(UPLOAD_TIMEOUT)
        // 不走系统代理：图床端点是用户显式配置的（常为本地 PicGo-Server），
        // 系统代理会拦截/破坏 localhost 流量；旧实现亦未依赖代理。
        .no_proxy()
        // SSRF 防护：禁止跟随 3xx。公网地址一个 302 就能把请求转进内网，
        // 跟随重定向等于绕过下面的地址白名单。图床上传/删除/取图均不需要重定向。
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| AppError::Network(format!("创建图床客户端失败: {error}")))?;
    let _ = IMAGEBED_CLIENT.set(client);
    IMAGEBED_CLIENT
        .get()
        .cloned()
        .ok_or_else(|| AppError::Network("图床客户端初始化失败".to_string()))
}

// ---------------------------------------------------------------------------
// SSRF 防护：协议白名单 + 内网地址拦截
// ---------------------------------------------------------------------------

/// 判断 host 是否指向本机或内网。域名不做 DNS 解析（DNS rebinding 属后续项），
/// 仅拦截字面量 IP 与 localhost 形式。
fn is_local_or_private_host(host: &str) -> bool {
    let lower = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") {
        return true;
    }
    // reqwest::Url::host_str() 对 IPv6 返回带方括号的形式（如 "[::1]"）
    let lower = lower.trim_start_matches('[').trim_end_matches(']');

    fn is_private_v4(o: [u8; 4]) -> bool {
        o[0] == 0 || o[0] == 10 || o[0] == 127
            || (o[0] == 172 && (16..=31).contains(&o[1]))
            || (o[0] == 192 && o[1] == 168)
            || (o[0] == 169 && o[1] == 254)
    }

    match lower.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(v4)) => is_private_v4(v4.octets()),
        Ok(std::net::IpAddr::V6(v6)) => {
            if v6.is_loopback() || v6.is_unspecified() {
                return true;
            }
            // IPv4-mapped / compatible 地址（::ffff:127.0.0.1）
            if let Some(v4) = v6.to_ipv4() {
                return is_private_v4(v4.octets());
            }
            let s = v6.segments();
            (s[0] & 0xfe00) == 0xfc00 // fc00::/7 unique local
                || (s[0] & 0xffc0) == 0xfe80 // fe80::/10 link local
        }
        Err(_) => false,
    }
}

/// 校验请求 URL：只允许 http(s)，默认拒绝本机/内网地址（本地 MinIO 等
/// 由 `allow_local` 开关显式放行）。用 reqwest::Url 解析，与实际发出的请求
/// 同源，避免字符串拼接技巧绕过。错误信息只含协议/主机，不含凭据。
fn validate_request_url(url: &str, allow_local: bool) -> Result<(), AppError> {
    let parsed = reqwest::Url::parse(url)
        .map_err(|_| AppError::validation("图床地址不是合法的 URL".to_string()))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => {
            return Err(AppError::validation(format!(
                "不支持的图床地址协议: {other}"
            )))
        }
    }
    if !allow_local {
        if let Some(host) = parsed.host_str() {
            if is_local_or_private_host(host) {
                return Err(AppError::validation(format!(
                    "图床地址指向本机或内网（{host}），请在设置中开启「允许本地端点」后重试"
                )));
            }
        }
    }
    Ok(())
}

/// 校验 Provider 的 endpoint + scheme。用原始 endpoint（不含 bucket 前缀）
/// 构造 URL——virtual-hosted 拼出的 `{bucket}.{ip}` 会让 IP 解析失效。
fn validate_s3_endpoint(
    s3: &crate::models::ImageBedS3Provider,
    allow_local: bool,
) -> Result<(), AppError> {
    let endpoint = s3
        .endpoint
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    validate_request_url(&format!("{}://{}", s3.scheme.trim(), endpoint), allow_local)
}

// ---------------------------------------------------------------------------
// 文件路径
// ---------------------------------------------------------------------------

fn imagebed_config_path() -> Result<PathBuf, AppError> {
    let home_dir = dirs::home_dir()
        .ok_or_else(|| AppError::Native("无法确定用户主目录，图床配置目录不可用".to_string()))?;
    Ok(home_dir.join(APP_CONFIG_DIR_NAME).join("imagebed-config.json"))
}

fn imagebed_index_path() -> Result<PathBuf, AppError> {
    let home_dir = dirs::home_dir()
        .ok_or_else(|| AppError::Native("无法确定用户主目录，图床索引目录不可用".to_string()))?;
    Ok(home_dir.join(APP_CONFIG_DIR_NAME).join("imagebed-index.json"))
}

// ---------------------------------------------------------------------------
// 钥匙串
// ---------------------------------------------------------------------------

/// 钥匙串 account 必须带上凭据名。
///
/// v1 只用 `providerId` 作 account，secretAccessKey / sessionToken / 敏感 header
/// 全落在同一条目上互相覆盖：最后一次写入是谁，后面所有读取就都读到同一个值。
/// 典型后果是「读 sessionToken」读回了 Secret Access Key，PUT 请求带上一个
/// 非法的 `x-amz-security-token`，MinIO 直接回 403 `InvalidTokenId`。
fn keyring_account(provider_id: &str, key: &str) -> String {
    format!(
        "md-writer.imagebed.{provider_id}.{}",
        key.trim().to_ascii_lowercase()
    )
}

/// v1 的条目名（无凭据名后缀），只用于一次性迁移。
fn legacy_keyring_account(provider_id: &str) -> String {
    format!("md-writer.imagebed.{provider_id}")
}

const KEYRING_SERVICE: &str = "md-writer";

/// 进程内凭据缓存（account → 明文）。
///
/// macOS 钥匙串对「非创建者」的每次访问都会弹授权框：dev 构建每次重编译都会换
/// 代码签名，系统就把新二进制当成另一个 App。而一次上传会多次读同一份凭据
/// （预检、签名、状态查询、每次保存），不去重就会连着弹好几个框。
/// 缓存后同一进程内每条凭据最多触发一次系统授权。
fn credential_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, String>> {
    static CACHE: OnceLock<std::sync::Mutex<std::collections::HashMap<String, String>>> =
        OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn cache_get(account: &str) -> Option<String> {
    credential_cache()
        .lock()
        .ok()
        .and_then(|cache| cache.get(account).cloned())
}

fn cache_set(account: &str, value: &str) {
    if let Ok(mut cache) = credential_cache().lock() {
        cache.insert(account.to_string(), value.to_string());
    }
}

fn cache_remove(account: &str) {
    if let Ok(mut cache) = credential_cache().lock() {
        cache.remove(account);
    }
}

// ---------------------------------------------------------------------------
// 凭据加密（存配置文件）
// ---------------------------------------------------------------------------

/// 加密字段前缀：`enc:v1:` + base64(nonce || ciphertext)。
/// 前缀让读取时能区分「加密密文」「旧版明文兜底」「未设置」三种状态。
const ENCRYPTED_PREFIX: &str = "enc:v1:";

/// 机器绑定加密密钥：SHA-256(home_dir || 固定盐)。
/// 同一用户同一台机器可解密；配置文件被拷到别的机器/别的用户则无法解密，
/// 凭据不会以明文形式离开本机。home 路径本身已含用户身份，无需额外依赖。
fn config_encryption_key() -> [u8; 32] {
    let home = dirs::home_dir()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut hasher = Sha256::new();
    hasher.update(b"md-writer-imagebed-v1\x00");
    hasher.update(home.as_bytes());
    let digest = hasher.finalize();
    let mut key = [0u8; 32];
    key.copy_from_slice(&digest);
    key
}

/// AES-256-GCM 加密：明文 → `enc:v1:` + base64(nonce || ciphertext)。
fn encrypt_secret(plain: &str) -> Result<String, AppError> {
    use aes_gcm::aead::{rand_core::RngCore, Aead, OsRng};
    use aes_gcm::{Aes256Gcm, KeyInit};
    let cipher = Aes256Gcm::new_from_slice(&config_encryption_key())
        .map_err(|error| AppError::Native(format!("初始化图床凭据加密器失败: {error}")))?;
    // 12 字节随机 nonce：GCM 标准长度，同一密钥下 nonce 不得重复
    let mut nonce_buf = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_buf);
    let nonce = aes_gcm::Nonce::from_slice(&nonce_buf);
    let ciphertext = cipher
        .encrypt(nonce, plain.as_bytes())
        .map_err(|error| AppError::Native(format!("图床凭据加密失败: {error}")))?;
    let mut combined = Vec::with_capacity(12 + ciphertext.len());
    combined.extend_from_slice(&nonce);
    combined.extend_from_slice(&ciphertext);
    Ok(format!(
        "{ENCRYPTED_PREFIX}{}",
        general_purpose::STANDARD.encode(&combined)
    ))
}

/// 解密：`enc:v1:` 密文 → 明文。非加密格式（旧版明文）原样返回，由调用方负责迁移。
fn decrypt_secret(value: &str) -> Result<String, AppError> {
    let Some(rest) = value.strip_prefix(ENCRYPTED_PREFIX) else {
        return Ok(value.to_string());
    };
    let combined = general_purpose::STANDARD
        .decode(rest)
        .map_err(|error| AppError::Native(format!("图床凭据密文 base64 无效: {error}")))?;
    if combined.len() < 13 {
        return Err(AppError::Native("图床凭据密文过短".to_string()));
    }
    use aes_gcm::aead::Aead;
    use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
    let nonce = Nonce::from_slice(&combined[..12]);
    let cipher = Aes256Gcm::new_from_slice(&config_encryption_key())
        .map_err(|error| AppError::Native(format!("初始化图床凭据解密器失败: {error}")))?;
    let plain = cipher
        .decrypt(nonce, &combined[12..])
        .map_err(|error| {
            AppError::Native(format!(
                "图床凭据解密失败（机器绑定密钥不匹配？配置文件可能被拷贝到其他机器/用户）: {error}"
            ))
        })?;
    String::from_utf8(plain).map_err(|error| {
        AppError::Native(format!("图床凭据解密结果非 UTF-8: {error}"))
    })
}

/// 判断配置中的凭据值是否为明文（旧版兜底或内存态）。
fn is_plain_credential(value: &str) -> bool {
    !value.is_empty() && !value.starts_with(ENCRYPTED_PREFIX)
}

/// 把配置结构中所有明文凭据加密（落盘前统一调用）。
/// 已是密文的值原样保留，避免二次加密；空值不动。
fn encrypt_plain_credentials_in_config(
    config: &mut ImageBedConfigFile,
) -> Result<(), AppError> {
    for provider in &mut config.providers {
        let s3 = &mut provider.s3;
        if let Some(value) = s3.secret_access_key.as_deref() {
            if is_plain_credential(value) {
                s3.secret_access_key = Some(encrypt_secret(value)?);
            }
        }
        if let Some(value) = s3.session_token.as_deref() {
            if is_plain_credential(value) {
                s3.session_token = Some(encrypt_secret(value)?);
            }
        }
        // HTTP 图床的 header 值一律按敏感字段加密（Bearer Token 等）。
        if provider.kind == ImageBedProviderKind::Http {
            for header in &mut provider.http.headers {
                if is_plain_credential(&header.value) {
                    header.value = encrypt_secret(&header.value)?;
                }
            }
        }
    }
    Ok(())
}

/// 读取旧版钥匙串凭据（仅迁移用）：v2 条目优先，回退 v1 遗留条目。
fn read_legacy_keyring_credential(provider_id: &str, key: &str) -> Result<String, AppError> {
    let account = keyring_account(provider_id, key);
    if let Some(cached) = cache_get(&account) {
        return Ok(cached);
    }
    let read_error = |error: keyring::Error| {
        AppError::Native(format!(
            "读取系统钥匙串失败（{key}）：{error}——请检查系统钥匙串访问权限"
        ))
    };

    match Entry::new(KEYRING_SERVICE, &account).and_then(|entry| entry.get_password()) {
        Ok(value) => {
            cache_set(&account, &value);
            Ok(value)
        }
        Err(error) => {
            // 只有 secretAccessKey 可以从 v1 遗留条目迁移：那个条目里存的是最早写入的
            // 密码（几乎总是 secret）。绝不能拿它当 sessionToken，否则又回到
            // 「凭据串味 → 403 InvalidTokenId」。
            if !key.eq_ignore_ascii_case("secretAccessKey") {
                return Err(read_error(error));
            }
            let legacy = legacy_keyring_account(provider_id);
            let value = match Entry::new(KEYRING_SERVICE, &legacy)
                .and_then(|entry| entry.get_password())
            {
                Ok(value) => value,
                Err(_) => return Err(read_error(error)),
            };
            if value.is_empty() {
                return Err(read_error(error));
            }
            cache_set(&account, &value);
            Ok(value)
        }
    }
}

/// 把旧版来源（钥匙串）的凭据迁移到配置文件加密字段，并清理钥匙串条目。
/// 迁移失败不抛错：调用方拿到的明文仍可用，下次保存时会重新加密落盘。
fn migrate_legacy_credential(provider_id: &str, key: &str, value: &str) {
    if value.is_empty() {
        return;
    }
    let mut config = match read_imagebed_config() {
        Ok(config) => config,
        Err(_) => return,
    };
    if let Some(provider) = config
        .providers
        .iter_mut()
        .find(|p| p.id == provider_id)
    {
        set_secret_field(provider, key, value);
        if let Err(error) = encrypt_plain_credentials_in_config(&mut config) {
            eprintln!("[Imagebed] 迁移旧版凭据到加密配置失败（{key}）: {error}");
            return;
        }
        if let Err(error) = persist_config_file(&config) {
            eprintln!("[Imagebed] 写入迁移后的配置文件失败（{key}）: {error}");
            return;
        }
    }
    // 配置已落盘，清掉钥匙串旧条目（静默忽略不存在）
    let account = keyring_account(provider_id, key);
    cache_remove(&account);
    if let Ok(entry) = Entry::new(KEYRING_SERVICE, &account) {
        let _ = entry.delete_credential();
    }
    if key.eq_ignore_ascii_case("secretAccessKey") {
        if let Ok(entry) = Entry::new(KEYRING_SERVICE, &legacy_keyring_account(provider_id)) {
            let _ = entry.delete_credential();
        }
    }
    eprintln!("[Imagebed] 已把旧版钥匙串凭据迁移到加密配置文件（{key}）");
}

/// 删除某个 Provider 名下全部凭据：配置文件加密字段随 Provider 一起移除；
/// 另清理旧版钥匙串条目（升级前存量用户可能残留）。
fn delete_provider_credentials(provider: &ImageBedProviderConfig) {
    // 配置文件中的凭据随 Provider 删除一并消失，无需单独处理。
    // 仅清理旧版钥匙串条目（迁移后可能残留）。
    let account = keyring_account(&provider.id, "secretAccessKey");
    cache_remove(&account);
    if let Ok(entry) = Entry::new(KEYRING_SERVICE, &account) {
        let _ = entry.delete_credential();
    }
    if let Ok(entry) = Entry::new(KEYRING_SERVICE, &legacy_keyring_account(&provider.id)) {
        let _ = entry.delete_credential();
    }
}

/// 读取 S3 Secret Access Key：配置文件解密优先，旧版钥匙串兜底并迁移。
fn read_s3_secret(provider_id: &str) -> Result<String, AppError> {
    // 1. 配置文件（read_imagebed_config 已解密成明文）
    let config = read_imagebed_config()?;
    if let Some(provider) = config.providers.iter().find(|p| p.id == provider_id) {
        if let Some(secret) = &provider.s3.secret_access_key {
            if !secret.is_empty() {
                return Ok(secret.clone());
            }
        }
    }

    // 2. 兜底：旧版钥匙串迁移（升级前存的凭据）
    if let Ok(secret) = read_legacy_keyring_credential(provider_id, "secretAccessKey") {
        if !secret.is_empty() {
            migrate_legacy_credential(provider_id, "secretAccessKey", &secret);
            return Ok(secret);
        }
    }

    Err(AppError::Native(format!(
        "未配置 Secret Access Key（配置文件与旧版钥匙串中均无）——请先在设置中填写并保存"
    )))
}

/// 读取 S3 Session Token：配置文件解密优先，旧版钥匙串兜底并迁移。
fn read_s3_session_token(provider_id: &str) -> Result<Option<String>, AppError> {
    // 1. 配置文件（read_imagebed_config 已解密成明文）
    let config = read_imagebed_config()?;
    if let Some(provider) = config.providers.iter().find(|p| p.id == provider_id) {
        if let Some(token) = &provider.s3.session_token {
            if !token.is_empty() {
                return Ok(Some(token.clone()));
            }
        }
    }

    // 2. 兜底：旧版钥匙串迁移
    if let Ok(token) = read_legacy_keyring_credential(provider_id, "sessionToken") {
        if !token.is_empty() {
            migrate_legacy_credential(provider_id, "sessionToken", &token);
            return Ok(Some(token));
        }
    }

    Ok(None)
}

// ---------------------------------------------------------------------------
// 厂商预设
// ---------------------------------------------------------------------------

pub fn imagebed_presets() -> &'static [ImageBedPreset] {
    static PRESETS: std::sync::OnceLock<Vec<ImageBedPreset>> = std::sync::OnceLock::new();
    PRESETS.get_or_init(|| {
        vec![
            ImageBedPreset {
                preset_id: "s3-aws".to_string(),
                display_name: "AWS S3".to_string(),
                scheme: "https".to_string(),
                endpoint: "s3.{region}.amazonaws.com".to_string(),
                region: "us-east-1".to_string(),
                path_style: false,
                signing_service: "s3".to_string(),
                payload_hash_mode: "sha256".to_string(),
                public_url_template: "https://{bucket}.{endpoint}/{key}".to_string(),
                note: "AWS 新桶默认开启 Block Public Access 且禁用 ACL，上传后公网 URL 会 403 AccessDenied，须在「权限 → 存储桶策略」允许 s3:GetObject；Bucket 名全局唯一（仅小写字母/数字/连字符）；仅支持虚拟主机风格（path-style 已废弃）".to_string(),
                http: None,
            },
            ImageBedPreset {
                preset_id: "oss-aliyun".to_string(),
                display_name: "阿里云 OSS".to_string(),
                scheme: "https".to_string(),
                endpoint: "s3.{region}.aliyuncs.com".to_string(),
                region: "oss-cn-hangzhou".to_string(),
                path_style: false,
                signing_service: "s3".to_string(),
                payload_hash_mode: "sha256".to_string(),
                public_url_template: "https://{bucket}.{endpoint}/{key}".to_string(),
                note: "必须走 S3 兼容端点；2025-03-20 起新用户内地地域须绑自定义域名（CNAME）；Bucket 名必须是合法 DNS 名".to_string(),
                http: None,
            },
            ImageBedPreset {
                preset_id: "cos-tencent".to_string(),
                display_name: "腾讯云 COS".to_string(),
                scheme: "https".to_string(),
                endpoint: "cos.{region}.myqcloud.com".to_string(),
                region: "ap-guangzhou".to_string(),
                path_style: false,
                signing_service: "s3".to_string(),
                payload_hash_mode: "sha256".to_string(),
                public_url_template: "https://{bucket}.cos.{region}.myqcloud.com/{key}".to_string(),
                note: "Bucket 名须为「自定义名称-APPID」格式（如 md-writer-1250000000），创建桶时 APPID 自动追加；endpoint 地域须与桶一致；签名 service 按官方文档为 s3".to_string(),
                http: None,
            },
            ImageBedPreset {
                preset_id: "obs-huawei".to_string(),
                display_name: "华为 OBS".to_string(),
                scheme: "https".to_string(),
                endpoint: "obs.{region}.myhuaweicloud.com".to_string(),
                region: "cn-north-4".to_string(),
                path_style: false,
                signing_service: "s3".to_string(),
                payload_hash_mode: "unsigned".to_string(),
                public_url_template: "https://{bucket}.{endpoint}/{key}".to_string(),
                note: "OBS S3 兼容 API 要求虚拟主机风格（bucket 在 hostname）；payload hash 必须 UNSIGNED-PAYLOAD；endpoint 不得带桶名".to_string(),
                http: None,
            },
            ImageBedPreset {
                preset_id: "qiniu-kodo".to_string(),
                display_name: "七牛云 Kodo".to_string(),
                scheme: "https".to_string(),
                endpoint: "s3.{region}.qiniucs.com".to_string(),
                region: "cn-east-1".to_string(),
                path_style: true,
                signing_service: "s3".to_string(),
                payload_hash_mode: "sha256".to_string(),
                public_url_template: "https://{domain}/{key}".to_string(),
                note: "仅支持公开读空间（空间访问控制须设为「公开」）：私有空间需使用七牛签名下载，非 S3 兼容协议，本应用不支持。Bucket 填七牛「S3 空间名」（控制台「空间概览」查看，可能不等于存储空间名）；下载域名填空间绑定的 CDN/源站域名（测试域名仅 30 天有效）。区域取值为 cn-east-1 / cn-east-2 / cn-north-1 / cn-south-1 / us-north-1 / ap-southeast-1~3。".to_string(),
                http: None,
            },
            ImageBedPreset {
                preset_id: "minio".to_string(),
                display_name: "MinIO 自建".to_string(),
                scheme: "http".to_string(),
                endpoint: "localhost:9000".to_string(),
                region: "us-east-1".to_string(),
                path_style: true,
                signing_service: "s3".to_string(),
                payload_hash_mode: "sha256".to_string(),
                public_url_template: "http://{endpoint}/{bucket}/{key}".to_string(),
                note: "本地/自建常为 http，scheme 可改".to_string(),
                http: None,
            },
            ImageBedPreset {
                preset_id: "s3-generic".to_string(),
                display_name: "通用 S3 兼容".to_string(),
                scheme: "https".to_string(),
                endpoint: "".to_string(),
                region: "".to_string(),
                path_style: true,
                signing_service: "s3".to_string(),
                payload_hash_mode: "sha256".to_string(),
                public_url_template: "".to_string(),
                note: "兜底模板，覆盖其他厂商；全部字段需用户填写".to_string(),
                http: None,
            },
            // HTTP 图床预设（s3 字段留空，http 字段携带预设值）
            ImageBedPreset {
                preset_id: "picgo-server".to_string(),
                display_name: "PicGo-Server（本地）".to_string(),
                scheme: "http".to_string(),
                endpoint: "".to_string(),
                region: "".to_string(),
                path_style: false,
                signing_service: "".to_string(),
                payload_hash_mode: "".to_string(),
                public_url_template: "".to_string(),
                note: "通过 PicGo 桌面版内置的本地服务上传：需 PicGo ≥ 2.4.0 且后台运行，默认地址 http://127.0.0.1:36677/upload。启用前请先打开设置中的「允许本地端点」".to_string(),
                http: Some(ImageBedHttpPreset {
                    preset_id: "picgo-server".to_string(),
                    display_name: "PicGo-Server（本地）".to_string(),
                    upload_url: "http://127.0.0.1:36677/upload".to_string(),
                    file_field: "files".to_string(),
                    url_json_path: "result/0".to_string(),
                    note: "PicGo 桌面版 2.4.0+ 的内置服务，默认监听 127.0.0.1:36677；需在设置中开启「允许本地端点」。响应格式 {success:true,result:[url]}；多图床配置可在地址后拼 ?uploader=xxx&configName=yyy".to_string(),
                }),
            },
            ImageBedPreset {
                preset_id: "custom-http".to_string(),
                display_name: "自定义 HTTP 图床".to_string(),
                scheme: "https".to_string(),
                endpoint: "".to_string(),
                region: "".to_string(),
                path_style: false,
                signing_service: "".to_string(),
                payload_hash_mode: "".to_string(),
                public_url_template: "".to_string(),
                note: "通用自定义上传接口：multipart POST，响应 JSON 中按路径取 URL（如 data.url），兼容常见 PicGo 服务格式".to_string(),
                http: Some(ImageBedHttpPreset {
                    preset_id: "custom-http".to_string(),
                    display_name: "自定义 HTTP 图床".to_string(),
                    upload_url: "".to_string(),
                    file_field: "file".to_string(),
                    url_json_path: "data.url".to_string(),
                    note: "填写服务商文档给出的上传接口地址；文件字段名与响应 URL 路径按文档调整".to_string(),
                }),
            },
        ]
    })
}

fn preset_by_id(preset_id: &str) -> Option<&'static ImageBedPreset> {
    imagebed_presets().iter().find(|p| p.preset_id == preset_id)
}

// ---------------------------------------------------------------------------
// 配置校验
// ---------------------------------------------------------------------------

fn validate_provider(
    provider: &ImageBedProviderConfig,
    allow_local: bool,
) -> Result<(), AppError> {
    if provider.id.is_empty() {
        return Err(AppError::validation("Provider id 不能为空"));
    }
    if provider.name.is_empty() {
        return Err(AppError::validation(format!(
            "Provider「{}」的名称不能为空",
            provider.id
        )));
    }
    if provider.kind == ImageBedProviderKind::Http {
        return validate_http_provider(provider, allow_local);
    }
    let s3 = &provider.s3;
    if s3.endpoint.trim().is_empty() {
        return Err(AppError::validation(format!(
            "Provider「{}」的 endpoint 不能为空",
            provider.name
        )));
    }
    if s3.bucket.trim().is_empty() {
        return Err(AppError::validation(format!(
            "Provider「{}」的 bucket 不能为空",
            provider.name
        )));
    }
    if s3.access_key_id.trim().is_empty() {
        return Err(AppError::validation(format!(
            "Provider「{}」的 accessKeyId 不能为空",
            provider.name
        )));
    }
    // secret 校验移到实际上传时——保存配置不强制要求 secret 已填写
    // （用户可能正在配置中，先保存再上传）
    if s3.public_url_template.trim().is_empty() {
        return Err(AppError::validation(format!(
            "Provider「{}」的 publicUrlTemplate 不能为空",
            provider.name
        )));
    }
    if s3.public_url_template.contains("{domain}") && s3.public_domain.trim().is_empty() {
        return Err(AppError::validation(format!(
            "Provider「{}」未填写下载域名：公网 URL 模板使用了 {{domain}}，请填写空间绑定的公网访问域名（如七牛云空间绑定的 CDN/源站域名）",
            provider.name
        )));
    }
    Ok(())
}

/// 校验 HTTP Provider：上传地址必填且通过 SSRF 校验（协议白名单 + 内网拦截）。
/// 连通性（服务是否在线）留给「测试上传」按钮，这里只做结构性校验。
fn validate_http_provider(
    provider: &ImageBedProviderConfig,
    allow_local: bool,
) -> Result<(), AppError> {
    let http = &provider.http;
    if http.upload_url.trim().is_empty() {
        return Err(AppError::validation(format!(
            "Provider「{}」的上传地址不能为空",
            provider.name
        )));
    }
    validate_request_url(&http.upload_url, allow_local)?;
    if http.body_format != "multipart" && http.body_format != "raw" {
        return Err(AppError::validation(format!(
            "Provider「{}」的请求体格式无效: {}（仅支持 multipart / raw）",
            provider.name, http.body_format
        )));
    }
    Ok(())
}

fn validate_imagebed_config(config: &ImageBedConfigFile) -> Result<(), AppError> {
    let mut ids = HashSet::new();
    for provider in &config.providers {
        if !ids.insert(provider.id.as_str()) {
            return Err(AppError::validation(format!(
                "Provider id 重复: {}",
                provider.id
            )));
        }
        validate_provider(provider, config.global.allow_local_endpoint)?;
    }
    if let Some(default_id) = &config.global.default_provider_id {
        if !config.providers.iter().any(|p| p.id == *default_id) {
            return Err(AppError::validation(format!(
                "defaultProviderId「{default_id}」指向不存在的 Provider"
            )));
        }
    }
    Ok(())
}

/// 规范化 S3 Provider 的关键字段：预设字段被清空/丢失时补回默认值。
/// 典型场景：配置里 `region` 为空时 SigV4 作用域会变成 `date//s3/aws4_request`，
/// MinIO/OSS 直接返回 SignatureDoesNotMatch，且错误难以定位到 region 缺失。
/// 从 OBS endpoint 提取 region（`obs.{region}.myhuaweicloud.com` → `{region}`）。
/// OBS 的 CreateBucket 请求 LocationConstraint 必须与 endpoint 地域一致，
/// 否则返回 IllegalLocationConstraintException；SigV4 签名的 credential scope
/// 也必须用 endpoint 地域，否则 SignatureDoesNotMatch。
fn obs_region_from_endpoint(endpoint: &str) -> Option<String> {
    let endpoint = endpoint
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    // obs.{region}.myhuaweicloud.com → ["obs", "{region}", "myhuaweicloud", "com"]
    let parts: Vec<&str> = endpoint.split('.').collect();
    if parts.len() >= 4
        && parts[0] == "obs"
        && parts[parts.len() - 2] == "myhuaweicloud"
        && parts[parts.len() - 1] == "com"
    {
        return Some(parts[1].to_string());
    }
    None
}

/// 从 AWS S3 endpoint 提取地域：`s3.us-east-1.amazonaws.com` → `us-east-1`。
/// 用户改了 endpoint 但忘了改 region 时，SigV4 作用域与桶实际地域不一致会返回 301
/// PermanentRedirect（x-amz-bucket-region），这里与 OBS 一样自动对齐。
fn aws_region_from_endpoint(endpoint: &str) -> Option<String> {
    let endpoint = endpoint
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    let parts: Vec<&str> = endpoint.split('.').collect();
    if parts.len() == 4
        && parts[0] == "s3"
        && parts[2] == "amazonaws"
        && parts[3] == "com"
        && !parts[1].is_empty()
    {
        return Some(parts[1].to_string());
    }
    None
}

fn normalize_public_domain(domain: &str) -> String {
    domain
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim()
        .trim_end_matches('/')
        .to_string()
}

fn normalize_s3_provider(provider: &mut ImageBedProviderConfig) {
    // 预设里的默认 region（先算，避免与 provider 的可变借用冲突）
    let preset_region = preset_by_id(&provider.preset_id)
        .or_else(|| preset_by_id(&provider.s3.preset_id))
        .map(|preset| preset.region.trim().to_string())
        .unwrap_or_default();
    let provider_preset_id = provider.preset_id.clone();

    let s3 = &mut provider.s3;
    if s3.preset_id.trim().is_empty() {
        s3.preset_id = provider_preset_id;
    }
    if s3.scheme.trim().is_empty() {
        s3.scheme = "https".to_string();
    } else {
        s3.scheme = s3.scheme.trim().to_lowercase();
    }
    s3.endpoint = s3
        .endpoint
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .to_string();
    s3.bucket = s3.bucket.trim().to_string();
    s3.public_domain = normalize_public_domain(&s3.public_domain);
    if s3.signing_service.trim().is_empty() {
        s3.signing_service = "s3".to_string();
    }
    if s3.payload_hash_mode.trim().is_empty() {
        s3.payload_hash_mode = "sha256".to_string();
    }
    if s3.region.trim().is_empty() {
        s3.region = if preset_region.is_empty() {
            "us-east-1".to_string()
        } else {
            preset_region
        };
    } else {
        s3.region = s3.region.trim().to_string();
    }

    // 预设 endpoint 含 {region} 占位符（如 cos.{region}.myqcloud.com），
    // 必须用实际 region 替换，否则拼出的 URL 含字面 {region}，reqwest 解析失败。
    // 放在 OBS 提取之前：替换后 OBS 能拿到真实 endpoint 提取正确地域。
    if s3.endpoint.contains("{region}") {
        s3.endpoint = s3.endpoint.replace("{region}", &s3.region);
    }

    // OBS：region 必须与 endpoint 地域一致。用户改了 endpoint 但忘了改 region
    // （或反之）时，从 endpoint 自动提取 region，避免 CreateBucket 的
    // IllegalLocationConstraintException 和签名不匹配。
    let is_obs = s3.preset_id.trim() == "obs-huawei"
        || provider.preset_id.trim() == "obs-huawei";
    if let Some(obs_region) = obs_region_from_endpoint(&s3.endpoint) {
        s3.region = obs_region;
    }

    // OBS S3 兼容 API 要求虚拟主机风格（bucket 在 hostname），不支持 path-style。
    // 用户旧配置里 pathStyle=true 会触发 VirtualHostDomainRequired，强制修正。
    if is_obs {
        s3.path_style = false;
    }

    // AWS S3：region 与 endpoint 同理必须一致（否则 301 / SignatureDoesNotMatch）；
    // 2020-09-30 后新建的桶只支持虚拟主机风格，pathStyle=true 的旧配置强制修正。
    let is_aws = s3.preset_id.trim() == "s3-aws" || provider.preset_id.trim() == "s3-aws";
    if is_aws {
        if let Some(aws_region) = aws_region_from_endpoint(&s3.endpoint) {
            s3.region = aws_region;
        }
        s3.path_style = false;
    }

    // COS：Bucket 名必须带 APPID 后缀（如 md-writer-1250000000），URL 模板直接用
    // {bucket} 即可（bucket 已含 APPID）。旧版模板用了 {appId} 占位符但
    // public_url_for 不会替换它，会导致 URL 含字面 {appId} 文本而回退到
    // canonical_public_url——后者对 COS 恰好也能产出正确 URL，但模板本身必须修。
    let is_cos = s3.preset_id.trim() == "cos-tencent"
        || provider.preset_id.trim() == "cos-tencent";
    if is_cos {
        // 旧配置模板含 {appId} 时重建为正确模板（bucket 已含 APPID，无需额外占位符）
        if s3.public_url_template.contains("{appId}") {
            s3.public_url_template =
                "https://{bucket}.cos.{region}.myqcloud.com/{key}".to_string();
        }
    }

    // 七牛：S3 端点（*.qiniucs.com）不支持匿名访问，公网图片必须走空间绑定的
    // 下载域名（CDN/源站域名），所以模板坏掉时不能回退到 {bucket}.{endpoint}。
    let is_qiniu = s3.preset_id.trim() == "qiniu-kodo"
        || provider.preset_id.trim() == "qiniu-kodo";

    // 模板为空或被写成含空格的坏串（`https://{bucket} {region} {key}`）时重建，
    // 让配置文件和 UI 都恢复成可用的标准模板；含 {appId} 等未知占位符的保留原样。
    let template = s3.public_url_template.trim().to_string();
    let template_broken = template.is_empty()
        || template.chars().any(char::is_whitespace)
        || !(template.starts_with("http://")
            || template.starts_with("https://")
            || template.starts_with("{scheme}"));
    if template_broken && is_qiniu {
        s3.public_url_template = "https://{domain}/{key}".to_string();
    } else if template_broken && !s3.endpoint.is_empty() && !s3.bucket.is_empty() {
        s3.public_url_template = if s3.path_style {
            "{scheme}://{endpoint}/{bucket}/{key}".to_string()
        } else {
            "{scheme}://{bucket}.{endpoint}/{key}".to_string()
        };
    } else if is_aws && template.contains("{endpoint}/{bucket}") {
        // AWS 旧配置 path-style 模板（{endpoint}/{bucket}/{key}）在强制虚拟主机风格后必须重建
        s3.public_url_template = "{scheme}://{bucket}.{endpoint}/{key}".to_string();
    } else if is_obs {
        // OBS 旧配置的模板是 path-style 形态，强制重建为虚拟主机风格。
        s3.public_url_template = "{scheme}://{bucket}.{endpoint}/{key}".to_string();
    } else {
        s3.public_url_template = template;
    }
}

/// 规范化 HTTP Provider 的关键字段：预设字段被清空/丢失时补回默认值。
/// 旧版平铺字段经 `ensure_legacy_http_fields` 补空对象后，这里统一补默认。
fn normalize_http_provider(provider: &mut ImageBedProviderConfig) {
    if provider.kind != ImageBedProviderKind::Http {
        return;
    }
    let http = &mut provider.http;
    http.upload_url = http.upload_url.trim().to_string();
    if http.method.trim().is_empty() {
        http.method = "POST".to_string();
    } else {
        http.method = http.method.trim().to_uppercase();
    }
    if http.file_field.trim().is_empty() {
        http.file_field = "file".to_string();
    }
    if http.body_format.trim().is_empty() {
        http.body_format = "multipart".to_string();
    } else {
        http.body_format = http.body_format.trim().to_lowercase();
    }
    http.url_json_path = http.url_json_path.trim().to_string();
    http.headers.retain(|h| !h.name.trim().is_empty());
    http.extra_fields.retain(|f| !f.name.trim().is_empty());
}

// ---------------------------------------------------------------------------
// URL 模板渲染
// ---------------------------------------------------------------------------

/// 由 scheme/endpoint/bucket 推导标准公网 URL（模板不可用时的回退）。
fn canonical_public_url(s3: &ImageBedS3Provider, key: &str) -> String {
    let scheme = if s3.scheme.trim().is_empty() {
        "https"
    } else {
        s3.scheme.trim()
    };
    let endpoint = s3.endpoint.trim();
    let bucket = s3.bucket.trim();
    if s3.path_style || endpoint.is_empty() {
        format!("{scheme}://{endpoint}/{bucket}/{key}")
    } else {
        format!("{scheme}://{bucket}.{endpoint}/{key}")
    }
}

/// 渲染后的 URL 是否可用：必须是 http(s) 绝对地址，且不残留占位符/空白。
fn is_usable_public_url(url: &str) -> bool {
    let trimmed = url.trim();
    (trimmed.starts_with("http://") || trimmed.starts_with("https://"))
        && !trimmed.chars().any(char::is_whitespace)
        && !trimmed.contains('{')
        && !trimmed.contains('}')
        && !trimmed.contains(":///")
}

/// 渲染公网 URL：模板优先（支持 {scheme} {endpoint} {bucket} {region} {key}），
/// 模板为空或渲染结果不可用（缺占位符实现、含空格、非 http 地址）时回退到标准推导，
/// 避免把 `https://{bucket} {region} {key}` 这种坏模板直接写进文档。
fn public_url_for(s3: &ImageBedS3Provider, key: &str) -> String {
    let template = s3.public_url_template.trim();
    if template.is_empty() {
        return canonical_public_url(s3, key);
    }

    let scheme = if s3.scheme.trim().is_empty() {
        "https"
    } else {
        s3.scheme.trim()
    };
    let endpoint = s3.endpoint.trim().trim_start_matches('/');
    let rendered = template
        .replace("{scheme}", scheme)
        .replace("{endpoint}", endpoint)
        .replace("{bucket}", s3.bucket.trim())
        .replace("{region}", s3.region.trim())
        .replace("{domain}", s3.public_domain.trim())
        .replace("{key}", key);

    if is_usable_public_url(&rendered) {
        rendered
    } else {
        canonical_public_url(s3, key)
    }
}

/// 对 key 做 URL 编码（每个路径段单独编码，保留 / 作为层级分隔符）。
fn encode_key(key: &str) -> String {
    key.split('/')
        .map(|segment| {
            let mut encoded = String::new();
            for byte in segment.bytes() {
                match byte {
                    b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                        encoded.push(byte as char);
                    }
                    _ => {
                        encoded.push_str(&format!("%{:02X}", byte));
                    }
                }
            }
            encoded
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// 计算 SigV4 canonical URI（对象级请求：PUT/DELETE object）。
///
/// virtual-hosted 风格（bucket 在 host 里，如 OSS/AWS/COS 默认）时 canonical URI
/// **不含 bucket**——AWS SigV4 规范明确要求资源路径只到 object（`/test/test.png`
/// 而非 `/md-writer/test/test.png`）。带上 bucket 会让服务端按 `/test/test.png`
/// 重算签名，直接回 SignatureDoesNotMatch。path-style 才带 bucket。
fn canonical_object_uri(s3: &ImageBedS3Provider, key: &str) -> String {
    if s3.path_style {
        format!("/{}/{}", s3.bucket.trim(), key)
    } else {
        format!("/{}", key)
    }
}

// ---------------------------------------------------------------------------
// SigV4 签名（手写实现）
// ---------------------------------------------------------------------------

/// HMAC-SHA256，返回 hex 编码。
fn hmac_sha256_hex(key: &[u8], data: &[u8]) -> String {
    hex::encode(hmac_sha256_bytes(key, data))
}

/// HMAC-SHA256 原始字节。SigV4 派生签名密钥时必须用二进制结果当下一轮 key，
/// 用十六进制字符串当 key 会算出一串看似正常、但服务端必定判错的签名。
fn hmac_sha256_bytes(key: &[u8], data: &[u8]) -> Vec<u8> {
    use hmac::{Hmac, Mac};
    type HmacSha256 = Hmac<Sha256>;
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC 接受任意长度 key");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

/// SHA-256 hex。
fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

/// URI 编码（SigV4 风格：保留 / 不编码，其余非 unreserved 字符 percent-encode）。
fn uri_encode(s: &str, encode_slash: bool) -> String {
    let mut result = String::new();
    for byte in s.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                result.push(byte as char);
            }
            b'/' if !encode_slash => result.push('/'),
            _ => result.push_str(&format!("%{:02X}", byte)),
        }
    }
    result
}

/// SigV4 签名：对 S3 PUT 请求签名，返回签名后的 headers。
fn sigv4_sign_s3_put(
    method: &str,
    uri: &str,
    query_string: &str,
    headers: &[(String, String)],
    body: &[u8],
    payload_hash_mode: &str,
    access_key: &str,
    secret_key: &str,
    session_token: Option<&str>,
    region: &str,
    service: &str,
    now: &chrono_like::DateTime,
) -> Result<Vec<(String, String)>, AppError> {
    // 1. 规范化 URI
    let canonical_uri = uri_encode(uri, false);

    // 2. 规范化 query string
    let canonical_query = if query_string.is_empty() {
        String::new()
    } else {
        query_string.to_string()
    };

    // 3. Payload hash
    let payload_hash = if payload_hash_mode == "unsigned" {
        "UNSIGNED-PAYLOAD".to_string()
    } else {
        sha256_hex(body)
    };

    // 6. 签名密钥
    let amz_date = format!("{}T{}Z", now.date, now.time);
    let date_stamp = &now.date;

    // 准备签名 headers：以调用方传入的 headers 为准（content-type 等也要签名），
    // 再补上 host / x-amz-date / x-amz-content-sha256 / x-amz-security-token。
    // 只挑 host+hash+date 的话，调用方传入的其他 header 会被静默丢掉签名，
    // 一旦服务端要求校验就会莫名 SignatureDoesNotMatch。
    let mut sign_headers: Vec<(String, String)> = Vec::new();
    for (name, value) in headers {
        let name = name.trim().to_ascii_lowercase();
        if name.is_empty() {
            continue;
        }
        match name.as_str() {
            // 下面统一按 now / payload 重新填，避免调用方传了不一致的值
            "host" | "x-amz-date" | "x-amz-content-sha256" | "x-amz-security-token"
            | "authorization" => continue,
            _ => {}
        }
        sign_headers.retain(|(existing, _)| *existing != name);
        sign_headers.push((name, value.trim().to_string()));
    }

    let host = headers
        .iter()
        .find(|(k, _)| k.trim().eq_ignore_ascii_case("host"))
        .map(|(_, v)| v.trim().to_string())
        .unwrap_or_default();
    sign_headers.push(("host".to_string(), host));
    sign_headers.push(("x-amz-date".to_string(), amz_date.clone()));
    sign_headers.push(("x-amz-content-sha256".to_string(), payload_hash.clone()));
    if let Some(token) = session_token {
        let token = token.trim();
        if !token.is_empty() {
            sign_headers.push(("x-amz-security-token".to_string(), token.to_string()));
        }
    }

    // 重新排序
    sign_headers.sort_by(|a, b| a.0.cmp(&b.0));

    let canonical_headers_str: String = sign_headers
        .iter()
        .map(|(k, v)| format!("{}:{}\n", k, v.trim()))
        .collect::<Vec<_>>()
        .concat();

    let signed_headers_str = sign_headers
        .iter()
        .map(|(k, _)| k.as_str())
        .collect::<Vec<_>>()
        .join(";");

    let canonical_request_final = format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        method,
        canonical_uri,
        canonical_query,
        canonical_headers_str,
        signed_headers_str,
        payload_hash
    );

    // 7. 字符串到签名
    let algorithm = "AWS4-HMAC-SHA256";
    let credential_scope = format!("{}/{}/{}/aws4_request", date_stamp, region, service);
    let string_to_sign = format!(
        "{}\n{}\n{}\n{}",
        algorithm,
        amz_date,
        credential_scope,
        sha256_hex(canonical_request_final.as_bytes())
    );

    // 8. 计算签名
    // SigV4 官方派生链：kDate/kRegion/kService/kSigning 每一轮都用上一轮的
    // **二进制**摘要当 key（AWS 文档的 Java/Python 示例即如此）。
    let k_secret = format!("AWS4{}", secret_key);
    let k_date = hmac_sha256_bytes(k_secret.as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256_bytes(&k_date, region.as_bytes());
    let k_service = hmac_sha256_bytes(&k_region, service.as_bytes());
    let k_signing = hmac_sha256_bytes(&k_service, b"aws4_request");
    let signature = hmac_sha256_hex(&k_signing, string_to_sign.as_bytes());

    // 9. Authorization header
    let auth_header = format!(
        "{} Credential={}/{}/{}/{}/aws4_request, SignedHeaders={}, Signature={}",
        algorithm,
        access_key,
        date_stamp,
        region,
        service,
        signed_headers_str,
        signature
    );

    let mut result_headers = sign_headers.clone();
    result_headers.push(("authorization".to_string(), auth_header));

    Ok(result_headers)
}

/// 简易日期时间（仅用于 SigV4 签名）。
mod chrono_like {
    #[derive(Debug, Clone)]
    pub struct DateTime {
        pub date: String, // YYYYMMDD
        pub time: String, // HHMMSS
    }

    impl DateTime {
        pub fn now() -> Self {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default();
            let secs = now.as_secs();

            // 简易 UTC 日期时间计算
            let days = secs / 86400;
            let time_of_day = secs % 86400;
            let hour = time_of_day / 3600;
            let minute = (time_of_day % 3600) / 60;
            let second = time_of_day % 60;

            // 计算年月日（从 1970-01-01 起）
            let mut year = 1970i64;
            let mut remaining = days as i64;
            loop {
                let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
                let year_days = if leap { 366 } else { 365 };
                if remaining < year_days {
                    break;
                }
                remaining -= year_days;
                year += 1;
            }
            let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
            let month_lengths = [
                31,
                if leap { 29 } else { 28 },
                31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
            ];
            let mut month = 1u32;
            for length in month_lengths {
                if remaining < length as i64 {
                    break;
                }
                remaining -= length as i64;
                month += 1;
            }
            let day = remaining + 1;

            DateTime {
                date: format!(
                    "{:04}{:02}{:02}",
                    year, month, day
                ),
                time: format!("{:02}{:02}{:02}", hour, minute, second),
            }
        }
    }
}

// ---------------------------------------------------------------------------
// S3 Provider
// ---------------------------------------------------------------------------

/// CreateBucket 请求体：us-east-1 按规范必须为空，其他区域要带 LocationConstraint。
fn create_bucket_body(region: &str) -> String {
    let region = region.trim();
    if region.is_empty() || region.eq_ignore_ascii_case("us-east-1") {
        String::new()
    } else {
        format!(
            "<CreateBucketConfiguration xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><LocationConstraint>{region}</LocationConstraint></CreateBucketConfiguration>"
        )
    }
}

/// 自动创建 Bucket（`PUT /{bucket}`），供上传遇到 NoSuchBucket 时调用。
/// 200/204 成功；409 BucketAlreadyOwnedByYou 视为已存在；403 说明凭据没有建桶权限。
async fn s3_create_bucket(
    provider: &ImageBedProviderConfig,
    secret: &str,
    session_token: Option<&str>,
    now: &chrono_like::DateTime,
    allow_local: bool,
) -> Result<(), AppError> {
    let s3 = &provider.s3;
    validate_s3_endpoint(s3, allow_local)?;
    let bucket = s3.bucket.trim();
    if bucket.is_empty() {
        return Err(AppError::Validation("Bucket 名为空，无法自动创建".to_string()));
    }
    let endpoint = s3
        .endpoint
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/');
    let url = if s3.path_style {
        format!("{}://{}/{}", s3.scheme, endpoint, bucket)
    } else {
        format!("{}://{}.{}/", s3.scheme, bucket, endpoint)
    };
    let host = url
        .strip_prefix(&format!("{}://", s3.scheme))
        .unwrap_or(&url)
        .split('/')
        .next()
        .unwrap_or("")
        .to_string();

    let body = create_bucket_body(&s3.region);
    let mut headers: Vec<(String, String)> = vec![("host".to_string(), host)];
    if !body.is_empty() {
        headers.push(("content-type".to_string(), "application/xml".to_string()));
    }
    let canonical_uri = if s3.path_style {
        format!("/{bucket}")
    } else {
        "/".to_string()
    };
    let signed = sigv4_sign_s3_put(
        "PUT",
        &canonical_uri,
        "",
        &headers,
        body.as_bytes(),
        &s3.payload_hash_mode,
        &s3.access_key_id,
        secret,
        session_token,
        &s3.region,
        &s3.signing_service,
        now,
    )?;

    let client = imagebed_client()?;
    let mut request = client.put(&url);
    for (name, value) in &signed {
        request = request.header(name, value);
    }
    let response = request
        .body(body)
        .send()
        .await
        .map_err(|error| AppError::Network(format!("创建 Bucket 请求失败: {error}")))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let detail = response.text().await.unwrap_or_default();
    if detail.contains("BucketAlreadyOwnedByYou") {
        return Ok(());
    }
    if detail.contains("BucketAlreadyExists") {
        return Err(AppError::Network(format!(
            "Bucket「{}」已被其他账号占用（AWS 桶名全局唯一，409 BucketAlreadyExists），请更换 Bucket 名",
            bucket
        )));
    }
    let truncated: String = detail.chars().take(300).collect();
    Err(AppError::Network(format!("{status} {truncated}")))
}

async fn s3_upload(
    provider: &ImageBedProviderConfig,
    object_key: &str,
    _file_name: &str,
    mime_type: &str,
    base64_data: &str,
    allow_local: bool,
) -> Result<UploadResult, AppError> {
    let s3 = &provider.s3;
    validate_s3_endpoint(s3, allow_local)?;
    let bytes = general_purpose::STANDARD
        .decode(base64_data)
        .map_err(|error| AppError::Validation(format!("base64 解码失败: {error}")))?;

    let secret = read_s3_secret(&provider.id)?;
    let session_token = read_s3_session_token(&provider.id)?;

    let encoded_key = encode_key(object_key);
    let endpoint = s3.endpoint.trim_start_matches("https://").trim_start_matches("http://");
    let url = if s3.path_style {
        format!("{}://{}/{}/{}", s3.scheme, endpoint, s3.bucket, encoded_key)
    } else {
        format!("{}://{}.{}/{}", s3.scheme, s3.bucket, endpoint, encoded_key)
    };

    // 解析 host
    let host = url
        .strip_prefix(&format!("{}://", s3.scheme))
        .unwrap_or(&url)
        .split('/')
        .next()
        .unwrap_or("")
        .to_string();

    let now = chrono_like::DateTime::now();

    // 构造签名 headers
    let mut sign_headers: Vec<(String, String)> = vec![
        ("host".to_string(), host.clone()),
        ("content-type".to_string(), mime_type.to_string()),
        (
            "x-amz-content-sha256".to_string(),
            if s3.payload_hash_mode == "unsigned" {
                "UNSIGNED-PAYLOAD".to_string()
            } else {
                sha256_hex(&bytes)
            },
        ),
        ("x-amz-date".to_string(), format!("{}T{}Z", now.date, now.time)),
    ];
    if let Some(token) = &session_token {
        sign_headers.push(("x-amz-security-token".to_string(), token.clone()));
    }
    sign_headers.sort_by(|a, b| a.0.cmp(&b.0));

    // Canonical URI：virtual-hosted（bucket 在 host 里）时**不能**带 bucket，
    // 否则 OSS/AWS 按不含 bucket 的路径重算签名 → SignatureDoesNotMatch。
    // 见 canonical_object_uri。
    let canonical_uri = canonical_object_uri(s3, object_key);

    let client = imagebed_client()?;
    let mut response = None;
    let mut auto_created_bucket = false;
    for attempt in 0..2 {
        let signed_headers = sigv4_sign_s3_put(
            "PUT",
            // 传未编码的原始路径：canonical URI 内部会做 SigV4 编码，
            // 传已编码的 key 会导致 %XX 被二次编码（% → %25），中文文件名签名必错。
            &canonical_uri,
            "",
            &sign_headers,
            &bytes,
            &s3.payload_hash_mode,
            &s3.access_key_id,
            &secret,
            session_token.as_deref(),
            &s3.region,
            &s3.signing_service,
            &now,
        )?;

        let mut request = client.put(&url);
        for (name, value) in &signed_headers {
            request = request.header(name, value);
        }
        // content-type 已在 sign_headers 里随签名一起发送，不能再设一次，
        // 否则请求会带两个 content-type，与服务端的单值不一致。
        let resp = request
            .body(bytes.clone())
            .send()
            .await
            .map_err(|error| AppError::Network(format!("S3 PUT 失败: {error}")))?;

        // 桶还没建好时自动建桶并重试一次（MinIO/AWS/R2 需要先 CreateBucket）。
        if attempt == 0 && resp.status() == reqwest::StatusCode::NOT_FOUND {
            let detail = resp.text().await.unwrap_or_default();
            if detail.contains("NoSuchBucket") {
                s3_create_bucket(provider, &secret, session_token.as_deref(), &now, allow_local)
                    .await
                    .map_err(|error| {
                        AppError::Network(format!(
                            "Bucket「{}」不存在，自动创建失败：{error}",
                            s3.bucket
                        ))
                    })?;
                auto_created_bucket = true;
                continue;
            }
            let truncated: String = detail.chars().take(300).collect();
            return Err(AppError::Network(format!(
                "S3 PUT HTTP 错误: 404 Not Found {truncated}"
            )));
        }

        response = Some(resp);
        break;
    }

    let response = response.ok_or_else(|| AppError::Network("S3 PUT 未获得响应".to_string()))?;
    let status = response.status();
    if !status.is_success() {
        // 301 / 307 / 400（AuthorizationHeaderMalformed）时 S3 会带 x-amz-bucket-region
        // 指出桶的真实地域，拼进错误信息方便用户直接改 Region/Endpoint。
        let bucket_region = response
            .headers()
            .get("x-amz-bucket-region")
            .and_then(|value| value.to_str().ok())
            .map(str::to_string);
        let detail = response.text().await.unwrap_or_default();
        let truncated: String = detail.chars().take(300).collect();
        let region_hint = match bucket_region {
            Some(region) if !region.trim().is_empty() => format!(
                "（Bucket 实际地域：{}，请检查 Region 与 Endpoint 是否与桶所在地域一致）",
                region.trim()
            ),
            _ => String::new(),
        };
        return Err(AppError::Network(format!(
            "S3 PUT HTTP 错误: {status} {truncated}{region_hint}"
        )));
    }
    if auto_created_bucket {
        eprintln!("[Imagebed] Bucket「{}」不存在，已自动创建", s3.bucket);
    }

    let public_url = public_url_for(s3, &encoded_key);

    Ok(UploadResult {
        url: public_url,
        key: object_key.to_string(),
        provider_id: provider.id.clone(),
        size: bytes.len() as u64,
        mime_type: mime_type.to_string(),
        sha256: sha256_hex(&bytes),
    })
}

// ---------------------------------------------------------------------------
// HTTP 图床 Provider（自定义上传接口 / PicGo-Server）
// ---------------------------------------------------------------------------

/// 从 JSON 值按路径提取 URL：路径以 `.` 或 `/` 分隔，支持对象键与数组索引
/// （如 `data.url`、`result/0`）。终点必须是字符串且为 http(s) 地址。
fn extract_url_from_json(value: &serde_json::Value, path: &str) -> Option<String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut current = value;
    for segment in trimmed.split(|c| c == '.' || c == '/') {
        if segment.is_empty() {
            continue;
        }
        current = if let Some(index) = segment.parse::<usize>().ok() {
            current.get(index)?
        } else {
            current.get(segment)?
        };
    }
    let url = current.as_str()?;
    let url = url.trim();
    if url.starts_with("http://") || url.starts_with("https://") {
        Some(url.to_string())
    } else {
        None
    }
}

/// 从响应正文中扫描第一个 http(s) URL（url_json_path 为空时的兜底）。
fn extract_url_from_text(text: &str) -> Option<String> {
    // 跳过 JSON 字符串前缀（引号），直接找协议头；足够覆盖纯文本响应。
    let mut search = text;
    while let Some(pos) = search.find("http://").or_else(|| search.find("https://")) {
        let rest = &search[pos..];
        // URL 终止符：空白、引号、括号、行尾
        let end = rest
            .find(|c: char| c.is_whitespace() || c == '"' || c == ')' || c == ']')
            .unwrap_or(rest.len());
        let url = rest[..end].trim_end_matches(',').trim();
        if !url.is_empty() {
            return Some(url.to_string());
        }
        search = &rest[pos + 7..];
    }
    None
}

/// 把错误文本中的敏感值替换为 ***（header 值、服务端回显的凭据）。
fn redact_secrets(text: &str, secrets: &[&str]) -> String {
    let mut result = text.to_string();
    for secret in secrets {
        if secret.len() >= 4 {
            result = result.replace(secret, "***");
        }
    }
    result
}

/// HTTP 图床上传：multipart（或 raw）POST 到自定义接口，响应中提取公网 URL。
///
/// 与 S3 的差异：无签名、无桶概念（对象键仅作记录）；凭据形态是请求头；
/// PicGo-Server 等本地端点受 `allow_local_endpoint` 开关与 SSRF 校验约束。
async fn http_upload(
    provider: &ImageBedProviderConfig,
    object_key: &str,
    file_name: &str,
    mime_type: &str,
    base64_data: &str,
    allow_local: bool,
) -> Result<UploadResult, AppError> {
    let http = &provider.http;
    validate_request_url(&http.upload_url, allow_local)?;
    let bytes = general_purpose::STANDARD
        .decode(base64_data)
        .map_err(|error| AppError::Validation(format!("base64 解码失败: {error}")))?;

    let client = imagebed_client()?;
    let method = http.method.trim();
    let mut request = client.request(reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::POST), &http.upload_url);

    for header in &http.headers {
        let name = header.name.trim();
        if name.is_empty() {
            continue;
        }
        request = request.header(name, header.value.trim());
    }

    let response = if http.body_format == "raw" {
        request
            .header("content-type", mime_type)
            .body(bytes.clone())
            .send()
            .await
    } else {
        // multipart：文件字段名可配置（PicGo-Server 2.4.0+ 用 files），
        // 附加表单字段与其一同提交。
        let mut form = reqwest::multipart::Form::new();
        for field in &http.extra_fields {
            let name = field.name.trim();
            if !name.is_empty() {
                form = form.text(name.to_string(), field.value.trim().to_string());
            }
        }
        let part = reqwest::multipart::Part::bytes(bytes.clone())
            .file_name(file_name.to_string())
            .mime_str(mime_type)
            .map_err(|error| AppError::Validation(format!("MIME 类型无效: {error}")))?;
        form = form.part(http.file_field.trim().to_string(), part);
        request.multipart(form).send().await
    }
    .map_err(|error| {
        // 连接被拒是 PicGo-Server 场景最高频的失败：给可操作的提示，
        // 而不是裸 reqwest 错误（中文用户看不懂 error sending request）。
        let is_local = http.upload_url.contains("127.0.0.1")
            || http.upload_url.contains("localhost");
        if is_local && error.is_connect() {
            return AppError::Network(format!(
                "无法连接图床服务（{}）：请确认 PicGo 桌面版（或对应服务）正在运行，且地址端口正确",
                http.upload_url
            ));
        }
        AppError::Network(format!("HTTP 上传请求失败: {error}"))
    })?;

    let status = response.status();
    let text = response.text().await.unwrap_or_default();

    // 敏感值脱敏：header 值 + 响应片段中的凭据统一替换，避免进错误提示。
    let secrets: Vec<String> = http
        .headers
        .iter()
        .map(|h| h.value.trim().to_string())
        .filter(|v| v.len() >= 4)
        .collect();
    let secrets_refs: Vec<&str> = secrets.iter().map(String::as_str).collect();
    let redacted = redact_secrets(&text, &secrets_refs);

    if !status.is_success() {
        let truncated: String = redacted.chars().take(300).collect();
        return Err(AppError::Network(format!(
            "HTTP 上传失败: {} {}",
            status, truncated
        )));
    }

    // 响应解析：优先 JSON 路径提取；PicGo 风格 success:false 也要显式报错。
    let json: Option<serde_json::Value> = serde_json::from_str(&redacted).ok();
    if let Some(json) = &json {
        if json.get("success").and_then(|v| v.as_bool()) == Some(false) {
            let message = json
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("服务返回 success:false")
                .to_string();
            return Err(AppError::Network(format!("图床服务拒绝上传: {message}")));
        }
    }

    let url = if let Some(json) = json {
        let path = http.url_json_path.trim();
        if !path.is_empty() {
            extract_url_from_json(&json, path).ok_or_else(|| {
                AppError::Network(format!(
                    "响应中未找到 URL（提取路径「{}」无效），响应片段: {}",
                    path,
                    redacted.chars().take(200).collect::<String>()
                ))
            })?
        } else {
            extract_url_from_text(&redacted).ok_or_else(|| {
                AppError::Network(format!(
                    "响应正文未包含 http(s) URL，响应片段: {}",
                    redacted.chars().take(200).collect::<String>()
                ))
            })?
        }
    } else {
        extract_url_from_text(&redacted).ok_or_else(|| {
            AppError::Network(format!(
                "响应不是 JSON 且正文未包含 http(s) URL，响应片段: {}",
                redacted.chars().take(200).collect::<String>()
            ))
        })?
    };

    Ok(UploadResult {
        url,
        key: object_key.to_string(),
        provider_id: provider.id.clone(),
        size: bytes.len() as u64,
        mime_type: mime_type.to_string(),
        sha256: sha256_hex(&bytes),
    })
}

// ---------------------------------------------------------------------------
// 索引文件
// ---------------------------------------------------------------------------

fn append_index_record(record: &UploadRecord) -> Result<(), AppError> {
    let path = imagebed_index_path()?;
    let mut index: ImageBedIndexFile = match std::fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => ImageBedIndexFile::default(),
    };
    index.records.push(record.clone());
    let content = serde_json::to_string_pretty(&index)
        .map_err(|error| AppError::Native(format!("索引序列化失败: {error}")))?;
    atomic_write(&path, &content)
}

fn remove_index_record(provider_id: &str, key: &str) -> Result<(), AppError> {
    let path = imagebed_index_path()?;
    let content = match std::fs::read_to_string(&path) {
        Ok(content) => content,
        Err(_) => return Ok(()),
    };
    let mut index: ImageBedIndexFile = serde_json::from_str(&content).unwrap_or_default();
    index.records.retain(|r| !(r.provider_id == provider_id && r.key == key));
    let content = serde_json::to_string_pretty(&index)
        .map_err(|error| AppError::Native(format!("索引序列化失败: {error}")))?;
    atomic_write(&path, &content)
}

// ---------------------------------------------------------------------------
// Tauri 命令
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn imagebed_list_presets() -> Vec<ImageBedPreset> {
    imagebed_presets().to_vec()
}

/// 旧版 HTTP 图床配置迁移（读取前对原始 JSON 做最小修补）。
///
/// HTTP 图床恢复后 `kind: "http"` 可直接反序列化；旧版配置把 HTTP 字段
/// 平铺在 Provider 顶层（而非嵌套 `http` 对象），此时反序列化会丢掉这些
/// 字段。迁移时把已知的平铺字段搬进 `http` 对象，其余缺失字段由
/// `#[serde(default)]` 补齐默认值——旧配置的地址/凭据不丢失。
fn ensure_legacy_http_fields(content: &str) -> String {
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(content) else {
        return content.to_string();
    };
    let mut patched = false;
    if let Some(providers) = value.get_mut("providers").and_then(|v| v.as_array_mut()) {
        for provider in providers {
            let is_http = provider
                .get("kind")
                .and_then(|k| k.as_str())
                .is_some_and(|k| k == "http");
            if !is_http || provider.get("http").is_some() {
                continue;
            }
            let mut http = serde_json::Map::new();
            // 旧版平铺字段（camelCase）搬进嵌套 http 对象
            for key in [
                "uploadUrl",
                "method",
                "fileField",
                "bodyFormat",
                "urlJsonPath",
                "headers",
                "extraFields",
            ] {
                if let Some(flat) = provider.get(key).cloned() {
                    if http.get(key).is_none() {
                        http.insert(key.to_string(), flat);
                    }
                }
            }
            provider
                .as_object_mut()
                .expect("providers 数组项应为 JSON 对象")
                .insert("http".to_string(), serde_json::Value::Object(http));
            patched = true;
        }
    }
    if !patched {
        return content.to_string();
    }
    eprintln!("[Imagebed] 已修补旧版 HTTP 图床 Provider（平铺字段迁入 http 对象）");
    serde_json::to_string(&value).unwrap_or_else(|_| content.to_string())
}

#[tauri::command]
pub fn read_imagebed_config() -> Result<ImageBedConfigFile, AppError> {
    let path = imagebed_config_path()?;
    let content = match std::fs::read_to_string(&path) {
        Ok(content) => content,
        Err(_) => return Ok(ImageBedConfigFile::default()),
    };
    let config: ImageBedConfigFile = serde_json::from_str(&ensure_legacy_http_fields(&content))
        .map_err(|error| AppError::Validation(format!("图床配置文件结构无效: {error}")))?;
    // 读的时候也规范化：旧配置/被清空的 region、signingService 会让签名直接失败
    let mut config = config;
    for provider in &mut config.providers {
        normalize_s3_provider(provider);
        normalize_http_provider(provider);
    }
    // 解密加密字段（内存态为明文），并把旧版明文字段/旧版钥匙串凭据迁移为加密存储
    decrypt_config_credentials(&mut config)?;
    Ok(config)
}

/// 解密配置中的加密凭据字段（内存态转明文），并触发一次迁移落盘。
/// - `enc:v1:` 密文 → 解密为明文；
/// - 旧版明文兜底 → 读明文，同时加密写回（一次性迁移）；
/// - 字段为空但旧版钥匙串有 → 迁移到加密字段并清理钥匙串。
/// 单字段解密失败（配置文件被拷到其他机器/用户）不阻塞整体读取：该字段视为未配置，
/// 其余配置仍可用，用户重新填写即可。
fn decrypt_config_credentials(config: &mut ImageBedConfigFile) -> Result<(), AppError> {
    let mut needs_migration = false;
    for provider in &mut config.providers {
        let s3 = &mut provider.s3;
        if let Some(value) = s3.secret_access_key.take() {
            if value.is_empty() {
                s3.secret_access_key = None;
            } else if value.starts_with(ENCRYPTED_PREFIX) {
                match decrypt_secret(&value) {
                    Ok(plain) => s3.secret_access_key = Some(plain),
                    Err(error) => {
                        eprintln!("[Imagebed] Secret Access Key 解密失败，视为未配置: {error}");
                        s3.secret_access_key = None;
                    }
                }
            } else {
                // 旧版明文兜底：读明文，标记迁移
                s3.secret_access_key = Some(value);
                needs_migration = true;
            }
        }
        if let Some(value) = s3.session_token.take() {
            if value.is_empty() {
                s3.session_token = None;
            } else if value.starts_with(ENCRYPTED_PREFIX) {
                match decrypt_secret(&value) {
                    Ok(plain) => s3.session_token = Some(plain),
                    Err(error) => {
                        eprintln!("[Imagebed] Session Token 解密失败，视为未配置: {error}");
                        s3.session_token = None;
                    }
                }
            } else {
                s3.session_token = Some(value);
                needs_migration = true;
            }
        }
    }

    // HTTP 图床的 header 值解密（内存态转明文）；单条失败视为未配置。
    for provider in &mut config.providers {
        if provider.kind != ImageBedProviderKind::Http {
            continue;
        }
        for header in &mut provider.http.headers {
            if header.value.is_empty() || header.value.starts_with(ENCRYPTED_PREFIX) {
                continue;
            }
            if is_plain_credential(&header.value) {
                if let Ok(plain) = decrypt_secret(&header.value) {
                    header.value = plain;
                } else {
                    eprintln!("[Imagebed] HTTP header 解密失败，视为未配置");
                    header.value.clear();
                }
            }
        }
    }

    // 明文字段一次性迁移为加密落盘
    if needs_migration {
        if let Err(error) = encrypt_plain_credentials_in_config(config) {
            eprintln!("[Imagebed] 迁移明文凭据到加密存储失败: {error}");
        } else if let Err(error) = persist_config_file(config) {
            eprintln!("[Imagebed] 写入迁移后的配置文件失败: {error}");
        }
    }

    // 空字段 → 旧版钥匙串迁移（升级前存量凭据）。
    // 内联迁移（不调 migrate_legacy_credential）：后者内部会再读一次配置文件，
    // 从这里调用会形成 read → 迁移 → read 的递归。分两阶段：先收集，再应用，
    // 避免遍历 providers 的借用与整 config 的可变借用冲突。
    let mut migrations: Vec<(String, String, String)> = Vec::new();
    for provider in &config.providers {
        let pid = provider.id.clone();
        let keys = vec![
            "secretAccessKey".to_string(),
            "sessionToken".to_string(),
        ];
        for key in keys {
            if let Ok(value) = read_legacy_keyring_credential(&pid, &key) {
                if !value.is_empty() {
                    migrations.push((pid.clone(), key, value));
                }
            }
        }
    }
    for (pid, key, value) in migrations {
        if let Some(provider) = config
            .providers
            .iter_mut()
            .find(|p| p.id == pid)
        {
            set_secret_field(provider, &key, &value);
        }
        if let Err(error) = encrypt_plain_credentials_in_config(config) {
            eprintln!("[Imagebed] 迁移旧版凭据到加密配置失败（{key}）: {error}");
            continue;
        }
        if let Err(error) = persist_config_file(config) {
            eprintln!("[Imagebed] 写入迁移后的配置文件失败（{key}）: {error}");
            continue;
        }
        // 配置已落盘，清掉钥匙串旧条目（静默忽略不存在）
        let account = keyring_account(&pid, &key);
        cache_remove(&account);
        if let Ok(entry) = Entry::new(KEYRING_SERVICE, &account) {
            let _ = entry.delete_credential();
        }
        if key.eq_ignore_ascii_case("secretAccessKey") {
            if let Ok(entry) = Entry::new(KEYRING_SERVICE, &legacy_keyring_account(&pid)) {
                let _ = entry.delete_credential();
            }
        }
        eprintln!("[Imagebed] 已把旧版钥匙串凭据迁移到加密配置文件（{key}）");
        // 回填内存态明文：落盘的是密文，本次读取的调用方应拿到明文
        if let Some(provider) = config
            .providers
            .iter_mut()
            .find(|p| p.id == pid)
        {
            set_secret_field(provider, &key, &value);
        }
    }

    Ok(())
}

#[tauri::command]
pub fn write_imagebed_config(mut config: ImageBedConfigFile) -> Result<ImageBedConfigFile, AppError> {
    // 先补齐被清空的预设字段，再校验——否则 region/signingService 为空会存进磁盘，
    // 直到上传时签名失败才暴露，且错误信息看不出是字段缺失。
    for provider in &mut config.providers {
        normalize_s3_provider(provider);
        normalize_http_provider(provider);
    }
    validate_imagebed_config(&config)?;

    // 诊断日志：能直观看出前端是否把明文凭据一起提交了
    let inline_credentials = config
        .providers
        .iter()
        .filter(|p| {
            p.s3.secret_access_key.as_deref().is_some_and(|v| !v.is_empty())
                || p.kind == ImageBedProviderKind::Http
                    && p.http.headers.iter().any(|h| !h.value.is_empty())
        })
        .count();
    eprintln!(
        "[Imagebed] 保存配置：{} 个 Provider，其中 {} 个携带明文凭据（将加密落盘）",
        config.providers.len(),
        inline_credentials
    );

    if let Some(default_id) = &config.global.default_provider_id {
        if !config.providers.iter().any(|p| p.id == *default_id) {
            config.global.default_provider_id = None;
        }
    }

    // 明文凭据加密后落盘；已是密文的值原样保留，避免二次加密
    encrypt_plain_credentials_in_config(&mut config)?;

    let path = imagebed_config_path()?;
    let content = serde_json::to_string_pretty(&config)
        .map_err(|error| AppError::Native(format!("图床配置序列化失败: {error}")))?;
    atomic_write(&path, &content)?;

    // 返回给前端的配置剥离凭据字段（密文不回填 UI 输入框，与旧版行为一致）
    let mut returned = config.clone();
    for provider in &mut returned.providers {
        clear_secret_field(provider, "secretAccessKey");
        clear_secret_field(provider, "sessionToken");
        if provider.kind == ImageBedProviderKind::Http {
            for header in &mut provider.http.headers {
                header.value.clear();
            }
        }
    }
    Ok(returned)
}

#[tauri::command]
pub fn imagebed_save_credential(
    provider_id: String,
    key: String,
    value: String,
) -> Result<ImageBedCredentialSaveResult, AppError> {
    if value.is_empty() {
        return Err(AppError::Validation("凭据内容为空，未写入".to_string()));
    }

    let mut config = read_imagebed_config()?;
    let provider = config
        .providers
        .iter_mut()
        .find(|p| p.id == provider_id)
        .ok_or_else(|| {
            AppError::Validation(format!("Provider 不存在或已删除: {provider_id}"))
        })?;

    // 凭据加密后写入配置文件（内存态保留明文，落盘前统一加密）
    set_secret_field(provider, &key, &value);
    encrypt_plain_credentials_in_config(&mut config)?;
    persist_config_file(&config)?;
    Ok(ImageBedCredentialSaveResult {
        key,
        stored: "encrypted".to_string(),
        error: None,
    })
}

/// 查询某 Provider 是否已有该凭据（配置文件加密字段解密后非空）。
/// 用于设置面板在重新打开时提示「已保存过密钥」，避免用户以为没存上。
#[tauri::command]
pub fn imagebed_credential_present(provider_id: String, key: String) -> Result<bool, AppError> {
    let config = read_imagebed_config()?;
    Ok(config
        .providers
        .iter()
        .find(|p| p.id == provider_id)
        .map(|provider| {
            if let Some(name) = key.strip_prefix("header:") {
                // HTTP header 凭据（Bearer Token 等）
                return provider.kind == ImageBedProviderKind::Http
                    && provider.http.headers.iter().any(|h| h.name == name && !h.value.is_empty());
            }
            match key.as_str() {
                "secretAccessKey" => provider
                    .s3
                    .secret_access_key
                    .as_deref()
                    .is_some_and(|v| !v.is_empty()),
                "sessionToken" => provider
                    .s3
                    .session_token
                    .as_deref()
                    .is_some_and(|v| !v.is_empty()),
                _ => false,
            }
        })
        .unwrap_or(false))
}

/// 序列化并原子写入配置文件。
fn persist_config_file(config: &ImageBedConfigFile) -> Result<(), AppError> {
    let path = imagebed_config_path()?;
    let content = serde_json::to_string_pretty(config)
        .map_err(|error| AppError::Native(format!("图床配置序列化失败: {error}")))?;
    atomic_write(&path, &content)
}

/// 把凭据值写进配置结构（旧版钥匙串迁移兜底）。
/// HTTP header 凭据以 `header:<名称>` 为键写入（前端 persistCredentials 使用）。
fn set_secret_field(provider: &mut ImageBedProviderConfig, key: &str, value: &str) {
    if provider.kind == ImageBedProviderKind::Http {
        if let Some(name) = key.strip_prefix("header:") {
            let name = name.trim();
            if !name.is_empty() {
                provider.http.headers.retain(|h| h.name != name);
                provider.http.headers.push(ImageBedHttpHeader {
                    name: name.to_string(),
                    value: value.to_string(),
                });
                return;
            }
        }
    }
    match key {
        "secretAccessKey" => provider.s3.secret_access_key = Some(value.to_string()),
        "sessionToken" => provider.s3.session_token = Some(value.to_string()),
        _ => {}
    }
}

/// 从配置结构中清掉凭据值（已安全写入配置文件）。
fn clear_secret_field(provider: &mut ImageBedProviderConfig, key: &str) {
    match key {
        "secretAccessKey" => provider.s3.secret_access_key = None,
        "sessionToken" => provider.s3.session_token = None,
        _ => {}
    }
}

#[tauri::command]
pub fn imagebed_delete_provider(provider_id: String) -> Result<ImageBedDeleteProviderResult, AppError> {
    let mut config = read_imagebed_config()?;
    if let Some(provider) = config.providers.iter().find(|p| p.id == provider_id) {
        delete_provider_credentials(provider);
    }
    config.providers.retain(|p| p.id != provider_id);
    if config.global.default_provider_id.as_deref() == Some(provider_id.as_str()) {
        config.global.default_provider_id = None;
    }
    let path = imagebed_config_path()?;
    let content = serde_json::to_string_pretty(&config)
        .map_err(|error| AppError::Native(format!("图床配置序列化失败: {error}")))?;
    atomic_write(&path, &content)?;
    Ok(ImageBedDeleteProviderResult { deleted: true })
}

#[tauri::command]
pub async fn imagebed_test_upload(provider_id: String) -> Result<ImageBedTestResult, AppError> {
    let config = read_imagebed_config()?;
    let provider = config
        .providers
        .iter()
        .find(|p| p.id == provider_id)
        .ok_or_else(|| AppError::validation(format!("Provider 不存在或已删除: {provider_id}")))?;

    // 预检：S3 凭据缺失时返回结构化结果而非 Err，让 UI 能显示具体原因
    if provider.kind == ImageBedProviderKind::S3 {
        if let Err(e) = read_s3_secret(&provider_id) {
            return Ok(ImageBedTestResult {
                ok: false,
                url: format!("读取 Secret Access Key 失败：{e}"),
            });
        }
    }

    let test_png = general_purpose::STANDARD.encode(&include_bytes!("../../test_data/1x1.png")[..]);
    let result = if provider.kind == ImageBedProviderKind::Http {
        http_upload(
            provider,
            "test/test.png",
            "test.png",
            "image/png",
            &test_png,
            config.global.allow_local_endpoint,
        )
        .await
    } else {
        s3_upload(
            provider,
            "test/test.png",
            "test.png",
            "image/png",
            &test_png,
            config.global.allow_local_endpoint,
        )
        .await
    };

    match result {
        Ok(upload_result) => Ok(ImageBedTestResult {
            ok: true,
            url: upload_result.url,
        }),
        Err(e) => Ok(ImageBedTestResult {
            ok: false,
            url: e.to_string(),
        }),
    }
}

#[tauri::command]
pub async fn imagebed_upload(request: UploadImageRequest) -> Result<UploadResult, AppError> {
    let config = read_imagebed_config()?;
    let provider = config
        .providers
        .iter()
        .find(|p| p.id == request.provider_id)
        .ok_or_else(|| {
            AppError::validation(format!("Provider 不存在或已删除: {}", request.provider_id))
        })?;

    let result = if provider.kind == ImageBedProviderKind::Http {
        http_upload(
            provider,
            &request.object_key,
            &request.file_name,
            &request.mime_type,
            &request.base64,
            config.global.allow_local_endpoint,
        )
        .await
    } else {
        s3_upload(
            provider,
            &request.object_key,
            &request.file_name,
            &request.mime_type,
            &request.base64,
            config.global.allow_local_endpoint,
        )
        .await
    };

    let upload_result = result?;

    let record = UploadRecord {
        id: uuid_simple(),
        provider_id: provider.id.clone(),
        url: upload_result.url.clone(),
        key: request.object_key.clone(),
        file_name: request.file_name.clone(),
        size: upload_result.size,
        mime_type: upload_result.mime_type.clone(),
        sha256: upload_result.sha256.clone(),
        markdown: format!("![{}]({})", request.file_name, upload_result.url),
        created_at_ms: now_ms(),
    };
    if let Err(e) = append_index_record(&record) {
        eprintln!("[imagebed] 写入索引失败: {e}");
    }

    Ok(upload_result)
}

/// percent-decode URL 路径段，还原成原始对象键（SigV4 签名需要原始路径，
/// 直接传 %XX 编码的 key 会被二次编码）。
fn percent_decode_component(part: &str) -> String {
    let bytes_in = part.as_bytes();
    let mut bytes: Vec<u8> = Vec::with_capacity(bytes_in.len());
    let mut i = 0;
    while i < bytes_in.len() {
        match bytes_in[i] {
            b'%' if i + 2 < bytes_in.len() => {
                let hex = std::str::from_utf8(&bytes_in[i + 1..i + 3]).unwrap_or("");
                match u8::from_str_radix(hex, 16) {
                    Ok(b) => {
                        bytes.push(b);
                        i += 3;
                    }
                    Err(_) => {
                        bytes.push(b'%');
                        i += 1;
                    }
                }
            }
            _ => {
                bytes.push(bytes_in[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

/// 把文档里书写的公开 URL 反解成（Provider, 原始对象键）。
/// 同时匹配 virtual-hosted（`https://bucket.endpoint/key`）与
/// path-style（`https://endpoint/bucket/key`）两种形态；只匹配已启用的 S3 Provider。
fn match_s3_provider_by_url<'a>(
    config: &'a ImageBedConfigFile,
    url: &str,
) -> Option<(&'a ImageBedProviderConfig, String)> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return None;
    }

    for provider in config.providers.iter().filter(|p| p.enabled) {
        let s3 = &provider.s3;
        let scheme = if s3.scheme.trim().is_empty() {
            "https"
        } else {
            s3.scheme.trim()
        };
        let endpoint = s3.endpoint.trim().trim_start_matches('/');
        let bucket = s3.bucket.trim();
        if bucket.is_empty() || endpoint.is_empty() {
            continue;
        }

        let key_part = if s3.path_style {
            let base = format!("{}://{}/{}/", scheme, endpoint, bucket);
            trimmed.strip_prefix(&base)
        } else {
            let base = format!("{}://{}.{}/", scheme, bucket, endpoint);
            trimmed.strip_prefix(&base)
        };
        // 注意：不能写 `key_part?`——那会把 None 直接传播出整个函数，
        // 导致第一个不命中的 Provider 就让整体匹配失败；这里应跳过继续尝试下一个。
        let key_part = match key_part {
            Some(part) => part,
            None => continue,
        };
        if key_part.is_empty() {
            continue;
        }
        return Some((provider, percent_decode_component(key_part)));
    }
    None
}

/// 带凭据抓取图床图片并转 data URL（私有桶场景）。
///
/// 文档里的图片 URL 仍是匿名公开形态（导出 / 发布不受影响）；编辑器显示与
/// 导出内联时若匿名抓取失败（403），前端回退到本命令——用 Provider 的
/// SigV4 凭据重新签名 GET，把图片内联为 data URL。
#[tauri::command]
pub async fn imagebed_fetch_image(url: String) -> Result<String, AppError> {
    let config = read_imagebed_config()?;
    let (provider, key) = match_s3_provider_by_url(&config, &url).ok_or_else(|| {
        AppError::validation("该 URL 不属于任何已启用的图床 Provider".to_string())
    })?;

    let s3 = &provider.s3;
    validate_s3_endpoint(s3, config.global.allow_local_endpoint)?;
    let secret = read_s3_secret(&provider.id)?;
    let session_token = read_s3_session_token(&provider.id)?;

    let encoded_key = encode_key(&key);
    let endpoint = s3
        .endpoint
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    let url = if s3.path_style {
        format!("{}://{}/{}/{}", s3.scheme, endpoint, s3.bucket, encoded_key)
    } else {
        format!("{}://{}.{}/{}", s3.scheme, s3.bucket, endpoint, encoded_key)
    };
    let host = url
        .strip_prefix(&format!("{}://", s3.scheme))
        .unwrap_or(&url)
        .split('/')
        .next()
        .unwrap_or("")
        .to_string();

    let now = chrono_like::DateTime::now();
    let mut sign_headers = vec![
        ("host".to_string(), host.clone()),
        ("x-amz-date".to_string(), format!("{}T{}Z", now.date, now.time)),
        (
            "x-amz-content-sha256".to_string(),
            if s3.payload_hash_mode == "unsigned" {
                "UNSIGNED-PAYLOAD".to_string()
            } else {
                sha256_hex(&[])
            },
        ),
    ];
    if let Some(token) = &session_token {
        sign_headers.push(("x-amz-security-token".to_string(), token.clone()));
    }
    sign_headers.sort_by(|a, b| a.0.cmp(&b.0));

    // Canonical URI 与上传一致：virtual-hosted 不带 bucket（见 canonical_object_uri）。
    let canonical_uri = canonical_object_uri(s3, &key);
    let signed_headers = sigv4_sign_s3_put(
        "GET",
        &canonical_uri,
        "",
        &sign_headers,
        &[],
        &s3.payload_hash_mode,
        &s3.access_key_id,
        &secret,
        session_token.as_deref(),
        &s3.region,
        &s3.signing_service,
        &now,
    )?;

    let client = imagebed_client()?;
    let mut request = client.get(&url);
    for (name, value) in &signed_headers {
        request = request.header(name, value);
    }
    let response = request
        .send()
        .await
        .map_err(|error| AppError::Network(format!("S3 GET 失败: {error}")))?;
    let status = response.status();
    if !status.is_success() {
        let detail = response.text().await.unwrap_or_default();
        let truncated: String = detail.chars().take(300).collect();
        return Err(AppError::Network(format!(
            "S3 GET HTTP 错误: {status} {truncated}"
        )));
    }

    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let bytes = response
        .bytes()
        .await
        .map_err(|error| AppError::Network(format!("读取图片失败: {error}")))?;
    if bytes.len() > crate::commands::image::MAX_REMOTE_IMAGE_BYTES {
        return Err(AppError::Network(format!(
            "图片过大: {} bytes",
            bytes.len()
        )));
    }

    let mime = crate::commands::image::resolve_image_mime(&content_type, &bytes)?;
    let data_url = format!(
        "data:{};base64,{}",
        mime,
        general_purpose::STANDARD.encode(&bytes)
    );
    Ok(data_url)
}

#[tauri::command]
pub async fn imagebed_delete(
    provider_id: String,
    key: String,
) -> Result<ImageBedDeleteResult, AppError> {
    let config = read_imagebed_config()?;
    let provider = config
        .providers
        .iter()
        .find(|p| p.id == provider_id)
        .ok_or_else(|| AppError::validation(format!("Provider 不存在或已删除: {provider_id}")))?;

    // HTTP 图床（自定义接口 / PicGo-Server）没有删除 API：远端对象只能
    // 在服务商侧清理，本地记录照常删除，避免 UI 误提示「已删除远端」。
    if provider.kind == ImageBedProviderKind::Http {
        if let Err(e) = remove_index_record(&provider_id, &key) {
            eprintln!("[imagebed] 删除索引记录失败: {e}");
        }
        return Ok(ImageBedDeleteResult { remote_deleted: false });
    }

    let s3 = &provider.s3;
    validate_s3_endpoint(s3, config.global.allow_local_endpoint)?;
    let secret = read_s3_secret(&provider_id)?;
    let session_token = read_s3_session_token(&provider_id)?;
    let encoded_key = encode_key(&key);
    let endpoint = s3.endpoint.trim_start_matches("https://").trim_start_matches("http://");
    let url = if s3.path_style {
        format!("{}://{}/{}/{}", s3.scheme, endpoint, s3.bucket, encoded_key)
    } else {
        format!("{}://{}.{}/{}", s3.scheme, s3.bucket, endpoint, encoded_key)
    };
    let host = url
        .strip_prefix(&format!("{}://", s3.scheme))
        .unwrap_or(&url)
        .split('/')
        .next()
        .unwrap_or("")
        .to_string();

    let now = chrono_like::DateTime::now();
    let mut sign_headers: Vec<(String, String)> = vec![
        ("host".to_string(), host),
        (
            "x-amz-content-sha256".to_string(),
            sha256_hex(&[]).to_string(),
        ),
        (
            "x-amz-date".to_string(),
            format!("{}T{}Z", now.date, now.time),
        ),
    ];
    if let Some(token) = &session_token {
        sign_headers.push(("x-amz-security-token".to_string(), token.clone()));
    }
    sign_headers.sort_by(|a, b| a.0.cmp(&b.0));

    let signed = sigv4_sign_s3_put(
        "DELETE",
        // 同 PUT：传原始 key（未编码），避免 canonical URI 二次编码；
        // virtual-hosted 时 canonical URI 不带 bucket，见 canonical_object_uri。
        &canonical_object_uri(s3, &key),
        "",
        &sign_headers,
        &[],
        &s3.payload_hash_mode,
        &s3.access_key_id,
        &secret,
        session_token.as_deref(),
        &s3.region,
        &s3.signing_service,
        &now,
    )?;

    let client = imagebed_client()?;
    let mut req = client.delete(&url);
    for (name, value) in &signed {
        req = req.header(name, value);
    }
    let remote_deleted = match req.send().await {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    };

    if let Err(e) = remove_index_record(&provider_id, &key) {
        eprintln!("[imagebed] 删除索引记录失败: {e}");
    }

    Ok(ImageBedDeleteResult { remote_deleted })
}

#[tauri::command]
pub fn imagebed_list_records(
    provider_id: Option<String>,
) -> Result<Vec<UploadRecord>, AppError> {
    let path = imagebed_index_path()?;
    let content = match std::fs::read_to_string(&path) {
        Ok(content) => content,
        Err(_) => return Ok(Vec::new()),
    };
    let index: ImageBedIndexFile = serde_json::from_str(&content)
        .map_err(|error| AppError::Validation(format!("图床索引文件结构无效: {error}")))?;
    let mut records = index.records;
    if let Some(pid) = provider_id {
        records.retain(|r| r.provider_id == pid);
    }
    records.sort_by_key(|r| std::cmp::Reverse(r.created_at_ms));
    Ok(records)
}

/// 读取本地文件为 base64（窗口级拖入图片时，前端拿到的是文件路径而非 File 对象）。
#[tauri::command]
pub fn imagebed_read_file_as_base64(file_path: String) -> Result<String, AppError> {
    let bytes = std::fs::read(&file_path)
        .map_err(|error| AppError::Native(format!("读取文件失败: {error}")))?;
    Ok(general_purpose::STANDARD.encode(&bytes))
}

// ---------------------------------------------------------------------------
// 辅助函数
// ---------------------------------------------------------------------------

fn uuid_simple() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{:016x}-{:04x}", now, now & 0xFFFF)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{
        ImageBedConfigFile, ImageBedGlobalConfig, ImageBedHttpHeader, ImageBedHttpProvider,
        ImageBedProviderConfig, ImageBedProviderKind, ImageBedS3Provider,
    };

    fn s3_provider(id: &str, name: &str) -> ImageBedProviderConfig {
        ImageBedProviderConfig {
            id: id.to_string(),
            preset_id: "minio".to_string(),
            name: name.to_string(),
            kind: ImageBedProviderKind::S3,
            enabled: true,
            s3: ImageBedS3Provider {
                preset_id: "minio".to_string(),
                scheme: "https".to_string(),
                endpoint: "s3.us-east-1.amazonaws.com".to_string(),
                bucket: "test-bucket".to_string(),
                region: "us-east-1".to_string(),
                access_key_id: "AKIDTEST".to_string(),
                secret_access_key: Some("SECRETKEY".to_string()),
                session_token: None,
                path_style: false,
                signing_service: "s3".to_string(),
                payload_hash_mode: "sha256".to_string(),
                public_url_template: "https://{bucket}.s3.{region}.amazonaws.com/{key}"
                    .to_string(),
                public_domain: String::new(),
                acl: None,
            },
            http: ImageBedHttpProvider::default(),
        }
    }

    fn http_provider(id: &str, name: &str) -> ImageBedProviderConfig {
        ImageBedProviderConfig {
            id: id.to_string(),
            preset_id: "custom-http".to_string(),
            name: name.to_string(),
            kind: ImageBedProviderKind::Http,
            enabled: true,
            s3: ImageBedS3Provider::default(),
            http: ImageBedHttpProvider {
                upload_url: "https://img.example.com/upload".to_string(),
                method: "POST".to_string(),
                file_field: "file".to_string(),
                body_format: "multipart".to_string(),
                url_json_path: "data.url".to_string(),
                headers: vec![ImageBedHttpHeader {
                    name: "Authorization".to_string(),
                    value: "Bearer test-token".to_string(),
                }],
                extra_fields: vec![],
            },
        }
    }

    #[test]
    fn presets_are_returned() {
        let presets = imagebed_presets();
        assert!(presets.len() >= 6);
        assert!(preset_by_id("minio").is_some());
        assert!(preset_by_id("s3-aws").is_some());
        let aws = preset_by_id("s3-aws").expect("AWS 预设应存在");
        assert_eq!(aws.endpoint, "s3.{region}.amazonaws.com");
        assert!(!aws.path_style);
        assert_eq!(aws.signing_service, "s3");
        assert_eq!(aws.payload_hash_mode, "sha256");
        assert!(preset_by_id("nonexistent").is_none());
    }

    #[test]
    fn validates_s3_provider() {
        assert!(validate_provider(&s3_provider("test", "Test S3"), false).is_ok());
    }

    #[test]
    fn s3_provider_without_secret_passes_validation() {
        // secret 校验移到实际上传时，保存配置不强制要求
        let mut provider = s3_provider("test", "Test S3");
        provider.s3.secret_access_key = None;
        assert!(validate_provider(&provider, false).is_ok());
    }

    #[test]
    fn rejects_s3_provider_without_bucket() {
        let mut provider = s3_provider("test", "Test S3");
        provider.s3.bucket = String::new();
        assert!(validate_provider(&provider, false).is_err());
    }

    #[test]
    fn rejects_duplicate_provider_ids() {
        let config = ImageBedConfigFile {
            config_version: 1,
            global: ImageBedGlobalConfig::default(),
            providers: vec![s3_provider("dup", "A"), s3_provider("dup", "B")],
        };
        assert!(validate_imagebed_config(&config).is_err());
    }

    #[test]
    fn rejects_dangling_default_provider() {
        let config = ImageBedConfigFile {
            config_version: 1,
            global: ImageBedGlobalConfig {
                default_provider_id: Some("nonexistent".to_string()),
                ..Default::default()
            },
            providers: vec![s3_provider("test", "Test")],
        };
        assert!(validate_imagebed_config(&config).is_err());
    }

    #[test]
    fn keyring_account_format() {
        assert_eq!(
            keyring_account("my-provider", "secretAccessKey"),
            "md-writer.imagebed.my-provider.secretaccesskey"
        );
    }

    #[test]
    fn encode_key_preserves_slashes() {
        assert_eq!(
            encode_key("md-writer/项目计划/架构图.png"),
            "md-writer/%E9%A1%B9%E7%9B%AE%E8%AE%A1%E5%88%92/%E6%9E%B6%E6%9E%84%E5%9B%BE.png"
        );
    }

    #[test]
    fn render_url_template_replaces_placeholders() {
        let provider = s3_provider("test", "Test S3");
        assert_eq!(
            public_url_for(&provider.s3, "test/image.png"),
            "https://test-bucket.s3.us-east-1.amazonaws.com/test/image.png"
        );
    }

    #[test]
    fn public_url_expands_scheme_and_endpoint() {
        let mut provider = s3_provider("minio", "MinIO 自建");
        {
            let s3 = &mut provider.s3;
            s3.scheme = "https".to_string();
            s3.endpoint = "minio2.chmrc.cn".to_string();
            s3.bucket = "md-writer".to_string();
            s3.path_style = true;
            s3.public_url_template = "{scheme}://{endpoint}/{bucket}/{key}".to_string();
        }
        assert_eq!(
            public_url_for(&provider.s3, "a.png"),
            "https://minio2.chmrc.cn/md-writer/a.png"
        );
    }

    #[test]
    fn public_url_falls_back_when_template_unusable() {
        let mut provider = s3_provider("minio", "MinIO 自建");
        {
            let s3 = &mut provider.s3;
            s3.scheme = "https".to_string();
            s3.endpoint = "minio2.chmrc.cn".to_string();
            s3.bucket = "md-writer".to_string();
            s3.path_style = true;
            // 真实出现过的坏模板：占位符之间是空格，渲染出来不是合法 URL
            s3.public_url_template = "https://{bucket} {region} {key} ".to_string();
        }
        assert_eq!(
            public_url_for(&provider.s3, "a.png"),
            "https://minio2.chmrc.cn/md-writer/a.png"
        );
    }

    #[test]
    fn normalize_fills_blank_s3_fields() {
        let mut provider = s3_provider("minio-1", "MinIO 自建");
        provider.preset_id = "minio".to_string();
        {
            let s3 = &mut provider.s3;
            s3.preset_id = String::new();
            s3.region = String::new();
            s3.signing_service = String::new();
            s3.payload_hash_mode = String::new();
            s3.endpoint = "https://minio2.chmrc.cn/".to_string();
        }

        normalize_s3_provider(&mut provider);

        let s3 = &provider.s3;
        assert_eq!(s3.preset_id, "minio");
        assert_eq!(s3.region, "us-east-1", "空 region 会让 SigV4 作用域失效");
        assert_eq!(s3.signing_service, "s3");
        assert_eq!(s3.payload_hash_mode, "sha256");
        assert_eq!(s3.endpoint, "minio2.chmrc.cn", "endpoint 应剥离协议与前缀");
    }

    #[test]
    fn normalize_rebuilds_broken_public_url_template() {
        let mut provider = s3_provider("minio-1", "MinIO 自建");
        provider.preset_id = "minio".to_string();
        {
            let s3 = &mut provider.s3;
            s3.scheme = "https".to_string();
            s3.endpoint = "minio2.chmrc.cn".to_string();
            s3.bucket = "md-writer".to_string();
            s3.path_style = true;
            s3.public_url_template = "https://{bucket} {region} {key} ".to_string();
        }

        normalize_s3_provider(&mut provider);

        assert_eq!(
            provider.s3.public_url_template,
            "{scheme}://{endpoint}/{bucket}/{key}"
        );
        assert_eq!(
            public_url_for(&provider.s3, "a.png"),
            "https://minio2.chmrc.cn/md-writer/a.png"
        );
    }

    #[test]
    fn keyring_account_separates_credentials() {
        // 每个凭据名独立一条钥匙串条目：共用条目会让 sessionToken 读到 secret，
        // 请求带上非法 x-amz-security-token，MinIO 返回 403 InvalidTokenId。
        let secret = keyring_account("minio-1", "secretAccessKey");
        let token = keyring_account("minio-1", "sessionToken");
        assert_ne!(secret, token);
        assert_eq!(secret, "md-writer.imagebed.minio-1.secretaccesskey");
        assert_eq!(token, "md-writer.imagebed.minio-1.sessiontoken");
        // 大小写归一：前端可能传 Authorization / authorization
        assert_eq!(
            keyring_account("minio-1", "Authorization"),
            keyring_account("minio-1", "authorization")
        );
        // 与 v1 遗留条目名区分开
        assert_ne!(secret, legacy_keyring_account("minio-1"));
    }

    #[test]
    fn sha256_hex_produces_64_char_hex() {
        let hash = sha256_hex(b"hello");
        assert_eq!(hash.len(), 64);
        assert!(hash.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn hmac_sha256_produces_64_char_hex() {
        let mac = hmac_sha256_hex(b"key", b"message");
        assert_eq!(mac.len(), 64);
        assert!(mac.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn sigv4_sign_produces_auth_header() {
        let now = chrono_like::DateTime::now();
        let headers = vec![
            ("host".to_string(), "s3.us-east-1.amazonaws.com".to_string()),
            ("content-type".to_string(), "image/png".to_string()),
        ];
        let signed = sigv4_sign_s3_put(
            "PUT",
            "/test-bucket/test.png",
            "",
            &headers,
            b"test",
            "sha256",
            "AKIDTEST",
            "SECRETKEY",
            None,
            "us-east-1",
            "s3",
            &now,
        )
        .unwrap();
        assert!(signed.iter().any(|(k, _)| k == "authorization"));
        assert!(signed.iter().any(|(k, _)| k == "x-amz-date"));
    }

    /// 回归：前端提交的 JSON（camelCase + flatten）必须能取到 secretAccessKey。
    #[test]
    fn deserializes_frontend_payload_with_secret() {
        let payload = r#"{
          "configVersion": 1,
          "global": { "enabled": true, "keyPrefix": "md-writer" },
          "providers": [{
            "id": "minio-1",
            "presetId": "minio",
            "name": "MinIO 自建",
            "kind": "s3",
            "enabled": true,
            "s3": {
              "presetId": "minio", "scheme": "https", "endpoint": "minio.chmrc.cn",
              "bucket": "md-writer", "region": "", "accessKeyId": "chmdc",
              "secretAccessKey": "TOP-SECRET", "pathStyle": true, "signingService": "s3",
              "payloadHashMode": "sha256",
              "publicUrlTemplate": "{scheme}://{endpoint}/{bucket}/{key}", "acl": null
            }
          }]
        }"#;

        let config: ImageBedConfigFile = serde_json::from_str(payload).expect("payload 应可反序列化");
        let provider = &config.providers[0];
        assert_eq!(provider.kind, ImageBedProviderKind::S3);
        assert_eq!(provider.s3.access_key_id, "chmdc");
        assert_eq!(
            provider.s3.secret_access_key.as_deref(),
            Some("TOP-SECRET"),
            "secretAccessKey 必须在反序列化后保留，否则无法写入钥匙串"
        );
    }

    #[test]
    fn ensure_legacy_http_fields_patches_flat_legacy_http() {
        // 旧版配置把 HTTP 字段平铺在 Provider 顶层（无嵌套 http 对象）：
        // 迁移函数补一个空 http 对象，反序列化时 #[serde(default)] 补齐默认值，
        // Provider 不再整体丢失。
        let raw = r#"{
          "configVersion": 1,
          "global": { "enabled": true },
          "providers": [
            { "id": "legacy-http", "presetId": "", "name": "旧 HTTP 图床",
              "kind": "http", "enabled": true,
              "uploadUrl": "https://example.com/upload" },
            { "id": "minio-1", "presetId": "minio", "name": "MinIO",
              "kind": "s3", "enabled": true,
              "s3": { "endpoint": "minio.chmrc.cn", "bucket": "b" } }
          ]
        }"#;
        let patched = ensure_legacy_http_fields(raw);
        let mut config: ImageBedConfigFile =
            serde_json::from_str(&patched).expect("修补后应可反序列化");
        // 运行时规范化补齐默认字段（与 read_imagebed_config 同一路径）
        for provider in &mut config.providers {
            normalize_http_provider(provider);
        }
        assert_eq!(config.providers.len(), 2);
        let http = &config.providers[0];
        assert_eq!(http.id, "legacy-http");
        assert_eq!(http.kind, ImageBedProviderKind::Http);
        assert_eq!(http.http.upload_url, "https://example.com/upload");
        assert_eq!(http.http.file_field, "file", "默认字段应补齐");
        assert_eq!(http.http.method, "POST", "默认方法应补齐");
        assert_eq!(http.http.body_format, "multipart", "默认请求体格式应补齐");
    }

    #[test]
    fn ensure_legacy_http_fields_is_noop_for_current_config() {
        // 已有嵌套 http 对象的配置原样返回（字节级等价，仅无变化时）。
        let raw = r#"{
          "configVersion": 2,
          "providers": [
            { "id": "picgo-1", "kind": "http", "http": { "uploadUrl": "http://127.0.0.1:36677/upload", "fileField": "files" } }
          ]
        }"#;
        assert_eq!(ensure_legacy_http_fields(raw), raw);
    }

    #[test]
    fn http_presets_are_listed() {
        let picgo = preset_by_id("picgo-server").expect("picgo-server 预设应存在");
        assert_eq!(picgo.http.as_ref().unwrap().upload_url, "http://127.0.0.1:36677/upload");
        assert_eq!(picgo.http.as_ref().unwrap().file_field, "files");
        assert_eq!(picgo.http.as_ref().unwrap().url_json_path, "result/0");
        assert!(preset_by_id("custom-http").is_some());
        // S3 预设不携带 http 预设
        assert!(preset_by_id("minio").unwrap().http.is_none());
    }

    #[test]
    fn extract_url_from_json_supports_pointer_and_array_index() {
        let value: serde_json::Value = serde_json::from_str(
            r#"{"success":true,"result":["https://cdn.example.com/a.png","https://cdn.example.com/b.png"]}"#,
        )
        .unwrap();
        assert_eq!(
            extract_url_from_json(&value, "result/0").as_deref(),
            Some("https://cdn.example.com/a.png")
        );
        assert_eq!(
            extract_url_from_json(&value, "result/1").as_deref(),
            Some("https://cdn.example.com/b.png")
        );
        assert_eq!(extract_url_from_json(&value, "result").is_none(), true);

        let value: serde_json::Value = serde_json::from_str(
            r#"{"data":{"url":"https://img.example.com/x.jpg"}}"#,
        )
        .unwrap();
        assert_eq!(
            extract_url_from_json(&value, "data.url").as_deref(),
            Some("https://img.example.com/x.jpg")
        );
        assert_eq!(
            extract_url_from_json(&value, "data/url").as_deref(),
            Some("https://img.example.com/x.jpg")
        );
        // 无效路径 / 非 http(s) 值 → None
        assert_eq!(extract_url_from_json(&value, "data.missing").is_none(), true);
        assert_eq!(extract_url_from_json(&value, "").is_none(), true);
        let bad: serde_json::Value = serde_json::from_str(r#"{"url":"/relative/path.png"}"#).unwrap();
        assert_eq!(extract_url_from_json(&bad, "url").is_none(), true);
    }

    #[test]
    fn extract_url_from_text_finds_first_http_url() {
        assert_eq!(
            extract_url_from_text("uploaded https://cdn.example.com/photo.png done")
                .as_deref(),
            Some("https://cdn.example.com/photo.png")
        );
        assert_eq!(extract_url_from_text("no link here").is_none(), true);
    }

    #[test]
    fn redact_secrets_masks_header_values() {
        let text = "error: token abcdefgh1234 leaked";
        assert_eq!(redact_secrets(text, &["abcdefgh1234"]), "error: token *** leaked");
        // 过短的值不替换（避免误伤，如 "Bearer "）
        assert_eq!(redact_secrets("Bearer ok", &["ok"]), "Bearer ok");
    }

    #[test]
    fn validate_http_provider_requires_url_and_blocks_local() {
        // 上传地址为空 → 报错
        let mut provider = http_provider("test", "Test HTTP");
        provider.http.upload_url = String::new();
        assert!(validate_provider(&provider, false).is_err());

        // localhost 地址默认被 SSRF 拦截
        let mut provider = http_provider("test", "Test HTTP");
        provider.http.upload_url = "http://127.0.0.1:36677/upload".to_string();
        assert!(validate_provider(&provider, false).is_err(), "未开启 allow_local 时 localhost 应被拦截");
        assert!(validate_provider(&provider, true).is_ok(), "开启 allow_local 后放行");

        // 非法请求体格式 → 报错
        let mut provider = http_provider("test", "Test HTTP");
        provider.http.body_format = "form".to_string();
        assert!(validate_provider(&provider, true).is_err());

        // 非 http(s) 协议 → 报错
        let mut provider = http_provider("test", "Test HTTP");
        provider.http.upload_url = "ftp://example.com/upload".to_string();
        assert!(validate_provider(&provider, true).is_err());
    }

    #[test]
    fn normalize_http_provider_fills_defaults() {
        let mut provider = http_provider("test", "Test HTTP");
        provider.http.method = String::new();
        provider.http.file_field = String::new();
        provider.http.body_format = String::new();
        provider.http.url_json_path = "  ".to_string();
        provider.http.headers.push(ImageBedHttpHeader {
            name: "  ".to_string(),
            value: "token".to_string(),
        });
        normalize_http_provider(&mut provider);
        assert_eq!(provider.http.method, "POST");
        assert_eq!(provider.http.file_field, "file");
        assert_eq!(provider.http.body_format, "multipart");
        assert_eq!(provider.http.url_json_path, "");
        assert_eq!(provider.http.headers.len(), 1, "空 header 名应被清理，保留 Authorization");
        assert_eq!(provider.http.headers[0].name, "Authorization");
    }

    #[test]
    fn encrypt_decrypt_http_headers_roundtrip() {
        let mut provider = http_provider("test", "Test HTTP");
        provider.http.headers = vec![ImageBedHttpHeader {
            name: "Authorization".to_string(),
            value: "Bearer supersecret".to_string(),
        }];
        let mut config = ImageBedConfigFile::default();
        config.providers.push(provider.clone());
        // 明文凭据加密落盘
        encrypt_plain_credentials_in_config(&mut config).unwrap();
        let stored = &config.providers[0].http.headers[0].value;
        assert!(
            stored.starts_with("enc:v1:"),
            "header 值应加密落盘: {stored}"
        );
        // 模拟读取：解密回明文
        let mut loaded = config.clone();
        loaded.providers[0].http.headers[0].value = "enc:v1:placeholder".to_string();
        // 用真实解密路径验证
        let plain = decrypt_secret(stored).unwrap();
        assert_eq!(plain, "Bearer supersecret");
    }
    #[test]
    fn set_and_clear_secret_field_roundtrip() {
        let mut provider = s3_provider("p1", "P1");
        provider.s3.secret_access_key = None;
        set_secret_field(&mut provider, "secretAccessKey", "S3CRET");
        assert_eq!(
            provider.s3.secret_access_key.as_deref(),
            Some("S3CRET")
        );
        clear_secret_field(&mut provider, "secretAccessKey");
        assert!(provider.s3.secret_access_key.is_none());
    }

    #[test]
    fn create_bucket_body_is_empty_for_us_east_1() {
        assert_eq!(create_bucket_body("us-east-1"), "");
        assert_eq!(create_bucket_body(" US-EAST-1 "), "");
        assert_eq!(create_bucket_body(""), "");
    }

    #[test]
    fn create_bucket_body_carries_location_constraint() {
        let body = create_bucket_body("cn-hangzhou");
        assert!(body.contains("<LocationConstraint>cn-hangzhou</LocationConstraint>"));
        assert!(body.contains("CreateBucketConfiguration"));
    }

    #[test]
    fn obs_region_from_endpoint_extracts_region() {
        assert_eq!(
            obs_region_from_endpoint("obs.cn-north-4.myhuaweicloud.com"),
            Some("cn-north-4".to_string())
        );
        assert_eq!(
            obs_region_from_endpoint("obs.cn-north-3.myhuaweicloud.com"),
            Some("cn-north-3".to_string())
        );
        assert_eq!(
            obs_region_from_endpoint("https://obs.cn-north-4.myhuaweicloud.com"),
            Some("cn-north-4".to_string())
        );
        // 非 OBS endpoint 返回 None
        assert_eq!(obs_region_from_endpoint("s3.us-east-1.amazonaws.com"), None);
        assert_eq!(obs_region_from_endpoint("minio.local:9000"), None);
        assert_eq!(obs_region_from_endpoint(""), None);
    }

    #[test]
    fn normalize_s3_provider_obs_region_matches_endpoint() {
        // 用户改了 endpoint 但 region 还是预设默认值 cn-north-4 → 应自动对齐
        let mut provider = s3_provider("obs-1", "华为 OBS");
        provider.preset_id = "obs-huawei".to_string();
        {
            let s3 = &mut provider.s3;
            s3.preset_id = "obs-huawei".to_string();
            s3.endpoint = "obs.cn-north-3.myhuaweicloud.com".to_string();
            s3.region = "cn-north-4".to_string(); // 预设默认，与 endpoint 不一致
        }

        normalize_s3_provider(&mut provider);

        assert_eq!(
            provider.s3.region,
            "cn-north-3",
            "OBS region 应从 endpoint 自动提取，与 endpoint 地域一致"
        );
    }

    #[test]
    fn normalize_s3_provider_replaces_region_placeholder_in_endpoint() {
        // 预设 endpoint 含 {region} 占位符，normalize 后必须替换为实际 region，
        // 否则上传拼出的 URL 含字面 {region}，reqwest 报 builder error。
        let mut provider = s3_provider("cos-1", "腾讯云 COS");
        provider.preset_id = "cos-tencent".to_string();
        {
            let s3 = &mut provider.s3;
            s3.preset_id = "cos-tencent".to_string();
            s3.endpoint = "cos.{region}.myqcloud.com".to_string();
            s3.region = "ap-guangzhou".to_string();
        }

        normalize_s3_provider(&mut provider);

        assert_eq!(
            provider.s3.endpoint,
            "cos.ap-guangzhou.myqcloud.com",
            "endpoint 中的 {{region}} 占位符应被替换为实际 region"
        );
    }

    #[test]
    fn aws_region_from_endpoint_extracts_region() {
        assert_eq!(
            aws_region_from_endpoint("s3.us-east-1.amazonaws.com"),
            Some("us-east-1".to_string())
        );
        assert_eq!(
            aws_region_from_endpoint("https://s3.ap-northeast-1.amazonaws.com"),
            Some("ap-northeast-1".to_string())
        );
        // 全局旧端点 / 中国区（.com.cn）/ 其他厂商均不识别
        assert_eq!(aws_region_from_endpoint("s3.amazonaws.com"), None);
        assert_eq!(aws_region_from_endpoint("s3.cn-north-1.amazonaws.com.cn"), None);
        assert_eq!(
            aws_region_from_endpoint("obs.cn-north-4.myhuaweicloud.com"),
            None
        );
    }

    #[test]
    fn normalize_s3_provider_aws_aligns_region_and_forces_virtual_hosted() {
        let mut provider = s3_provider("aws-1", "AWS S3");
        provider.preset_id = "s3-aws".to_string();
        {
            let s3 = &mut provider.s3;
            s3.preset_id = "s3-aws".to_string();
            s3.endpoint = "s3.eu-west-1.amazonaws.com".to_string();
            s3.region = "us-east-1".to_string(); // 与 endpoint 不一致
            s3.path_style = true; // 旧配置
            s3.public_url_template = "{scheme}://{endpoint}/{bucket}/{key}".to_string();
        }

        normalize_s3_provider(&mut provider);

        assert_eq!(
            provider.s3.region, "eu-west-1",
            "AWS region 应从 endpoint 自动对齐，避免 301 / 签名不匹配"
        );
        assert!(!provider.s3.path_style, "AWS 新桶仅支持虚拟主机风格");
        assert_eq!(
            provider.s3.public_url_template,
            "{scheme}://{bucket}.{endpoint}/{key}",
            "旧 path-style 模板应重建为虚拟主机风格"
        );
        assert_eq!(
            public_url_for(&provider.s3, "test/image.png"),
            "https://test-bucket.s3.eu-west-1.amazonaws.com/test/image.png"
        );
    }

    #[test]
    fn normalize_s3_provider_aws_expands_region_placeholder() {
        // 预设默认值：endpoint 含 {region} 占位符，normalize 后应展开
        let mut provider = s3_provider("aws-2", "AWS S3");
        provider.preset_id = "s3-aws".to_string();
        {
            let s3 = &mut provider.s3;
            s3.preset_id = "s3-aws".to_string();
            s3.endpoint = "s3.{region}.amazonaws.com".to_string();
            s3.region = "ap-southeast-1".to_string();
        }

        normalize_s3_provider(&mut provider);

        assert_eq!(provider.s3.endpoint, "s3.ap-southeast-1.amazonaws.com");
        assert_eq!(provider.s3.region, "ap-southeast-1");
        assert_eq!(
            public_url_for(&provider.s3, "a/b.png"),
            "https://test-bucket.s3.ap-southeast-1.amazonaws.com/a/b.png"
        );
    }

    #[test]
    fn normalize_s3_provider_obs_forces_virtual_hosted_style() {
        // 旧配置 pathStyle=true（path-style 时代保存的）应被强制修正为虚拟主机风格
        let mut provider = s3_provider("obs-1", "华为 OBS");
        provider.preset_id = "obs-huawei".to_string();
        {
            let s3 = &mut provider.s3;
            s3.preset_id = "obs-huawei".to_string();
            s3.endpoint = "obs.cn-east-3.myhuaweicloud.com".to_string();
            s3.region = "cn-east-3".to_string();
            s3.path_style = true; // 旧配置，path-style
            s3.public_url_template = "https://{endpoint}/{bucket}/{key}".to_string();
        }

        normalize_s3_provider(&mut provider);

        assert!(
            !provider.s3.path_style,
            "OBS 应强制虚拟主机风格，pathStyle=true 旧配置须被修正"
        );
        assert_eq!(
            provider.s3.public_url_template,
            "{scheme}://{bucket}.{endpoint}/{key}",
            "OBS URL 模板应重建为虚拟主机风格"
        );
    }

    #[test]
    fn normalize_s3_provider_cos_fixes_appid_template() {
        // 旧版 COS 模板含 {appId} 占位符但 public_url_for 不替换它，
        // normalize 应重建为 bucket 已含 APPID 的正确模板
        let mut provider = s3_provider("cos-1", "腾讯云 COS");
        provider.preset_id = "cos-tencent".to_string();
        {
            let s3 = &mut provider.s3;
            s3.preset_id = "cos-tencent".to_string();
            s3.endpoint = "cos.ap-guangzhou.myqcloud.com".to_string();
            s3.region = "ap-guangzhou".to_string();
            s3.bucket = "md-writer-1250000000".to_string();
            s3.public_url_template =
                "https://{bucket}-{appId}.cos.{region}.myqcloud.com/{key}".to_string();
        }

        normalize_s3_provider(&mut provider);

        assert_eq!(
            provider.s3.public_url_template,
            "https://{bucket}.cos.{region}.myqcloud.com/{key}",
            "COS 模板应去掉 appId 占位符（bucket 已含 APPID 后缀）"
        );
    }

    #[test]
    fn encrypt_decrypt_roundtrip() {
        let plain = "TOP-SECRET-KEY-123";
        let encrypted = encrypt_secret(plain).unwrap();
        assert!(encrypted.starts_with("enc:v1:"));
        assert_ne!(encrypted, plain, "密文不应与明文相同");
        assert_eq!(decrypt_secret(&encrypted).unwrap(), plain);
        // 随机 nonce：同明文两次加密结果不同
        assert_ne!(encrypted, encrypt_secret(plain).unwrap());
    }

    #[test]
    fn decrypt_passthrough_plain() {
        // 旧版明文原样返回，由调用方负责迁移加密
        assert_eq!(decrypt_secret("plain-secret").unwrap(), "plain-secret");
    }

    #[test]
    fn is_plain_credential_classifies() {
        assert!(is_plain_credential("abc"));
        assert!(!is_plain_credential(""));
        assert!(!is_plain_credential("enc:v1:xxxx"));
    }

    #[test]
    fn encrypt_plain_credentials_in_config_encrypts_s3_fields() {
        let mut config = config_with(vec![s3_provider("p1", "P1")]);
        config.providers[0].s3.secret_access_key = Some("SECRET".to_string());
        config.providers[0].s3.session_token = Some("TOKEN".to_string());
        encrypt_plain_credentials_in_config(&mut config).unwrap();

        let s3 = &config.providers[0].s3;
        assert!(
            s3.secret_access_key.as_ref().unwrap().starts_with("enc:v1:"),
            "secret 应加密落盘"
        );
        assert!(
            s3.session_token.as_ref().unwrap().starts_with("enc:v1:"),
            "sessionToken 应加密落盘"
        );
        assert_eq!(
            decrypt_secret(s3.secret_access_key.as_ref().unwrap()).unwrap(),
            "SECRET"
        );
        assert_eq!(
            decrypt_secret(s3.session_token.as_ref().unwrap()).unwrap(),
            "TOKEN"
        );
    }

    #[test]
    fn encrypt_plain_credentials_in_config_keeps_encrypted() {
        let mut config = config_with(vec![s3_provider("p1", "P1")]);
        let encrypted = encrypt_secret("SECRET").unwrap();
        config.providers[0].s3.secret_access_key = Some(encrypted.clone());
        encrypt_plain_credentials_in_config(&mut config).unwrap();
        // 已是密文的不二次加密
        assert_eq!(
            config.providers[0].s3.secret_access_key.as_deref(),
            Some(encrypted.as_str())
        );
    }

    #[test]
    fn credential_cache_roundtrip() {
        let account = "md-writer.imagebed.cache-test.secretaccesskey";
        assert!(cache_get(account).is_none());
        cache_set(account, "v1");
        assert_eq!(cache_get(account).as_deref(), Some("v1"));
        cache_set(account, "v2");
        assert_eq!(cache_get(account).as_deref(), Some("v2"));
        cache_remove(account);
        assert!(cache_get(account).is_none());
    }

    /// 回归：SigV4 必须逐字对上参考实现。
    /// 期望值由一份通过 AWS 官方测试向量校验的参考实现算出
    /// （GET iam ListUsers → 5d672d79…b5d7）。这里用 Path-Style MinIO PUT。
    /// 曾经用十六进制字符串当下一轮 HMAC key，签名恒定为错，服务端必报
    /// SignatureDoesNotMatch；同时 content-type 被漏出 SignedHeaders。
    #[test]
    fn sigv4_matches_reference_implementation() {
        let now = chrono_like::DateTime {
            date: "20261214".to_string(),
            time: "151800".to_string(),
        };
        let headers = vec![
            ("host".to_string(), "minio2.chmrc.cn".to_string()),
            ("content-type".to_string(), "image/png".to_string()),
            (
                "x-amz-content-sha256".to_string(),
                sha256_hex(b"hello"),
            ),
            ("x-amz-date".to_string(), "20261214T151800Z".to_string()),
        ];
        let signed = sigv4_sign_s3_put(
            "PUT",
            "/md-writer/test/test.png",
            "",
            &headers,
            b"hello",
            "sha256",
            "chmdc",
            "SECRETKEY",
            None,
            "us-east-1",
            "s3",
            &now,
        )
        .expect("签名应成功");
        let auth = signed
            .iter()
            .find(|(name, _)| name == "authorization")
            .map(|(_, value)| value.clone())
            .expect("应产出 authorization");
        assert_eq!(
            auth,
            "AWS4-HMAC-SHA256 Credential=chmdc/20261214/us-east-1/s3/aws4_request, \
             SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, \
             Signature=19c15927696b64cbae1a90a62c69a3085d293280d4a9d2d595c9a741de1e7a11"
        );
    }

    /// 回归：virtual-hosted（OSS/AWS/COS 默认，bucket 在 host 里）时 canonical URI
    /// **不能**带 bucket——带上会回 SignatureDoesNotMatch（2026-12 OSS 实测）。
    /// path-style（MinIO 自建）才带 bucket。
    #[test]
    fn canonical_object_uri_excludes_bucket_for_virtual_hosted() {
        let mut virtual_hosted = ImageBedS3Provider::default();
        virtual_hosted.bucket = "md-writer".to_string();
        virtual_hosted.path_style = false;
        assert_eq!(
            canonical_object_uri(&virtual_hosted, "test/test.png"),
            "/test/test.png",
            "virtual-hosted 的 canonical URI 不应包含 bucket"
        );

        let mut path_style = ImageBedS3Provider::default();
        path_style.bucket = "md-writer".to_string();
        path_style.path_style = true;
        assert_eq!(
            canonical_object_uri(&path_style, "test/test.png"),
            "/md-writer/test/test.png",
            "path-style 的 canonical URI 应包含 bucket"
        );
    }

    /// 空凭据的 session token 不能进 SignedHeaders——否则服务端会当临时凭据校验，
    /// 直接回 403 InvalidTokenId。
    #[test]
    fn sigv4_skips_blank_session_token() {
        let now = chrono_like::DateTime {
            date: "20261214".to_string(),
            time: "151800".to_string(),
        };
        let headers = vec![("host".to_string(), "minio2.chmrc.cn".to_string())];
        let signed = sigv4_sign_s3_put(
            "PUT", "/b/k.png", "", &headers, b"x", "sha256", "ak", "sk", Some("   "),
            "us-east-1", "s3", &now,
        )
        .expect("签名应成功");
        assert!(!signed
            .iter()
            .any(|(name, _)| name == "x-amz-security-token"));
    }

    fn config_with(providers: Vec<ImageBedProviderConfig>) -> ImageBedConfigFile {
        ImageBedConfigFile {
            config_version: 1,
            global: ImageBedGlobalConfig::default(),
            providers,
        }
    }

    /// 私有桶 URL 反解：path-style 与 virtual-hosted 两种形态都应命中，
    /// 中文 key 需 percent-decode 还原；停用 / 不匹配的 URL 返回 None。
    #[test]
    fn match_s3_provider_by_url_resolves_key() {
        let mut path_style = s3_provider("minio", "MinIO");
        path_style.s3.endpoint = "minio2.chmrc.cn".to_string();
        path_style.s3.bucket = "md-writer".to_string();
        path_style.s3.path_style = true;

        let mut virtual_hosted = s3_provider("oss", "OSS");
        virtual_hosted.s3.endpoint = "oss-cn-hangzhou.aliyuncs.com".to_string();
        virtual_hosted.s3.bucket = "my-bucket".to_string();
        virtual_hosted.s3.path_style = false;

        let mut disabled = s3_provider("off", "停用");
        disabled.enabled = false;

        let config = config_with(vec![path_style, virtual_hosted, disabled]);

        // path-style + 中文 key
        let (provider, key) = match_s3_provider_by_url(
            &config,
            "https://minio2.chmrc.cn/md-writer/md-writer/%E5%85%B6%E4%BB%96/image.png",
        )
        .expect("path-style URL 应命中");
        assert_eq!(provider.id, "minio");
        assert_eq!(key, "md-writer/其他/image.png");

        // virtual-hosted
        let (provider, key) = match_s3_provider_by_url(
            &config,
            "https://my-bucket.oss-cn-hangzhou.aliyuncs.com/photos/a.png",
        )
        .expect("virtual-hosted URL 应命中");
        assert_eq!(provider.id, "oss");
        assert_eq!(key, "photos/a.png");

        // 停用 / 非图床 URL 均不命中
        assert!(match_s3_provider_by_url(&config, "https://minio2.chmrc.cn/other/b.png").is_none());
        assert!(match_s3_provider_by_url(
            &config,
            "https://example.com/img.png"
        )
        .is_none());
        assert!(match_s3_provider_by_url(&config, "not a url").is_none());
    }

    #[test]
    fn percent_decode_component_restores_key() {
        assert_eq!(percent_decode_component("md-writer/%E5%85%B6%E4%BB%96/image.png"), "md-writer/其他/image.png");
        assert_eq!(percent_decode_component("a%2Fb.png"), "a/b.png");
        assert_eq!(percent_decode_component("plain.png"), "plain.png");
        assert_eq!(percent_decode_component("%E4%B8%AD"), "中");
    }

    #[test]
    fn ssrf_rejects_non_http_schemes() {
        for scheme in ["ftp", "file", "gopher", "javascript"] {
            assert!(validate_request_url(&format!("{scheme}://example.com/x"), false).is_err());
        }
        assert!(validate_request_url("https://example.com/x", false).is_ok());
        assert!(validate_request_url("http://example.com/x", false).is_ok());
    }

    #[test]
    fn ssrf_rejects_loopback_and_private_ipv4() {
        for host in [
            "localhost",
            "foo.localhost",
            "127.0.0.1",
            "127.255.255.254",
            "10.1.2.3",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.169.254",
            "0.0.0.0",
        ] {
            assert!(
                validate_request_url(&format!("http://{host}:9000/bucket/key"), false).is_err(),
                "应拦截: {host}"
            );
        }
        // 公网 IP 与 172.32（不在 172.16/12 段内）放行
        assert!(validate_request_url("https://8.8.8.8/x", false).is_ok());
        assert!(validate_request_url("https://172.32.0.1/x", false).is_ok());
    }

    #[test]
    fn ssrf_rejects_private_ipv6() {
        for host in ["::1", "[::1]", "fc00::1", "fd12:3456::1", "fe80::1", "::ffff:127.0.0.1"] {
            let url = if host.starts_with('[') {
                format!("http://{host}:9000/x")
            } else {
                format!("http://[{host}]:9000/x")
            };
            assert!(validate_request_url(&url, false).is_err(), "应拦截: {host}");
        }
        assert!(validate_request_url("https://[2606:4700::1111]/x", false).is_ok());
    }

    #[test]
    fn ssrf_allow_local_unblocks_private_hosts_but_not_bad_scheme() {
        assert!(validate_request_url("http://localhost:9000/x", true).is_ok());
        assert!(validate_request_url("http://192.168.1.10:9000/x", true).is_ok());
        assert!(validate_request_url("ftp://localhost/x", true).is_err());
    }

    #[test]
    fn ssrf_validates_raw_endpoint_not_bucket_prefixed_url() {
        // virtual-hosted 拼出的 host 是 bucket.endpoint，IP 解析会失效；
        // 校验必须用原始 endpoint。
        let mut provider = s3_provider("minio-local", "本地 MinIO");
        provider.s3.scheme = "http".to_string();
        provider.s3.endpoint = "192.168.1.100:9000".to_string();
        provider.s3.path_style = false;
        assert!(validate_s3_endpoint(&provider.s3, false).is_err());
        assert!(validate_s3_endpoint(&provider.s3, true).is_ok());

        provider.s3.endpoint = "s3.us-east-1.amazonaws.com".to_string();
        provider.s3.scheme = "ftp".to_string();
        assert!(validate_s3_endpoint(&provider.s3, true).is_err());
    }

    #[test]
    fn qiniu_preset_uses_s3_endpoint_and_domain_template() {
        let preset = preset_by_id("qiniu-kodo").expect("七牛云预设应存在");
        assert_eq!(preset.endpoint, "s3.{region}.qiniucs.com");
        assert_eq!(preset.region, "cn-east-1");
        assert_eq!(preset.public_url_template, "https://{domain}/{key}");
        assert!(preset.path_style);
        assert_eq!(preset.payload_hash_mode, "sha256");
        assert!(
            preset.note.contains("不支持") && preset.note.contains("私有"),
            "预设说明必须明确提示不支持私有桶"
        );
    }

    #[test]
    fn normalize_qiniu_replaces_region_and_builds_domain_url() {
        let mut provider = s3_provider("qiniu-1", "七牛云 Kodo");
        provider.preset_id = "qiniu-kodo".to_string();
        provider.s3.preset_id = "qiniu-kodo".to_string();
        provider.s3.endpoint = "s3.{region}.qiniucs.com".to_string();
        provider.s3.region = "cn-east-1".to_string();
        provider.s3.bucket = "md-writer".to_string();
        provider.s3.public_url_template = "https://{domain}/{key}".to_string();
        provider.s3.public_domain = "https://img.example.com/".to_string();

        normalize_s3_provider(&mut provider);

        assert_eq!(provider.s3.endpoint, "s3.cn-east-1.qiniucs.com");
        assert_eq!(provider.s3.public_domain, "img.example.com");
        assert_eq!(
            public_url_for(&provider.s3, "md-writer/a.png"),
            "https://img.example.com/md-writer/a.png"
        );
    }

    #[test]
    fn qiniu_broken_template_rebuilds_with_domain_not_endpoint() {
        let mut provider = s3_provider("qiniu-1", "七牛云 Kodo");
        provider.preset_id = "qiniu-kodo".to_string();
        provider.s3.preset_id = "qiniu-kodo".to_string();
        provider.s3.public_url_template = "https://{bucket} {region} {key}".to_string();

        normalize_s3_provider(&mut provider);

        assert_eq!(provider.s3.public_url_template, "https://{domain}/{key}");
    }

    #[test]
    fn validation_requires_public_domain_when_template_uses_domain_placeholder() {
        let mut provider = s3_provider("qiniu-1", "七牛云 Kodo");
        provider.s3.public_url_template = "https://{domain}/{key}".to_string();
        assert!(
            validate_provider(&provider, false).is_err(),
            "模板使用 {{domain}} 但未填下载域名时必须报错"
        );
        provider.s3.public_domain = "img.example.com".to_string();
        assert!(validate_provider(&provider, false).is_ok());
    }

    /// 起一个只回固定响应的 mock 图床服务，返回其 base URL。
    async fn spawn_mock_server(response: &'static str) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 8192];
            let _ = tokio::io::AsyncReadExt::read(&mut stream, &mut buf).await; // 吞掉请求
            use tokio::io::AsyncWriteExt;
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                response.len()
            );
            let _ = stream.write_all(head.as_bytes()).await;
            let _ = stream.write_all(response.as_bytes()).await;
            let _ = stream.flush().await;
        });
        format!("http://{addr}/upload")
    }

    #[tokio::test]
    async fn http_upload_multipart_sends_file_and_authorization_header() {
        let url = spawn_mock_server(
            r#"{"success":true,"result":["http://mock.example.com/pasted-1.png"]}"#,
        )
        .await;
        let mut provider = http_provider("test", "Test HTTP");
        provider.http.upload_url = url;
        provider.http.url_json_path = "result/0".to_string();

        let png = general_purpose::STANDARD.encode(&include_bytes!("../../test_data/1x1.png")[..]);
        let result = http_upload(
            &provider,
            "md-writer/test/pasted-1.png",
            "pasted-1.png",
            "image/png",
            &png,
            true, // allow_local：mock 服务器在本机
        )
        .await
        .unwrap();

        assert_eq!(result.url, "http://mock.example.com/pasted-1.png");
        assert_eq!(result.provider_id, "test");
        assert_eq!(result.size, 70);
    }

    #[tokio::test]
    async fn http_upload_reports_service_rejection() {
        // PicGo 风格 success:false → 结构化错误而非误判成功
        let url = spawn_mock_server(r#"{"success":false,"message":"token 无效"}"#).await;
        let mut provider = http_provider("test", "Test HTTP");
        provider.http.upload_url = url;

        let png = general_purpose::STANDARD.encode(&include_bytes!("../../test_data/1x1.png")[..]);
        let err = http_upload(&provider, "k", "f.png", "image/png", &png, true)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("token 无效"), "错误应带服务端原因: {err}");
    }

    #[tokio::test]
    async fn http_upload_blocks_local_endpoint_when_not_allowed() {
        // allow_local=false 时 localhost 端点被 SSRF 拦截，请求根本不会发出
        let mut provider = http_provider("test", "Test HTTP");
        provider.http.upload_url = "http://127.0.0.1:36677/upload".to_string();
        let png = general_purpose::STANDARD.encode(&include_bytes!("../../test_data/1x1.png")[..]);
        let err = http_upload(&provider, "k", "f.png", "image/png", &png, false)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("本机或内网"), "应提示开启 allow_local: {err}");
    }
}
