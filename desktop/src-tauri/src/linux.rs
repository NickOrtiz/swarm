// Linux (Wayland, Hyprland first): the overlay as a layer surface, and click-through by input region.
// docs/spikes/LINUX.md, L1. Everything here is behind cfg(target_os = "linux").
//
// Layer shell: Hyprland, Sway and KDE support the wlr layer-shell protocol (GNOME and X11 don't). The
// GTK 3 library is gtk-layer-shell; its Rust crate is built for an older `gtk` than Tauri uses, so the
// few C functions needed are declared here instead (no version coupling). The window must become a
// layer surface before GTK maps it: it is hidden (and unrealized, if Tauri already realized it) first.
//
// Click-through: a Wayland surface's input region decides where it takes input; outside it, input goes
// to whatever is below. The page reports the rectangles that should take clicks (Mote and its controls,
// see src/hosts/desktop/bridge.ts, region mode); the shell makes them the input region. No cursor polling.

use std::os::raw::{c_char, c_int};

use gtk::glib::translate::ToGlibPtr;
use gtk::prelude::*;
use tauri::WebviewWindow;

type GtkWindowPtr = *mut gtk::ffi::GtkWindow;
type Gboolean = gtk::glib::ffi::gboolean;

// gtk-layer-shell's enums, as C ints.
const LAYER_OVERLAY: c_int = 3;
const EDGES: [c_int; 4] = [0, 1, 2, 3]; // left, right, top, bottom
const KEYBOARD_ON_DEMAND: c_int = 2; // focus only when clicked (so Ask can be typed into)

#[link(name = "gtk-layer-shell")]
extern "C" {
    fn gtk_layer_is_supported() -> Gboolean;
    fn gtk_layer_init_for_window(window: GtkWindowPtr);
    fn gtk_layer_is_layer_window(window: GtkWindowPtr) -> Gboolean;
    fn gtk_layer_set_namespace(window: GtkWindowPtr, name_space: *const c_char);
    fn gtk_layer_set_layer(window: GtkWindowPtr, layer: c_int);
    fn gtk_layer_set_anchor(window: GtkWindowPtr, edge: c_int, anchor_to_edge: Gboolean);
    fn gtk_layer_set_exclusive_zone(window: GtkWindowPtr, exclusive_zone: c_int);
    fn gtk_layer_set_keyboard_mode(window: GtkWindowPtr, mode: c_int);
}

/// Make the (hidden) overlay window a layer surface over the whole monitor: the overlay layer, anchored
/// to every edge, ignoring bars' exclusive zones, namespace "mote" (for Hyprland `layerrule`s).
/// Returns what happened, for the self-test. MOTE_LAYER_SHELL=0 keeps an ordinary window (to compare).
/// Call on the main thread, before the window is first shown.
pub fn make_overlay(window: &WebviewWindow) -> String {
    if std::env::var("MOTE_LAYER_SHELL").as_deref() == Ok("0") {
        return "off (MOTE_LAYER_SHELL=0)".into();
    }
    let Ok(gw) = window.gtk_window() else {
        return "failed: no GTK window".into();
    };
    let w: &gtk::Window = gw.upcast_ref();
    // SAFETY: plain gtk-layer-shell calls on a live GtkWindow, on the main thread, before it is mapped.
    unsafe {
        if gtk_layer_is_supported() == 0 {
            return "unsupported by this compositor (needs wlr layer shell: Hyprland, Sway, KDE)".into();
        }
        w.hide();
        let was_realized = w.is_realized();
        if was_realized {
            w.unrealize();
        }
        let p: GtkWindowPtr = w.to_glib_none().0;
        gtk_layer_init_for_window(p);
        gtk_layer_set_namespace(p, c"mote".as_ptr());
        gtk_layer_set_layer(p, LAYER_OVERLAY);
        for edge in EDGES {
            gtk_layer_set_anchor(p, edge, 1);
        }
        gtk_layer_set_exclusive_zone(p, -1);
        gtk_layer_set_keyboard_mode(p, KEYBOARD_ON_DEMAND);
        if gtk_layer_is_layer_window(p) != 0 {
            format!("active (overlay layer, namespace mote{})", if was_realized { ", after unrealize" } else { "" })
        } else {
            "failed: not a layer window after init".into()
        }
    }
}

/// Set where the overlay takes input (page CSS px = surface coordinates). Empty: nothing takes clicks.
pub fn set_input_region(window: &WebviewWindow, rects: Vec<(i32, i32, i32, i32)>) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(gw) = target.gtk_window() else { return };
        let rects: Vec<gtk::cairo::RectangleInt> = rects.iter().map(|&(x, y, w, h)| gtk::cairo::RectangleInt::new(x, y, w, h)).collect();
        let region = gtk::cairo::Region::create_rectangles(&rects);
        gw.input_shape_combine_region(Some(&region));
    });
}
