package server

import (
	"net/http/httptest"
	"testing"
)

func TestClientIPUsesLastForwardedFor(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "10.0.0.1:4321"
	r.Header.Set("X-Forwarded-For", "6.6.6.6, 203.0.113.7")

	if got := clientIP(r, true); got != "203.0.113.7" {
		t.Errorf("trusted: got %q, want %q", got, "203.0.113.7")
	}
	if got := clientIP(r, false); got != "10.0.0.1" {
		t.Errorf("untrusted: got %q, want %q", got, "10.0.0.1")
	}
}

func TestClientIPJoinsForwardedForLines(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "10.0.0.1:4321"
	r.Header.Add("X-Forwarded-For", "6.6.6.6")
	r.Header.Add("X-Forwarded-For", "203.0.113.7")
	if got := clientIP(r, true); got != "203.0.113.7" {
		t.Errorf("got %q, want %q", got, "203.0.113.7")
	}
}

func TestClientIPFallsBackToRealIP(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "10.0.0.1:4321"
	r.Header.Set("X-Forwarded-For", "6.6.6.6, garbage")
	r.Header.Set("X-Real-IP", "198.51.100.2")
	if got := clientIP(r, true); got != "198.51.100.2" {
		t.Errorf("got %q, want %q", got, "198.51.100.2")
	}
}
