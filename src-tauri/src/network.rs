use super::error;
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tauri::{ipc::Channel, State};
use tokio::sync::oneshot;
#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, oneshot::Sender<()>>>);
#[tauri::command]
pub fn cancel(id: String, jobs: State<'_, Requests>) {
    if let Ok(mut running) = jobs.0.lock() {
        if let Some(tx) = running.remove(&id) {
            let _ = tx.send(());
        }
    }
}
#[tauri::command]
pub async fn http(
    id: String,
    url: String,
    method: String,
    headers: HashMap<String, String>,
    body: Option<Vec<u8>>,
    replayable: Option<bool>,
    events: Channel<Value>,
    jobs: State<'_, Requests>,
) -> Result<(), String> {
    let (tx, rx) = oneshot::channel();
    jobs.0.lock().map_err(error)?.insert(id.clone(), tx);
    let request = async {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(30))
            .read_timeout(Duration::from_secs(120))
            .user_agent("BakerAI")
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                // Keep credentials and conversation data within the configured origin.
                if attempt.previous().len() >= 5 {
                    return attempt.error("too many redirects");
                }
                if let Some(previous) = attempt.previous().last() {
                    if previous.origin() == attempt.url().origin() {
                        return attempt.follow();
                    }
                }
                attempt.stop()
            }))
            .build()
            .map_err(error)?;
        let mut builder = match method.as_str() {
            "GET" => client.get(&url),
            "POST" => client.post(&url),
            "PUT" => client.put(&url),
            "DELETE" => client.delete(&url),
            _ => return Err("不支持的请求方法".into()),
        };
        if let Some(bytes) = body {
            builder = builder.body(bytes);
        }
        for (key, value) in headers {
            builder = builder.header(key, value);
        }
        let retry = replayable == Some(true) && method == "POST";
        let mut delays = [400, 1200, 3000, 6000, 10000].into_iter();
        let mut response = loop {
            let copy = retry.then(|| builder.try_clone()).flatten();
            match builder.send().await {
                Ok(response) => break response,
                Err(err) => {
                    let (Some(next), Some(delay)) = (copy, delays.next()) else {
                        return Err(error(err.without_url()));
                    };
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                    builder = next;
                }
            }
        };
        let headers: HashMap<String, String> = response
            .headers()
            .iter()
            .filter_map(|(name, value)| {
                value
                    .to_str()
                    .ok()
                    .map(|value| (name.to_string(), value.to_string()))
            })
            .collect();
        events
            .send(json!({"status":response.status().as_u16(),"headers":headers}))
            .map_err(error)?;
        while let Some(chunk) = response.chunk().await.map_err(|e| error(e.without_url()))? {
            events
                .send(json!({"bytes":chunk.as_ref()}))
                .map_err(error)?;
        }
        events.send(json!({"end":true})).map_err(error)
    };
    let result = tokio::select! { r=request=>r,_=rx=>Err("已取消".into()) };
    jobs.0.lock().map_err(error)?.remove(&id);
    result
}
