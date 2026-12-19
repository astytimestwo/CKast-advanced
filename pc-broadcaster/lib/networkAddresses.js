'use strict';
// The laptop's addresses that a TV on the home network could reach, best
// guess first. The TV finds the laptop by itself; this is for typing it in.

const os = require('node:os');

// Container, VM and VPN interfaces: a TV cannot reach them.
const VIRTUAL_INTERFACE = /^(docker|br-|veth|virbr|vmnet|vboxnet|vethernet|zt|tailscale|tun|tap|wg|utun|lxc|lxd|podman|cni|flannel|ham)/i;
const VIRTUAL_DESCRIPTION = /(virtualbox|vmware|hyper-v|wsl|tailscale|zerotier|vpn|loopback|bluetooth)/i;

function ipv4Number(address) {
    return address.split('.').reduce((value, part) => value * 256 + Number(part), 0);
}

function inRange(address, base, bits) {
    const mask = bits === 0 ? 0 : (0xFFFFFFFF << (32 - bits)) >>> 0;
    return ((ipv4Number(address) & mask) >>> 0) === ((ipv4Number(base) & mask) >>> 0);
}

function addressRank(address) {
    if (inRange(address, '192.168.0.0', 16)) return 0;
    if (inRange(address, '10.0.0.0', 8)) return 1;
    if (inRange(address, '172.16.0.0', 12)) return 2;
    return 3;
}

function interfaceRank(name) {
    if (/^(wl|wlan|wi-?fi|wireless)/i.test(name)) return 0;
    if (/^(en|eth|ethernet)/i.test(name)) return 1;
    return 2;
}

function lanAddresses(interfaces = os.networkInterfaces()) {
    const found = [];
    for (const [name, entries] of Object.entries(interfaces || {})) {
        if (VIRTUAL_INTERFACE.test(name) || VIRTUAL_DESCRIPTION.test(name)) continue;
        for (const entry of entries || []) {
            const family = typeof entry.family === 'number' ? 'IPv' + entry.family : entry.family;
            if (family !== 'IPv4' || entry.internal) continue;
            const address = String(entry.address || '');
            if (!/^\d+\.\d+\.\d+\.\d+$/.test(address)) continue;
            // Link-local and carrier-grade NAT (Tailscale) addresses are not
            // on the TV's network.
            if (inRange(address, '169.254.0.0', 16) || inRange(address, '100.64.0.0', 10)) continue;
            found.push({ address, interface: name });
        }
    }
    found.sort((a, b) => addressRank(a.address) - addressRank(b.address) ||
        interfaceRank(a.interface) - interfaceRank(b.interface) ||
        a.address.localeCompare(b.address, undefined, { numeric: true }));
    return found.map((entry, index) => ({ ...entry, primary: index === 0 }));
}

module.exports = { lanAddresses };
