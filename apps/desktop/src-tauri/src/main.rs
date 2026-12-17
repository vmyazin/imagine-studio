use std::{
    env,
    io::{self, BufRead, BufReader},
    process::{ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};
use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn launch(app: &AppHandle) -> Result<ChildStdin, Box<dyn std::error::Error>> {
    let runtime = app.path().resource_dir()?.join("runtime");
    let data = env::var_os("IMAGINE_DESKTOP_DATA_DIR")
        .map(Into::into)
        .unwrap_or(app.path().app_data_dir()?);
    let mut child = Command::new(env::current_exe()?.with_file_name("node"))
        .current_dir(&runtime)
        .arg(runtime.join("server.mjs"))
        .arg(data)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut line = String::new();
        let _ = BufReader::new(stdout).read_line(&mut line);
        let _ = tx.send(line);
    });
    let line = rx.recv_timeout(Duration::from_secs(20))?;
    let (port, token) = line
        .trim()
        .split_once(' ')
        .ok_or_else(|| io::Error::other("Server failed to start"))?;
    if token.len() != 64 || !token.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(io::Error::other("Invalid server response").into());
    }
    let url = tauri::Url::parse(&format!("http://127.0.0.1:{}/", port.parse::<u16>()?))?;
    let origin = url.origin();
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
        .title("Imagine Studio")
        .inner_size(1320., 860.)
        .min_inner_size(820., 560.)
        .center()
        .user_agent(&format!("ImagineStudio/{token}"))
        .on_navigation(move |url| url.origin() == origin)
        .on_new_window(|url, _| {
            if url.as_str() == "https://drawthings.ai/downloads/" {
                let _ = Command::new("/usr/bin/open").arg(url.as_str()).spawn();
            }
            NewWindowResponse::Deny
        })
        .build()?;

    // Don't leave the window polling a port that no longer belongs to the app.
    let handle = app.clone();
    thread::spawn(move || {
        let _ = child.wait();
        handle.exit(1);
    });
    Ok(stdin)
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("Could not initialize Imagine Studio");

    let mut server = None;
    app.run(move |app, event| match event {
        RunEvent::Ready => match launch(app) {
            Ok(pipe) => server = Some(pipe),
            Err(error) => {
                eprintln!("Could not start Imagine Studio: {error}");
                let _ = Command::new("/usr/bin/osascript")
                    .args(["-e", r#"display alert "Imagine Studio could not start" message "Check that the application bundle is complete and your library folder is writable, then reopen the app." as critical"#])
                    .status();
                app.exit(1);
            }
        },
        RunEvent::Reopen { .. } => show(app),
        RunEvent::Exit => drop(server.take()),
        _ => {}
    });
}
