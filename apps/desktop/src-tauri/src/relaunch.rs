//! Relanzar la app tras una actualización automática (el daemon ya dejó la versión nueva verificada).
//!
//! - **AppImage** (Linux): el daemon sustituyó el archivo de `APPIMAGE`. Se detiene el daemon viejo, se lanza
//!   `$APPIMAGE` (no el binario del montaje viejo) con `NEXO_WAIT_PID` y esta app termina. La nueva espera a que muera
//!   la vieja antes de la instancia única.
//! - **NSIS** (Windows): el daemon dejó el instalador en `<estado>/updates`. Se ejecuta (su gancho detiene el daemon) y
//!   esta app termina para no bloquear sus archivos.
//!
//! La página no pasa rutas: todo se decide aquí con el entorno del proceso y el directorio de estado.

use std::ffi::{OsStr, OsString};
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Variable con el pid de la app que se está cerrando (la nueva la espera).
pub const WAIT_PID_VAR: &str = "NEXO_WAIT_PID";
/// Tope de espera de la app nueva a que termine la vieja.
pub const WAIT_TIMEOUT: Duration = Duration::from_secs(15);
/// Subcarpeta del estado donde el daemon deja el instalador verificado.
pub const UPDATES_DIR: &str = "updates";
/// Variables que pone el runtime de AppImage y que la app nueva no debe heredar del montaje viejo.
const APPIMAGE_VARS: [&str; 4] = ["APPDIR", "APPIMAGE", "ARGV0", "OWD"];

#[derive(Debug, PartialEq, Eq)]
pub enum RelaunchError {
    /// No hay ninguna actualización que aplicar desde aquí.
    NothingReady,
    /// `APPIMAGE` no es una ruta absoluta a un archivo.
    BadAppImage(PathBuf),
    /// Hay más de un instalador pendiente o uno con un nombre inesperado.
    AmbiguousInstaller,
    Spawn(String),
}

impl fmt::Display for RelaunchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NothingReady => write!(f, "no hay ninguna actualización lista para aplicar"),
            Self::BadAppImage(path) => write!(
                f,
                "la AppImage actual no es un archivo válido (\"{}\")",
                path.display()
            ),
            Self::AmbiguousInstaller => write!(
                f,
                "hay más de un instalador pendiente; vuelve a buscar la actualización"
            ),
            Self::Spawn(why) => write!(f, "no se pudo relanzar Nexo Workspace: {why}"),
        }
    }
}

/// Qué hacer para terminar la actualización.
#[derive(Debug, PartialEq, Eq)]
pub enum Plan {
    /// Lanzar la AppImage (ya sustituida) y salir.
    RelaunchAppImage(PathBuf),
    /// Ejecutar el instalador verificado y salir.
    RunInstaller(PathBuf),
}

/// Nombre de un instalador NSIS que el daemon deja en `updates` (el mismo patrón que `github-update-port.ts`).
pub fn is_installer_name(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("nexo-workspace_") else {
        return false;
    };
    let Some(version) = rest.strip_suffix("_windows_x64-setup.exe") else {
        return false;
    };
    !version.is_empty()
        && version.len() <= 96
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

/// El único instalador pendiente en `<estado>/updates`, o `None`. Ignora todo lo que no sea un archivo con el nombre
/// esperado (enlaces, carpetas, temporales); con más de uno, error.
pub fn pending_installer(state_dir: &Path) -> Result<Option<PathBuf>, RelaunchError> {
    let dir = state_dir.join(UPDATES_DIR);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Ok(None);
    };
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if !is_installer_name(name) {
            continue;
        }
        // `symlink_metadata`: un enlace simbólico no cuenta.
        if entry
            .path()
            .symlink_metadata()
            .is_ok_and(|m| m.file_type().is_file())
        {
            found.push(entry.path());
        }
    }
    match found.len() {
        0 => Ok(None),
        1 => Ok(found.pop()),
        _ => Err(RelaunchError::AmbiguousInstaller),
    }
}

/// Decide el plan con el entorno (`APPIMAGE`) y la plataforma. AppImage manda en Linux; en Windows, el instalador.
pub fn plan(
    appimage: Option<&OsStr>,
    windows: bool,
    state_dir: &Path,
) -> Result<Plan, RelaunchError> {
    if windows {
        return pending_installer(state_dir)?
            .map(Plan::RunInstaller)
            .ok_or(RelaunchError::NothingReady);
    }
    let Some(raw) = appimage.filter(|v| !v.is_empty()) else {
        return Err(RelaunchError::NothingReady);
    };
    let path = PathBuf::from(raw);
    let is_file = fs::metadata(&path).is_ok_and(|m| m.is_file());
    if !path.is_absolute() || !is_file {
        return Err(RelaunchError::BadAppImage(path));
    }
    Ok(Plan::RelaunchAppImage(path))
}

/// Entorno para la app nueva: sin las variables del runtime de AppImage ni nada que apunte al montaje viejo
/// (`APPDIR`), y con el pid a esperar.
pub fn relaunch_env(
    vars: impl IntoIterator<Item = (OsString, OsString)>,
    appdir: Option<&OsStr>,
    wait_pid: u32,
) -> Vec<(OsString, OsString)> {
    let appdir = appdir
        .and_then(|d| d.to_str())
        .filter(|d| d.len() > 1)
        .map(|d| d.trim_end_matches('/').to_string());
    let mut out: Vec<(OsString, OsString)> = vars
        .into_iter()
        .filter(|(k, v)| {
            let key = k.to_string_lossy();
            if APPIMAGE_VARS.contains(&key.as_ref()) || key == WAIT_PID_VAR {
                return false;
            }
            match (&appdir, v.to_str()) {
                (Some(dir), Some(value)) => !value.contains(dir.as_str()),
                _ => true,
            }
        })
        .collect();
    out.push((WAIT_PID_VAR.into(), wait_pid.to_string().into()));
    out
}

/// `NEXO_WAIT_PID` válido (un pid positivo distinto del propio), o `None`.
pub fn parse_wait_pid(value: Option<&str>, own_pid: u32) -> Option<u32> {
    let pid = value?.trim().parse::<u32>().ok()?;
    (pid > 0 && pid != own_pid).then_some(pid)
}

/// Espera a que `alive(pid)` sea falso, con tope. Devuelve `true` si murió a tiempo.
pub fn wait_for_exit(
    pid: u32,
    timeout: Duration,
    poll: Duration,
    alive: &dyn Fn(u32) -> bool,
) -> bool {
    let deadline = Instant::now() + timeout;
    while alive(pid) {
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(poll);
    }
    true
}

/// `true` si el proceso existe (Unix: `kill(pid, 0)`). En Windows no se espera: el instalador se encarga.
#[cfg(unix)]
pub fn process_alive(pid: u32) -> bool {
    let Ok(pid) = libc::pid_t::try_from(pid) else {
        return false;
    };
    // SAFETY: la señal 0 solo comprueba que el proceso exista; no lo afecta.
    let r = unsafe { libc::kill(pid, 0) };
    r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(not(unix))]
pub fn process_alive(_pid: u32) -> bool {
    false
}

/// Pide al daemon que termine limpio (SIGTERM, como `nexo daemon stop` en su manejador) y espera un poco.
#[cfg(unix)]
pub fn stop_daemon(pid: u32) {
    let Ok(raw) = libc::pid_t::try_from(pid) else {
        return;
    };
    if raw <= 1 {
        return;
    }
    // SAFETY: SIGTERM a un pid comprobado por el descubrimiento (daemon.json + /health).
    unsafe {
        libc::kill(raw, libc::SIGTERM);
    }
    wait_for_exit(
        pid,
        Duration::from_secs(5),
        Duration::from_millis(50),
        &process_alive,
    );
}

#[cfg(not(unix))]
pub fn stop_daemon(_pid: u32) {}

/// Al arrancar: si la app viene de un relanzamiento, espera a que termine la vieja (con tope) y limpia la variable.
pub fn wait_for_previous_instance() {
    let value = std::env::var(WAIT_PID_VAR).ok();
    std::env::remove_var(WAIT_PID_VAR);
    if let Some(pid) = parse_wait_pid(value.as_deref(), std::process::id()) {
        wait_for_exit(pid, WAIT_TIMEOUT, Duration::from_millis(50), &process_alive);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn nombres_de_instalador() {
        assert!(is_installer_name(
            "nexo-workspace_1.2.0_windows_x64-setup.exe"
        ));
        assert!(is_installer_name(
            "nexo-workspace_1.2.0-rc.1_windows_x64-setup.exe"
        ));
        for bad in [
            "nexo-workspace__windows_x64-setup.exe",
            "nexo-workspace_1.0.0_windows_x64.msi",
            "nexo-workspace_../x_windows_x64-setup.exe",
            "nexo-workspace_1 0_windows_x64-setup.exe",
            "otro_1.0.0_windows_x64-setup.exe",
            ".nexo-workspace_1.0.0_windows_x64-setup.exe.update-abc",
        ] {
            assert!(!is_installer_name(bad), "{bad}");
        }
    }

    #[test]
    fn instalador_pendiente_unico_y_sin_enlaces_ni_carpetas() {
        let dir = tempfile::tempdir().expect("tmp");
        assert_eq!(pending_installer(dir.path()), Ok(None));
        let updates = dir.path().join(UPDATES_DIR);
        fs::create_dir_all(updates.join("nexo-workspace_9.0.0_windows_x64-setup.exe")).unwrap();
        fs::write(updates.join("otro.exe"), b"x").unwrap();
        fs::write(updates.join(".x.update-1"), b"x").unwrap();
        assert_eq!(pending_installer(dir.path()), Ok(None));
        let one = updates.join("nexo-workspace_1.0.0_windows_x64-setup.exe");
        fs::write(&one, b"x").unwrap();
        assert_eq!(pending_installer(dir.path()), Ok(Some(one)));
        fs::write(
            updates.join("nexo-workspace_1.1.0_windows_x64-setup.exe"),
            b"y",
        )
        .unwrap();
        assert_eq!(
            pending_installer(dir.path()),
            Err(RelaunchError::AmbiguousInstaller)
        );
    }

    #[cfg(unix)]
    #[test]
    fn un_enlace_simbolico_no_cuenta_como_instalador() {
        let dir = tempfile::tempdir().expect("tmp");
        let updates = dir.path().join(UPDATES_DIR);
        fs::create_dir_all(&updates).unwrap();
        let target = dir.path().join("malo.exe");
        fs::write(&target, b"x").unwrap();
        std::os::unix::fs::symlink(
            &target,
            updates.join("nexo-workspace_1.0.0_windows_x64-setup.exe"),
        )
        .unwrap();
        assert_eq!(pending_installer(dir.path()), Ok(None));
    }

    #[test]
    fn plan_en_linux_usa_la_appimage_absoluta_y_existente() {
        let dir = tempfile::tempdir().expect("tmp");
        let app = dir.path().join("Nexo.AppImage");
        fs::write(&app, b"x").unwrap();
        assert_eq!(
            plan(Some(app.as_os_str()), false, dir.path()),
            Ok(Plan::RelaunchAppImage(app.clone()))
        );
        assert_eq!(
            plan(None, false, dir.path()),
            Err(RelaunchError::NothingReady)
        );
        assert_eq!(
            plan(Some(OsStr::new("")), false, dir.path()),
            Err(RelaunchError::NothingReady)
        );
        assert!(matches!(
            plan(Some(OsStr::new("relativa.AppImage")), false, dir.path()),
            Err(RelaunchError::BadAppImage(_))
        ));
        assert!(matches!(
            plan(Some(dir.path().as_os_str()), false, dir.path()),
            Err(RelaunchError::BadAppImage(_))
        ));
    }

    #[test]
    fn plan_en_windows_usa_el_instalador_pendiente() {
        let dir = tempfile::tempdir().expect("tmp");
        assert_eq!(
            plan(None, true, dir.path()),
            Err(RelaunchError::NothingReady)
        );
        let updates = dir.path().join(UPDATES_DIR);
        fs::create_dir_all(&updates).unwrap();
        let setup = updates.join("nexo-workspace_2.0.0_windows_x64-setup.exe");
        fs::write(&setup, b"x").unwrap();
        // En Windows APPIMAGE no cuenta.
        assert_eq!(
            plan(Some(OsStr::new("/x")), true, dir.path()),
            Ok(Plan::RunInstaller(setup))
        );
    }

    #[test]
    fn el_entorno_nuevo_no_hereda_el_montaje_viejo() {
        let vars = [
            ("APPDIR", "/tmp/.mount_viejo"),
            ("APPIMAGE", "/home/u/Nexo.AppImage"),
            ("ARGV0", "Nexo"),
            ("OWD", "/home/u"),
            (
                "GTK_IM_MODULE_FILE",
                "/tmp/.mount_viejo/usr/lib/immodules.cache",
            ),
            ("PATH", "/usr/bin"),
            ("HOME", "/home/u"),
            (WAIT_PID_VAR, "1"),
        ]
        .map(|(k, v)| (OsString::from(k), OsString::from(v)));
        let env = relaunch_env(vars, Some(OsStr::new("/tmp/.mount_viejo/")), 4242);
        let keys: Vec<String> = env
            .iter()
            .map(|(k, _)| k.to_string_lossy().into_owned())
            .collect();
        assert_eq!(keys, ["PATH", "HOME", WAIT_PID_VAR]);
        assert_eq!(env.last().unwrap().1, OsString::from("4242"));
    }

    #[test]
    fn un_appdir_vacio_o_raiz_no_borra_todo_el_entorno() {
        let vars = [("PATH", "/usr/bin"), ("HOME", "/home/u")]
            .map(|(k, v)| (OsString::from(k), OsString::from(v)));
        for appdir in ["", "/"] {
            let env = relaunch_env(vars.clone(), Some(OsStr::new(appdir)), 1);
            assert_eq!(env.len(), 3, "{appdir}");
        }
    }

    #[test]
    fn pid_a_esperar() {
        assert_eq!(parse_wait_pid(Some("123"), 1), Some(123));
        assert_eq!(parse_wait_pid(Some(" 123 "), 1), Some(123));
        for bad in ["", "0", "-1", "abc", "99999999999", "1"] {
            assert_eq!(parse_wait_pid(Some(bad), 1), None, "{bad}");
        }
        assert_eq!(parse_wait_pid(None, 1), None);
    }

    #[test]
    fn la_espera_termina_cuando_muere_o_al_tope() {
        let calls = Cell::new(0);
        let dies = |_: u32| {
            calls.set(calls.get() + 1);
            calls.get() < 3
        };
        assert!(wait_for_exit(
            7,
            Duration::from_secs(5),
            Duration::from_millis(1),
            &dies
        ));
        assert_eq!(calls.get(), 3);
        let start = Instant::now();
        assert!(!wait_for_exit(
            7,
            Duration::from_millis(30),
            Duration::from_millis(5),
            &|_| true
        ));
        assert!(start.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn el_proceso_propio_esta_vivo_y_uno_inventado_no() {
        assert!(process_alive(std::process::id()));
        assert!(!process_alive(u32::MAX));
    }

    /// La capability de la ventana sigue sin permisos de proceso ni de shell: relanzar es un comando propio que no
    /// recibe rutas de la página.
    #[test]
    fn la_capability_no_concede_proceso_ni_shell() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        for permission in capability["permissions"].as_array().unwrap() {
            let p = permission.as_str().unwrap();
            for forbidden in ["process", "shell", "updater", "fs:"] {
                assert!(!p.contains(forbidden), "{p}");
            }
        }
    }
}
