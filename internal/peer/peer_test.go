package peer

import (
	"net"
	"net/netip"
	"os/user"
	"runtime"
	"testing"
)

// Methodology: connect to a listener the ways a browser can, and ask the
// system about both ends. Both are this test's.
func TestOwnerOfARealConnection(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "linux" {
		t.Skip("the system is not asked here")
	}
	account, err := user.Current()
	if err != nil {
		t.Fatal(err)
	}
	for _, testCase := range []struct{ name, network, listen, dial string }{
		{"IPv4", "tcp4", "127.0.0.1:0", "127.0.0.1"},
		{"IPv6", "tcp6", "[::1]:0", "::1"},
		{"IPv4 to a socket for both", "tcp", ":0", "127.0.0.1"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			listener, err := net.Listen(testCase.network, testCase.listen)
			if err != nil {
				t.Skip(err)
			}
			defer listener.Close()
			_, port, _ := net.SplitHostPort(listener.Addr().String())
			client, err := net.Dial("tcp", net.JoinHostPort(testCase.dial, port))
			if err != nil {
				t.Fatal(err)
			}
			defer client.Close()
			server, err := listener.Accept()
			if err != nil {
				t.Fatal(err)
			}
			defer server.Close()
			// As the server sees them.
			from, to := netip.MustParseAddrPort(server.RemoteAddr().String()), netip.MustParseAddrPort(server.LocalAddr().String())
			for _, ends := range [][2]netip.AddrPort{{from, to}, {to, from}} {
				if owner, isKnown := Owner(ends[0], ends[1]); !isKnown || owner != account.Uid {
					t.Errorf("%s to %s is %q, known %v, want %q", ends[0], ends[1], owner, isKnown, account.Uid)
				}
			}
			if owner, isKnown := Owner(from, netip.AddrPortFrom(to.Addr(), 1)); isKnown {
				t.Errorf("a connection that is not there belongs to %q", owner)
			}
		})
	}
}
