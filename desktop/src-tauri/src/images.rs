// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use crate::state::AppState;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedImage {
    pub paths: Vec<String>,
    pub note: String,
}

pub async fn generate(
    state: &Arc<AppState>,
    engine: &str,
    model: &str,
    prompt: &str,
    thread_id: &str,
    turn_id: &str,
    cancel: &CancellationToken,
) -> Result<GeneratedImage, String> {
    state.emit(
        "chat://phase",
        json!({"threadId": thread_id, "turnId": turn_id, "phase": "准备图像模型"}),
    );
    let view = state.runtime.prepare_model(state, engine, model).await?;
    let port = view.port.ok_or_else(|| "引擎没有可用端口".to_string())?;
    // 与原生一致：模型就绪后状态从「准备」切到「正在生成图像」。
    state.emit(
        "chat://phase",
        json!({"threadId": thread_id, "turnId": turn_id, "phase": "正在生成图像"}),
    );
    let meter = state.meter.start(engine, model, "image", "flashCat");
    let started = crate::logs::now_seconds();
    let result = request_images(state, port, model, prompt, cancel).await;
    match result {
        Ok(generated) => {
            let _ = state.meter.finish(
                &meter,
                0,
                0,
                0,
                None,
                None,
            );
            let _ = started;
            Ok(generated)
        }
        Err(error) => {
            let _ = state
                .meter
                .finish(&meter, 0, 0, 0, None, Some(error.clone()));
            Err(error)
        }
    }
}

async fn request_images(
    state: &Arc<AppState>,
    port: u16,
    model: &str,
    prompt: &str,
    cancel: &CancellationToken,
) -> Result<GeneratedImage, String> {
    let url = format!("http://127.0.0.1:{port}/v1/images/generations");
    let body = json!({
        "model": model,
        "prompt": prompt,
        "n": 1,
        "size": "1024x1024",
        "response_format": "b64_json",
    });
    let response = tokio::select! {
        _ = cancel.cancelled() => return Err("已取消".into()),
        result = state.http.post(&url).json(&body).timeout(Duration::from_secs(900)).send() => {
            result.map_err(|error| format!("请求图像引擎失败：{error}"))?
        }
    };
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        // Some local engines accept the OpenAI-shaped request but reject
        // `size` / `response_format`; retry once with the minimal body.
        if status.as_u16() == 400 || status.as_u16() == 422 {
            let minimal = json!({"model": model, "prompt": prompt, "n": 1});
            let retry = tokio::select! {
                _ = cancel.cancelled() => return Err("已取消".into()),
                result = state.http.post(&url).json(&minimal).timeout(Duration::from_secs(900)).send() => {
                    result.map_err(|error| format!("请求图像引擎失败：{error}"))?
                }
            };
            let retry_status = retry.status();
            let retry_text = retry.text().await.unwrap_or_default();
            if !retry_status.is_success() {
                return Err(format!(
                    "图像引擎返回 {}：{}",
                    retry_status.as_u16(),
                    retry_text.chars().take(400).collect::<String>()
                ));
            }
            return decode_response(state, &retry_text, port, cancel).await;
        }
        return Err(format!(
            "图像引擎返回 {}：{}",
            status.as_u16(),
            text.chars().take(400).collect::<String>()
        ));
    }
    decode_response(state, &text, port, cancel).await
}

async fn decode_response(
    state: &Arc<AppState>,
    text: &str,
    port: u16,
    cancel: &CancellationToken,
) -> Result<GeneratedImage, String> {
    let value: Value = serde_json::from_str(text)
        .map_err(|error| format!("图像响应无效：{error}"))?;
    let data = value
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| "图像响应缺少 data".to_string())?;
    let first = data.first().ok_or_else(|| "图像响应为空".to_string())?;
    let bytes = if let Some(encoded) = first.get("b64_json").and_then(Value::as_str) {
        base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(|error| format!("图像 base64 解码失败：{error}"))?
    } else if let Some(url) = first.get("url").and_then(Value::as_str) {
        if let Some(rest) = url.strip_prefix("data:") {
            let encoded = rest
                .split_once(',')
                .map(|(_, data)| data)
                .ok_or_else(|| "data URL 无效".to_string())?;
            base64::engine::general_purpose::STANDARD
                .decode(encoded)
                .map_err(|error| error.to_string())?
        } else if url.starts_with("http://127.0.0.1") || url.starts_with("http://localhost") {
            let response = tokio::select! {
                _ = cancel.cancelled() => return Err("已取消".into()),
                result = state.http.get(url).timeout(Duration::from_secs(120)).send() => {
                    result.map_err(|error| error.to_string())?
                }
            };
            response.bytes().await.map_err(|error| error.to_string())?.to_vec()
        } else {
            return Err("图像 URL 不是本机回环地址".into());
        }
    } else if let Some(encoded) = first.get("image").and_then(Value::as_str) {
        base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(|error| error.to_string())?
    } else {
        return Err("图像响应里没有 b64_json / url".into());
    };
    if bytes.is_empty() {
        return Err("图像数据为空".into());
    }
    let extension = if bytes.starts_with(b"\x89PNG") {
        "png"
    } else if bytes.starts_with(b"\xff\xd8") {
        "jpg"
    } else {
        "png"
    };
    let directory = state.paths.support.join("images");
    std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let path = directory.join(format!("{}.{}", uuid::Uuid::new_v4().simple(), extension));
    std::fs::write(&path, &bytes).map_err(|error| error.to_string())?;
    let size = first
        .get("size")
        .and_then(Value::as_str)
        .unwrap_or("1024×1024")
        .to_string();
    let _ = port;
    Ok(GeneratedImage {
        paths: vec![path.display().to_string()],
        note: size,
    })
}
