package config

import (
	"net"
	"strconv"
	"strings"
)

// RequestHostname returns the host name part of a Host header, lower
// cased and without port.
func RequestHostname(hostHeader string) string {
	h := hostHeader
	if host, _, err := net.SplitHostPort(h); err == nil {
		h = host
	}
	return strings.ToLower(strings.TrimSuffix(h, "."))
}

func (c *Config) origin(host string, port int) string {
	if strings.Contains(host, ":") { // IPv6 literal
		host = "[" + host + "]"
	}
	o := c.Scheme() + "://" + host
	if !(c.TLS.Enabled && port == 443) && !(!c.TLS.Enabled && port == 80) {
		o += ":" + strconv.Itoa(port)
	}
	return o
}

func (c *Config) launcherPort() int {
	if c.PublicPort != 0 {
		return c.PublicPort
	}
	return c.Port
}

// baseHost is the host name the launcher is reached under.
func (c *Config) baseHost(reqHost string) string {
	switch {
	case c.PublicHost != "":
		return strings.ToLower(c.PublicHost)
	case c.Routing.Mode == "subdomain":
		return strings.ToLower(c.Routing.Domain)
	default:
		return RequestHostname(reqHost)
	}
}

// LauncherOrigin is the browser origin of the launcher UI for a request
// that arrived with the given Host header (on any of our listeners).
func (c *Config) LauncherOrigin(reqHost string) string {
	return c.origin(c.baseHost(reqHost), c.launcherPort())
}

// GameOrigin is the browser origin of catalog game i.
func (c *Config) GameOrigin(i int, reqHost string) string {
	if c.Routing.Mode == "subdomain" {
		return c.origin(c.Games[i].ID+"."+c.baseHost(reqHost), c.launcherPort())
	}
	return c.origin(c.baseHost(reqHost), c.GamePort(i))
}

// GameOrigins returns the origins of all games (for the launcher's CSP).
func (c *Config) GameOrigins(reqHost string) []string {
	out := make([]string, 0, len(c.Games))
	for i := range c.Games {
		out = append(out, c.GameOrigin(i, reqHost))
	}
	return out
}

// GameIndex returns the catalog index of a game id, or -1.
func (c *Config) GameIndex(id string) int {
	for i := range c.Games {
		if c.Games[i].ID == id {
			return i
		}
	}
	return -1
}

// GameForHost returns the index of the game addressed by a Host header in
// subdomain routing, or -1 (launcher or unknown).
func (c *Config) GameForHost(reqHost string) int {
	h := RequestHostname(reqHost)
	suffix := "." + c.baseHost(reqHost)
	if !strings.HasSuffix(h, suffix) {
		return -1
	}
	return c.GameIndex(strings.TrimSuffix(h, suffix))
}

// HostAllowed reports whether a Host header names us. With PublicHost or
// subdomain routing, other names are refused (DNS rebinding protection).
// Loopback names are always allowed for local administration.
func (c *Config) HostAllowed(reqHost string) bool {
	h := RequestHostname(reqHost)
	if h == "" {
		return false
	}
	if h == "localhost" || strings.HasSuffix(h, ".localhost") {
		return true
	}
	if ip := net.ParseIP(h); ip != nil && ip.IsLoopback() {
		return true
	}
	base := ""
	switch {
	case c.PublicHost != "":
		base = strings.ToLower(c.PublicHost)
	case c.Routing.Mode == "subdomain":
		base = strings.ToLower(c.Routing.Domain)
	default:
		return true // port routing without a configured public name
	}
	return h == base || strings.HasSuffix(h, "."+base)
}
