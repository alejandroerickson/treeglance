package peer

import (
	"bufio"
	"encoding/binary"
	"encoding/hex"
	"io"
	"net/netip"
	"os"
	"strconv"
	"strings"
)

// The kernel's lists of TCP sockets. One for both kinds of address is in the
// second, also when it is connected to an IPv4 address.
var socketLists = []string{"/proc/net/tcp", "/proc/net/tcp6"}

func owner(client netip.AddrPort, server netip.AddrPort) (uint32, bool) {
	for _, path := range socketLists {
		file, err := os.Open(path)
		if err != nil {
			continue
		}
		id, isKnown := findOwner(file, client, server)
		file.Close()
		if isKnown {
			return id, true
		}
	}
	return 0, false
}

// findOwner reads lines of "number: local remote state queues timer retries
// user ...", after one with the names of the columns.
func findOwner(list io.Reader, client netip.AddrPort, server netip.AddrPort) (uint32, bool) {
	const localAt, remoteAt, userAt = 1, 2, 7
	lines := bufio.NewScanner(list)
	for lines.Scan() {
		fields := strings.Fields(lines.Text())
		if len(fields) <= userAt || socketAddress(fields[localAt]) != client || socketAddress(fields[remoteAt]) != server {
			continue
		}
		id, err := strconv.ParseUint(fields[userAt], 10, 32)
		return uint32(id), err == nil
	}
	return 0, false
}

// socketAddress reads "0100007F:0EA9": the address in groups of four bytes,
// each a number as this computer keeps it in memory, then the port.
func socketAddress(text string) netip.AddrPort {
	addressText, portText, _ := strings.Cut(text, ":")
	bytes, err := hex.DecodeString(addressText)
	if err != nil {
		return netip.AddrPort{}
	}
	for index := 0; index+4 <= len(bytes); index += 4 {
		binary.NativeEndian.PutUint32(bytes[index:], binary.BigEndian.Uint32(bytes[index:]))
	}
	address, isAddress := netip.AddrFromSlice(bytes)
	port, err := strconv.ParseUint(portText, 16, 16)
	if !isAddress || err != nil {
		return netip.AddrPort{}
	}
	return netip.AddrPortFrom(address.Unmap(), uint16(port))
}
