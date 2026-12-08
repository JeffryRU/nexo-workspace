//! Shell de escritorio de Nexo Workspace (ADR 0001: Rust delgado).
//!
//! Solo ventana, bandeja, atajo global, instancia única y arrancar el daemon si no está vivo.
//! La interfaz es `apps/web`; el estado vive en el daemon, así que salir de aquí no lo detiene (salvo al relanzar tras
//! una actualización, ver `relaunch`).

mod discovery;
mod health;
mod launcher;
mod navigation;
mod notifications;
mod relaunch;
mod settings;
mod state_dir;
mod window_size;

use launcher::{ensure_daemon, LaunchConfig};
use navigation::Navigation;
use serde::Serialize;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

const MAIN_WINDOW: &str = "main";
/// Tamaño inicial y mínimo de la ventana (px lógicos). El mínimo deja trabajar en estrecho: por debajo de 760 px la
/// barra lateral es un cajón y por debajo de 520 los diálogos ocupan toda la ventana (ver docs/ARCHITECTURE.md).
const WINDOW_SIZE: (f64, f64) = (1280.0, 860.0);
const WINDOW_MIN_SIZE: (f64, f64) = (480.0, 360.0);

struct AppState {
    launch: LaunchConfig,
    /// Serializa `daemon_info` para no lanzar dos daemons a la vez (el cerrojo del daemon es la red de seguridad).
    starting: Arc<Mutex<()>>,
    /// Durante el relanzamiento tras una actualización no se arranca otro daemon (el viejo se está deteniendo).
    relaunching: Arc<AtomicBool>,
}

/// Lo que la página necesita para conectarse. Sin `Debug`: el token nunca se registra.
#[derive(Serialize)]
struct DaemonInfo {
    port: u16,
    token: String,
}

/// Entrega puerto y token del daemon, arrancándolo si no corre.
#[tauri::command]
async fn daemon_info(state: State<'_, AppState>) -> Result<DaemonInfo, String> {
    if state.relaunching.load(Ordering::SeqCst) {
        return Err("Nexo Workspace se está reiniciando para actualizarse".into());
    }
    let launch = state.launch.clone();
    let starting = Arc::clone(&state.starting);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = starting
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        ensure_daemon(&launch)
    })
    .await
    .map_err(|e| format!("falló la tarea de arranque del daemon: {e}"))?
    .map(|found| DaemonInfo {
        port: found.port,
        token: found.token,
    })
    .map_err(|e| e.to_string())
}

/// Termina una actualización que el daemon ya dejó lista y verificada: relanza la AppImage nueva (deteniendo antes el
/// daemon viejo) o ejecuta el instalador de Windows, y cierra esta app. No recibe rutas de la página.
#[tauri::command]
async fn relaunch_after_update(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let state_dir = state.launch.state_dir.clone();
    let plan = relaunch::plan(
        std::env::var_os("APPIMAGE").as_deref(),
        cfg!(windows),
        &state_dir,
    )
    .map_err(|e| e.to_string())?;
    state.relaunching.store(true, Ordering::SeqCst);
    let health_timeout = state.launch.health_timeout;
    let spawned = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let mut command = match plan {
            relaunch::Plan::RelaunchAppImage(path) => {
                if let Ok(found) = discovery::discover(&state_dir, health_timeout) {
                    relaunch::stop_daemon(found.pid);
                }
                let mut command = Command::new(path);
                command.env_clear().envs(relaunch::relaunch_env(
                    std::env::vars_os(),
                    std::env::var_os("APPDIR").as_deref(),
                    std::process::id(),
                ));
                command
            }
            // El gancho del instalador NSIS detiene el daemon antes de reemplazar los archivos.
            relaunch::Plan::RunInstaller(path) => Command::new(path),
        };
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        launcher::detach(&mut command);
        command
            .spawn()
            .map(drop)
            .map_err(|e| relaunch::RelaunchError::Spawn(e.to_string()).to_string())
    })
    .await
    .map_err(|e| format!("falló la tarea de relanzamiento: {e}"))
    .and_then(|r| r);
    if let Err(error) = spawned {
        state.relaunching.store(false, Ordering::SeqCst);
        return Err(error);
    }
    // Un respiro para que la respuesta llegue a la página antes de salir.
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(150));
        handle.exit(0);
    });
    Ok(())
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN_WINDOW)
}

fn show_main(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn hide_main(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.hide();
    }
}

fn toggle_main(app: &AppHandle) {
    let visible = main_window(app)
        .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
    if visible {
        hide_main(app);
    } else {
        show_main(app);
    }
}

fn open_external(url: &tauri::Url) {
    // Solo llegan `http`/`https` (ver `navigation::classify`).
    if let Err(error) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
        eprintln!("nexo: no se pudo abrir el enlace externo: {error}");
    }
}

fn build_window(app: &AppHandle, dev: bool) -> tauri::Result<WebviewWindow> {
    let handle_nav = move |url: &tauri::Url| match navigation::classify(url, dev) {
        Navigation::Allow => true,
        Navigation::OpenExternally => {
            open_external(url);
            false
        }
        Navigation::Block => false,
    };
    // Área útil del monitor principal en px lógicos: la ventana no nace más grande que la pantalla.
    let area = app.primary_monitor().ok().flatten().map(|m| {
        let work = m.work_area();
        let scale = m.scale_factor();
        (
            work.size.width as f64 / scale,
            work.size.height as f64 / scale,
        )
    });
    let (width, height) = window_size::initial_size(WINDOW_SIZE, WINDOW_MIN_SIZE, area);
    WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::App("index.html".into()))
        .title("Nexo Workspace")
        .inner_size(width, height)
        .min_inner_size(WINDOW_MIN_SIZE.0, WINDOW_MIN_SIZE.1)
        .on_navigation(handle_nav)
        .on_new_window(move |url, _features| {
            match navigation::classify(&url, dev) {
                Navigation::OpenExternally => open_external(&url),
                Navigation::Allow | Navigation::Block => {}
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .build()
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Mostrar", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "hide", "Ocultar", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &hide, &quit])?;
    let mut tray = TrayIconBuilder::with_id("nexo")
        .tooltip("Nexo Workspace")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "hide" => hide_main(app),
            // Salir cierra la ventana; el daemon (proceso aparte) sigue con sus terminales.
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Registra el atajo global; si está ocupado o es inválido avisa y sigue sin él.
fn setup_shortcut(app: &AppHandle, shortcut: &str) {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
    let parsed: Shortcut = match shortcut.parse() {
        Ok(parsed) => parsed,
        Err(error) => {
            eprintln!("nexo: atajo global \"{shortcut}\" no válido ({error}); sigo sin atajo");
            return;
        }
    };
    let plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(move |app, pressed, event| {
            if *pressed == parsed && event.state() == ShortcutState::Pressed {
                toggle_main(app);
            }
        })
        .build();
    if let Err(error) = app.plugin(plugin) {
        eprintln!("nexo: no se pudo iniciar el atajo global ({error}); sigo sin atajo");
        return;
    }
    if let Err(error) = app.global_shortcut().register(parsed) {
        eprintln!(
            "nexo: el atajo global \"{shortcut}\" no está disponible ({error}); sigo sin atajo"
        );
    }
}

pub fn run() {
    // Tras una actualización: la app vieja sigue cerrándose; se espera antes de la instancia única.
    relaunch::wait_for_previous_instance();
    let settings = settings::from_process_env();
    let dev = cfg!(debug_assertions);
    let close_to_tray = settings.close_to_tray;
    let shortcut = settings.shortcut.clone();

    tauri::Builder::default()
        // Debe ir primero: la segunda ejecución enfoca la ventana existente y termina.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app)
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![daemon_info, relaunch_after_update])
        .setup(move |app| {
            // En release los recursos (Node y daemon empaquetados) cuelgan de la carpeta de recursos de Tauri.
            let launch = LaunchConfig::from_env(
                state_dir::default_dir(),
                dev,
                app.path().resource_dir().ok(),
            );
            app.manage(AppState {
                launch,
                starting: Arc::new(Mutex::new(())),
                relaunching: Arc::new(AtomicBool::new(false)),
            });
            let handle = app.handle();
            build_window(handle, dev)?;
            setup_tray(handle)?;
            if let Some(shortcut) = &shortcut {
                setup_shortcut(handle, shortcut);
            }
            Ok(())
        })
        .on_window_event(move |window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if close_to_tray && window.label() == MAIN_WINDOW {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error al ejecutar Nexo Workspace");
}
