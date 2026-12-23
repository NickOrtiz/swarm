// How long since the owner last touched this computer's keyboard or pointer: only for Mote travelling on
// its own (docs/TRAVEL.md), and only looked at while that's on. A length of time, never what was typed or
// where. It stays in the app: other devices hear only "used recently" or not.

/// Seconds, or None when this computer can't say.
#[cfg(target_os = "macos")]
pub fn seconds() -> Option<f64> {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    }
    const THIS_SESSION: i32 = 0;
    const ANY_INPUT: u32 = !0;
    // Safety: two plain numbers in, one out.
    let s = unsafe { CGEventSourceSecondsSinceLastEventType(THIS_SESSION, ANY_INPUT) };
    (s.is_finite() && s >= 0.0).then_some(s)
}

#[cfg(target_os = "linux")]
pub use wayland::seconds;

/// Wayland's idle notification (protocols/ext-idle-notify-v1.xml, from wayland-protocols; hypridle uses the
/// same), on a connection and thread of its own like lock.rs. An idle inhibitor, such as a playing video,
/// counts as use.
#[cfg(target_os = "linux")]
mod wayland {
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, SystemTime};

    use wayland_client::protocol::{wl_registry, wl_seat};
    use wayland_client::{globals, Connection, Dispatch, Proxy, QueueHandle};

    #[allow(dead_code, non_camel_case_types, non_upper_case_globals, clippy::all)]
    mod protocol {
        use wayland_client;
        use wayland_client::protocol::*;

        pub mod __interfaces {
            use wayland_client::backend as wayland_backend;
            use wayland_client::protocol::__interfaces::*;
            wayland_scanner::generate_interfaces!("protocols/ext-idle-notify-v1.xml");
        }
        use self::__interfaces::*;

        wayland_scanner::generate_client_code!("protocols/ext-idle-notify-v1.xml");
    }

    use protocol::ext_idle_notification_v1::{Event, ExtIdleNotificationV1};
    use protocol::ext_idle_notifier_v1::ExtIdleNotifierV1;

    /// Told after this long without input.
    const AFTER: Duration = Duration::from_secs(5);
    /// When the last input was, once idle. None: in use now. (Wall clock, so time asleep counts.)
    static SINCE: Mutex<Option<SystemTime>> = Mutex::new(None);

    /// Starts watching the first time it's asked.
    pub fn seconds() -> Option<f64> {
        static WATCHING: OnceLock<bool> = OnceLock::new();
        if !WATCHING.get_or_init(|| watch().is_some()) {
            return None;
        }
        let since = *SINCE.lock().ok()?;
        Some(since.map_or(0.0, |t| t.elapsed().unwrap_or_default().as_secs_f64()))
    }

    struct Watcher;

    impl Dispatch<wl_registry::WlRegistry, globals::GlobalListContents> for Watcher {
        fn event(_: &mut Self, _: &wl_registry::WlRegistry, _: wl_registry::Event, _: &globals::GlobalListContents, _: &Connection, _: &QueueHandle<Self>) {}
    }
    impl Dispatch<wl_seat::WlSeat, ()> for Watcher {
        fn event(_: &mut Self, _: &wl_seat::WlSeat, _: wl_seat::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {}
    }
    impl Dispatch<ExtIdleNotifierV1, ()> for Watcher {
        fn event(_: &mut Self, _: &ExtIdleNotifierV1, _: <ExtIdleNotifierV1 as Proxy>::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {}
    }
    impl Dispatch<ExtIdleNotificationV1, ()> for Watcher {
        fn event(_: &mut Self, _: &ExtIdleNotificationV1, event: Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {
            if let Ok(mut since) = SINCE.lock() {
                *since = match event {
                    Event::Idled => SystemTime::now().checked_sub(AFTER),
                    Event::Resumed => None,
                };
            }
        }
    }

    fn watch() -> Option<()> {
        let conn = Connection::connect_to_env().ok()?;
        let (globals, mut queue) = globals::registry_queue_init::<Watcher>(&conn).ok()?;
        let qh = queue.handle();
        let notifier: ExtIdleNotifierV1 = globals.bind(&qh, 1..=1, ()).ok()?;
        let seat: wl_seat::WlSeat = globals.bind(&qh, 1..=1, ()).ok()?;
        let notification = notifier.get_idle_notification(AFTER.as_millis() as u32, &seat, &qh, ());
        std::thread::spawn(move || {
            let _keep = (notifier, seat, notification);
            while queue.blocking_dispatch(&mut Watcher).is_ok() {}
        });
        Some(())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub fn seconds() -> Option<f64> {
    None
}
