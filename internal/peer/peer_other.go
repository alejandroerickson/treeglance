//go:build !darwin && !linux

package peer

import "net/netip"

func owner(netip.AddrPort, netip.AddrPort) (uint32, bool) { return 0, false }
