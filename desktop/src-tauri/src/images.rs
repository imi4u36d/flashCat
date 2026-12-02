// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use crate::models::ModelRow;
use crate::state::AppState;

/// Built-in tool the chat model can call when the active engine also serves
/// image models. Image generation is not a separate engine: the call hot-swaps
/// the same runtime to an image pack, generates, and the chat loop swaps back.
/// The name matches the native app's tool so prompts and transcripts read the
/// same across branches.
pub const TOOL_NAME: &str = "generate_images";

/// One tool call draws a small set (a storyboard, character turnarounds); more
/// than this floods the transcript and the wait.
pub const MAX_IMAGES_PER_CALL: usize = 4;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedImage {
    pub paths: Vec<String>,
    pub note: String,
}

/// Installed image packs for one engine, sorted so the default pick is stable
/// across launches (directory read order is not).
pub fn image_models(state: &AppState, engine: &str) -> Vec<ModelRow> {
    let layout = crate::models::pack_layout(&state.paths, engine);
    let mut rows = crate::models::installed_models(&state.paths, engine, layout)
        .into_iter()
        .filter(|row| row.capabilities.iter().any(|capability| capability == "image"))
        .collect::<Vec<_>>();
    rows.sort_by(|left, right| left.id.cmp(&right.id));
    rows
}

/// Function schema handed to engines with `tool-use`. `None` means the engine
/// has no image pack, so the tool is not advertised at all.
pub fn tool_definition(models: &[ModelRow]) -> Option<Value> {
    let ids = models
        .iter()
        .map(|row| row.id.clone())
        .collect::<Vec<_>>();
    let default = ids.first()?.clone();
    Some(json!({
        "type": "function",
        "function": {
            "name": TOOL_NAME,
            "description": format!(
                "画图并直接显示在对话里。用户想看画面、要插图、表情包、海报或一组分镜时调用，不要只描述画面、也不要说自己没有生图能力。一次给多个 prompts 会画成共用随机种子的系列图，同一角色/画风在各张之间保持一致。可用模型：{}。",
                ids.join("、")
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "prompts": {
                        "type": "array",
                        "items": {"type": "string"},
                        "minItems": 1,
                        "maxItems": MAX_IMAGES_PER_CALL,
                        "description": "按顺序要画的每一张图的完整提示词：主体、动作、场景、风格、光线、构图；需要时写清画面比例。"
                    },
                    "size": {
                        "type": "string",
                        "description": "画布尺寸，如 1024x1024；整组共用。不确定就省略。"
                    },
                    "reference": {
                        "type": "boolean",
                        "description": "用户要求以本轮附件图片为参考（改图、换风格、保持角色）时设为 true；会用第一张附件做底图重绘。"
                    },
                    "model": {
                        "type": "string",
                        "enum": ids,
                        "description": format!("图像模型，默认 {default}")
                    }
                },
                "required": ["prompts"]
            }
        }
    }))
}

/// System-prompt block. Native engines get the schema above, but the catalog
/// line is still what tells the model the capability exists before the user
/// asks; engines without `tool-use` also need the ```tool wire format.
pub fn guidance(models: &[ModelRow], native: bool) -> String {
    let ids = models
        .iter()
        .map(|row| row.id.as_str())
        .collect::<Vec<_>>()
        .join("、");
    let mut lines = vec![
        "你有一个画图工具 generate_images：需要给用户看图时直接调用它，不要只描述画面、也不要先征求同意。"
            .to_string(),
        format!("可用图像模型：{ids}。"),
        "画一组系列图时，把每一幕写成一条 prompt 一次调用完，共用同一随机种子；生成需要几十秒，画完图片会自动附在你的回复里，不要重复调用。"
            .to_string(),
    ];
    if !native {
        lines.push(
            "调用格式：```tool\n{\"name\":\"generate_images\",\"arguments\":{\"prompts\":[\"...\"]}}\n```"
                .to_string(),
        );
    }
    lines.join("\n")
}

/// One tool call: resolve prompts/model, draw each prompt, and report every
/// saved path. `allowance` is what is left of the per-turn image budget.
pub async fn run_tool(
    state: &Arc<AppState>,
    engine: &str,
    args: &Value,
    references: &[String],
    allowance: usize,
    thread_id: &str,
    turn_id: &str,
    cancel: &CancellationToken,
) -> Result<GeneratedImage, String> {
    let prompts = parse_prompts(args);
    if prompts.is_empty() {
        return Err("generate_images 需要 prompts".into());
    }
    let allowance = allowance.min(MAX_IMAGES_PER_CALL);
    if allowance == 0 {
        return Err("这一轮已经画满 8 张了，先把这组图交给用户。".into());
    }
    let prompts = prompts.into_iter().take(allowance).collect::<Vec<_>>();
    let models = image_models(state, engine);
    if models.is_empty() {
        return Err(format!("{engine} 还没有已安装的图像模型"));
    }
    let model = match args
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(wanted) => models
            .iter()
            .find(|row| row.id == wanted)
            .cloned()
            .ok_or_else(|| {
                format!(
                    "没有这个图像模型：{wanted}；可用：{}",
                    models
                        .iter()
                        .map(|row| row.id.as_str())
                        .collect::<Vec<_>>()
                        .join("、")
                )
            })?,
        None => models[0].clone(),
    };
    let size = sanitize_size(args.get("size").and_then(Value::as_str));
    let reference = if args
        .get("reference")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        references.first().map(String::as_str)
    } else {
        None
    };

    let total = prompts.len();
    let mut paths = Vec::new();
    let mut notes = Vec::new();
    let mut failure = None;
    for (index, prompt) in prompts.iter().enumerate() {
        if cancel.is_cancelled() {
            break;
        }
        state.emit(
            "chat://phase",
            json!({
                "threadId": thread_id,
                "turnId": turn_id,
                "phase": format!("正在画第 {}/{} 张", index + 1, total),
            }),
        );
        match generate(
            state,
            engine,
            &model.id,
            prompt,
            reference,
            &size,
            thread_id,
            turn_id,
            cancel,
        )
        .await
        {
            Ok(generated) => {
                paths.extend(generated.paths);
                notes.push(generated.note);
            }
            Err(error) => failure = Some(error),
        }
    }
    if paths.is_empty() {
        return Err(failure.unwrap_or_else(|| "没有画出图片".into()));
    }
    let mut note = format!("{size} · {} 张", paths.len());
    if let Some(failure) = failure {
        note.push_str(&format!("（{} 张失败：{failure}）", total - paths.len()));
    }
    Ok(GeneratedImage { paths, note })
}

fn parse_prompts(args: &Value) -> Vec<String> {
    let mut prompts = if let Some(rows) = args.get("prompts").and_then(Value::as_array) {
        rows.iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .collect::<Vec<_>>()
    } else if let Some(prompt) = args.get("prompt").and_then(Value::as_str) {
        // Models occasionally answer with the singular field; keep the call
        // instead of failing the round over a one-letter difference.
        vec![prompt.trim().to_string()]
            .into_iter()
            .filter(|value| !value.is_empty())
            .collect()
    } else {
        Vec::new()
    };
    prompts.truncate(MAX_IMAGES_PER_CALL);
    prompts
}

fn sanitize_size(value: Option<&str>) -> String {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return "1024x1024".into();
    };
    let Some((width, height)) = value.split_once('x').or_else(|| value.split_once('X')) else {
        return "1024x1024".into();
    };
    let valid = |part: &str| {
        (2..=5).contains(&part.len()) && part.chars().all(|ch| ch.is_ascii_digit())
    };
    if valid(width) && valid(height) {
        format!("{}x{}", width, height)
    } else {
        "1024x1024".into()
    }
}

pub async fn generate(
    state: &Arc<AppState>,
    engine: &str,
    model: &str,
    prompt: &str,
    reference: Option<&str>,
    size: &str,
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
    // 与原生一致：模型就绪后状态从「准备」切到「正在生成图像」；带底图时
    // 文案换成「正在重绘图像」，用户能看出这一轮吃的是附件。
    state.emit(
        "chat://phase",
        json!({
            "threadId": thread_id,
            "turnId": turn_id,
            "phase": if reference.is_some() { "正在重绘图像" } else { "正在生成图像" },
        }),
    );
    let encoded = match reference {
        Some(path) => Some(reference_base64(path)?),
        None => None,
    };
    let meter = state.meter.start(engine, model, "image", "flashCat");
    let started = crate::logs::now_seconds();
    let result = request_images(state, port, model, prompt, encoded.as_deref(), size, cancel).await;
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

/// 参考图走引擎的 `"image"` 字段（base64），和原生版的「底图重绘」同一契约。
fn reference_base64(path: &str) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|error| format!("读取参考图失败：{error}"))?;
    if bytes.is_empty() {
        return Err("参考图是空的".into());
    }
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("参考图超过 32 MB".into());
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

async fn request_images(
    state: &Arc<AppState>,
    port: u16,
    model: &str,
    prompt: &str,
    reference: Option<&str>,
    size: &str,
    cancel: &CancellationToken,
) -> Result<GeneratedImage, String> {
    let url = format!("http://127.0.0.1:{port}/v1/images/generations");
    let mut body = json!({
        "model": model,
        "prompt": prompt,
        "n": 1,
        "size": size,
        "response_format": "b64_json",
    });
    if let Some(reference) = reference {
        body["image"] = Value::String(reference.to_string());
        body["mode"] = Value::String("variation".into());
        body["strength"] = json!(0.6);
    }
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
        // `size` / `response_format`; retry once with the minimal body while
        // keeping the reference fields, which are what the user asked for.
        if status.as_u16() == 400 || status.as_u16() == 422 {
            let mut minimal = json!({"model": model, "prompt": prompt, "n": 1});
            if let Some(reference) = reference {
                minimal["image"] = Value::String(reference.to_string());
                minimal["mode"] = Value::String("variation".into());
                minimal["strength"] = json!(0.6);
            }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn model(id: &str, capabilities: &[&str]) -> ModelRow {
        ModelRow {
            id: id.into(),
            engine: "mlx-serve".into(),
            name: id.into(),
            path: String::new(),
            bytes: 0,
            modified: 0.0,
            quantization: None,
            family: None,
            capabilities: capabilities.iter().map(|value| value.to_string()).collect(),
            shared: false,
        }
    }

    #[test]
    fn prompt_parsing_accepts_singular_and_caps_at_four() {
        let many = json!({"prompts": ["a", " ", "b", "c", "d", "e"]});
        assert_eq!(parse_prompts(&many), vec!["a", "b", "c", "d"]);
        let single = json!({"prompt": "一只猫"});
        assert_eq!(parse_prompts(&single), vec!["一只猫"]);
        assert!(parse_prompts(&json!({"prompts": []})).is_empty());
        assert!(parse_prompts(&json!({})).is_empty());
    }

    #[test]
    fn sizes_fall_back_to_the_default_canvas() {
        assert_eq!(sanitize_size(Some("1024x1024")), "1024x1024");
        assert_eq!(sanitize_size(Some("832X1216")), "832x1216");
        assert_eq!(sanitize_size(Some("wide")), "1024x1024");
        assert_eq!(sanitize_size(Some("1x1")), "1024x1024");
        assert_eq!(sanitize_size(None), "1024x1024");
    }

    #[test]
    fn tool_schema_is_only_built_when_an_image_pack_exists() {
        assert!(tool_definition(&[]).is_none());
        let tool = tool_definition(&[model(
            "ddalcu/Qwen-Image-2.1-Turbo-MLX-Serve-8bit",
            &["image"],
        )])
        .unwrap();
        assert_eq!(tool["function"]["name"], TOOL_NAME);
        assert_eq!(tool["function"]["parameters"]["required"][0], "prompts");
        assert!(tool["function"]["description"]
            .as_str()
            .unwrap()
            .contains("Qwen-Image"));
    }
}
