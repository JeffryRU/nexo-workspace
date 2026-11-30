//! Tamaño inicial de la ventana según el monitor (issue #85).
//!
//! Un tamaño fijo de 1280×860 px lógicos no cabe en un portátil de 1366×768 al 100 % ni en un 1920×1080 al 150 %
//! (1280×720 lógicos): la ventana nacía más alta que la pantalla. Se limita a una fracción del área útil del monitor
//! y nunca baja del mínimo de la ventana.

/// Fracción del área útil del monitor que puede ocupar la ventana al abrirse.
const FILL: f64 = 0.9;

/// Tamaño inicial (px lógicos) para un tamaño preferido, un mínimo y el área útil del monitor, también en px
/// lógicos. Sin dato fiable del monitor (ausente, cero, negativo o no finito) vale el preferido.
pub fn initial_size(
    preferred: (f64, f64),
    min: (f64, f64),
    area: Option<(f64, f64)>,
) -> (f64, f64) {
    match area {
        Some((w, h)) if w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0 => (
            preferred.0.min(w * FILL).max(min.0),
            preferred.1.min(h * FILL).max(min.1),
        ),
        _ => preferred,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PREFERRED: (f64, f64) = (1280.0, 860.0);
    const MIN: (f64, f64) = (480.0, 360.0);

    #[test]
    fn monitor_grande_deja_el_tamano_preferido() {
        assert_eq!(
            initial_size(PREFERRED, MIN, Some((2560.0, 1440.0))),
            PREFERRED
        );
        assert_eq!(
            initial_size(PREFERRED, MIN, Some((3440.0, 1440.0))),
            PREFERRED
        );
    }

    #[test]
    fn portatil_de_768_de_alto_no_desborda_la_pantalla() {
        let (w, h) = initial_size(PREFERRED, MIN, Some((1366.0, 768.0)));
        assert!((w - 1229.4).abs() < 1e-6);
        assert!(h <= 768.0 * 0.9 + 1e-9);
    }

    #[test]
    fn full_hd_al_150_por_ciento_son_1280_por_720_logicos() {
        let (w, h) = initial_size(PREFERRED, MIN, Some((1280.0, 720.0)));
        assert!((w - 1152.0).abs() < 1e-9);
        assert!((h - 648.0).abs() < 1e-9);
    }

    #[test]
    fn nunca_baja_del_minimo() {
        assert_eq!(
            initial_size(PREFERRED, MIN, Some((500.0, 300.0))),
            (480.0, 360.0)
        );
    }

    #[test]
    fn sin_dato_fiable_del_monitor_vale_el_preferido() {
        for area in [
            None,
            Some((0.0, 0.0)),
            Some((-1.0, 720.0)),
            Some((f64::NAN, 720.0)),
            Some((1280.0, f64::INFINITY)),
        ] {
            assert_eq!(initial_size(PREFERRED, MIN, area), PREFERRED);
        }
    }
}
