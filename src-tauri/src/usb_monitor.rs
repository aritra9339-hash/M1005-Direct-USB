use rusb::{
    Context, Device, DeviceHandle, Direction, Hotplug, HotplugBuilder, TransferType, UsbContext,
};
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const HP_VENDOR_ID: u16 = 0x03f0;
pub const M1005_PRODUCT_ID: u16 = 0x3b17;

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsbDeviceStatus {
    pub connected: bool,
}

#[derive(Debug, Clone)]
pub struct PrinterEndpoint {
    pub interface_num: u8,
    pub alternate_setting: u8,
    pub out_endpoint: u8,
    pub in_endpoint: Option<u8>,
}

#[derive(Debug, Clone)]
pub struct ScannerEndpoints {
    pub interface_num: u8,
    pub alternate_setting: u8,
    pub out_endpoint: u8,
    pub in_endpoint: u8,
}

pub struct UsbInterfaceGuard<'a> {
    handle: &'a DeviceHandle<Context>,
    interface_num: u8,
}

impl<'a> UsbInterfaceGuard<'a> {
    pub fn claim(
        handle: &'a DeviceHandle<Context>,
        interface_num: u8,
        alternate_setting: u8,
        busy_message: &str,
    ) -> Result<Self, String> {
        match handle.set_auto_detach_kernel_driver(true) {
            Ok(()) => println!(
                "[M1005 USB] set_auto_detach_kernel_driver(true) succeeded for interface {}",
                interface_num
            ),
            Err(e) => println!(
                "[M1005 USB] set_auto_detach_kernel_driver(true) returned {:?} (continuing)",
                e
            ),
        }

        match handle.kernel_driver_active(interface_num) {
            Ok(true) => {
                println!(
                    "[M1005 USB] Kernel driver active on interface {}; detaching...",
                    interface_num
                );
                if let Err(e) = handle.detach_kernel_driver(interface_num) {
                    eprintln!(
                        "[M1005 USB] detach_kernel_driver({}) failed: {:?}",
                        interface_num, e
                    );
                } else {
                    println!(
                        "[M1005 USB] Detached kernel driver from interface {}",
                        interface_num
                    );
                }
            }
            Ok(false) => {
                println!(
                    "[M1005 USB] No kernel driver active on interface {}",
                    interface_num
                );
            }
            Err(e) => {
                println!(
                    "[M1005 USB] kernel_driver_active({}) check returned {:?}",
                    interface_num, e
                );
            }
        }

        println!("[M1005 USB] Claiming interface {}...", interface_num);
        if let Err(first_err) = handle.claim_interface(interface_num) {
            eprintln!(
                "[M1005 USB] First claim_interface({}) failed: {:?}",
                interface_num, first_err
            );
            if matches!(first_err, rusb::Error::Busy | rusb::Error::NotFound) {
                std::thread::sleep(Duration::from_millis(150));
                if let Ok(true) = handle.kernel_driver_active(interface_num) {
                    if let Err(de) = handle.detach_kernel_driver(interface_num) {
                        eprintln!(
                            "[M1005 USB] Retry detach_kernel_driver({}) failed: {:?}",
                            interface_num, de
                        );
                    }
                }
                handle.claim_interface(interface_num).map_err(|retry_err| {
                    eprintln!(
                        "[M1005 USB] Retry claim_interface({}) failed: {:?}",
                        interface_num, retry_err
                    );
                    format!("{} (USB error: {:?})", busy_message, retry_err)
                })?;
            } else {
                return Err(format!("{} (USB error: {:?})", busy_message, first_err));
            }
        }

        println!(
            "[M1005 USB] Successfully claimed interface {}",
            interface_num
        );

        if alternate_setting != 0 {
            println!(
                "[M1005 USB] Setting alternate setting {} on interface {}...",
                alternate_setting, interface_num
            );
            handle
                .set_alternate_setting(interface_num, alternate_setting)
                .map_err(|e| {
                    eprintln!(
                        "[M1005 USB] set_alternate_setting({}, {}) failed: {:?}",
                        interface_num, alternate_setting, e
                    );
                    format!("Failed to select USB alternate interface setting: {:?}", e)
                })?;
        }

        Ok(Self {
            handle,
            interface_num,
        })
    }
}

impl Drop for UsbInterfaceGuard<'_> {
    fn drop(&mut self) {
        match self.handle.release_interface(self.interface_num) {
            Ok(()) => println!(
                "[M1005 USB] Released interface {}",
                self.interface_num
            ),
            Err(e) => eprintln!(
                "[M1005 USB] release_interface({}) returned {:?}",
                self.interface_num, e
            ),
        }
    }
}

pub fn write_bulk_all(
    handle: &DeviceHandle<Context>,
    endpoint: u8,
    data: &[u8],
    timeout: Duration,
) -> Result<usize, rusb::Error> {
    let mut offset = 0usize;
    let mut retried_pipe = false;

    while offset < data.len() {
        match handle.write_bulk(endpoint, &data[offset..], timeout) {
            Ok(0) => {
                eprintln!(
                    "[M1005 USB] write_bulk(ep=0x{:02x}) returned 0 bytes at offset {}/{}",
                    endpoint,
                    offset,
                    data.len()
                );
                return Err(rusb::Error::Io);
            }
            Ok(n) => {
                offset += n;
                retried_pipe = false;
            }
            Err(rusb::Error::Pipe) if !retried_pipe => {
                eprintln!(
                    "[M1005 USB] write_bulk(ep=0x{:02x}) hit STALL/Pipe at offset {}; clearing halt...",
                    endpoint, offset
                );
                retried_pipe = true;
                if let Err(clear_err) = handle.clear_halt(endpoint) {
                    eprintln!(
                        "[M1005 USB] clear_halt(ep=0x{:02x}) failed: {:?}",
                        endpoint, clear_err
                    );
                    return Err(clear_err);
                }
            }
            Err(e) => {
                eprintln!(
                    "[M1005 USB] write_bulk(ep=0x{:02x}) failed at offset {}/{}: {:?}",
                    endpoint,
                    offset,
                    data.len(),
                    e
                );
                return Err(e);
            }
        }
    }

    Ok(offset)
}

fn ensure_active_configuration(handle: &DeviceHandle<Context>) -> Result<(), String> {
    match handle.active_configuration() {
        Ok(cfg) => {
            println!("[M1005 USB] Active USB configuration: {}", cfg);
            if cfg == 0 {
                println!("[M1005 USB] Configuration is 0; setting active configuration 1...");
                handle.set_active_configuration(1).map_err(|e| {
                    eprintln!("[M1005 USB] set_active_configuration(1) failed: {:?}", e);
                    format!("Failed to activate USB configuration 1: {:?}", e)
                })?;
            }
            Ok(())
        }
        Err(e) => {
            eprintln!("[M1005 USB] active_configuration() query failed: {:?}", e);
            Err(format!("Failed to read active USB configuration: {:?}", e))
        }
    }
}

pub fn find_printer_endpoint<T: UsbContext>(device: &Device<T>) -> Result<PrinterEndpoint, String> {
    let config = device
        .active_config_descriptor()
        .or_else(|_| device.config_descriptor(0))
        .map_err(|e| format!("Failed to read USB config descriptor: {:?}", e))?;

    println!(
        "[M1005 USB] Inspecting config {} ({} interfaces):",
        config.number(),
        config.num_interfaces()
    );

    let mut class07_match: Option<PrinterEndpoint> = None;
    let mut fallback_match: Option<PrinterEndpoint> = None;

    for interface in config.interfaces() {
        for desc in interface.descriptors() {
            let mut out_ep = None;
            let mut in_ep = None;

            for ep in desc.endpoint_descriptors() {
                println!(
                    "[M1005 USB]   iface={} alt={} class=0x{:02x} sub=0x{:02x} proto=0x{:02x} ep=0x{:02x} {:?} {:?} maxpkt={}",
                    desc.interface_number(),
                    desc.setting_number(),
                    desc.class_code(),
                    desc.sub_class_code(),
                    desc.protocol_code(),
                    ep.address(),
                    ep.direction(),
                    ep.transfer_type(),
                    ep.max_packet_size()
                );

                if ep.transfer_type() == TransferType::Bulk {
                    match ep.direction() {
                        Direction::Out if out_ep.is_none() => out_ep = Some(ep.address()),
                        Direction::In if in_ep.is_none() => in_ep = Some(ep.address()),
                        _ => {}
                    }
                }
            }

            if let Some(out_endpoint) = out_ep {
                let candidate = PrinterEndpoint {
                    interface_num: desc.interface_number(),
                    alternate_setting: desc.setting_number(),
                    out_endpoint,
                    in_endpoint: in_ep,
                };
                if desc.class_code() == 0x07 && class07_match.is_none() {
                    class07_match = Some(candidate);
                } else if desc.class_code() != 0xff && fallback_match.is_none() {
                    fallback_match = Some(candidate);
                }
            }
        }
    }

    if let Some(ep) = class07_match.or(fallback_match) {
        println!(
            "[M1005 USB] Selected printer endpoint: iface={}, alt={}, bulk_out=0x{:02x}, bulk_in={:?}",
            ep.interface_num, ep.alternate_setting, ep.out_endpoint, ep.in_endpoint
        );
        Ok(ep)
    } else {
        Err("No USB Bulk OUT printer endpoint found on HP LaserJet M1005.".to_string())
    }
}

pub fn find_scanner_endpoints<T: UsbContext>(device: &Device<T>) -> Option<ScannerEndpoints> {
    let config = device
        .active_config_descriptor()
        .or_else(|_| device.config_descriptor(0))
        .ok()?;

    for interface in config.interfaces() {
        for desc in interface.descriptors() {
            // Vendor-specific interface (0xff) carries M1005 CIS scanner bulk pipes
            if desc.class_code() == 0xff {
                let mut out_ep = None;
                let mut in_ep = None;
                for ep in desc.endpoint_descriptors() {
                    if ep.transfer_type() == TransferType::Bulk {
                        match ep.direction() {
                            Direction::Out => out_ep = Some(ep.address()),
                            Direction::In => in_ep = Some(ep.address()),
                        }
                    }
                }
                if let (Some(out_endpoint), Some(in_endpoint)) = (out_ep, in_ep) {
                    return Some(ScannerEndpoints {
                        interface_num: desc.interface_number(),
                        alternate_setting: desc.setting_number(),
                        out_endpoint,
                        in_endpoint,
                    });
                }
            }
        }
    }

    None
}

pub fn probe_m1005_connected() -> bool {
    let Ok(context) = Context::new() else {
        return false;
    };
    let Ok(devices) = context.devices() else {
        return false;
    };

    for device in devices.iter() {
        if let Ok(desc) = device.device_descriptor() {
            if desc.vendor_id() == HP_VENDOR_ID && desc.product_id() == M1005_PRODUCT_ID {
                return true;
            }
        }
    }
    false
}

pub fn open_m1005_printer() -> Result<(Device<Context>, DeviceHandle<Context>, PrinterEndpoint), String> {
    let context = Context::new()
        .map_err(|e| format!("Could not access macOS USB subsystem ({:?}).", e))?;
    let devices = context
        .devices()
        .map_err(|e| format!("Could not scan connected USB devices ({:?}).", e))?;

    for device in devices.iter() {
        if let Ok(desc) = device.device_descriptor() {
            if desc.vendor_id() == HP_VENDOR_ID && desc.product_id() == M1005_PRODUCT_ID {
                println!(
                    "[M1005 USB] Found HP LaserJet M1005 (bus={}, addr={}, vid=0x{:04x}, pid=0x{:04x})",
                    device.bus_number(),
                    device.address(),
                    desc.vendor_id(),
                    desc.product_id()
                );

                let endpoint = find_printer_endpoint(&device)?;
                let handle = device.open().map_err(|e| {
                    eprintln!("[M1005 USB] device.open() failed: {:?}", e);
                    format!(
                        "Unable to open the printer over USB ({:?}). Make sure macOS CUPS or another app is not holding it.",
                        e
                    )
                })?;

                println!("[M1005 USB] USB device handle opened successfully");
                ensure_active_configuration(&handle)?;
                return Ok((device, handle, endpoint));
            }
        }
    }

    eprintln!("[M1005 USB] open_m1005_printer: device 03f0:3b17 not found on USB bus");
    Err("Printer is disconnected. Plug in the USB cable to print.".to_string())
}

pub fn open_m1005_scanner() -> Result<(Device<Context>, DeviceHandle<Context>, ScannerEndpoints), String> {
    let context = Context::new()
        .map_err(|e| format!("Could not access macOS USB subsystem ({:?}).", e))?;
    let devices = context
        .devices()
        .map_err(|e| format!("Could not scan connected USB devices ({:?}).", e))?;

    for device in devices.iter() {
        if let Ok(desc) = device.device_descriptor() {
            if desc.vendor_id() == HP_VENDOR_ID && desc.product_id() == M1005_PRODUCT_ID {
                let endpoints = find_scanner_endpoints(&device).ok_or_else(|| {
                    "Scanner USB interface was not detected on the connected M1005.".to_string()
                })?;
                let handle = device.open().map_err(|e| {
                    eprintln!("[M1005 USB] scanner device.open() failed: {:?}", e);
                    format!(
                        "Unable to open the M1005 scanner over USB ({:?}). Close macOS Image Capture if open.",
                        e
                    )
                })?;

                ensure_active_configuration(&handle)?;
                return Ok((device, handle, endpoints));
            }
        }
    }

    Err("Printer is disconnected. Plug in the USB cable to scan.".to_string())
}

struct M1005HotplugHandler {
    app: AppHandle,
    state: Arc<Mutex<UsbDeviceStatus>>,
}

impl M1005HotplugHandler {
    fn update_status(&self, connected: bool) {
        let next = UsbDeviceStatus { connected };
        let changed = if let Ok(mut guard) = self.state.lock() {
            if *guard == next {
                false
            } else {
                *guard = next.clone();
                true
            }
        } else {
            true
        };

        if changed {
            println!("[M1005 USB] Hotplug status changed -> connected={}", connected);
            let _ = self.app.emit("usb-status-changed", &next);
        }
    }
}

impl Hotplug<Context> for M1005HotplugHandler {
    fn device_arrived(&mut self, device: Device<Context>) {
        if let Ok(desc) = device.device_descriptor() {
            if desc.vendor_id() == HP_VENDOR_ID && desc.product_id() == M1005_PRODUCT_ID {
                self.update_status(true);
            }
        }
    }

    fn device_left(&mut self, device: Device<Context>) {
        if let Ok(desc) = device.device_descriptor() {
            if desc.vendor_id() == HP_VENDOR_ID && desc.product_id() == M1005_PRODUCT_ID {
                self.update_status(false);
            }
        }
    }
}

pub fn start_usb_monitor(app: AppHandle, shared_status: Arc<Mutex<UsbDeviceStatus>>) {
    std::thread::spawn(move || {
        let initial = UsbDeviceStatus {
            connected: probe_m1005_connected(),
        };
        println!("[M1005 USB] Initial probe -> connected={}", initial.connected);
        if let Ok(mut guard) = shared_status.lock() {
            *guard = initial.clone();
        }
        let _ = app.emit("usb-status-changed", &initial);

        if rusb::has_hotplug() {
            if let Ok(context) = Context::new() {
                let handler = M1005HotplugHandler {
                    app: app.clone(),
                    state: shared_status.clone(),
                };
                if let Ok(_reg) = HotplugBuilder::new()
                    .vendor_id(HP_VENDOR_ID)
                    .product_id(M1005_PRODUCT_ID)
                    .enumerate(false)
                    .register(&context, Box::new(handler))
                {
                    loop {
                        if context
                            .handle_events(Some(Duration::from_millis(300)))
                            .is_err()
                        {
                            std::thread::sleep(Duration::from_millis(500));
                        }
                    }
                }
            }
        }

        let mut last_connected = initial.connected;
        loop {
            std::thread::sleep(Duration::from_millis(600));
            let connected = probe_m1005_connected();
            if connected != last_connected {
                last_connected = connected;
                let status = UsbDeviceStatus { connected };
                println!("[M1005 USB] Poll status changed -> connected={}", connected);
                if let Ok(mut guard) = shared_status.lock() {
                    *guard = status.clone();
                }
                let _ = app.emit("usb-status-changed", &status);
            }
        }
    });
}
