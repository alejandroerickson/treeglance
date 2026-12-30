// Package peer says which account on this computer is at the other end of a
// connection over loopback. The system knows, so nobody has to log in.
package peer

import (
	"net/netip"
	"strconv"
)

// Owner is the system's id for the account whose program connected from
// client to server. It is false when that cannot be told: on Windows, after
// the program hung up, and for a connection that something outside this
// system made, such as a browser on Windows to a Tree Glance in WSL.
func Owner(client netip.AddrPort, server netip.AddrPort) (string, bool) {
	id, isKnown := owner(plain(client), plain(server))
	if !isKnown {
		return "", false
	}
	return strconv.FormatUint(uint64(id), 10), true
}

// plain writes an IPv4 address one way: a socket for both kinds of address
// has it inside an IPv6 one.
func plain(address netip.AddrPort) netip.AddrPort {
	return netip.AddrPortFrom(address.Addr().Unmap().WithZone(""), address.Port())
}
