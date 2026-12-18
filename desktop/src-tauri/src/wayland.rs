// The Linux overlay (L1 spike, docs/spikes/LINUX.md): on a Wayland compositor with the layer-shell
// protocol (Hyprland, wlroots, KDE), Mote's window becomes a transparent layer surface over the screen,
// and click-through uses the surface's input region: the page reports the rectangles that should take
// clicks (Mote and its visible controls, `?clicks=region`), and everything else goes to what is below.
// No cursor polling.
//
// The `gtk-layer-shell` crate is built on gtk 0.18 while Tauri uses gtk 0.19, so the few C functions
// needed are declared here and linked from the system library (Arch: `gtk-layer-shell`).

use std::ffi::{c_char, c_int, CString};

use gtk::cairo::{RectangleInt, Region};
use gtk::glib::object::ObjectType;
use gtk::prelude::*;
use serde::Deserialize;
use tauri::WebviewWindow;

type GtkWindowPtr = *mut gtk::ffi::GtkWindow;

const LAYER_OVERLAY: c_int = 3;
const EDGE_LEFT: c_int = 0;
const EDGE_RIGHT: c_int = 1;
const EDGE_TOP: c_int = 2;
const EDGE_BOTTOM: c_int = 3;
/// The surface gets the keyboard when clicked (Ask's text box) and gives it back when you click elsewhere.
const KEYBOARD_ON_DEMAND: c_int = 2;
/// The surface is a strip along the top, not the whole screen: on Linux most of the overlay's CPU
/// (WebKitGTK presenting each frame into the GTK 3 window, and Hyprland compositing it) grows with
/// its area (docs/spikes/LINUX.md, "Where the CPU goes"). Everything the companion page shows lives
/// in it: Mote's canvas is 260 px tall, and the panel below Mote ends by about 405 px at its tallest
/// (chips, a full reply and Ask; src/companion/companion.css). Logical px.
pub const STRIP_HEIGHT: i32 = 420;
/// The surface is also only as wide as Mote and its controls need, anchored to the top right (box mode,
/// `?surface=box`): the page asks for a width (`set_surface_width`) as Mote moves. Until it does, this.
pub const BOX_START_WIDTH: i32 = 640;

#[link(name = "gtk-layer-shell")]
extern "C" {
    fn gtk_layer_is_supported() -> gtk::glib::ffi::gboolean;
    fn gtk_layer_init_for_window(window: GtkWindowPtr);
    fn gtk_layer_set_layer(window: GtkWindowPtr, layer: c_int);
    fn gtk_layer_set_anchor(window: GtkWindowPtr, edge: c_int, anchor: gtk::glib::ffi::gboolean);
    fn gtk_layer_set_namespace(window: GtkWindowPtr, name_space: *const c_char);
    fn gtk_layer_set_keyboard_mode(window: GtkWindowPtr, mode: c_int);
    fn gtk_layer_set_exclusive_zone(window: GtkWindowPtr, zone: c_int);
}

/// A rectangle that takes clicks, in page coordinates (CSS px = GTK logical px at zoom 1).
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct InputRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Whether the compositor offers layer shell (false on X11 and GNOME). Call after GTK is up.
pub fn supported() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some() && unsafe { gtk_layer_is_supported() != 0 }
}

/// Make the (hidden, not yet shown) overlay a layer surface: the `overlay` layer of the focused
/// monitor, a box anchored to the top right (BOX_START_WIDTH wide until the page asks for a width,
/// STRIP_HEIGHT tall), inside other surfaces'
/// exclusive zones (below Waybar, as on macOS it sits below the menu bar), taking the keyboard only when clicked (so Ask can be typed into).
/// Clicks pass through until the page says otherwise. The layer namespace is `mote`, for Hyprland
/// `layerrule`s.
pub fn make_overlay(window: &WebviewWindow) -> tauri::Result<()> {
    let gtk_window = window.gtk_window()?;
    // Layer shell must be set up before GTK realizes the window.
    gtk_window.hide();
    if gtk_window.is_realized() {
        gtk_window.unrealize();
    }
    let ptr: GtkWindowPtr = gtk_window.upcast_ref::<gtk::Window>().as_ptr();
    let name_space = CString::new("mote").expect("namespace");
    unsafe {
        gtk_layer_init_for_window(ptr);
        gtk_layer_set_layer(ptr, LAYER_OVERLAY);
        gtk_layer_set_anchor(ptr, EDGE_TOP, 1);
        gtk_layer_set_anchor(ptr, EDGE_RIGHT, 1);
        gtk_layer_set_anchor(ptr, EDGE_LEFT, 0);
        gtk_layer_set_anchor(ptr, EDGE_BOTTOM, 0);
        gtk_layer_set_exclusive_zone(ptr, 0);
        gtk_layer_set_keyboard_mode(ptr, KEYBOARD_ON_DEMAND);
        gtk_layer_set_namespace(ptr, name_space.as_ptr());
    }
    gtk_window.set_size_request(BOX_START_WIDTH, STRIP_HEIGHT);
    apply_region(&gtk_window, &[]);
    Ok(())
}

/// Box mode: make the surface this wide (logical px), keeping it anchored to the top right. Safe from any
/// thread. `set_size_request` alone is only a minimum, so `resize` lets it shrink too.
pub fn set_width(window: &WebviewWindow, width: i32) {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let Ok(gtk_window) = w.gtk_window() {
            gtk_window.set_size_request(width, STRIP_HEIGHT);
            gtk_window.resize(width, STRIP_HEIGHT);
        }
    });
}

/// Only these rectangles take clicks; an empty list lets every click through. Safe from any thread:
/// GTK is touched on the main thread only.
pub fn set_input_region(window: &WebviewWindow, rects: Vec<InputRect>) {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let Ok(gtk_window) = w.gtk_window() {
            apply_region(&gtk_window, &rects);
        }
    });
}

fn apply_region(gtk_window: &gtk::ApplicationWindow, rects: &[InputRect]) {
    let region = Region::create();
    for r in rects.iter().take(32) {
        if ![r.x, r.y, r.w, r.h].iter().all(|v| v.is_finite()) || r.w <= 0.0 || r.h <= 0.0 {
            continue;
        }
        let rect = RectangleInt::new(r.x.floor() as i32, r.y.floor() as i32, r.w.ceil() as i32, r.h.ceil() as i32);
        let _ = region.union_rectangle(&rect);
    }
    gtk_window.input_shape_combine_region(Some(&region));
}
