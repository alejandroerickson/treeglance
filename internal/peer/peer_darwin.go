package peer

import (
	"encoding/binary"
	"net/netip"
	"syscall"
)

// The kernel's list of TCP sockets, as netstat reads it: a struct xinpgen,
// then a struct xtcpcb64 for each socket, then a struct xinpgen again. Each
// begins with its own length. These are offsets in struct xtcpcb64, which
// Apple's <netinet/tcp_var.h> declares.
const (
	socketList = "net.inet.tcp.pcblist64"

	foreignPortAt    = 20
	localPortAt      = 22
	versionAt        = 96
	foreignAddressAt = 100
	localAddressAt   = 116
	userAt           = 252
	entryBytesMin    = userAt + 4

	versionIPv4 = 1
	// ipv4At is where an IPv4 address is in the room for an IPv6 one.
	ipv4At = 12
)

func owner(client netip.AddrPort, server netip.AddrPort) (uint32, bool) {
	list, err := syscall.Sysctl(socketList)
	if err != nil {
		return 0, false
	}
	return findOwner([]byte(list), client, server)
}

func findOwner(list []byte, client netip.AddrPort, server netip.AddrPort) (uint32, bool) {
	for len(list) >= 4 {
		length := int(binary.NativeEndian.Uint32(list))
		if length < 4 || length > len(list) {
			return 0, false
		}
		entry := list[:length]
		list = list[length:]
		if length < entryBytesMin {
			continue
		}
		if socketAddress(entry, localAddressAt, localPortAt) == client && socketAddress(entry, foreignAddressAt, foreignPortAt) == server {
			return binary.NativeEndian.Uint32(entry[userAt:]), true
		}
	}
	return 0, false
}

func socketAddress(entry []byte, addressAt int, portAt int) netip.AddrPort {
	port := binary.BigEndian.Uint16(entry[portAt:])
	bytes := [16]byte(entry[addressAt : addressAt+16])
	if entry[versionAt]&versionIPv4 != 0 {
		return netip.AddrPortFrom(netip.AddrFrom4([4]byte(bytes[ipv4At:])), port)
	}
	return netip.AddrPortFrom(netip.AddrFrom16(bytes).Unmap(), port)
}
