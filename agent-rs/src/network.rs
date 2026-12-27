// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! Network interface scoring, LAN/WAN mode resolution, and QR target builder.

use regex::Regex;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, UdpSocket};
use std::sync::OnceLock;
use std::time::Duration;

fn virtual_iface_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)(vethernet|wsl|hyper-v|virtualbox|vbox|vmware|vmnet|docker|^br-|^veth|tailscale|zerotier|hamachi|wireguard|^wg\d|nordlynx|^tun\d|^tap\d|^utun|loopback|bluetooth|npcap|radmin|virtual)",
        )
        .unwrap()
    })
}

fn physical_iface_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(wi-?fi|wlan|wireless|ethernet|^eth\d|^en\d|^wlp|^enp|local area connection)")
            .unwrap()
    })
}

pub fn is_usable_lan_ip(ip: &str) -> bool {
    let Ok(addr) = ip.trim().parse::<Ipv4Addr>() else {
        return false;
    };
    !(addr.is_loopback() || addr.is_link_local() || addr.is_unspecified() || addr.is_multicast())
}

pub fn probe_route_ips() -> Vec<String> {
    let mut found = Vec::new();
    for target in [
        "8.8.8.8:80",
        "1.1.1.1:80",
        "192.168.1.1:80",
        "192.168.43.1:80",
        "172.20.10.1:80",
        "10.0.0.1:80",
    ] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(target).is_ok() {
                if let Ok(local) = sock.local_addr() {
                    let ip = local.ip().to_string();
                    if is_usable_lan_ip(&ip) && !found.contains(&ip) {
                        found.push(ip);
                    }
                }
            }
        }
    }
    found
}

pub fn score_lan_candidates(ifaces: &[(String, String)], route_ips: &[String]) -> Option<String> {
    let mut candidates: Vec<(i32, String)> = Vec::new();
    for (iface, ip) in ifaces {
        let trimmed = ip.trim();
        let Ok(addr) = trimmed.parse::<Ipv4Addr>() else {
            continue;
        };
        if !is_usable_lan_ip(trimmed) {
            continue;
        }
        let mut score = 0;
        if addr.is_private() {
            score += 30;
        }
        if trimmed.starts_with("192.168.") || trimmed.starts_with("172.20.10.") {
            score += 10;
        }
        if physical_iface_re().is_match(iface) {
            score += 25;
        }
        if virtual_iface_re().is_match(iface) {
            score -= 60;
        }
        if route_ips.iter().any(|r| r == trimmed) {
            score += 20;
            if route_ips.first().map(|s| s.as_str()) == Some(trimmed) {
                score += 10;
            }
        }
        candidates.push((score, trimmed.to_string()));
    }
    candidates.sort_by_key(|a| std::cmp::Reverse(a.0));
    candidates.into_iter().next().map(|(_, ip)| ip)
}

pub fn get_lan_ip() -> String {
    let route_ips = probe_route_ips();
    if let Ok(ifaces) = local_ip_address::list_afinet_netifas() {
        let ipv4s: Vec<(String, String)> = ifaces
            .into_iter()
            .filter_map(|(name, ip)| match ip {
                IpAddr::V4(v4) => Some((name, v4.to_string())),
                IpAddr::V6(_) => None,
            })
            .collect();
        if let Some(best) = score_lan_candidates(&ipv4s, &route_ips) {
            return best;
        }
    }
    if let Some(first) = route_ips.into_iter().next() {
        return first;
    }
    "127.0.0.1".to_string()
}

#[cfg_attr(not(any(feature = "gui", test)), allow(dead_code))]
pub fn has_lan_network(ip: Option<&str>) -> bool {
    match ip {
        Some(v) => is_usable_lan_ip(v),
        None => is_usable_lan_ip(&get_lan_ip()),
    }
}

#[cfg_attr(not(feature = "gui"), allow(dead_code))]
pub fn check_internet(timeout_ms: u64) -> bool {
    let timeout = Duration::from_millis(timeout_ms);
    for addr_str in ["1.1.1.1:443", "8.8.8.8:443"] {
        if let Ok(addr) = addr_str.parse::<SocketAddr>() {
            if TcpStream::connect_timeout(&addr, timeout).is_ok() {
                return true;
            }
        }
    }
    false
}

#[cfg_attr(not(any(feature = "gui", test)), allow(dead_code))]
pub fn resolve_connection_mode(
    has_lan: bool,
    has_internet: bool,
    relay_enabled: bool,
    relay_state: &str,
) -> &'static str {
    if relay_enabled && relay_state == "online" {
        return "wan";
    }
    if relay_enabled && has_internet && relay_state == "connecting" {
        return "connecting";
    }
    if has_lan {
        return "lan";
    }
    if relay_enabled && has_internet {
        return "connecting";
    }
    "offline"
}

#[cfg_attr(not(any(feature = "gui", test)), allow(dead_code))]
pub fn build_qr_target(
    mode: &str,
    public_site_url: &str,
    lan_url: &str,
    pin: &str,
    has_lan: bool,
    has_internet: bool,
) -> Option<(String, String, String)> {
    let pub_url = public_site_url.trim().trim_end_matches('/');
    let lan = lan_url.trim().trim_end_matches('/');
    if mode == "wan" || (mode == "connecting" && has_internet) {
        let host = pub_url
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .to_string();
        return Some((format!("{}/?code={}", pub_url, pin), "WAN".to_string(), host));
    }
    if mode == "lan" || has_lan {
        let host = lan
            .trim_start_matches("http://")
            .trim_start_matches("https://")
            .to_string();
        return Some((format!("{}/?code={}", lan, pin), "LAN".to_string(), host));
    }
    None
}
