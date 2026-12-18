// Screen lock awareness on Hyprland: Mote stops drawing while the session is locked (Hyprlock or any
// other ext-session-lock client), and comes back as it was on unlock.
//
// Hyprland's IPC event socket says nothing about locking, and logind's LockedHint stays "no" with
// Hyprlock, so this listens to Hyprland's own Wayland protocol for it, `hyprland_lock_notify_v1`
// (protocols/hyprland-lock-notify-v1.xml, from hyprwm/hyprland-protocols; hypridle uses the same),
// on a separate Wayland connection in a thread of its own. Without the protocol (another compositor)
// it does nothing.

use wayland_client::protocol::wl_registry;
use wayland_client::{globals, Connection, Dispatch, QueueHandle};

#[allow(dead_code, non_camel_case_types, non_upper_case_globals, clippy::all)]
mod protocol {
    use wayland_client;

    pub mod __interfaces {
        use wayland_client::backend as wayland_backend;
        wayland_scanner::generate_interfaces!("protocols/hyprland-lock-notify-v1.xml");
    }
    use self::__interfaces::*;

    wayland_scanner::generate_client_code!("protocols/hyprland-lock-notify-v1.xml");
}

use protocol::hyprland_lock_notification_v1::{self, HyprlandLockNotificationV1};
use protocol::hyprland_lock_notifier_v1::HyprlandLockNotifierV1;

struct Watcher<F: Fn(bool)> {
    on_change: F,
}

impl<F: Fn(bool)> Dispatch<wl_registry::WlRegistry, globals::GlobalListContents> for Watcher<F> {
    fn event(_: &mut Self, _: &wl_registry::WlRegistry, _: wl_registry::Event, _: &globals::GlobalListContents, _: &Connection, _: &QueueHandle<Self>) {}
}

impl<F: Fn(bool)> Dispatch<HyprlandLockNotifierV1, ()> for Watcher<F> {
    fn event(_: &mut Self, _: &HyprlandLockNotifierV1, _: <HyprlandLockNotifierV1 as wayland_client::Proxy>::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {}
}

impl<F: Fn(bool)> Dispatch<HyprlandLockNotificationV1, ()> for Watcher<F> {
    fn event(state: &mut Self, _: &HyprlandLockNotificationV1, event: hyprland_lock_notification_v1::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {
        match event {
            hyprland_lock_notification_v1::Event::Locked => (state.on_change)(true),
            hyprland_lock_notification_v1::Event::Unlocked => (state.on_change)(false),
        }
    }
}

/// Call `on_change(true)` when the session locks and `on_change(false)` when it unlocks, from a
/// thread of its own, for as long as the app runs. Returns false (and does nothing) when the
/// compositor doesn't offer the protocol.
pub fn watch<F: Fn(bool) + Send + 'static>(on_change: F) -> bool {
    let Ok(conn) = Connection::connect_to_env() else { return false };
    let Ok((globals, mut queue)) = globals::registry_queue_init::<Watcher<F>>(&conn) else { return false };
    let qh = queue.handle();
    let Ok(notifier) = globals.bind::<HyprlandLockNotifierV1, _, _>(&qh, 1..=1, ()) else { return false };
    let _notification = notifier.get_lock_notification(&qh, ());
    let mut watcher = Watcher { on_change };
    std::thread::spawn(move || {
        let _keep = (notifier, _notification);
        while queue.blocking_dispatch(&mut watcher).is_ok() {}
    });
    true
}
